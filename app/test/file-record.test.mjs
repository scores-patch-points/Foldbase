// A file's content key lives in a record of its own at each place (keys/seg-figure/file-record.mjs): removing the record shreds that one file there, and nothing else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin, sha } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';
import * as V from '../veil.mjs';
import { BUCKETS } from '../commons-cover.mjs';
import { readEras } from '../keys/rec-pattern/eras.mjs';
import { fileRecords, recordName } from '../keys/seg-figure/file-record.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });
const DAY = 86400e3;
const random = (n) => { const out = new Uint8Array(n); for (let at = 0; at < n; at += 65536) globalThis.crypto.getRandomValues(out.subarray(at, Math.min(n, at + 65536))); return out; };
const same = (a, b) => !!a && a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
function place() {
  const store = new Map();
  return { store,
    list: async () => [...store.keys()], get: async (n) => store.get(n) || null,
    async putNew(n, b) { if (store.has(n)) throw Object.assign(new Error('taken'), { status: 409 }); store.set(n, Uint8Array.from(b)); },
    async del(n) { store.delete(n); },
  };
}
function world(extra = {}) {
  const shelf = place(), t = { now: Date.parse('2026-01-01T00:00:00Z') };
  const open = async (more = {}) => { const sp = await openSpace({ name: 'records', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, adapters: { gdrive: () => shelf }, eras: { everyMs: 7 * DAY, now: () => t.now }, ...extra, ...more }); opened.push(sp); return sp; };
  return { shelf, t, open };
}
const rounds = async (n, ...spaces) => { for (let i = 0; i < n; i++) for (const s of spaces) { await s.settle(); await s.syncOnce(); } };
const add = (sp, name, bytes) => { const hash = sha(bytes); sp.blobs.put(hash, bytes, 'application/octet-stream'); return { hash, e: sp.append('file+', { ws: 'w1', hash, name, size: bytes.length, type: 'application/octet-stream', at: 'now' }) }; };
/** the file as someone reads it who has everything the place holds and the space key (and whatever eras they are given), and nothing kept from before */
async function readAsNewcomer(shelf, keyHex, sp, hash, eras = []) {
  const raw = N.sealedBlobNames(Object.assign(Object.create(shelf), { routeUri: 'gdrive:one' }), N.nameSealer(keyHex));
  const records = fileRecords({ eras: () => eras, fileKeyHex: N.deriveFileKeyHex, importKey: N.importKey, sealed: (r, key) => V.veil(N.sealedCarrier(r, key, { aad: 'eodb-file-record/1' }), { overhead: V.SEALED_OVERHEAD, pad: false }), local: { get: async () => null, put: async () => {}, drop: async () => {} } });
  const fk = await records.forReading(raw, keyHex, hash);
  let got = null; try { got = await N.getFile(raw, fk.key, await sp.blobName(hash), fk.ring); } catch (e) { if (!e.broken) throw e; }
  return got && got.subarray(1 + got[0]);
}
const namesAt = (shelf, kind) => [...shelf.store.keys()].filter((n) => n.startsWith(`${kind}/`)).sort();

test('a file is sealed under a key of its own: the key derived from the space key does not open it, and the record does', async () => {
  const { shelf, open } = world(), A = await open();
  const key = parseJoin(await A.share({ routes: ['gdrive:one'] })).key, bytes = random(6000), { hash } = add(A, 'a.bin', bytes);
  await rounds(2, A);
  assert.equal(namesAt(shelf, 'key').length, 1, 'one record');
  const raw = N.sealedBlobNames(Object.assign(Object.create(shelf), { routeUri: 'gdrive:one' }), N.nameSealer(key));
  assert.equal(await N.getFile(raw, await N.importKey(await N.deriveFileKeyHex(key, hash)), await A.blobName(hash)), null, 'what a file used to be sealed under opens nothing');
  assert.ok(same(await readAsNewcomer(shelf, key, A, hash), bytes), 'through the record it opens');
});

test('deleting a file for good removes its record and nothing of any other file: its objects are still there and do not open', async () => {
  const { shelf, open } = world({ pieces: false }), A = await open();
  const key = parseJoin(await A.share({ routes: ['gdrive:one'] })).key;
  const small = random(4000), big = random(1_700_000), kept = random(5000);
  const one = add(A, 'small.bin', small), two = add(A, 'big.bin', big), three = add(A, 'kept.bin', kept);
  await rounds(2, A);
  for (const [f, b] of [[one, small], [two, big], [three, kept]]) assert.ok(same(await readAsNewcomer(shelf, key, A, f.hash), b), 'control: all three open');
  assert.equal(namesAt(shelf, 'key').length, 3);
  const blobs = namesAt(shelf, 'blob');
  assert.ok(blobs.length >= 5, `the large one is in pieces (${blobs.length} objects)`);

  const done = await A.shred(two.hash);
  assert.deepEqual(done.records, { removed: 1, kept: [] });
  assert.equal(namesAt(shelf, 'key').length, 2, 'one record fewer');
  assert.deepEqual(namesAt(shelf, 'blob'), blobs, 'not one of the file\'s own objects was removed');
  assert.equal(await readAsNewcomer(shelf, key, A, two.hash), null, 'and with the space key and everything the place holds, it does not open');
  assert.ok(same(await readAsNewcomer(shelf, key, A, one.hash), small) && same(await readAsNewcomer(shelf, key, A, three.hash), kept), 'the other two do');
});

test('"Delete forever" (a tombstone) removes the record too, on the device that hears of it', async () => {
  const { shelf, open } = world(), A = await open();
  const link = await A.share({ routes: ['gdrive:one'] }), f = add(A, 'a.bin', random(3000));
  await rounds(2, A);
  assert.equal(namesAt(shelf, 'key').length, 1);
  const G = await open({ join: link });
  await rounds(2, G, A);
  A.append('retract', { of: f.e.id }); A.append('tomb+', { of: f.e.id, kind: 'file' }); await A.settle();
  shelf.del = async () => { throw new TypeError('fetch failed'); };   // the device that deletes it cannot reach the place
  await rounds(1, A);
  assert.equal(namesAt(shelf, 'key').length, 1);
  A.close(); shelf.del = async (n) => { shelf.store.delete(n); };
  await rounds(3, G);
  assert.equal(namesAt(shelf, 'key').length, 0);
  assert.deepEqual(namesAt(shelf, 'blob'), [], 'and the file with it');
  assert.equal(await readAsNewcomer(shelf, parseJoin(link).key, A, f.hash), null);
});

test('another device reads the file through the record', async () => {
  const { open } = world(), A = await open();
  const link = await A.share({ routes: ['gdrive:one'] }), bytes = random(9000), { hash } = add(A, 'a.bin', bytes);
  await rounds(2, A);
  const G = await open({ join: link, holdEverything: true });
  await rounds(3, G);
  assert.ok(G.blobs.has(hash) && same(G.blobs.get(hash).bytes, bytes));
});

test('a link to the file carries the file\'s own key, and opens it from a relay, which has removed the record once the file is deleted', async () => {
  const r = await startRelay({ port: 0 }); relays.push(r);
  const A = await openSpace({ name: 'records', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000 }); opened.push(A);
  const key = parseJoin(await A.share({ routes: [`relay:${r.url}`] })).key, bytes = random(7000), { hash } = add(A, 'a.bin', bytes);
  const link = await A.shareFile(hash);
  assert.notEqual(N.parseFileShare(link).key, await N.deriveFileKeyHex(key, hash));
  assert.ok(same((await N.fetchSharedFile(link)).bytes, bytes));
  const rec = N.placeNames(N.nameSealer(key).placeKey(N.routeSalt(r.url))).wire(recordName(key, hash));
  assert.ok(r.store.has(rec), 'the record is at the relay');
  const done = await A.shred(hash);
  assert.deepEqual(done.records, { removed: 1, kept: [] });
  assert.ok(!r.store.has(rec), 'and after the deletion it is not');
});

test('a file from before records, sealed under the key derived from the space key, still opens', async () => {
  const { shelf, open } = world(), A = await open();
  const link = await A.share({ routes: ['gdrive:one'] }), key = parseJoin(link).key, bytes = random(2500), hash = sha(bytes);
  const payload = new Uint8Array(1 + bytes.length); payload.set(bytes, 1);
  const raw = N.sealedBlobNames(Object.assign(Object.create(shelf), { routeUri: 'gdrive:one' }), N.nameSealer(key));
  await N.putFile(raw, await N.importKey(await N.deriveFileKeyHex(key, hash)), await A.blobName(hash), payload, { pieceName: () => { throw new Error('small'); } });
  A.append('file+', { ws: 'w1', hash, name: 'old.bin', size: bytes.length, type: '', at: 'now' });
  await rounds(2, A);
  const G = await open({ join: link, holdEverything: true });
  await rounds(3, G);
  assert.ok(G.blobs.has(hash));
  assert.equal(namesAt(shelf, 'key').filter((n) => n.length).length, 0, 'and nobody made a record for it');
});

test('with the veil on the record is a size of the ladder like the rest', async () => {
  const { shelf, open } = world({ veil: true }), A = await open();
  await A.share({ routes: ['gdrive:one'] }); add(A, 'a.bin', random(3000));
  await rounds(2, A);
  for (const n of namesAt(shelf, 'key')) assert.ok(BUCKETS.includes(shelf.store.get(n).length), `${n} is ${shelf.store.get(n).length} bytes`);
});

test('when the era changes the record is made again under it and the file is not touched: the space key alone no longer opens the file, and a device that is in does', async () => {
  const { shelf, t, open } = world(), A = await open();
  const link = await A.share({ routes: ['gdrive:one'] }), key = parseJoin(link).key, bytes = random(30_000), { hash } = add(A, 'a.bin', bytes);
  const G = await open({ join: link });
  await rounds(3, A, G);
  assert.ok(same(await readAsNewcomer(shelf, key, A, hash), bytes), 'control: before the change the space key is enough');
  const blobs = new Map(namesAt(shelf, 'blob').map((n) => [n, sha(shelf.store.get(n))])), records = namesAt(shelf, 'key');
  assert.equal(records.length, 1);

  t.now += 8 * DAY;
  await rounds(2, A);
  assert.deepEqual(new Map(namesAt(shelf, 'blob').map((n) => [n, sha(shelf.store.get(n))])), blobs, 'the file\'s own objects are as they were');
  assert.ok(!shelf.store.has(records[0]), 'the record under the earlier key is gone');
  assert.equal(await readAsNewcomer(shelf, key, A, hash), null, 'the space key alone does not open the file now');
  const eras = readEras(parseJoin(await A.share({ routes: ['gdrive:one'] })).eras);
  assert.ok(same(await readAsNewcomer(shelf, key, A, hash, eras), bytes), 'with the era it does');
  await rounds(2, G);
  assert.equal(await G.fetchFile(hash), true, 'and the device that was in opens it');
});

test('deleting a pieced file for good removes the record of each piece only it had, and no other', async () => {
  const { shelf, open } = world(), A = await open();
  const key = parseJoin(await A.share({ routes: ['gdrive:one'] })).key;
  const first = random(3_000_000), other = Buffer.concat([Buffer.from(first.subarray(0, 1_500_000)), Buffer.from(random(1_000_000))]);
  const one = add(A, 'one.bin', first), two = add(A, 'two.bin', other);
  await rounds(2, A);
  const parts = (f) => f.e.parts?.[f.hash]?.map((p) => p[0]) || A.viewAll().find((e) => e.id === f.e.id).body.parts[f.hash].map((p) => p[0]);
  const only = parts(one).filter((p) => !parts(two).includes(p));
  assert.ok(only.length && only.length < parts(one).length, 'they share some');
  for (const p of parts(one)) assert.ok(await readAsNewcomer(shelf, key, A, p), 'control: every piece opens');
  await A.shred(one.hash);
  for (const p of only) assert.equal(await readAsNewcomer(shelf, key, A, p), null, 'its own pieces no longer open');
  for (const p of parts(two)) assert.ok(await readAsNewcomer(shelf, key, A, p), 'the other file opens');
});
