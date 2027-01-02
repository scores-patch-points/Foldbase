// The desktop app's side of a public address and of places a page cannot reach (desktop/reach.cjs), with stand-ins for Electron.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createRequire } from 'node:module';
const { createReachHost } = createRequire(import.meta.url)('../../desktop/reach.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-reach-')), hosts = []; after(() => { for (const h of hosts) h.end(); fs.rmSync(dir, { recursive: true, force: true }); });
const safeStorage = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(Buffer.from(s).map((b) => b ^ 90)), decryptString: (b) => Buffer.from(b.map((x) => x ^ 90)).toString() };
const make = (pick) => { const h = createReachHost({ dir, safeStorage, dialog: { showOpenDialog: async () => (pick ? { filePaths: [pick] } : { canceled: true }) }, origin: () => 'http://127.0.0.1:8893' }); hosts.push(h); return h; };
const list = (route) => { const [, at, token] = /^mailbox:(.*)#(.*)$/.exec(route); return fetch(`${at}/v1/list`, { headers: { authorization: `Bearer ${token}` } }); };
test('a folder is given one of its own, asked for once, and is back at the same address after a restart, its key kept sealed', async () => {
  const pick = path.join(dir, 'Sync'); fs.mkdirSync(pick); const a = make(pick), r = await a.add(null, 'folder', ''); assert.equal((await list(r.route)).status, 200); assert.ok(fs.existsSync(path.join(pick, 'Foldbase (locked)')));
  assert.equal((await a.add(null, 'folder', '')).route, r.route); assert.ok(!fs.readFileSync(path.join(dir, 'places.bin')).includes(r.route.split('#')[1]));
  a.end(); await new Promise((x) => setTimeout(x, 100)); await assert.rejects(list(r.route)); const b = make(); await b.restore(); assert.equal((await list(r.route)).status, 200);
});
test('nothing chosen is nothing added, and IPFS that is not there is said in words', async () => { const h = make(); assert.equal(await h.add(null, 'folder', ''), null); assert.equal(await h.add(null, 'other', ''), null); assert.ok((await h.add(null, 'ipfs', 'not a secret')).error); });
test('only Foldbase\u2019s own page may ask', () => {
  const got = new Map(); make().register({ handle: (n, f) => got.set(n, f) }, { from: () => null, own: (u) => u.startsWith('http://127.0.0.1:8893/') });
  for (const [n, f] of got) assert.throws(() => f({ senderFrame: { url: 'https://elsewhere.example/' } }), /not for this page/, n); assert.deepEqual([...got.keys()].map((n) => n.split(':').pop()).sort(), ['add', 'allow', 'archiveKeys', 'carry', 'checker', 'drop', 'find', 'judge', 'open', 'page', 'pageEnd', 'pages', 'people', 'saved', 'signed', 'site', 'siteEnd', 'start', 'status', 'stop', 'way', 'wayback']);
});
