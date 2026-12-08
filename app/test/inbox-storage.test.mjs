// extra storage for an inbox, against stand-ins for WebDAV, S3 and Dropbox (shaped from their documentation, NOT the real services)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import worker from '../inbox-worker.mjs';
import { signV4, prepare, openStorage, checkStorage, dropboxStart } from '../inbox-storage.mjs';
import { newInbox, inboxClient } from '../inbox/client.mjs';
import * as F from '../forms.mjs';

const sqlite = await import('node:sqlite').catch(() => null);
const skip = sqlite ? false : 'node:sqlite is not in this Node';
const closers = [];
test.after(async () => { for (const c of closers) await c(); });
const listen = async (handler) => {
  const s = http.createServer(async (req, res) => { const chunks = []; for await (const c of req) chunks.push(c); handler(req, res, Buffer.concat(chunks)); });
  await new Promise((r) => s.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => { s.close(r); s.closeAllConnections(); }));
  return `http://127.0.0.1:${s.address().port}`;
};
const answer = (res, code, body = '') => { res.writeHead(code); res.end(body); };

async function stores() {
  const files = new Map(), state = { password: 'app-pass', broken: false };
  let folder = false;
  const dav = await listen((req, res, body) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`me@x.org:${state.password}`).toString('base64')}`) return answer(res, 401);
    if (req.method === 'MKCOL') { folder = true; return answer(res, 201); }
    if (req.method === 'PUT') { if (!folder) return answer(res, 409); files.set(req.url, body); return answer(res, 201); }
    if (!files.has(req.url)) return answer(res, 404);
    if (req.method === 'DELETE') { files.delete(req.url); return answer(res, 204); }
    return answer(res, 200, files.get(req.url));
  });
  const s3 = await listen((req, res, body) => {
    if (!/^AWS4-HMAC-SHA256 Credential=KEYID\/\d{8}\/us-west-004\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/.test(req.headers.authorization || '')) return answer(res, 403);
    if (req.method === 'PUT') { files.set(req.url, body); return answer(res, 200); }
    if (req.method === 'DELETE') { files.delete(req.url); return answer(res, 204); }
    return files.has(req.url) ? answer(res, 200, files.get(req.url)) : answer(res, 404);
  });
  const dbx = await listen((req, res, body) => {
    if (req.url === '/oauth2/token') {
      const f = new URLSearchParams(body.toString());
      if (f.get('grant_type') === 'authorization_code') return f.get('code') === 'good-code' && f.get('code_verifier') ? answer(res, 200, JSON.stringify({ refresh_token: 'REFRESH' })) : answer(res, 400, '{}');
      return f.get('refresh_token') === 'REFRESH' && !state.broken ? answer(res, 200, JSON.stringify({ access_token: 'ACCESS' })) : answer(res, 400, '{}');
    }
    if (req.headers.authorization !== 'Bearer ACCESS') return answer(res, 401);
    const { path } = JSON.parse(req.headers['dropbox-api-arg'] || body.toString());
    if (req.url === '/files/upload') { files.set(path, body); return answer(res, 200, '{}'); }
    if (req.url === '/files/delete_v2') { files.delete(path); return answer(res, 200, '{}'); }
    return files.has(path) ? answer(res, 200, files.get(path)) : answer(res, 409);
  });
  return { files, state, dav, s3, dbx, urls: { token: `${dbx}/oauth2/token`, api: dbx, content: dbx } };
}

test('the S3 signature matches AWS’s published "get-vanilla" example', async () => {
  const h = await signV4({ method: 'GET', url: 'https://example.amazonaws.com/', accessKey: 'AKIDEXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', region: 'us-east-1', service: 'service', date: new Date('2015-08-30T12:36:00Z') });
  assert.equal(h.authorization, 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
});

test('each kind saves, gives back and deletes, and says when the password stops working', async () => {
  const s = await stores();
  const configs = [
    { kind: 'webdav', url: `${s.dav}/dav/Koofr`, user: 'me@x.org', password: 'app-pass' },
    { kind: 's3', endpoint: s.s3, region: 'us-west-004', bucket: 'my-bucket', accessKey: 'KEYID', secretKey: 'SECRET' },
    { kind: 'dropbox', appKey: 'app', code: 'good-code', verifier: 'v' },
  ];
  for (const c of configs) await checkStorage(openStorage(await prepare(c, fetch, s.urls), fetch, s.urls));
  assert.equal(s.files.size, 0, 'the check leaves nothing behind');
  s.state.password = 'changed';
  await assert.rejects(checkStorage(openStorage(await prepare(configs[0]), fetch)), /refused/);
  await assert.rejects(prepare({ kind: 'dropbox', appKey: 'app', code: 'bad', verifier: 'v' }, fetch, s.urls), /did not accept/);
  await assert.rejects(prepare({ kind: 'webdav', url: 'http://example.com', user: 'a', password: 'b' }), /https/);
  const d = await dropboxStart('app'); assert.match(d.url, /code_challenge_method=S256&token_access_type=offline/); assert.ok(!d.url.includes(d.verifier));
});

function d1() {
  const db = new sqlite.DatabaseSync(':memory:');
  const statement = (sql, args = []) => ({ bind: (...a) => statement(sql, a), run: async () => { db.prepare(sql).run(...args); return {}; }, first: async () => db.prepare(sql).get(...args) || null, all: async () => ({ results: db.prepare(sql).all(...args) }) });
  return { prepare: (sql) => statement(sql), batch: async (list) => { for (const x of list) await x.run(); }, raw: db };
}

test('an inbox keeps waiting items in the owner’s storage, falls back when it fails, and never keeps the password readable', { skip }, async () => {
  const s = await stores(), env = { DB: d1(), OPERATOR_TOKEN: 'operator', STORAGE_URLS: s.urls };
  const fetcher = (url, init) => (url.startsWith('http://localhost:1') ? worker.fetch(new Request(url, init), env) : fetch(url, init));
  const account = await newInbox({ server: 'http://localhost:1', operatorToken: 'operator', fetcher }), c = inboxClient(account, fetcher), A = 'a1'.repeat(16);
  const send = (text) => fetcher(c.sendUrl(A), { method: 'POST', body: text, headers: { 'Content-Type': 'text/plain' } });
  await c.on(A);
  assert.deepEqual(await c.storage(), { kind: null });
  await assert.rejects(c.setStorage({ kind: 'webdav', url: `${s.dav}/dav`, user: 'me@x.org', password: 'wrong' }), /refused/);
  assert.deepEqual(await c.storage(), { kind: null }, 'nothing is kept unless it works');

  assert.equal((await c.setStorage({ kind: 'webdav', url: `${s.dav}/dav`, user: 'me@x.org', password: 'app-pass' })).ok, true);
  for (const row of env.DB.raw.prepare('SELECT sealed FROM storage').all()) assert.ok(!Buffer.from(row.sealed).includes('app-pass'));
  await send('SECRET-ONE');
  assert.equal(s.files.size, 1); assert.ok(![...s.files.values()][0].includes('SECRET-ONE'));
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM pieces').get().n, 0);
  await assert.rejects(c.removeStorage(), /Collect the 1/);

  s.state.password = 'changed';
  const bad = await c.checkStorage(); assert.equal(bad.ok, false); assert.match(bad.error, /refused/);
  assert.equal((await send('two')).status, 201, 'it is kept in the inbox itself instead');
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM items WHERE outside = 0').get().n, 1);

  assert.equal((await c.setStorage({ kind: 'webdav', url: `${s.dav}/dav`, user: 'me@x.org', password: 'changed' })).ok, true);
  const items = await c.items(), texts = [];
  for (const i of items) { texts.push((await F.openSealed(account.priv, A, await c.get(i.name))).text); await c.remove(i.name); }
  assert.deepEqual(texts.sort(), ['SECRET-ONE', 'two']);
  assert.equal(s.files.size, 0);
  assert.deepEqual(await c.removeStorage(), { kind: null });
});

test('synced data goes to the owner’s storage too, comes back, and that storage cannot be dropped from under it', { skip }, async () => {
  const s = await stores(), env = { DB: d1(), OPERATOR_TOKEN: 'operator', STORAGE_URLS: s.urls };
  const fetcher = (url, init) => (url.startsWith('http://localhost:1') ? worker.fetch(new Request(url, init), env) : fetch(url, init));
  const account = await newInbox({ server: 'http://localhost:1', operatorToken: 'operator', fetcher }), c = inboxClient(account, fetcher);
  await c.setStorage({ kind: 'webdav', url: `${s.dav}/dav`, user: 'me@x.org', password: 'app-pass' });
  const big = new Uint8Array(2_500_000).fill(5), headers = { 'x-relay-pass': 'ab'.repeat(32), 'x-relay-key': 'operator' };
  assert.equal((await fetcher('http://localhost:1/o/space/1.seg', { method: 'PUT', body: big, headers })).status, 201);
  assert.equal(s.files.size, 1); assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM pieces').get().n, 0);
  assert.equal((await (await fetcher('http://localhost:1/o/space/1.seg', { headers })).arrayBuffer()).byteLength, big.length);
  assert.equal((await fetcher('http://localhost:1/o/space/1.seg', { method: 'PUT', body: big, headers })).status, 200);
  await assert.rejects(c.removeStorage(), /synced data is kept there/);
  const r = await c.status(); assert.deepEqual([r.sync.n, r.sync.outside, r.room], [1, big.length, 500 * 1024 * 1024]);
});
