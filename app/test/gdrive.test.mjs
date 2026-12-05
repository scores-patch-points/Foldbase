// The Google Drive route against a stand-in for Drive's three calls (the real service needs the person's own client id and sign-in).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import { driveCarrier } from '../gdrive.mjs';
import { vetRoute } from '../route-policy.mjs';
import { server } from '../serve.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const files = [];
const drive = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); if (req.headers.authorization !== 'Bearer ok') { res.writeHead(401); return res.end(); }
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
    const json = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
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
const opened = [];
after(() => { for (const s of opened) s.close(); drive.closeAllConnections(); drive.close(); server.closeAllConnections(); server.close(); });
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
