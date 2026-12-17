// Automations on form answers go to a machine of the owner's own first. The Cloudflare Worker (the real code over a SQLite stand-in for D1, NOT
// Cloudflare) runs one only while no such machine is visiting, and nothing runs twice. The machine here is the real collector and the real worker pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../inbox-worker.mjs';
import { newInbox, inboxClient } from '../inbox/client.mjs';
import * as F from '../forms.mjs';
import { collectSpace } from '../collector.mjs';
import { workerPass } from '../worker.mjs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const sqlite = await import('node:sqlite').catch(() => null);
const skip = sqlite ? false : 'node:sqlite is not in this Node';
const closers = [];
test.after(async () => { for (const c of closers) await c(); });

function d1() {
  const db = new sqlite.DatabaseSync(':memory:');
  const statement = (sql, args = []) => ({ bind: (...a) => statement(sql, a), run: async () => { db.prepare(sql).run(...args); return {}; }, first: async () => db.prepare(sql).get(...args) || null, all: async () => ({ results: db.prepare(sql).all(...args) }) });
  return { prepare: (sql) => statement(sql), batch: async (list) => { for (const x of list) await x.run(); }, raw: db };
}
const FORM = 'a1'.repeat(16), DEF = { pages: [{ elements: [{ type: 'text', name: 'f1', title: 'Name' }] }] };

async function setUp() {
  const got = [];   // what reached the web address, and whether the Worker sent it (it marks its own requests)
  const s = http.createServer(async (req, res) => { const chunks = []; for await (const c of req) chunks.push(c); got.push({ from: req.headers['x-foldbase-automation'] ? 'cloudflare' : 'my machine', body: JSON.parse(Buffer.concat(chunks).toString() || 'null') }); res.end('ok'); });
  await new Promise((r) => s.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => { s.close(r); s.closeAllConnections(); }));
  const env = { DB: d1(), OPERATOR_TOKEN: 'operator' };
  const fetcher = (url, init) => (url.startsWith('http://localhost:1') ? worker.fetch(new Request(url, init), env) : fetch(url, init));
  const account = await newInbox({ server: 'http://localhost:1', operatorToken: 'operator', fetcher }), c = inboxClient(account, fetcher), key = await F.newInboxKey();
  account.addresses[FORM] = { label: 'Claims' };
  await c.on(FORM);
  const graph = { nodes: [{ id: 'w', type: 'webhook', fields: {} }, { id: 'h', type: 'http', fields: { method: 'POST', url: `http://127.0.0.1:${s.address().port}/hook` } }], edges: [{ from: 'w', fromPort: 'data', to: 'h', toPort: 'body' }] };
  const send = async (name) => fetcher(c.sendUrl(FORM), { method: 'POST', headers: { 'Content-Type': 'application/x-foldbase-sealed' }, body: await F.sealReply(key.pub, FORM, { sid: F.randomHex(12), at: Date.now(), answers: { f1: name } }) });
  const inCloud = (extra = {}) => c.setAutomation(FORM, { name: 'send', graph, key: key.priv, titles: F.titlesOf(DEF), home: true, ...extra });

  // the owner's machine: a space that holds the form, its inbox and (when asked) the automation, exactly as forms-ui.js keeps them
  const space = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); closers.push(() => space.close());
  space.append('ws+', { id: 'w1', name: 'Work' }); space.append('tb+', { id: 't1', ws: 'w1', name: 'Claims' }); space.append('fld+', { tb: 't1', id: 'f1', n: 'Name', t: 'text' });
  await space.appendSealed('inbox+', { id: account.id, json: JSON.stringify(account) });
  const keep = async (where) => {
    await space.appendSealed('form+', { id: FORM, tb: 't1', json: JSON.stringify({ def: DEF, look: {}, key, via: 'inbox', server: account.server, automation: where }) });
    space.append('auto+', { name: 'send', nodes: graph.nodes, edges: graph.edges });
    space.registerTrigger({ auto: 'send', type: 'webhook', path: F.answerPath(FORM) });
  };
  const visit = async () => { await collectSpace(space, { fetcher, runsEvery: 15 }); await workerPass(space); };
  const rows = () => space.sql('SELECT Name FROM Claims').rows.map((r) => r.Name).sort();
  const gone = () => env.DB.raw.prepare('UPDATE machines SET until = 0').run();   // the machine has missed its visits
  return { env, c, got, send, inCloud, keep, visit, rows, gone };
}

test('with no machine of yours visiting, your Cloudflare runs it', { skip }, async () => {
  const s = await setUp(); await s.keep('cloud'); await s.inCloud();
  await s.send('Ada');
  assert.deepEqual(s.got, [{ from: 'cloudflare', body: { Name: 'Ada' } }]);
  await s.visit();
  assert.deepEqual(s.rows(), ['Ada']);
  assert.equal(s.got.length, 1, 'the machine does not run again what Cloudflare already ran');
});

test('while your machine is visiting, Cloudflare leaves the answer to it, and it runs once', { skip }, async () => {
  const s = await setUp(); await s.keep('cloud'); await s.inCloud();
  await s.visit();                                            // the machine has been by
  assert.equal((await s.c.automation(FORM)).machine, true);
  await s.send('Ada');
  assert.deepEqual(s.got, [], 'Cloudflare did not run it');
  await s.visit(); await s.visit();
  assert.deepEqual(s.got, [{ from: 'my machine', body: { Name: 'Ada' } }]);
  assert.deepEqual(s.rows(), ['Ada']);
  assert.equal(s.env.DB.raw.prepare('SELECT COUNT(*) AS n FROM yours').get().n, 0, 'the mark goes with the item');

  s.gone();
  await s.send('Bo');
  assert.deepEqual(s.got.map((g) => [g.from, g.body.Name]), [['my machine', 'Ada'], ['cloudflare', 'Bo']], 'once the machine is away, Cloudflare takes over');
});

test('your own machine only: Cloudflare is given no automation and no key', { skip }, async () => {
  const s = await setUp(); await s.keep('mine');
  await s.send('Ada');
  assert.deepEqual(s.got, []);
  await s.visit();
  assert.deepEqual(s.got, [{ from: 'my machine', body: { Name: 'Ada' } }]);
  assert.equal(s.env.DB.raw.prepare('SELECT COUNT(*) AS n FROM automations').get().n, 0);
});

test('an automation switched on by an older app is still run by Cloudflare, even with a machine visiting', { skip }, async () => {
  const s = await setUp(); await s.keep(undefined); await s.inCloud({ home: undefined });
  await s.visit();
  await s.send('Ada');
  await s.visit();
  assert.deepEqual(s.got, [{ from: 'cloudflare', body: { Name: 'Ada' } }]);
});

test('a visit that does not run automations does not stop Cloudflare', { skip }, async () => {
  const s = await setUp(); await s.keep('cloud'); await s.inCloud();
  await s.c.items();                                          // the app, or a node without --worker
  await s.send('Ada');
  assert.deepEqual(s.got.map((g) => g.from), ['cloudflare']);
});

test('the warning about Cloudflare is the same wherever it is offered', () => {
  const read = (f) => fs.readFileSync(path.join(here, '..', f), 'utf8');
  const root = {}; new Function('window', read('always-on.js'))(root);
  const note = root.EODB_ALWAYS_ON.CLOUDFLARE_NOTE;
  assert.match(note, /third party/);
  for (const f of ['cloud-setup.html', 'setup/wizard.mjs']) assert.ok(read(f).includes(note), f);
  for (const f of ['cloud-ui.js', 'forms-ui.js']) assert.ok(read(f).includes('EODB_ALWAYS_ON.CLOUDFLARE_NOTE'), f);
});
