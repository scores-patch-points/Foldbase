// What veil-wrapper left open, closed: a FILE'S objects (and a content key's) have a name of their own on every place, and with `veil: true` they are padded to the ladder like the log's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, sha } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';
import { BUCKETS } from '../commons-cover.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const KEY = 'ab'.repeat(32), NAME = `blob/${'cd'.repeat(32)}`;
const random = (n) => { const out = new Uint8Array(n); for (let at = 0; at < n; at += 65536) globalThis.crypto.getRandomValues(out.subarray(at, Math.min(n, at + 65536))); return out; };
const same = (a, b) => !!a && a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
/** a place with an address and no account: a relay, a drive that cannot name its account */
function place(routeUri) {
  const store = new Map();
  return { store, routeUri,
    list: async () => [...store.keys()], get: async (n) => store.get(n) || null,
    putNew: async (n, b) => { if (store.has(n)) throw Object.assign(new Error('taken'), { status: 409 }); store.set(n, Uint8Array.from(b)); },
    del: async (n) => { store.delete(n); },
  };
}
const pieceName = (size, i) => `blob/${sha(new TextEncoder().encode(`piece|${size}|${i}`))}`;

test('the permutation keeps the form of a name, is undone by the same key, and differs by place, by space and by kind', () => {
  const a = N.placeNames(N.nameSealer(KEY).placeKey(N.routeSalt('https://one.example'))), b = N.placeNames(N.nameSealer(KEY).placeKey(N.routeSalt('https://two.example'))), c = N.placeNames(N.nameSealer('ef'.repeat(32)).placeKey(N.routeSalt('https://one.example')));
  const w = a.wire(NAME);
  assert.ok(w.startsWith('blob/') && w.length === NAME.length && w !== NAME);
  assert.equal(a.plain(w), NAME);
  assert.notEqual(w, b.wire(NAME), 'another place has another name for it');
  assert.notEqual(w, c.wire(NAME), 'and another space too');
  const k = `key/${NAME.slice(5)}`;
  assert.ok(a.wire(k).startsWith('key/') && a.wire(k).slice(4) !== w.slice(5), 'a content key with the same 64 hex is permuted differently');
  assert.equal(a.wire('s1/something'), 's1/something', 'a name of another form is left alone');
});

test('one file, whole and in pieces, on two places: no name is on both, and each reads back', async () => {
  const sealer = N.nameSealer(KEY), key = await N.importKey(KEY), one = place('https://one.example'), two = place('https://two.example'), payload = random(1_700_000);
  for (const p of [one, two]) await N.putFile(N.sealedBlobNames(p, sealer), key, NAME, payload, { pieceName });
  const a = [...one.store.keys()], b = [...two.store.keys()];
  assert.ok(a.length >= 3, `it went in pieces (${a.length} objects)`);
  assert.equal(a.length, b.length);
  assert.ok(!a.some((n) => b.includes(n)), 'no name is on both places');
  assert.ok(!a.includes(NAME) && !a.includes(pieceName(900 * 1024, 0)), 'neither the file nor a piece is under the name the space gives it');
  for (const p of [one, two]) {
    const w = N.sealedBlobNames(p, sealer);
    assert.ok((await w.list()).includes(NAME), 'a listing reads back');
    assert.ok(same(await N.getFile(w, key, NAME), payload));
    const f = await N.openFile(w, key, NAME);
    assert.ok(same(await f.read(1_000_000, 1_000_100), payload.subarray(1_000_000, 1_000_100)));
  }
});

test('what was written under the name itself is still listed, read, and removed; a content key goes in both forms', async () => {
  const sealer = N.nameSealer(KEY), key = await N.importKey(KEY), p = place('https://one.example'), payload = random(3000);
  await N.putFile(p, key, NAME, payload, { pieceName });
  const w = N.sealedBlobNames(p, sealer);
  assert.ok((await w.list()).includes(NAME));
  assert.ok(same(await N.getFile(w, key, NAME), payload));
  const k = `key/${'12'.repeat(32)}`, k2 = `key/${'34'.repeat(32)}`;
  await p.putNew(k, random(10)); await w.putNew(k2, random(10));
  assert.ok(!p.store.has(k2), 'a content key has a name of its own here');
  await w.del(k); await w.del(k2);
  assert.ok(![...p.store.keys()].some((n) => n.startsWith('key/')), 'both forms are removed');
});

test('a place with an account seals a file\'s name as before, and gives a content key a name of its own', async () => {
  const sealer = N.nameSealer(KEY), p = Object.assign(place('jmap:x'), { account: async () => 'acct-1' }), w = N.sealedBlobNames(p, sealer), k = `key/${'12'.repeat(32)}`;
  await w.putNew(NAME, random(10)); await w.putNew(k, random(10));
  const names = [...p.store.keys()];
  assert.ok(names.some((n) => n.startsWith('b1/')) && names.some((n) => n.startsWith('key/') && n !== k));
  assert.ok((await w.list()).includes(k));
  assert.ok(await w.get(k));
});

test('padded: every object a file leaves on a place is a size of the ladder, and it reads back whole and by parts', async () => {
  const key = await N.importKey(KEY);
  for (const size of [0, 40, 1000, 20_000, 300_000, 1_048_000, 1_300_000]) {
    const p = place('https://one.example'), payload = random(size);
    await N.putFile(p, key, NAME, payload, { pieceName, pad: true });
    for (const [n, b] of p.store) assert.ok(BUCKETS.includes(b.length), `${size}: ${n} is ${b.length} bytes, which is not on the ladder`);
    assert.ok(same(await N.getFile(p, key, NAME), payload), `${size}: whole`);
    const f = await N.openFile(p, key, NAME);
    assert.equal(f.size, size);
    const from = Math.floor(size / 3), to = Math.floor(size / 2);
    assert.ok(same(await f.read(from, to), payload.subarray(from, to)), `${size}: a part`);
  }
  const paged = place('https://one.example'), db = random(200_000);
  await N.putFile(paged, key, NAME, db, { pieceName, pad: true, pieceMax: 64 * 1024 });
  assert.ok([...paged.store.values()].every((b) => b.length <= 16384), 'a file read a page at a time stays in small pieces');
  assert.ok(same(await N.getFile(paged, key, NAME), db));
});

test('not padded: a file whose own bytes look like a padded one is read as it is', async () => {
  const key = await N.importKey(KEY), p = place('https://one.example'), payload = new Uint8Array(64); payload[3] = 5; payload.set([1, 2, 3, 4, 5], 4);
  await N.putFile(p, key, NAME, payload, { pieceName });
  assert.ok(same(await N.getFile(p, key, NAME), payload));
});

const opened = [], relays = [];
const open = async (extra = {}) => { const sp = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra }); opened.push(sp); return sp; };
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });

test('the engine: a file and a sealed message on two places share no name, and with veil on every object is a size of the ladder', async () => {
  for (const veil of [false, true]) {
    const drive = place(), mail = place(), adapters = { gdrive: () => drive, jmap: () => mail };
    const A = await open({ adapters, veil });
    await A.addRoute('gdrive:one'); await A.addRoute('jmap:two');
    const bytes = random(5000), h = sha(bytes);
    A.blobs.put(h, bytes, 'application/octet-stream');
    A.append('file+', { ws: 'w1', hash: h, name: 'a.bin', size: bytes.length, type: 'application/octet-stream', at: 'now' });
    const part = await A.putSealed(new TextEncoder().encode('words that can be deleted')); A.append('mail+', { id: 'm1', part });
    await A.settle(); await A.syncOnce();
    const a = [...drive.store.keys()], b = [...mail.store.keys()], logical = await A.blobName(h);
    assert.ok(a.some((n) => n.startsWith('blob/')) && a.some((n) => n.startsWith('key/')), `veil ${veil}: the file and the key went`);
    assert.ok(!a.some((n) => b.includes(n)), `veil ${veil}: no name is on both places (${a.filter((n) => b.includes(n)).join(', ')})`);
    assert.ok(!a.includes(logical) && !b.includes(logical), `veil ${veil}: the file is not under the name the space gives it`);
    if (veil) for (const p of [drive, mail]) for (const [n, o] of p.store) assert.ok(BUCKETS.includes(o.length), `${n} is ${o.length} bytes, which is not on the ladder`);
  }
});

test('a link to one file still opens it from a relay that holds it under a name of its own, whole and in pieces, padded and not', async () => {
  for (const [veil, size] of [[false, 2000], [false, 1_700_000], [true, 2000], [true, 1_200_000]]) {
    const r = await startRelay({ port: 0 }); relays.push(r);
    const A = await open({ veil }), bytes = random(size), h = sha(bytes);
    A.blobs.put(h, bytes, 'application/octet-stream');
    A.append('file+', { ws: 'w1', hash: h, name: 'a.bin', size, type: 'application/octet-stream', at: 'now' });
    await A.share({ routes: [`relay:${r.url}`] });
    const link = await A.shareFile(h), s = N.parseFileShare(link);
    assert.ok(s.names && !r.store.has(`blob/${s.blob}`), 'the relay does not hold it under the space\'s name for it');
    assert.ok(same((await N.fetchSharedFile(link)).bytes, bytes), `veil ${veil}, ${size} bytes`);
  }
});
