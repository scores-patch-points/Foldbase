// automations inside a person's own Worker (the real Worker code over a SQLite stand-in for D1, NOT Cloudflare)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import worker from '../inbox-worker.mjs';
import { newInbox, inboxClient } from '../inbox/client.mjs';
import * as F from '../forms.mjs';

const sqlite = await import('node:sqlite').catch(() => null);
const skip = sqlite ? false : 'node:sqlite is not in this Node';
const closers = [];
test.after(async () => { for (const c of closers) await c(); });
function d1() {
  const db = new sqlite.DatabaseSync(':memory:');
  const statement = (sql, args = []) => ({ bind: (...a) => statement(sql, a), run: async () => { db.prepare(sql).run(...args); return {}; }, first: async () => db.prepare(sql).get(...args) || null, all: async () => ({ results: db.prepare(sql).all(...args) }) });
  return { prepare: (sql) => statement(sql), batch: async (list) => { for (const x of list) await x.run(); }, raw: db };
}
async function setUp() {
  const got = [], target = { code: 200 };
  const s = http.createServer(async (req, res) => { const chunks = []; for await (const c of req) chunks.push(c); got.push({ url: req.url, mark: req.headers['x-foldbase-automation'], body: Buffer.concat(chunks).toString() }); res.writeHead(target.code); res.end('[{"title":"one"}]'); });
  await new Promise((r) => s.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => { s.close(r); s.closeAllConnections(); }));
  const env = { DB: d1(), OPERATOR_TOKEN: 'operator' };
  const fetcher = (url, init) => (url.startsWith('http://localhost:1') ? worker.fetch(new Request(url, init), env) : fetch(url, init));
  const account = await newInbox({ server: 'http://localhost:1', operatorToken: 'operator', fetcher }), c = inboxClient(account, fetcher), A = 'a1'.repeat(16);
  await c.on(A);
  const hook = `http://127.0.0.1:${s.address().port}/hook`;
  const send = (body, headers) => fetcher(c.sendUrl(A), { method: 'POST', body, headers });
  const post = { nodes: [{ id: 'w', type: 'webhook', fields: {} }, { id: 'h', type: 'http', fields: { method: 'POST', url: hook } }], edges: [{ from: 'w', fromPort: 'data', to: 'h', toPort: 'body' }] };
  return { env, account, c, A, send, post, hook, got, target };
}
const sealedHeaders = { 'Content-Type': 'application/x-foldbase-sealed' };

test('without an automation the Worker is given no key and sends nothing', { skip }, async () => {
  const s = await setUp(), key = await F.newInboxKey();
  await s.send(await F.sealReply(key.pub, s.A, { sid: F.randomHex(12), answers: { f1: 'Ada' } }), sealedHeaders);
  assert.equal(s.got.length, 0);
  assert.deepEqual(await s.c.automation(s.A), { on: false });
});

test('switched on, a form answer is opened and sent on, with question titles; the key is not stored readable; switched off, it is gone', { skip }, async () => {
  const s = await setUp(), key = await F.newInboxKey();
  assert.equal((await s.c.setAutomation(s.A, { name: 'send', graph: s.post, key: key.priv, titles: { f1: 'Name' } })).on, true);
  for (const row of s.env.DB.raw.prepare('SELECT sealed FROM automations').all()) assert.ok(!Buffer.from(row.sealed).includes(key.priv.d));
  await s.send(await F.sealReply(key.pub, s.A, { sid: F.randomHex(12), answers: { f1: 'Ada' } }), sealedHeaders);
  assert.deepEqual(s.got.map((g) => [g.url, g.mark, JSON.parse(g.body)]), [['/hook', '1', { Name: 'Ada' }]]);
  assert.equal((await s.c.items()).length, 1, 'the answer still waits for the app, sealed');
  const st = await s.c.automation(s.A); assert.deepEqual([st.ok, st.runs], [true, 1]);
  await s.c.removeAutomation(s.A);
  assert.equal(s.env.DB.raw.prepare('SELECT COUNT(*) AS n FROM automations').get().n, 0);
});

test('a webhook sets it off; a failure is reported; its own requests do not set it off again', { skip }, async () => {
  const s = await setUp();
  await s.c.setAutomation(s.A, { name: 'send', graph: s.post });
  s.target.code = 500;
  await s.send('{"n":1}', { 'Content-Type': 'application/json' });
  const st = await s.c.automation(s.A); assert.equal(st.ok, false); assert.match(st.error, /500/);
  await s.send('{"n":2}', { 'Content-Type': 'application/json', 'X-Foldbase-Automation': '1' });
  assert.equal(s.got.length, 1);
});

test('rows it stores wait in the inbox sealed, and a timer runs what asked for one', { skip }, async () => {
  const s = await setUp();
  const graph = { nodes: [{ id: 'g', type: 'http', fields: { method: 'GET', url: s.hook } }, { id: 't', type: 'transform', fields: { op: 'pick', arg: 'title' } }, { id: 'k', type: 'store', fields: { name: 'Feed' } }], edges: [{ from: 'g', fromPort: 'json', to: 't', toPort: 'data' }, { from: 't', fromPort: 'rows', to: 'k', toPort: 'rows' }] };
  await s.c.setAutomation(s.A, { name: 'feed', graph, every: 15 });
  await worker.scheduled({}, s.env);
  await worker.scheduled({}, s.env);   // not due again yet
  assert.equal(s.got.length, 1);
  const [item] = await s.c.items();
  const opened = await F.openSealed(s.account.priv, s.A, await s.c.get(item.name));
  assert.deepEqual(JSON.parse(opened.text), { table: 'Feed', rows: [{ title: 'one' }] });
});

test('steps that need a computer, plain http and other people’s addresses are refused', { skip }, async () => {
  const s = await setUp();
  await assert.rejects(s.c.setAutomation(s.A, { graph: { nodes: [{ id: 'e', type: 'email', fields: {} }], edges: [] } }), /cannot run in the cloud/);
  await s.c.setAutomation(s.A, { graph: { nodes: [{ id: 'h', type: 'http', fields: { url: 'http://example.com/' } }], edges: [] } });
  await s.send('x', { 'Content-Type': 'text/plain' });
  assert.match((await s.c.automation(s.A)).error, /only https/);
  await assert.rejects(s.c.setAutomation('b2'.repeat(16), { graph: s.post }), /no such address/);
});

test('the owner’s status report says what waits, what is synced and how automations went', { skip }, async () => {
  const s = await setUp();
  await s.c.setAutomation(s.A, { name: 'send', graph: s.post });
  await s.send('{"n":1}', { 'Content-Type': 'application/json' });
  await worker.fetch(new Request('http://localhost:1/o/x/1.seg', { method: 'PUT', body: 'sealed', headers: { 'x-relay-pass': 'ab'.repeat(32), 'x-relay-key': 'operator' } }), s.env);
  const r = await s.c.status();
  assert.deepEqual([r.waiting.n, r.sync.n, r.sync.bytes, r.addresses, r.automations.n, r.automations.runs, r.automations.failing, r.storage], [1, 1, 6, 1, 1, 1, 0, null]);
  assert.ok(r.stored > 0);
});
