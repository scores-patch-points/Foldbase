// The Google Drive route against a stand-in for Drive's three calls (the real service needs the person's own client id and sign-in).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import { driveCarrier } from '../gdrive.mjs';
import * as R from '../recovery.mjs';
import { vetRoute } from '../route-policy.mjs';
import { server } from '../serve.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
/** one Google account's private Drive folder: its own files and its own folder id */
const standIn = () => { const files = [], folderTag = Math.random().toString(36).slice(2, 8);
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); if (req.headers.authorization !== 'Bearer ok') { res.writeHead(401); return res.end(); }
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
    const json = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.method === 'GET' && u.pathname === '/drive/v3/files/appDataFolder') return json({ id: 'folder-' + folderTag });
    if (req.method === 'GET' && u.pathname === '/drive/v3/files') { assert.equal(u.searchParams.get('spaces'), 'appDataFolder'); return json({ files: files.map((f, i) => ({ id: String(i), name: f.name })) }); }
    const one = /^\/drive\/v3\/files\/(\d+)$/.exec(u.pathname);
    if (req.method === 'GET' && one) { res.writeHead(200); return res.end(files[+one[1]].body); }
    if (req.method === 'POST' && u.pathname === '/upload/drive/v3/files') {
      const all = Buffer.concat(chunks), edge = Buffer.from(`--${/boundary=(.+)$/.exec(req.headers['content-type'])[1]}`);
      const a = all.indexOf('\r\n\r\n') + 4, meta = JSON.parse(all.subarray(a, all.indexOf(edge, a) - 2));
      const b = all.indexOf('\r\n\r\n', all.indexOf(edge, a)) + 4;
      assert.deepEqual(meta.parents, ['appDataFolder']); files.push({ name: meta.name, body: Buffer.from(all.subarray(b, all.lastIndexOf(edge) - 2)) }); return json({ id: String(files.length - 1) });
    }
    res.writeHead(404); res.end();
  });
});
return { files, server }; };
const { files, server: drive } = standIn();
const opened = [];
const extra = [];
after(() => { for (const s of opened) s.close(); for (const x of extra) { x.closeAllConnections(); x.close(); } drive.closeAllConnections(); drive.close(); server.closeAllConnections(); server.close(); });
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));
const ID = '123-abc.apps.googleusercontent.com';

test('a space syncs through Drive alone when its relay is gone, and Drive holds only sealed objects', async () => {
  const api = await listen(drive), relay = await listen(server);
  const adapters = { gdrive: () => driveCarrier(ID, { token: () => 'ok', api, fresh: 0 }) };
  const open = async (o = {}) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, adapters, ...o }); opened.push(s); return s; };
  const F = await open(); F.append('ws+', { id: 'a', name: 'SECRET-NAME one' });
  const link = await F.share({ routes: [`relay:${relay}`] }), G = await open({ join: link });
  await F.addRoute(`gdrive:${ID}`); await G.syncOnce();
  assert.ok(G.routeList().some((r) => r.uri === `gdrive:${ID}`), 'a linked device learns the route before it is needed');
  server.closeAllConnections(); await new Promise((r) => server.close(r));
  F.append('ws+', { id: 'b', name: 'SECRET-NAME two' }); await F.settle(); assert.equal((await F.syncOnce()).error, undefined);
  await G.syncOnce(); assert.ok(G.view().some((e) => e.body && e.body.name === 'SECRET-NAME two'));
  assert.ok(files.length > 0); assert.ok(!Buffer.concat(files.map((f) => f.body)).includes('SECRET-NAME'), 'Drive holds ciphertext only');
});

test('only a real client id can be added from the log, and a signed-out Drive says so', async () => {
  assert.equal(vetRoute(`gdrive:${ID}`).ok, true); assert.equal(vetRoute('gdrive:https://evil.example').ok, false);
  await assert.rejects(driveCarrier(ID, { token: () => null }).list(), /sign in/);
});

test('a Drive route salts every name with its own account, so two accounts holding one space share no name, and the space still syncs through either', async () => {
  const A = standIn(), C = standIn(), apiA = await listen(A.server), apiC = await listen(C.server), by = { a: apiA, c: apiC }; extra.push(A.server, C.server);
  const IDA = '111-aaa.apps.googleusercontent.com', IDC = '222-ccc.apps.googleusercontent.com';
  const adapters = { gdrive: (uri) => { const id = uri.slice(7); return driveCarrier(id, { token: () => 'ok', api: id === IDA ? by.a : by.c, fresh: 0 }); } };
  const open = async (o = {}) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, adapters, ...o }); opened.push(s); return s; };
  const F = await open(); await F.addRoute(`gdrive:${IDA}`); await F.addRoute(`gdrive:${IDC}`);
  for (let i = 0; i < 3; i++) { F.append('ws+', { id: `a${i}`, name: `SECRET-NAME ${i}` }); await F.settle(); assert.equal((await F.syncOnce()).error, undefined); }
  const na = A.files.map((f) => f.name), nc = C.files.map((f) => f.name); assert.ok(na.length >= 4 && nc.length >= 4, `${na.length} and ${nc.length} files`);
  assert.deepEqual(na.filter((n) => nc.includes(n)), [], 'no name is in both accounts');
  for (const n of [...na, ...nc]) assert.ok(!n.includes('.seg') && !n.includes('/0000'), `a readable name: ${n}`);
  const link = await F.share({ routes: [`gdrive:${IDC}`] }), G = await open({ join: link }); await G.syncOnce(); await G.syncOnce();
  for (let i = 0; i < 3; i++) assert.ok(G.view().some((e) => e.body && e.body.name === `SECRET-NAME ${i}`), `entry ${i} came from the second account`);
});

test('a recovery key kept in Drive: a new device signs in, finds it, and the passphrase gives it the space link', async () => {
  const A = standIn(), api = await listen(A.server); extra.push(A.server); const car = () => driveCarrier('111-aaa.apps.googleusercontent.com', { token: () => 'ok', api, fresh: 0 });
  await R.saveEntry(car(), { link: 'eodb:1:the-link', label: 'Grants', role: 'Administrator' }, 'a long passphrase for this');
  assert.ok(A.files.every((f) => f.name.startsWith('recovery-')) && A.files.length === 1);
  assert.ok(!Buffer.concat(A.files.map((f) => f.body)).includes('the-link') && !Buffer.concat(A.files.map((f) => f.body)).includes('Grants'), 'nothing readable');
  assert.equal((await R.find(car())).length, 1, 'signing in shows that a key exists');
  const { entries, locked } = await R.openAll(car(), 'a long passphrase for this'); assert.equal(locked, 0); assert.deepEqual(entries.map((e) => [e.link, e.label, e.role]), [['eodb:1:the-link', 'Grants', 'Administrator']]);
  assert.equal((await R.openAll(car(), 'the wrong passphrase')).entries.length, 0);
});
