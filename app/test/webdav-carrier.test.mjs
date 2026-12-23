// webdav-carrier: a WebDAV folder as a place for sealed pieces, against a small stand-in server on loopback (not a real Nextcloud: CORS and server quirks untested).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { webdavCarrier } from '../webdav-carrier.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const files = new Map(), dirs = new Set(['/']), auth = `Basic ${Buffer.from('me:app-password').toString('base64')}`;
const server = http.createServer((req, res) => {
  const send = (c, b = '') => { res.writeHead(c); res.end(b); }, p = req.url, parent = p.replace(/[^/]+\/?$/, '');
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
    if (req.headers.authorization !== auth) return send(401);
    if (req.method === 'PROPFIND') return dirs.has(p) ? send(207, `<d:multistatus xmlns:d="DAV:">${[p, ...[...files.keys()].filter((k) => k.startsWith(p))].map((k) => `<d:response><d:href>${k}</d:href></d:response>`).join('')}</d:multistatus>`) : send(404);
    if (req.method === 'MKCOL') { if (dirs.has(p)) return send(405); dirs.add(p); return send(201); }
    if (req.method === 'GET') return files.has(p) ? send(200, files.get(p)) : send(404);
    if (req.method === 'PUT') { if (!dirs.has(parent)) return send(409); if (files.has(p) && req.headers['if-none-match'] === '*') return send(412); files.set(p, Buffer.concat(chunks)); return send(201); }
    if (req.method === 'DELETE') return send(files.delete(p) ? 204 : 404);
    send(405);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const folder = `http://127.0.0.1:${server.address().port}/foldbase`, signIn = { user: 'me', password: 'app-password' };
const opened = [];
after(() => { for (const s of opened) s.close(); server.closeAllConnections(); server.close(); });

test('the carrier: makes the folder, lists, reads, never overwrites, deletes; refuses a password in the address or in clear', async () => {
  const c = webdavCarrier(folder, { auth: () => signIn }), name = 'w1/000001-1-aaaa1111.seg', bytes = new Uint8Array([1, 2, 3]);
  assert.deepEqual(await c.list(), []);
  await c.putNew(name, bytes); await c.putNew(name, bytes);
  await assert.rejects(c.putNew(name, new Uint8Array([9])), { status: 409 });
  assert.deepEqual(await c.list(), [name]); assert.deepEqual(await c.get(name), bytes); assert.equal(await c.get('nope'), null);
  await c.del(name); assert.deepEqual(await c.list(), []);
  await assert.rejects(webdavCarrier(folder, { auth: () => null }).list(), /sign-in was refused/);
  assert.throws(() => webdavCarrier('https://me:pw@example.org/x'), /carries no sign-in/);
  assert.throws(() => webdavCarrier('http://example.org/x'), /https/);
});

test('two devices pass changes through the folder alone; only sealed bytes are in it, and the password is in no link', async () => {
  const relay = await startRelay({ port: 0 });
  const open = async (x = {}) => { const s = await openSpace({ name: 'dav', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...x }); opened.push(s); return s; };
  const A = await open(); A.append('ws+', { id: 'start', name: 'start' });
  // the founder signs in and adds the folder; a device that joins after has its address in the link, and gives its own sign-in
  await A.share({ routes: [`relay:${relay.url}`] });
  await A.setDavSignIn(`webdav:${folder}`, signIn); await A.addRoute(`webdav:${folder}`); await A.settle(); await A.syncOnce();
  const link = await A.share(); assert.ok(!link.includes('app-password'));
  const G = await open({ join: link }), sync = async () => { for (let i = 0; i < 4; i++) for (const s of [A, G]) { await s.settle(); await s.syncOnce(); } };
  await G.setDavSignIn(`webdav:${folder}`, signIn); await sync(); await relay.close();
  A.append('ws+', { id: 'a', name: 'PLAINTEXT-FROM-A' }); G.append('ws+', { id: 'g', name: 'PLAINTEXT-FROM-G' }); await sync();
  const has = (s, id) => s.viewAll().some((e) => e.op === 'ws+' && e.body.id === id);
  assert.ok(has(G, 'a') && has(A, 'g'));
  assert.ok(files.size > 0);
  const stored = Buffer.concat([...files.values()]).toString('latin1') + [...files.keys()].join(' ');
  assert.ok(!stored.includes('PLAINTEXT'));
});
