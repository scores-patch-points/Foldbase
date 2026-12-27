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
