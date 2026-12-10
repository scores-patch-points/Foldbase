// carrier-http.mjs: any carrier served as a mailbox on this computer. An in-memory carrier stands in for what is behind it; the app's own mailbox client is what calls it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serveCarrier, validName, MAX_OBJECT } from '../carrier-http.mjs';
import { mailboxCarrier } from '../net.mjs';

const PAGE = 'https://app.example.org';
function memory({ del = true, slow = 0 } = {}) {
  const m = new Map(), calls = [];
  const wait = () => (slow ? new Promise((r) => setTimeout(r, slow)) : null);
  const c = {
    m, calls,
    async list() { calls.push('list'); return [...m].map(([name, b]) => ({ name, size: b.length })); },
    async get(name) { calls.push('get'); return m.has(name) ? m.get(name) : null; },
    async put(name, bytes) { calls.push('put'); if (m.has(name)) return 'exists'; await wait(); m.set(name, Buffer.from(bytes)); return 'created'; },   // looks first and writes later, as a real store does: only the server's own lock stops two at once
  };
  if (del) c.del = async (name) => { calls.push('del'); return m.delete(name); };
  return c;
}
const up = async (carrier, o = {}) => { const logs = [], b = await serveCarrier({ carrier, name: 'test', token: 'secret-token', cors: [PAGE], log: (l) => logs.push(l), ...o }); return { ...b, logs }; };
const bytes = (...n) => Uint8Array.from(n);
const call = (b, p, o = {}) => fetch(b.url + p, { ...o, headers: { authorization: 'Bearer ' + b.token, ...(o.headers || {}) } });

test('the app\'s own mailbox client lists, puts, gets and deletes through it, and a name is never overwritten', async () => {
  const c = memory(), b = await up(c), mb = mailboxCarrier(b.url, b.token);
  try {
    assert.deepEqual(await mb.list(), []);
    await mb.putNew('s1/Aa-b.1', bytes(1, 2, 3)); assert.deepEqual([...(await mb.get('s1/Aa-b.1'))], [1, 2, 3]);
    assert.deepEqual(await mb.list(), ['s1/Aa-b.1']); assert.equal(await mb.get('s1/nothing'), null);
    await assert.rejects(mb.putNew('s1/Aa-b.1', bytes(9)), (e) => e.status === 409, 'the same name again is refused');
    assert.deepEqual([...c.m.get('s1/Aa-b.1')], [1, 2, 3], 'and what was there is untouched');
    await mb.del('s1/Aa-b.1'); assert.deepEqual(await mb.list(), []); await mb.del('s1/Aa-b.1');   // a delete of what is not there is not an error
    assert.equal(b.route, `mailbox:${b.url}#secret-token`);
  } finally { await b.close(); }
});

test('names: only the app\'s own kind get in (no climbing out, no hidden or empty parts), and a list can be narrowed by prefix', async () => {
  for (const ok of ['s1/Aa', 'b1/x.y_z-1', 'a']) assert.equal(validName(ok), true, ok);
  for (const bad of ['', '.hidden', 'a/../b', 'a//b', '/a', 'a/', 'a b', 'a\\b', 'x'.repeat(513)]) assert.equal(validName(bad), false, JSON.stringify(bad));
  const c = memory(), b = await up(c);
  try {
    for (const n of ['s1/a', 's1/b', 'b1/c']) c.m.set(n, Buffer.from([1]));
    c.m.set('not valid', Buffer.from([1]));   // something odd in the store is never shown
    const names = async (q) => (await (await call(b, '/v1/list' + q)).json()).objects.map((o) => o.name).sort();
    assert.deepEqual(await names(''), ['b1/c', 's1/a', 's1/b']); assert.deepEqual(await names('?prefix=s1/'), ['s1/a', 's1/b']);
    assert.equal((await call(b, '/v1/objects/a%2F..%2Fb')).status, 400); assert.equal((await call(b, '/v1/objects/.hidden')).status, 400);
    assert.equal((await call(b, '/v1/objects/%E0%A4%A')).status, 400, 'a broken escape is a bad name, not a crash');
    assert.equal(c.calls.includes('get'), false, 'a bad name never reached the carrier');
  } finally { await b.close(); }
});

test('without the token nothing is listed, read, put or deleted; /health answers anyone', async () => {
  const c = memory(), b = await up(c);
  try {
    c.m.set('s1/a', Buffer.from([1]));
    for (const [m, p] of [['GET', '/v1/list'], ['GET', '/v1/objects/s1/a'], ['PUT', '/v1/objects/s1/b'], ['DELETE', '/v1/objects/s1/a']]) {
      assert.equal((await fetch(b.url + p, { method: m, body: m === 'PUT' ? bytes(1) : undefined })).status, 401, `${m} ${p}`);
      assert.equal((await fetch(b.url + p, { method: m, headers: { authorization: 'Bearer wrong-token' }, body: m === 'PUT' ? bytes(1) : undefined })).status, 401, `${m} ${p} wrong token`);
    }
    assert.deepEqual(c.calls, [], 'the carrier was never asked'); assert.equal(c.m.size, 1);
    const h = await (await fetch(b.url + '/health')).json(); assert.deepEqual(h, { ok: true, bridge: 'test' });
  } finally { await b.close(); }
});

test('a page on another address may use it only if it was named, and Chrome\'s check for reaching this computer is answered', async () => {
  const b = await up(memory());
  try {
    const pre = (origin, extra = {}) => fetch(b.url + '/v1/list', { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'GET', ...extra } });
    const named = await pre(PAGE, { 'access-control-request-private-network': 'true' });
    assert.equal(named.status, 204); assert.equal(named.headers.get('access-control-allow-origin'), PAGE); assert.equal(named.headers.get('access-control-allow-private-network'), 'true');
    assert.match(named.headers.get('access-control-allow-headers'), /authorization/);
    const other = await pre('https://evil.example');
    assert.equal(other.headers.get('access-control-allow-origin'), null); assert.equal(other.headers.get('access-control-allow-methods'), null);
    assert.equal((await fetch(b.url + '/health', { headers: { origin: 'https://evil.example' } })).headers.get('access-control-allow-origin'), null);
    assert.equal((await call(b, '/v1/list', { headers: { origin: PAGE } })).headers.get('access-control-allow-origin'), PAGE);
  } finally { await b.close(); }
});

test('size: an object over the cap is refused whether or not it says so, and nothing reaches the carrier', async () => {
  const c = memory(), b = await up(c, { maxObject: 1000 });
  try {
    assert.equal((await call(b, '/v1/objects/s1/big', { method: 'PUT', body: new Uint8Array(1001) })).status, 413, 'it says so');
    const chunked = async function* () { yield new Uint8Array(600); yield new Uint8Array(600); };
    const r = await call(b, '/v1/objects/s1/big2', { method: 'PUT', body: chunked(), duplex: 'half' }).then((x) => x.status, () => 'refused');
    assert.ok(r === 413 || r === 'refused', 'it does not say so (no length given)');
    assert.equal(c.m.size, 0); assert.equal((await call(b, '/v1/objects/s1/ok', { method: 'PUT', body: new Uint8Array(1000) })).status, 201);
  } finally { await b.close(); }
  assert.equal(MAX_OBJECT, 64 * 1024 * 1024);
});

test('a carrier with no delete answers 501, and a delete is never invented', async () => {
  const c = memory({ del: false }), b = await up(c);
  try {
    c.m.set('s1/a', Buffer.from([1]));
    assert.equal((await call(b, '/v1/objects/s1/a', { method: 'DELETE' })).status, 501); assert.equal(c.m.has('s1/a'), true);
    await assert.rejects(mailboxCarrier(b.url, b.token).del('s1/a'), (e) => e.status === 501, 'and the app\'s client says so rather than pretending');
  } finally { await b.close(); }
});

test('a carrier that fails is a 502 with its own words for the log and none of them for the page; one that names what to say, says that', async () => {
  const c = { list: async () => { throw new Error('secret detail: the link is down'); }, get: async () => { throw Object.assign(new Error('internal'), { say: 'nothing answered' }); }, put: async () => { throw new Error('disk full somewhere'); } };
  const b = await up(c);
  try {
    const l = await call(b, '/v1/list'); assert.equal(l.status, 502); assert.deepEqual(await l.json(), { error: 'storage failed' });
    const g = await call(b, '/v1/objects/s1/a'); assert.equal(g.status, 502); assert.deepEqual(await g.json(), { error: 'nothing answered' });
    assert.equal((await call(b, '/v1/objects/s1/a', { method: 'PUT', body: bytes(1) })).status, 502);
    assert.ok(b.logs.some((x) => x.includes('the link is down')), 'the operator sees why'); assert.ok(!JSON.stringify(await (await call(b, '/v1/list')).text()).includes('secret detail'), 'the page does not');
  } finally { await b.close(); }
});

test('a carrier that is not ready yet is a 503 with a retry hint, at once, and nothing is logged as a failure', async () => {
  const c = { list: async () => { throw Object.assign(new Error('still dialing'), { httpStatus: 503, say: 'connecting: try again in a moment' }); }, get: async () => null, put: async () => 'created' };
  const b = await up(c);
  try {
    const r = await call(b, '/v1/list'); assert.equal(r.status, 503); assert.equal(r.headers.get('retry-after'), '3'); assert.deepEqual(await r.json(), { error: 'connecting: try again in a moment' });
    await assert.rejects(mailboxCarrier(b.url, b.token).list(), (e) => e.status === 503 && /still connecting/.test(e.message));
    assert.deepEqual(b.logs, [], 'not a failure to report');
  } finally { await b.close(); }
});

test('two puts of one name at the same moment: one wins and the other is told it exists', async () => {
  const c = memory({ slow: 40 }), b = await up(c);
  try {
    const put = (body) => call(b, '/v1/objects/s1/race', { method: 'PUT', body }).then((r) => r.status);
    const got = await Promise.all([put(bytes(1)), put(bytes(2))]);
    assert.deepEqual(got.sort(), [201, 409]); assert.equal(c.m.size, 1);
  } finally { await b.close(); }
});

test('a token is made when none is given, and the route carries it; closing stops the server and runs onClose', async () => {
  let closed = 0; const b = await serveCarrier({ carrier: memory(), onClose: () => { closed++; } });
  assert.match(b.token, /^[0-9a-f]{48}$/); assert.ok(b.route.endsWith('#' + b.token)); assert.ok(b.route.startsWith('mailbox:http://127.0.0.1:'));
  await b.close(); assert.equal(closed, 1); await assert.rejects(fetch(b.url + '/health'));
});
