// The extras of AI Chat with a stand-in server: the key is sealed where it is kept, and only the question leaves.
import test from 'node:test'; import assert from 'node:assert/strict'; import http from 'node:http';
import { makeOwnModel } from '../own-model.mjs';
const mem = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const keys = () => { let k; return { get: async () => k, put: async (v) => { k = v; } }; };
test('the key is sealed, and only the question leaves', async () => {
  const got = []; const srv = http.createServer(async (req, res) => { let b = ''; for await (const c of req) b += c; got.push({ headers: req.headers, body: b }); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: 'stand-in' } }] })); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const store = mem(), M = makeOwnModel({ store, keys: keys() });
  await M.save({ url: 'http://127.0.0.1:' + srv.address().port + '/v1', model: 'm1', key: 'not-a-real-key' }); assert.ok(![...store.m.values()].join().includes('not-a-real-key'));
  const a = await M.ask('What is two and two?'); srv.close(); assert.equal(a.text, 'stand-in');
  assert.deepEqual(JSON.parse(got[0].body), { model: 'm1', messages: [{ role: 'user', content: 'What is two and two?' }], stream: false }); assert.equal(got[0].headers.cookie, undefined); assert.equal(got[0].headers.referer, undefined);
  assert.equal(M.sent()[0].sent, 'What is two and two?'); assert.ok(!JSON.stringify(M.sent()).includes('not-a-real-key'));
});
test('a key is not sent in the clear to another machine', async () => { await assert.rejects(makeOwnModel({ store: mem(), keys: keys() }).save({ url: 'http://example.org/v1', model: 'm', key: 'k' }), /https/); });

test('several external models are kept as rows; the key stays sealed and a row can be chosen, used and removed', async () => {
  const got = []; const srv = http.createServer(async (req, res) => { let b = ''; for await (const c of req) b += c; got.push(JSON.parse(b)); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: 'from ' + JSON.parse(b).model } }] })); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const url = 'http://127.0.0.1:' + srv.address().port + '/v1';
  const store = mem(), M = makeOwnModel({ store, keys: keys() });
  const a = await M.save({ url, model: 'model-a', key: 'key-a' }), b = await M.save({ url, model: 'model-b', key: 'key-b' });
  assert.notEqual(a.id, b.id); assert.deepEqual(M.entries().map((e) => e.model), ['model-a', 'model-b']);
  assert.ok(![...store.m.values()].join().includes('key-a') && ![...store.m.values()].join().includes('key-b'));
  assert.equal(M.saved().model, 'model-b');
  assert.equal((await M.ask('hi', { id: a.id })).text, 'from model-a');
  assert.equal(M.use(a.id), true); assert.equal((await M.ask('hi')).text, 'from model-a');
  assert.equal(M.remove(a.id), 1); assert.deepEqual(M.entries().map((e) => e.model), ['model-b']);
  assert.equal(M.use('nope'), false); srv.close();
  assert.equal(M.saved().model, 'model-b');
});

test('locals lists only models Ollama says can write text', async () => {
  const calls = [];
  const f = async (u, init) => {
    calls.push(u);
    if (u.endsWith('/api/tags')) return { ok: true, json: async () => ({ models: [{ name: 'chat:1b' }, { name: 'embed:1b' }] }) };
    if (u.endsWith('/api/show')) { const m = JSON.parse(init.body).model; return { ok: true, json: async () => ({ capabilities: m === 'embed:1b' ? ['embedding'] : ['completion'] }) }; }
    return { ok: false, status: 404 };
  };
  const M = makeOwnModel({ store: mem(), keys: keys(), fetch: f });
  assert.deepEqual(await M.locals(), ['chat:1b']);
  assert.ok(calls.includes('http://127.0.0.1:11434/api/tags'));
});

test('in the vault the sealing key is kept there, so a saved key still opens after a restart', async (t) => {
  const kept = new Map(), ask = async (op, name, body, fresh) => {
    if (op === 'put') { if (fresh && kept.has(name)) return { ok: false, code: 'EXISTS' }; kept.set(name, body); }
    return { ok: true, there: kept.has(name), body: kept.get(name) };
  };
  globalThis.EODB_KEEP = { ask }; t.after(() => delete globalThis.EODB_KEEP);
  const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: req.headers.authorization } }] })); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); t.after(() => srv.close()); const store = mem();
  await makeOwnModel({ store }).save({ url: 'http://127.0.0.1:' + srv.address().port + '/v1', model: 'm', key: 'not-a-real-key' });
  assert.equal((await makeOwnModel({ store }).ask('hi')).text, 'Bearer not-a-real-key');
  assert.equal(kept.size, 1);
});
