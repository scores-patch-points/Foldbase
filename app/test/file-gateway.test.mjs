// The space's files as real files: mounted in Finder, opened by Adobe, streamed by range.
// What is attacked: a byte that differs, a range that over-fetches, a tombstoned file that still opens,
// a stranger's secret that still lists. What is checked: real bytes over HTTP ranges, and revocation that sticks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, sha } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { serveFiles, listFiles } from '../file-gateway.mjs';
import { importsOf } from '../../extension/package.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], closers = [];
const open = async (extra = {}) => { const sp = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(sp); return sp; };
test.after(async () => { for (const sp of opened) sp.close(); for (const c of closers) await c(); });

const bytesOf = (length, seed) => { const out = new Uint8Array(length); for (let i = 0; i < length; i++) out[i] = (i * 31 + (i >> 11) + seed) & 255; return out; };
const rounds = async (...spaces) => { for (let i = 0; i < 3; i++) for (const sp of spaces) await sp.syncOnce(); };

async function twoNodes(files) {
  const r = await startRelay(); closers.push(() => r.close());
  const A = await open(), link = await A.share({ routes: [`relay:${r.url}`] });
  const place = A.nodes().find((n) => n.kind === 'place').id;
  const added = files.map(({ name, bytes, type }) => {
    const hash = sha(bytes); A.blobs.put(hash, bytes, type);
    const entry = A.append('file+', { ws: 'w1', hash, name, size: bytes.length, type });
    A.append('keep=', { hash, nodes: [place] });
    return { hash, entry, name, bytes };
  });
  const Bee = await open({ join: link });
  await rounds(A, Bee);
  return { r, A, B: Bee, added };
}

const get = async (url, headers = {}) => {
  const res = await fetch(url, { headers });
  return { status: res.status, headers: res.headers, bytes: new Uint8Array(await res.arrayBuffer()) };
};

test('the listing names the space files, and a full read is byte-identical', async () => {
  const bytes = bytesOf(2_000_000, 3);
  const { B: Bee } = await twoNodes([{ name: 'wedding.mp4', bytes, type: 'video/mp4' }]);
  assert.ok(!Bee.blobs.has(sha(bytes)), 'the second node holds no copy');
  const gw = await serveFiles(Bee); closers.push(gw.close);
  assert.equal(listFiles(Bee).length, 1);
  assert.equal(listFiles(Bee)[0].name, 'wedding.mp4');
  const full = await get(gw.file('wedding.mp4'));
  assert.equal(full.status, 200);
  assert.deepEqual(full.bytes, bytes);
  assert.ok(!Bee.blobs.has(sha(bytes)), 'reading kept no copy either');
});

test('ranges stream: a 100-byte read of a 6MB file fetches pieces, not the file', async () => {
  const bytes = bytesOf(6 * 1024 * 1024, 9);
  const { B: Bee } = await twoNodes([{ name: 'film.mp4', bytes, type: 'video/mp4' }]);
  const sizes = [];
  const gw = await serveFiles(Bee, { onFetch: (n, size) => sizes.push(size) }); closers.push(gw.close);
  const one = await get(gw.file('film.mp4'), { range: 'bytes=3000000-3000099' });
  assert.equal(one.status, 206);
  assert.equal(one.headers.get('content-range'), 'bytes 3000000-3000099/' + bytes.length);
  assert.deepEqual(one.bytes, bytes.slice(3000000, 3000100));
  const fetched = sizes.reduce((a, b) => a + b, 0);
  assert.ok(fetched < bytes.length / 4, 'a sliver read fetched a sliver (' + fetched + ' of ' + bytes.length + ')');
  const tail = await get(gw.file('film.mp4'), { range: 'bytes=-10' });
  assert.equal(tail.status, 206);
  assert.deepEqual(tail.bytes, bytes.slice(-10));
  const past = await get(gw.file('film.mp4'), { range: 'bytes=99999999-999999999' });
  assert.equal(past.status, 416);
  const head = await get(gw.file('wedding.mp4').replace('wedding.mp4', 'film.mp4'), {});
  assert.equal(head.status, 200);
});

test('PROPFIND answers like a volume: Finder can mount this, Adobe can open from it', async () => {
  const bytes = bytesOf(1000, 1);
  const { B: Bee } = await twoNodes([{ name: 'clip.mp4', bytes, type: 'video/mp4' }]);
  const gw = await serveFiles(Bee); closers.push(gw.close);
  const opt = await fetch(gw.base + '/', { method: 'OPTIONS' });
  assert.equal(opt.status, 200);
  assert.ok((opt.headers.get('dav') || '').includes('1'));
  const pf = await fetch(gw.base + '/', { method: 'PROPFIND', headers: { depth: '1' } });
  assert.equal(pf.status, 207);
  const body = await pf.text();
  assert.ok(body.includes('clip.mp4'), 'the file is listed');
  assert.ok(body.includes('1000'), 'with its size');
  assert.ok(body.includes('video/mp4'), 'with its type');
  const one = await fetch(gw.base + '/' + encodeURIComponent('clip.mp4'), { method: 'PROPFIND', headers: { depth: '0' } });
  assert.equal(one.status, 207);
});

test('a stranger secret sees nothing', async () => {
  const bytes = bytesOf(1000, 2);
  const { B: Bee } = await twoNodes([{ name: 'private.mp4', bytes, type: 'video/mp4' }]);
  const gw = await serveFiles(Bee); closers.push(gw.close);
  const bad = await get(gw.base.slice(0, gw.base.lastIndexOf('/') + 1) + 'wrongsecret/private.mp4');
  assert.equal(bad.status, 404);
});

test('revocation sticks: a tombstoned file vanishes from the listing and refuses to open', async () => {
  const bytes = bytesOf(50000, 5);
  const { A, B: Bee, added: [{ hash }] } = await twoNodes([{ name: 'cut.mp4', bytes, type: 'video/mp4' }]);
  const gw = await serveFiles(Bee); closers.push(gw.close);
  assert.equal((await get(gw.file('cut.mp4'))).status, 200, 'readable before');
  const entry = A.viewAll().find((e) => e.op === 'file+' && e.body.hash === hash);
  A.append('retract', { of: entry.id });
  await rounds(A, Bee);
  assert.equal(listFiles(Bee).length, 0, 'gone from the listing');
  const gone = await get(gw.file('cut.mp4'));
  assert.ok(gone.status === 404 || gone.status === 410, 'and refuses to open (got ' + gone.status + ')');
});


// fetch strips the forbidden `If` header, so token-bearing writes go over raw HTTP like Finder and Adobe send them
import http from 'node:http';
const rawPut = (gw, name, bytes, token) => new Promise((resolve, reject) => {
  const u = new URL(gw.file(name));
  const req = http.request({ host: '127.0.0.1', port: u.port, path: u.pathname, method: 'PUT', headers: { 'content-type': 'video/mp4', 'content-length': bytes.length, ...(token ? { If: '(' + token + ')' } : {}) } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
  req.on('error', reject);
  req.end(Buffer.from(bytes));
});

const put = async (gw, name, bytes, headers = {}) => {
  const res = await fetch(gw.file(name), { method: 'PUT', headers: { 'content-type': 'video/mp4', ...headers }, body: bytes });
  return { status: res.status, text: await res.text() };
};

test('PUT saves back: bytes in, listing shows it, ranges read it, a second PUT is a new version', async () => {
  const { A } = await twoNodes([]);
  const gw = await serveFiles(A); closers.push(gw.close);
  const bytes = bytesOf(300000, 11);
  const w1 = await put(gw, 'edit.mp4', bytes);
  assert.equal(w1.status, 201, w1.text);
  const full = await get(gw.file('edit.mp4'));
  assert.equal(full.status, 200);
  assert.deepEqual(full.bytes, bytes);
  assert.ok(listFiles(A).some((f) => f.name === 'edit.mp4' && f.size === bytes.length));
  const part = await get(gw.file('edit.mp4'), { range: 'bytes=1000-1099' });
  assert.equal(part.status, 206);
  assert.deepEqual(part.bytes, bytes.slice(1000, 1100));
  const bytes2 = bytesOf(100, 12);
  const w2 = await put(gw, 'edit.mp4', bytes2);
  assert.equal(w2.status, 204, 'the same name again is a new version, not a new file');
  assert.deepEqual((await get(gw.file('edit.mp4'))).bytes, bytes2);
  assert.equal(listFiles(A).filter((f) => f.name === 'edit.mp4').length, 1, 'the listing shows one name');
});

test('a save on one device syncs sealed to another, which serves it without ever holding it plain', async () => {
  const { A, B: Bee, r } = await twoNodes([]);
  const gwA = await serveFiles(A); closers.push(gwA.close);
  const bytes = bytesOf(500000, 13);
  assert.equal((await put(gwA, 'shared.mp4', bytes)).status, 201);
  await rounds(A, Bee);
  const gwB = await serveFiles(Bee); closers.push(gwB.close);
  const back = await get(gwB.file('shared.mp4'));
  assert.equal(back.status, 200);
  assert.deepEqual(back.bytes, bytes);
});

test('hidden names stay out of the log: Finder .DS_Store traffic is refused', async () => {
  const { B: Bee } = await twoNodes([]);
  const gw = await serveFiles(Bee); closers.push(gw.close);
  assert.equal((await put(gw, '.DS_Store', new Uint8Array([1, 2, 3]))).status, 403);
  assert.equal((await put(gw, 'reel/.hidden', new Uint8Array([1]))).status, 403);
  assert.equal(listFiles(Bee).length, 0);
});

test('a guest link is read-only: reads work, writes do not', async () => {
  const { B: Bee } = await twoNodes([{ name: 'open.mp4', bytes: bytesOf(100, 1), type: 'video/mp4' }]);
  const gw = await serveFiles(Bee); closers.push(gw.close);
  assert.equal((await get(gw.file('open.mp4'))).status, 200, 'a guest still reads');
  assert.equal((await put(gw, 'sneak.mp4', new Uint8Array([9]))).status, 403);
  const gone = await fetch(gw.file('open.mp4'), { method: 'DELETE' });
  assert.equal(gone.status, 403);
});

test('DELETE tombstones: the name vanishes and stays vanished', async () => {
  const bytes = bytesOf(10000, 21);
  const { A } = await twoNodes([{ name: 'gone.mp4', bytes, type: 'video/mp4' }]);
  const gw = await serveFiles(A); closers.push(gw.close);
  assert.equal((await get(gw.file('gone.mp4'))).status, 200);
  const del = await fetch(gw.file('gone.mp4'), { method: 'DELETE' });
  assert.equal(del.status, 204);
  assert.equal(listFiles(A).length, 0);
  const again = await get(gw.file('gone.mp4'));
  assert.ok(again.status === 404 || again.status === 410);
});

test('locks hold: no token no write, token writes, unlock releases', async () => {
  const { A } = await twoNodes([]);
  const gw = await serveFiles(A); closers.push(gw.close);
  const lock = await fetch(gw.file('locked.mp4'), { method: 'LOCK', headers: { depth: '0', timeout: 'Second-600' } });
  assert.equal(lock.status, 200);
  const token = lock.headers.get('lock-token');
  assert.ok(token && token.includes('opaquelocktoken'));
  assert.equal((await put(gw, 'locked.mp4', new Uint8Array([1]))).status, 423, 'locked without the token');
  assert.equal(await rawPut(gw, 'locked.mp4', new Uint8Array([1, 2]), token), 201, 'the token opens it');
  const pf = await fetch(gw.file('locked.mp4'), { method: 'PROPFIND', headers: { depth: '0' } });
  assert.ok((await pf.text()).includes('opaquelocktoken'), 'the lock is discoverable');
  const un = await fetch(gw.file('locked.mp4'), { method: 'UNLOCK', headers: { 'lock-token': token } });
  assert.equal(un.status, 204);
  assert.equal((await put(gw, 'locked.mp4', new Uint8Array([3]))).status, 204, 'unlocked again');
});

test('MOVE renames: the bytes travel, the old name is gone', async () => {
  const bytes = bytesOf(20000, 31);
  const { A } = await twoNodes([{ name: 'a.mp4', bytes, type: 'video/mp4' }]);
  const gw = await serveFiles(A); closers.push(gw.close);
  const mv = await fetch(gw.file('a.mp4'), { method: 'MOVE', headers: { destination: gw.file('b.mp4'), overwrite: 'F' } });
  assert.equal(mv.status, 201);
  assert.equal((await get(gw.file('a.mp4'))).status, 404);
  assert.deepEqual((await get(gw.file('b.mp4'))).bytes, bytes);
  const clash = await fetch(gw.file('b.mp4'), { method: 'MOVE', headers: { destination: gw.file('c.mp4'), overwrite: 'F' } });
  assert.equal(clash.status, 201);
  const noOverwrite = await fetch(gw.file('b.mp4'), { method: 'PUT', headers: { 'content-type': 'video/mp4' }, body: new Uint8Array([1]) });
  const kept = await fetch(gw.file('c.mp4'), { method: 'MOVE', headers: { destination: gw.file('b.mp4'), overwrite: 'F' } });
  assert.equal(kept.status, 412, 'Overwrite:F onto an existing name is refused');
});

test('folders work: make one, put into it, browse it, empty it, remove it', async () => {
  const { A } = await twoNodes([]);
  const gw = await serveFiles(A); closers.push(gw.close);
  assert.equal((await fetch(gw.file('reel'), { method: 'MKCOL' })).status, 201);
  assert.equal((await put(gw, 'reel/one.mp4', new Uint8Array([7, 8]))).status, 201);
  const pf = await fetch(gw.base + '/reel', { method: 'PROPFIND', headers: { depth: '1' } });
  const body = await pf.text();
  assert.equal(pf.status, 207);
  assert.ok(body.includes('one.mp4'));
  assert.equal((await get(gw.file('reel/one.mp4'))).bytes.length, 2);
  assert.equal((await fetch(gw.file('reel'), { method: 'DELETE' })).status, 409, 'a folder with a file in it does not go');
  assert.equal((await fetch(gw.file('reel/one.mp4'), { method: 'DELETE' })).status, 204);
  assert.equal((await fetch(gw.file('reel'), { method: 'DELETE' })).status, 204, 'empty now, it goes');
});

test('another device serves what it never held, with the source offline: relay pieces only', async () => {
  const bytes = bytesOf(1_000_000, 77);
  const { A, B: Bee, added: [{ hash }] } = await twoNodes([{ name: 'remote.mp4', bytes, type: 'video/mp4' }]);
  assert.ok(!Bee.blobs.has(hash), 'B starts with no copy');
  await A.close();
  opened.splice(opened.indexOf(A), 1);
  const gw = await serveFiles(Bee); closers.push(gw.close);
  const full = await get(gw.file('remote.mp4'));
  assert.equal(full.status, 200);
  assert.deepEqual(full.bytes, bytes, 'every byte, with the source device dead');
  const part = await get(gw.file('remote.mp4'), { range: 'bytes=500000-500099' });
  assert.equal(part.status, 206);
  assert.deepEqual(part.bytes, bytes.slice(500000, 500100));
  assert.ok(!Bee.blobs.has(hash), 'and serving kept no copy on B either');
});

test('wired in: the space names its own files, and the Node edge serves them', async () => {
  const A = await open();
  const bytes = bytesOf(1000, 41);
  const hash = sha(bytes); A.blobs.put(hash, bytes, 'video/mp4');
  A.append('file+', { ws: 'w1', hash, name: 'wired.mp4', size: bytes.length, type: 'video/mp4' });
  assert.equal(A.files().length, 1);
  assert.equal(A.files()[0].name, 'wired.mp4');
  const gw = await serveFiles(A); closers.push(gw.close);   // the engine no longer has a serveFiles door: the server is Node-only (see the last test)
  assert.ok(gw.webdav.startsWith('http://127.0.0.1:'), 'a mountable URL');
  const back = await get(gw.file('wired.mp4'));
  assert.equal(back.status, 200);
  assert.deepEqual(back.bytes, bytes);
});

// engine.mjs runs in a browser too (the page, and the extension package, which refuses any module a browser cannot load). The WebDAV server is
// Node-only, so it is reached from the Node edge (connect/cli.mjs), never from the engine's import graph: 79e4c5f had the engine import it, and
// with it a lazy import('node:http') that left the extension package unbuildable. What would show it wrong: any node: module reached from engine.mjs.
test('the engine reaches no Node-only module, and the gateway is the Node edge\'s to start', () => {
  const app = path.join(here, '..'), seen = new Set(), todo = ['engine.mjs'], node = [];
  while (todo.length) {
    const f = todo.pop(); if (seen.has(f)) continue; seen.add(f);
    for (const spec of importsOf(fs.readFileSync(path.join(app, f), 'utf8'))) {
      if (!spec.startsWith('.')) { node.push(`${f} -> ${spec}`); continue; }
      todo.push(path.posix.join(path.posix.dirname(f), spec));
    }
  }
  assert.deepEqual(node, [], 'what the engine reaches loads in a browser');
  assert.ok(!seen.has('file-gateway.mjs'), 'the engine does not import the WebDAV server');
  assert.ok(fs.readFileSync(path.join(app, 'connect', 'cli.mjs'), 'utf8').includes("from '../file-gateway.mjs'"), 'the command line starts it');
});
