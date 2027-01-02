// A file deleted for good is taken away from the places that allow it (app/place-delete.mjs), over the REAL engine: stand-in places that do and do not delete, one that goes out of reach, and a real relay on this
// machine (which removes only key objects). Nothing here calls a real provider.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, sha } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { deadHashes, blobNameUnder, makeReaper, deleteLines } from '../place-delete.mjs';
import { bulkOf } from '../hyphae/bulk.mjs';
import { kindTable, HYPHAE_KINDS } from '../hyphae/kinds.mjs';
import { APP_KINDS } from '../kinds.mjs';
import * as N from '../net.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
test.after(async () => { for (const sp of opened) { try { sp.close(); } catch (e) { /* closed */ } } for (const r of relays) await r.close().catch(() => {}); });
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });

function place({ del = true, most = Infinity } = {}) {
  const store = new Map(), state = { down: false };
  const up = () => { if (state.down) throw new TypeError('fetch failed'); };
  const carrier = {
    async list() { up(); return [...store.keys()]; },
    async get(n) { up(); return store.has(n) ? store.get(n).slice() : null; },
    async putNew(n, b) { up(); if (b.length > most) throw Object.assign(new Error('too large'), { status: 413 }); if (store.has(n)) throw Object.assign(new Error('exists'), { status: 409 }); store.set(n, b.slice()); },
  };
  if (del) carrier.del = async (n) => { up(); store.delete(n); };
  return { store, state, carrier, files: () => [...store.keys()].filter((n) => n.startsWith('blob/')), records: () => [...store.keys()].filter((n) => n.startsWith('key/')) };
}
const U = (name) => `mailbox:https://${name}.example#t`;
/** the name a place holds one of the space's files under: its own (net.mjs placeNames) */
async function nameAt(sp, place, hash) {
  const { parseJoin } = await import('../engine.mjs');
  return N.placeNames(N.nameSealer(parseJoin(await sp.share()).key).placeKey(N.routeSalt(U(place)))).wire(await sp.blobName(hash));
}
function world(spec) {
  const places = new Map(Object.entries(spec).map(([n, o]) => [U(n), place(o)]));
  return { places, at: (n) => places.get(U(n)), adapters: { mailbox: (uri) => places.get(uri)?.carrier || null } };
}
const open = async (w, extra = {}, b = mk()) => { const sp = await openSpace({ name: 'eodb', ...b, cells, autosync: false, syncMs: 3_600_000, retryMs: 1, adapters: w.adapters, ...extra }); opened.push(sp); return sp; };
const bytesOf = (seed, length) => new Uint8Array(length).map((_, i) => (i * 13 + seed + (i >> 8)) & 255);
function addFile(sp, seed, name, length = 3000) {
  const bytes = bytesOf(seed, length), hash = sha(bytes);
  sp.blobs.put(hash, bytes, 'application/octet-stream');
  return { hash, bytes, id: sp.append('file+', { ws: 'w1', hash, name, size: bytes.length, type: 'application/octet-stream' }).id };
}
async function foreverly(sp, f) {
  sp.append('retract', { of: f.id }); sp.append('tomb+', { of: f.id, kind: 'file' });
  await sp.settle(); await sp.sweepTombstones();
}

test('1. it is removed where the place allows it, pieces and all; kept where it does not; and each is said', async () => {
  const w = world({ good: { most: 100_000 }, fixed: { del: false } });
  const sp = await open(w);
  sp.append('ws+', { id: 'w1', name: 'S' });
  await sp.share({ routes: [U('good'), U('fixed')] });
  const f = addFile(sp, 1, 'scan.pdf', 300_000);
  await sp.settle(); await sp.syncOnce();
  assert.ok(w.at('good').files().length >= 3, `at the place that takes only small objects it is a list and its pieces: ${w.at('good').files().length}`);
  const keptBefore = w.at('fixed').files().length; assert.ok(keptBefore >= 1);
  const keys = w.at('good').records().length; assert.equal(keys, keptBefore, `and the record of its key, one for each part it was cut in (the space's own key says where): ${keys} of ${keptBefore}`);
  assert.deepEqual(w.at('fixed').records(), [], 'a place that could never remove a record is given none');
  await foreverly(sp, f);
  assert.equal(w.at('good').records().length, keys, 'the record stays until the file is taken away: it is what finds the pieces');
  const r = await sp.deleteAtPlaces([f.id]);
  assert.equal(r.files, keys === 1 ? 1 : keys + 1, 'the file, and each part where it was cut');
  assert.deepEqual(w.at('good').files(), [], 'nothing of it is left there: not the list and not one piece');
  assert.deepEqual(w.at('good').records(), [], 'and not its key');
  assert.equal(w.at('fixed').files().length, keptBefore);
  assert.deepEqual(r.places.map((p) => [p.name, p.state]), [['good.example', 'removed'], ['fixed.example', 'not-allowed']]);
  assert.deepEqual(r.lines, ['Removed from good.example.', 'fixed.example does not let files be removed. Its copy stays, locked.', 'A copy someone already took stays sealed.']);
});

test('2. a place that cannot be reached is named, and is cleared by itself the next time it answers', async () => {
  const w = world({ good: {}, away: {} });
  const sp = await open(w);
  sp.append('ws+', { id: 'w1', name: 'S' });
  await sp.share({ routes: [U('good'), U('away')] });
  const f = addFile(sp, 2, 'letter.txt'), other = addFile(sp, 3, 'stays.txt');
  await sp.settle(); await sp.syncOnce();
  assert.equal(w.at('away').files().length, 2);
  w.at('away').state.down = true;
  await foreverly(sp, f);
  const r = await sp.deleteAtPlaces([f.id]);
  assert.ok(r.lines.includes('away.example could not be reached. It is removed there when this device reaches it.'), JSON.stringify(r));
  assert.equal(w.at('away').files().length, 2, 'it is still there');
  w.at('away').state.down = false;
  await sp.networkBack();
  assert.deepEqual(w.at('away').files(), [await nameAt(sp, 'away', other.hash)], 'the deleted one went, the other stayed');
  assert.equal(w.at('away').records().length, 1, 'and so for their keys');
});

test('3. a relay removes only key objects, and that is what is said of it', async () => {
  const relay = await startRelay({}); relays.push(relay);
  const w = world({}), sp = await open(w);
  sp.append('ws+', { id: 'w1', name: 'S' });
  await sp.share({ routes: [`relay:${relay.url}`] });
  const f = addFile(sp, 4, 'photo.jpg');
  await sp.settle(); await sp.syncOnce();
  const records = () => [...relay.store.keys()].filter((n) => n.startsWith('key/')).length;
  assert.equal(records(), 1);
  await foreverly(sp, f);
  const r = await sp.deleteAtPlaces([f.id]);
  assert.deepEqual(r.places.map((p) => p.state), ['not-allowed']);
  assert.equal(records(), 0, 'the file stays there and the record of its key does not');
  assert.ok(r.lines[0].endsWith('does not let files be removed. Its copy stays, locked.'));
});

test('4. the recycle bin removes nothing from any place, and neither does a delete for good of one of two files with the same bytes', async () => {
  const w = world({ good: {} }), sp = await open(w);
  sp.append('ws+', { id: 'w1', name: 'S' });
  await sp.share({ routes: [U('good')] });
  const f = addFile(sp, 5, 'one.txt'), twin = { id: sp.append('file+', { ws: 'w1', hash: f.hash, name: 'copy of one.txt', size: 3000, type: 'text/plain' }).id };
  await sp.settle(); await sp.syncOnce();
  sp.append('retract', { of: f.id }); await sp.settle(); await sp.syncOnce();
  assert.equal(w.at('good').files().length, 1, 'in the bin');
  sp.append('tomb+', { of: f.id, kind: 'file' }); await sp.settle(); await sp.sweepTombstones();
  const r = await sp.deleteAtPlaces([f.id]); await sp.syncOnce();
  assert.deepEqual([r.files, r.lines], [0, []]);
  assert.equal(w.at('good').files().length, 1, `the other name (${twin.id.slice(0, 6)}) still holds these bytes`);
});

test('5. another device that hears of the delete clears a place that was out of reach when it was made', async () => {
  const w = world({ good: {}, away: {} });
  const A = await open(w);
  A.append('ws+', { id: 'w1', name: 'S' });
  const link = await A.share({ routes: [U('good'), U('away')] });
  const f = addFile(A, 6, 'note.txt');
  await A.settle(); await A.syncOnce();
  const G = await open(w, { join: link }); await G.syncOnce();
  w.at('away').state.down = true;
  await foreverly(A, f); await A.deleteAtPlaces([f.id]); await A.syncOnce();
  A.close();
  assert.equal(w.at('away').files().length, 1);
  w.at('away').state.down = false;
  await G.networkBack(); await G.syncOnce();
  assert.deepEqual(w.at('away').files(), []);
});

const table = kindTable(HYPHAE_KINDS, APP_KINDS), bulk = bulkOf(table);
const h1 = 'a'.repeat(64), h2 = 'b'.repeat(64);
const E = (id, op, body, ok = true) => ({ id, op, body, ok });

test('6. which bytes are deleted for good: every entry naming them tombstoned, by a tombstone that counts', () => {
  const file = E('f1', 'file+', { hash: h1, name: 'a' });
  const dead = (...more) => [...deadHashes([file, ...more], { bulk, kinds: table }).keys()];
  assert.deepEqual(dead(), []);
  assert.deepEqual(dead(E('r', 'retract', { of: 'f1' })), [], 'withdrawn is not deleted');
  assert.deepEqual(dead(E('t', 'tomb+', { of: 'f1' })), [h1]);
  assert.deepEqual(dead(E('t', 'tomb+', { of: 'f1' }, false)), [], 'a tombstone nobody has verified removes nothing from a place');
  assert.deepEqual([...deadHashes([file, E('t', 'tomb+', { of: 'f1' }, false)], { bulk, kinds: table, own: (id) => id === 't' }).keys()], [h1], 'except one this device wrote');
  assert.deepEqual(dead(E('f2', 'file+', { hash: h1, name: 'b' }), E('t', 'tomb+', { of: 'f1' })), [], 'another entry still names it');
  assert.deepEqual(dead(E('m', 'note', { blobs: [h1] }), E('t', 'tomb+', { of: 'f1' })), [], 'or holds it in its blobs');
});

test('7. the text read out of a file goes with the file, and stays while another file it was read from stays', () => {
  const view = [E('f1', 'file+', { hash: h1, name: 'a.pdf' }), E('rd', 'read', { hash: h1, textHash: h2 }), E('t', 'tomb+', { of: 'f1' })];
  assert.deepEqual([...deadHashes(view, { bulk, kinds: table }).keys()].sort(), [h1, h2]);
  const h3 = 'c'.repeat(64), shared = [...view, E('f3', 'file+', { hash: h3, name: 'b.pdf' }), E('rd2', 'read', { hash: h3, textHash: h2 })];
  assert.deepEqual([...deadHashes(shared, { bulk, kinds: table }).keys()], [h1]);
});

test('8. under an earlier key the same file has another name, and that one is removed too', async () => {
  const now = N.newSpaceKey(), old = N.newSpaceKey(), p = place(), held = { account: async () => 'me', ...p.carrier };
  const put = async (k) => N.putFile(N.sealedBlobNames(held, N.nameSealer(k)), await N.importKey(await N.deriveFileKeyHex(k, h1)), await blobNameUnder(k, h1), new Uint8Array(100), { pieceName: async (s, i) => `blob/${'d'.repeat(63)}${i}` });
  await put(now); await put(old);
  assert.equal(p.store.size, 2);
  const view = [E('f1', 'file+', { hash: h1, name: 'a' }), E('t', 'tomb+', { of: 'f1' })];
  const reaper = makeReaper({ view: () => view, bulk, kinds: table, own: () => false, keys: async () => [now, old], baseOf: () => held, label: () => 'your mail' });
  const r = await reaper.report([{ uri: 'jmap:x', raw: N.sealedBlobNames(held, N.nameSealer(now)) }], ['f1']);
  assert.equal(p.store.size, 0);
  assert.deepEqual(deleteLines(r), ['Moved to the trash at your mail.', 'A copy someone already took stays sealed.']);
});

test('9. the name this module makes is the engine\'s name for a file, and a place holds it under its own name for that', async () => {
  const w = world({ good: {} }), sp = await open(w);
  sp.append('ws+', { id: 'w1', name: 'S' });
  await sp.share({ routes: [U('good')] });
  const f = addFile(sp, 9, 'x.txt'); await sp.settle(); await sp.syncOnce();
  assert.deepEqual(w.at('good').files(), [await nameAt(sp, 'good', f.hash)]);
  assert.notEqual(w.at('good').files()[0], await sp.blobName(f.hash));
  const { parseJoin } = await import('../engine.mjs');
  assert.equal(await blobNameUnder(parseJoin(await sp.share()).key, f.hash), await sp.blobName(f.hash));
});

test('10. a place that says yes and still has it is not called removed', async () => {
  const k = N.newSpaceKey(), name = await blobNameUnder(k, h1), view = [E('f1', 'file+', { hash: h1, name: 'a' }), E('t', 'tomb+', { of: 'f1' })];
  const liar = { list: async () => [name], get: async () => null, del: async () => {} };
  const reaper = makeReaper({ view: () => view, bulk, kinds: table, own: () => false, keys: async () => [k], label: () => 'some box' });
  const r = await reaper.report([{ uri: 'mailbox:x', raw: liar }], ['f1']);
  assert.deepEqual(r.places.map((x) => x.state), ['failed']);
  assert.deepEqual(deleteLines(r), ['some box did not remove it. It will be tried again.', 'A copy someone already took stays sealed.']);
});

test('11. a device that only reads removes nothing, and there is nothing to say when nothing was at any place', async () => {
  const k = N.newSpaceKey(), view = [E('f1', 'file+', { hash: h1, name: 'a' }), E('t', 'tomb+', { of: 'f1' })];
  const touched = { list: async () => { throw new Error('asked'); } };
  const mirror = makeReaper({ view: () => view, bulk, kinds: table, own: () => false, keys: async () => [k], off: () => true });
  assert.deepEqual(await mirror.report([{ uri: 'mailbox:x', raw: touched }], ['f1']), { files: 0, places: [] });
  assert.equal(await mirror.at({ uri: 'mailbox:x', raw: touched }, new Set()), null);
  assert.deepEqual(deleteLines({ files: 0, places: [] }), []);
  assert.deepEqual(deleteLines({ files: 1, places: [] }), []);
});

test('12. the screen asks and shows it, and nothing on it promises more than is true', () => {
  const page = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
  assert.ok(page.includes('ENGINE.deleteAtPlaces(T.map(t=>t.body.of))') && page.includes("bottomSheet('Deleted forever',r.lines.map("));
  const said = deleteLines({ files: 1, places: ['removed', 'not-allowed', 'unreachable', 'failed'].map((state) => ({ uri: 'mailbox:x', name: 'x', state })) }).join(' ').toLowerCase();
  for (const no of ['erase-proof', 'erase proof', 'erased', 'permanently', 'forever', 'only hid', 'no trace']) assert.ok(!said.includes(no), no);
  assert.ok(said.includes('a copy someone already took stays sealed'));
});

test('the words read out of a file go from this device with it; words another file gave stay', async () => {
  const w = world({}), sp = await open(w); sp.append('ws+', { id: 'w1', name: 'S' });
  const a = addFile(sp, 31, 'letter.pdf'), b = addFile(sp, 32, 'other.pdf'), words = (t) => { const x = new TextEncoder().encode(t), h = sha(x); sp.blobs.put(h, x, 'text/plain'); return h; };
  const own = words('what the letter says'), both = words('a line in both');
  sp.append('read', { hash: a.hash, textHash: own }); sp.append('read', { hash: a.hash, textHash: both }); sp.append('read', { hash: b.hash, textHash: both });
  await sp.settle(); await sp.sweepTombstones();
  assert.ok([a.hash, b.hash, own, both].every((h) => sp.blobs.has(h)), 'control: nothing goes while both files are here');
  await foreverly(sp, a);
  assert.deepEqual([a.hash, own, b.hash, both].map((h) => sp.blobs.has(h)), [false, false, true, true]);
  await foreverly(sp, b);
  assert.deepEqual([b.hash, both].map((h) => sp.blobs.has(h)), [false, false]);
});
