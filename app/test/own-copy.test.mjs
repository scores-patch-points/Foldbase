// a person's own Worker as their copy of Foldbase and a relay for their devices (the real Worker code; SQLite and GitHub are stand-ins)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import worker from '../inbox-worker.mjs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { cloudOwnerKey } from '../keys/def-ground/box.mjs';

const sqlite = await import('node:sqlite').catch(() => null);
const skip = sqlite ? false : 'node:sqlite is not in this Node';
const closers = [], opened = [];
test.after(async () => { for (const s of opened) s.close(); for (const c of closers) await c(); });
const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
const COMMIT = 'ab'.repeat(20);
function d1() {
  const db = new sqlite.DatabaseSync(':memory:');
  const statement = (sql, args = []) => ({ bind: (...a) => statement(sql, a), run: async () => { db.prepare(sql).run(...args); return {}; }, first: async () => db.prepare(sql).get(...args) || null, all: async () => ({ results: db.prepare(sql).all(...args) }) });
  return { prepare: (sql) => statement(sql), batch: async (list) => { for (const x of list) await x.run(); }, raw: db };
}
const listen = async (handler) => { const s = http.createServer(handler); await new Promise((r) => s.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => { s.close(r); s.closeAllConnections(); })); return `http://127.0.0.1:${s.address().port}`; };
async function node(env) {
  return listen(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const r = await worker.fetch(new Request(`http://node.test${req.url}`, { method: req.method, headers: req.headers, body: ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? undefined : Buffer.concat(chunks) }), env);
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
  });
}

test('it serves the app from the one fixed version, and nothing outside the app', { skip }, async () => {
  const asked = [], github = await listen((req, res) => { asked.push(req.url); res.writeHead(req.url.endsWith('missing.js') ? 404 : 200); res.end('FILE'); });
  const url = await node({ DB: d1(), OPERATOR_TOKEN: 'o', APP_COMMIT: COMMIT, APP_BASE: github });
  const page = await fetch(`${url}/`); assert.equal(await page.text(), 'FILE'); assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match((await fetch(`${url}/vendor/pipe/libcurl.wasm`)).headers.get('content-type'), /wasm/);
  assert.deepEqual(asked, [`/${COMMIT}/app/index.html`, `/${COMMIT}/app/vendor/pipe/libcurl.wasm`]);
  assert.deepEqual(await (await fetch(`${url}/version.json`)).json(), { sha: COMMIT });
  for (const p of ['/test/inbox.test.mjs', '/deploy/pipe/install.sh', '/.env', '/..%2f..%2fREADME.md', '/vendor/%2e%2e%2fsecret', '/missing.js']) assert.equal((await fetch(url + p)).status, 404, p);
  assert.equal(asked.length, 3, 'only the missing file was asked for');
  assert.match(await (await fetch(`${url}/about-inbox`)).text(), /blind inbox/);
});

test('without an app version it is only the inbox', { skip }, async () => {
  const url = await node({ DB: d1(), OPERATOR_TOKEN: 'o' });
  assert.match(await (await fetch(`${url}/`)).text(), /blind inbox/);
  assert.equal((await fetch(`${url}/index.html`)).status, 404);
});

test('two devices sync a space through it, and it holds nothing readable', { skip }, async () => {
  const env = { DB: d1(), OPERATOR_TOKEN: 'o' }, url = await node(env);
  const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra }); opened.push(s); return s; };
  const first = await open(); await first.setRelayKey(`relay:${url}`, await cloudOwnerKey('o'));   // as the page does when the cloud is connected
  first.append('ws+', { id: 'w1', name: 'Home' }); first.append('tb+', { id: 't1', ws: 'w1', name: 'SECRET-TABLE' });
  const link = await first.share({ routes: [`relay:${url}`] }); await first.settle();
  const second = await open({ join: link });
  assert.ok(second.view().some((e) => e.body.name === 'SECRET-TABLE'));
  second.append('tb+', { id: 't2', ws: 'w1', name: 'from the second' }); await second.syncOnce(); await first.syncOnce();
  assert.ok(first.view().some((e) => e.body.name === 'from the second'));
  for (const row of env.DB.raw.prepare('SELECT data FROM pieces').all()) assert.ok(!Buffer.from(row.data).includes('SECRET-TABLE'));
});

test('a relay object cannot be overwritten, and a pairing drop is taken once', { skip }, async () => {
  const url = await node({ DB: d1(), OPERATOR_TOKEN: 'o' }), headers = { 'x-relay-pass': 'ab'.repeat(32), 'x-relay-key': 'o' }, put = (p, body) => fetch(url + p, { method: 'PUT', body, headers });
  assert.equal((await put('/o/a/1.seg', 'one')).status, 201); assert.equal((await put('/o/a/1.seg', 'one')).status, 200); assert.equal((await put('/o/a/1.seg', 'two')).status, 409);
  const big = new Uint8Array(3_000_000).fill(7); assert.equal((await put('/o/big', big)).status, 201);
  assert.equal((await (await fetch(`${url}/o/big`, { headers })).arrayBuffer()).byteLength, big.length);
  const P = `/pair/${'c'.repeat(32)}`; await put(P, 'x'); assert.equal(await (await fetch(url + P)).text(), 'x'); assert.equal((await fetch(url + P)).status, 404);
});
