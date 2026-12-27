// Reading from another node without keeping: parts of a file, a video player's byte ranges, and lookups in a database. Each test names what would show
// it wrong: more fetched than what was asked needs, bytes that differ, a copy kept here, or a damaged piece accepted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, sha } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';
import { openDatabase } from '../sqlite-read.mjs';
import { serveRemoteFiles } from '../stream.mjs';
import { sealedCache, memoryStore } from '../cache.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], closers = [];
const open = async (extra = {}) => { const sp = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, syncMs: 3_600_000, pieces: false /* this is about reading one large object by parts */, ...extra }); opened.push(sp); return sp; };
test.after(async () => { for (const sp of opened) sp.close(); for (const c of closers) await c(); });

const bytesOf = (length, seed) => { const out = new Uint8Array(length); for (let i = 0; i < length; i++) out[i] = (i * 31 + (i >> 11) + seed) & 255; return out; };
const rounds = async (...spaces) => { for (let i = 0; i < 3; i++) for (const sp of spaces) await sp.syncOnce(); };
/** A holds `files` and stores them on the relay only; B joins and learns of them */
async function twoNodes(files) {
  const r = await startRelay(); closers.push(() => r.close());
  const A = await open(), link = await A.share({ routes: [`relay:${r.url}`] });
  const place = A.nodes().find((n) => n.kind === 'place').id;
  const added = files.map(({ name, bytes, type }) => {
    const hash = sha(bytes); A.blobs.put(hash, bytes, type);
    const entry = A.append('file+', { ws: 'w1', hash, name, size: bytes.length, type });
    A.append('keep=', { hash, nodes: [place] });
    return { hash, entry };
  });
  const Bee = await open({ join: link });
  await rounds(A, Bee);
  return { r, A, B: Bee, added };
}

test('1. a part of a large file is read without keeping the file, fetching only the pieces that cover it', async () => {
  const bytes = bytesOf(6 * 1024 * 1024, 7);
  const { B: Bee, added: [{ hash }] } = await twoNodes([{ name: 'film.bin', bytes, type: 'application/octet-stream' }]);
  assert.ok(!Bee.blobs.has(hash), 'the second node was not sent the file');
  const got = [], f = await Bee.openRemoteFile(hash, { onFetch: (n, size) => got.push(size) });
  assert.equal(f.size, bytes.length); assert.equal(got.length, 1, 'opening fetched the list of pieces and nothing else');
  assert.deepEqual(await f.read(3_000_000, 3_000_100), bytes.slice(3_000_000, 3_000_100));
  assert.equal(got.length, 2, 'one piece for a small read');
  const edge = 900 * 1024 * 5;   // across the join of two pieces (less the type in front)
  assert.deepEqual(await f.read(edge - 500, edge + 500), bytes.slice(edge - 500, edge + 500));
  assert.ok(got.length <= 4, `no more than two further pieces (${got.length - 2})`);
  assert.deepEqual(await f.read(bytes.length - 10, bytes.length + 99), bytes.slice(-10), 'a read past the end stops at it');
  assert.ok(!Bee.blobs.has(hash), 'and still no copy of the file');
  Bee.blobs.put(hash, bytes, 'application/octet-stream');
  const before = got.length, local = await Bee.openRemoteFile(hash, { onFetch: (n, size) => got.push(size) });
  assert.deepEqual(await local.read(100, 200), bytes.slice(100, 200));
  assert.equal(got.length, before, 'a copy kept here is read first: nothing crosses');
});

test('2. a local address answers byte ranges of a file kept elsewhere, and stops once the file is deleted', async () => {
  const bytes = bytesOf(3 * 1024 * 1024, 11);
  const { A, B: Bee, added: [{ hash, entry }] } = await twoNodes([{ name: 'clip.mp4', bytes, type: 'video/mp4' }]);
  const local = await serveRemoteFiles(Bee); closers.push(() => local.close());
  const part = await fetch(local.url(hash), { headers: { range: 'bytes=2000000-2000999' } });
  assert.equal(part.status, 206); assert.equal(part.headers.get('content-range'), `bytes 2000000-2000999/${bytes.length}`); assert.equal(part.headers.get('content-type'), 'video/mp4');
  assert.deepEqual(new Uint8Array(await part.arrayBuffer()), bytes.slice(2_000_000, 2_001_000));
  const whole = new Uint8Array(await (await fetch(local.url(hash))).arrayBuffer());
  assert.equal(sha(whole), hash, 'read through, it is the same file');
  assert.equal((await fetch(local.url(hash).replace(/[0-9a-f]{32}/, '0'.repeat(32)))).status, 404, 'without the path nobody is answered');   // regex-ok: the secret in an address
  A.append('retract', { of: entry.id }); await rounds(A, Bee);
  assert.equal((await fetch(local.url(hash), { headers: { range: 'bytes=0-9' } })).status, 410);
  await assert.rejects(() => Bee.openRemoteFile(hash), { gap: 'deleted' });
  await assert.rejects(() => Bee.openRemoteFile('0'.repeat(64)), { gap: 'unknown-file' });
});

test('3. lookups in a database on another node give what the file itself gives, fetching a small part of it', async (t) => {
  let sqlite, crm;
  try { sqlite = await import('node:sqlite'); crm = await import('../../tools/crm-data.mjs'); } catch (e) { return t.skip('needs node:sqlite to make the database'); }
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'crm-')), 'crm.sqlite');
  const n = crm.makeCrm(file, { scale: 0.2 });
  const bytes = new Uint8Array(fs.readFileSync(file));
  const truth = new sqlite.DatabaseSync(file, { readOnly: true }); closers.push(() => truth.close());
  const rows = (sql, ...args) => truth.prepare(sql).all(...args).map((r) => ({ ...r }));
  const { B: Bee, added: [{ hash }] } = await twoNodes([{ name: 'crm.sqlite', bytes, type: 'application/vnd.sqlite3' }]);
  let fetched = 0;
  const db = await openDatabase(await Bee.openRemoteFile(hash, { onFetch: (name, size) => { fetched += size; } }));
  assert.deepEqual(db.tables.sort(), ['activities', 'companies', 'customers', 'order_lines', 'orders', 'products', 'reps']);
  const id = Math.floor(n.customers / 2);
  assert.deepEqual(await db.get('customers', id), rows('SELECT * FROM customers WHERE id = ?', id)[0]);
  const orders = await db.find('orders', 'customer_id', id);
  assert.deepEqual(orders, rows('SELECT * FROM orders WHERE customer_id = ? ORDER BY id', id));
  assert.ok(fetched < bytes.length * 0.15, `one customer and their orders took ${fetched} of ${bytes.length} bytes`);
  for (let k = 1; k <= 25; k++) {
    const who = 1 + ((k * 7919) % n.customers);
    assert.deepEqual(await db.find('activities', 'customer_id', who), rows('SELECT * FROM activities WHERE customer_id = ? ORDER BY id', who));
    for (const o of await db.find('orders', 'customer_id', who)) assert.deepEqual(await db.find('order_lines', 'order_id', o.id), rows('SELECT * FROM order_lines WHERE order_id = ? ORDER BY id', o.id));
  }
  assert.equal(await db.get('customers', n.customers + 5), null);
  assert.deepEqual(await db.find('orders', 'customer_id', -1), []);
  await assert.rejects(() => db.find('customers', 'city', 'Leeds'), /no index serves/);   // regex-ok: an error message of this program
  assert.ok(!Bee.blobs.has(hash), 'no copy of the database was kept');
});

test('4. a damaged, swapped or missing piece is refused, not read', async () => {
  const held = new Map();
  const raw = { get: async (n) => held.get(n) || null, putNew: async (n, b) => { held.set(n, b); }, list: async () => [...held.keys()] };
  const key = await N.importKey(N.newSpaceKey()), name = `blob/${'a'.repeat(64)}`, pieceName = async (size, i) => `blob/${String(i).padStart(64, '0')}`;
  const bytes = bytesOf(3 * 900 * 1024, 5);
  await N.putFile(raw, key, name, bytes, { pieceName });
  const [first, second, third] = [0, 1, 2].map((i) => `blob/${String(i).padStart(64, '0')}`), was = new Map(held);
  const readAt = async (at) => (await N.openFile(raw, key, name)).read(at, at + 10);
  const flipped = held.get(first).slice(); flipped[100] ^= 1; held.set(first, flipped);
  await assert.rejects(() => readAt(0), { broken: true });
  held.set(first, was.get(second)); await assert.rejects(() => readAt(0), { broken: true });   // a piece moved to another's name
  held.set(first, was.get(first)); held.delete(third); await assert.rejects(() => readAt(2 * 900 * 1024), { broken: true });
  assert.deepEqual(await readAt(0), bytes.slice(0, 10), 'the pieces that are whole still read');
});

test('5. a node takes no file just because it can: only what it asks for, or all if it says it holds everything', async () => {
  const r = await startRelay(); closers.push(() => r.close());
  const A = await open(), link = await A.share({ routes: [`relay:${r.url}`] });
  const bytes = bytesOf(100_000, 3), hash = sha(bytes);
  A.blobs.put(hash, bytes, 'application/octet-stream'); A.append('file+', { ws: 'w1', hash, name: 'a.bin', size: bytes.length, type: 'application/octet-stream' });
  const asked = await open({ join: link }), everything = await open({ join: link, holdEverything: true });
  await rounds(A, asked, everything);
  assert.ok(!asked.blobs.has(hash), 'named in the log, not downloaded'); assert.ok(everything.blobs.has(hash));
  assert.equal(await asked.fetchFile(hash), true, 'asked for, it comes'); assert.equal(sha(asked.blobs.get(hash).bytes), hash);
});

test('6. what is fetched is kept sealed, read again without the other node, and purged when the file is deleted for good', async () => {
  const text = new TextEncoder().encode('Zebulon Quillfeather, annual salary 912345. '.repeat(60_000));
  const store = memoryStore(), cache = sealedCache({ store });
  const r = await startRelay(); closers.push(() => r.close());
  const A = await open(), link = await A.share({ routes: [`relay:${r.url}`] }), hash = sha(text);
  A.blobs.put(hash, text, 'text/plain'); const entry = A.append('file+', { ws: 'w1', hash, name: 'pay.txt', size: text.length, type: 'text/plain' });
  const Bee = await open({ join: link, cache }); await rounds(A, Bee);
  assert.deepEqual(await (await Bee.openRemoteFile(hash)).read(1000, 1100), text.slice(1000, 1100));
  const first = cache.report();
  assert.ok(first.objects >= 2 && first.fetched > 0);
  assert.ok([...store.held.values()].every((v) => !Buffer.from(v).includes('Zebulon')), 'what is kept cannot be read without the key');
  assert.deepEqual(await (await Bee.openRemoteFile(hash)).read(1000, 1100), text.slice(1000, 1100));
  assert.equal(cache.report().fetched, first.fetched, 'the second read crossed nothing');
  A.append('tomb+', { of: entry.id }); await rounds(A, Bee); await Bee.sweepTombstones();
  assert.equal(cache.report().objects, 0); assert.equal(store.held.size, 0, 'deleted for good: nothing of it is kept');
  await assert.rejects(() => Bee.openRemoteFile(hash), { gap: 'deleted' });
});

test('7. when there is no room the faintest go first, a pinned file stays, and one pass over a big file does not push out what is read often', async () => {
  const far = new Map(), inner = { get: async (n) => far.get(n) || null, list: async () => [], putNew: async () => {} };
  for (let i = 0; i < 60; i++) far.set(`n${i}`, new Uint8Array(1000));
  const store = memoryStore(), cache = sealedCache({ store, budget: 10_000 });
  const often = cache.carrier(inner, 'database'), once = cache.carrier(inner, 'film'), pin = cache.carrier(inner, 'passport');
  cache.pin('passport'); await pin.get('n59');
  for (let round = 0; round < 20; round++) for (let i = 0; i < 5; i++) await often.get(`n${i}`);
  for (let i = 10; i < 40; i++) await once.get(`n${i}`);
  assert.ok(cache.report().bytes <= 10_000);
  assert.ok(store.held.has('n59'), 'pinned');
  assert.deepEqual([0, 1, 2, 3, 4].filter((i) => !store.held.has(`n${i}`)), [], 'what is read often is still here after one pass over 30 other pieces');
});

test('8. several sources are read as one: a damaged or silent one does not stop a read, and a backup is asked only for what nothing else has', async () => {
  const held = new Map(), key = await N.importKey(N.newSpaceKey()), name = `blob/${'a'.repeat(64)}`;
  const bytes = bytesOf(4 * 256 * 1024, 9);
  await N.putFile({ putNew: async (n, b) => { held.set(n, b); } }, key, name, bytes, { pieceName: async (s, i) => `blob/${String(i).padStart(64, '0')}`, pieceMax: 256 * 1024 });
  const asked = { damaged: 0, silent: 0, good: 0, drive: 0 };
  const source = (who, get) => ({ key: who, backup: who === 'drive', raw: { get: async (n) => { asked[who]++; return get(n); } } });
  const flipped = (n) => { const b = held.get(n).slice(); if (n !== name) b[40] ^= 1; return b; };
  const all = N.manyCarrier([source('damaged', flipped), source('silent', () => new Promise(() => {})), source('good', (n) => held.get(n)), source('drive', (n) => held.get(n))]);
  const f = await N.openFile(all, key, name);
  assert.deepEqual(await f.read(0, bytes.length), bytes, 'read exactly, whoever answered');
  assert.equal(asked.drive, 0, 'the backup was not needed');
  const only = N.manyCarrier([source('good', () => null), source('drive', (n) => held.get(n))]);
  assert.deepEqual(await (await N.openFile(only, key, name)).read(5, 25), bytes.slice(5, 25));
  assert.ok(asked.drive > 0, 'and is asked when nothing else has it');
  const none = N.manyCarrier([source('good', () => null)]);
  assert.equal(await N.openFile(none, key, name), null);
  const quiet = N.manyCarrier([source('silent', () => new Promise(() => {})), source('good', () => null), source('drive', (n) => held.get(n))], { giveUpMs: 200 });
  assert.deepEqual(await (await N.openFile(quiet, key, name)).read(0, 20), bytes.slice(0, 20), 'a source that never answers is given up on, and the backup asked');
});

test('9. a voice note, which records no size, is read from where it is too', async () => {
  const r = await startRelay(); closers.push(() => r.close());
  const A = await open(), link = await A.share({ routes: [`relay:${r.url}`] }), bytes = bytesOf(200_000, 13), hash = sha(bytes);
  A.blobs.put(hash, bytes, 'audio/webm'); A.append('voice+', { doc: 'd1', hash, secs: 12, mime: 'audio/webm' });
  const Bee = await open({ join: link }); await rounds(A, Bee);
  assert.ok(!Bee.blobs.has(hash), 'not downloaded');
  const f = await Bee.openRemoteFile(hash);
  assert.equal(f.size, bytes.length); assert.equal(f.type, 'audio/webm');
  assert.deepEqual(await f.read(0, f.size), bytes);
});

test('10. words under their own key: not in the log, fetched when opened, and unreadable everywhere once deleted for good, with nothing rewritten', async () => {
  const r = await startRelay(); closers.push(() => r.close());
  const A = await open(), link = await A.share({ routes: [`relay:${r.url}`] });
  const words = 'The settlement offer is forty thousand dollars and expires Friday.', bytes = new TextEncoder().encode(words);
  const part = await A.putSealed(bytes), entry = A.append('mail+', { id: 'm1', subj: 'Offer', part });
  const Bee = await open({ join: link }); await rounds(A, Bee);
  assert.ok(!JSON.stringify(Bee.view()).includes('settlement'), 'the log holds none of the words');
  assert.ok(!Bee.blobs.has(part.h), 'and the second device was not sent them');
  const keys = () => [...r.store.keys()].filter((n) => n.startsWith('key/'));
  assert.equal(keys().length, 1);
  assert.ok([...r.store.values()].every((v) => !Buffer.from(v).includes('settlement')), 'the relay cannot read them');
  assert.equal(new TextDecoder().decode(await Bee.readSealed(part)), words, 'opened, they come');
  const before = r.store.size;
  A.append('tomb+', { of: entry.id, kind: 'message' }); await rounds(A, Bee);
  assert.equal(keys().length, 0, 'the key is removed from the relay');
  assert.ok(r.store.size >= before - 1, 'and nothing else: the log and the sealed bytes stay as they were put');
  for (const sp of [A, Bee]) { await sp.sweepTombstones(); await assert.rejects(() => sp.readSealed(part), { gap: 'deleted' }); }
  const Sea = await open({ join: link }); await rounds(A, Sea);
  await assert.rejects(() => Sea.readSealed(part), { gap: 'deleted' }, 'a device that joins later cannot read them');
});

test('11. a route that cannot remove a key is never given one', async () => {
  const held = new Map();
  const store = { list: async () => [...held.keys()], get: async (n) => held.get(n) || null, putNew: async (n, b) => { if (held.has(n)) throw Object.assign(new Error('exists'), { status: 409 }); held.set(n, b); } };
  const A = await open({ adapters: { keep: () => store } }); await A.share({ routes: ['keep:backup'] });
  const part = await A.putSealed(new TextEncoder().encode('only here')); A.append('mail+', { id: 'm2', part });
  for (let i = 0; i < 3; i++) await A.syncOnce();
  assert.ok([...held.keys()].some((n) => n.startsWith('blob/')), 'the sealed bytes are backed up');
  assert.ok(![...held.keys()].some((n) => n.startsWith('key/')), 'the key is not');
});

test('12. the reading history and what is kept come back after a restart, and what was read often still stays', async () => {
  const far = new Map(Array.from({ length: 30 }, (_, i) => [`n${i}`, new Uint8Array(1000)])), inner = { get: async (n) => far.get(n) || null };
  const store = memoryStore(), first = sealedCache({ store, budget: 5000 });
  let saved = 0; first.onChange(() => { saved++; });
  for (let round = 0; round < 10; round++) for (const n of ['n0', 'n1']) await first.carrier(inner, 'db').get(n);
  const again = sealedCache({ store, budget: 5000 }); again.restore(JSON.parse(JSON.stringify(first.snapshot())));
  assert.ok(saved > 0); assert.equal(again.report().objects, 2);
  for (let i = 5; i < 20; i++) await again.carrier(inner, 'film').get(`n${i}`);
  assert.ok(store.held.has('n0') && store.held.has('n1'), 'read often before the restart, still here');
  assert.ok(again.report().bytes <= 5000);
});
