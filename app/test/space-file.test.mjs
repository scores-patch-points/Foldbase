// A space as one sealed file, passed by hand (USB stick, AirDrop, email): it carries exactly what a relay would hold (sealed objects), and what
// comes out of it passes the same checks as what comes off a relay. Each space below has its own storage, as two devices do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin, sha } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { readSpaceFile, writeSpaceFile, openFileLink, FILE_LIMITS } from '../space-file.mjs';
import { air, until } from './air.mjs';
import { install } from './rtc-standin.mjs';
import * as N from '../net.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as C from '../vendor/pharos/carrier.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
const open = async (extra = {}, b = mk()) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', ...b, cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(sp); return sp; };
const relay = async () => { const r = await startRelay(); relays.push(r); return r; };
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });

const PASSWORD = 'correct horse battery';
const add = (s, name) => s.append('ws+', { id: name.replace(/ /g, '-'), name });
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const bytesOf = async (x) => new Uint8Array(await x.blob.arrayBuffer());
const putFile = (s, name, bytes, type = 'application/octet-stream') => { const h = sha(bytes); s.blobs.put(h, bytes, type); s.append('file+', { ws: 'w1', hash: h, name, size: bytes.length, type, at: 'now' }); return h; };
const noise = (n, seed = 1) => { const out = new Uint8Array(n); let x = seed; for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) % 2147483648; out[i] = x >> 16; } return out; };
/** a second device that was given the space by one file and its password, with no network at all */
const fromFile = async (A, extra = {}, b = mk()) => { const out = await bytesOf(await A.exportFile({ password: PASSWORD })); return open({ join: await openFileLink(out, PASSWORD), file: out, ...extra }, b); };
const noNetwork = (t) => { const real = globalThis.fetch, calls = []; globalThis.fetch = async (u) => { calls.push(String(u)); throw new TypeError('no network'); }; t.after(() => { globalThis.fetch = real; }); return calls; };

test('1. a file and its password set up a second device with no network, and changes travel back by file', async (t) => {
  const calls = noNetwork(t);
  const A = await open(); add(A, 'from the first'); const h = putFile(A, 'a.csv', new TextEncoder().encode('col\n1\n2'), 'text/csv'); await A.settle();
  const B2 = await fromFile(A);
  assert.equal(B2.role, 'guest'); assert.ok(names(B2).includes('from the first'));
  assert.equal(new TextDecoder().decode(B2.blobs.get(h).bytes), 'col\n1\n2'); assert.equal(B2.blobs.get(h).type, 'text/csv');
  add(B2, 'from the second'); await B2.settle();
  const back = await B2.exportFile();
  const got = await A.importFile(await bytesOf(back));
  assert.ok(names(A).includes('from the second'));
  assert.ok(got.changes >= 1); assert.equal(got.refused, 0); assert.equal(got.damaged, 0);
  assert.ok(A.view().every((e) => e.ok) && B2.view().every((e) => e.ok), 'everything on both sides verifies');
  assert.deepEqual(A.view().map((e) => e.id).sort(), B2.view().map((e) => e.id).sort(), 'the same log on both sides');
  assert.ok(A.devices().some((d) => d.pub === B2.devicePub), 'the maker knows the new device');
  assert.deepEqual(calls, [], 'nothing was asked of any server');
});

test('2. and on: a change made after either side has had a file still crosses the next one, both ways', async () => {
  const A = await open(); add(A, 'start'); const B2 = await fromFile(A);
  add(A, 'second round'); await A.settle(); await B2.importFile(await bytesOf(await A.exportFile())); assert.ok(names(B2).includes('second round'));
  add(B2, 'third round'); await B2.settle(); await A.importFile(await bytesOf(await B2.exportFile())); assert.ok(names(A).includes('third round'));
  const again = await A.importFile(await bytesOf(await B2.exportFile()));
  assert.equal(again.changes, 0, 'the same news twice adds nothing');
});

test('3. nothing in the file is readable: no names, no values, no file contents, no log format', async () => {
  const A = await open({ name: 'SECRET-SPACE-NAME' }); add(A, 'TOP-SECRET-VALUE'); putFile(A, 'SECRET-FILE-NAME.txt', new TextEncoder().encode('SECRET-FILE-CONTENTS '.repeat(50)), 'text/secret-type');
  await A.settle();
  const text = Buffer.from(await bytesOf(await A.exportFile({ password: PASSWORD }))).toString('latin1');
  for (const needle of ['TOP-SECRET', 'SECRET-SPACE', 'SECRET-FILE', 'secret-type', 'cell-set', 'ws-set', 'PHR1', 'eodb-join', 'pharos-invite', PASSWORD]) assert.ok(!text.includes(needle), `"${needle}" must not be readable in the file`);
});

test('4. a large file and a large log entry travel in pieces and arrive exactly', async () => {
  const A = await open(); const big = noise(5 * 1024 * 1024 + 17), h = putFile(A, 'big.bin', big);
  const text = 'long paste '.repeat(250_000); A.append('rows+', { tb: 't1', rows: [{ id: 'big', v: { f1: text } }] }); add(A, 'after the large ones'); await A.settle();
  const out = await bytesOf(await A.exportFile({ password: PASSWORD }));
  const inside = await readSpaceFile(out); let largest = 0, pieces = 0;
  for (const n of inside.names) { const b = await inside.carrier.get(n); largest = Math.max(largest, b.length); if (n.startsWith('blob/')) pieces++; }
  assert.ok(pieces > 5, 'the file went in pieces');
  const B2 = await open({ join: await openFileLink(out, PASSWORD), file: out });
  assert.deepEqual(B2.blobs.get(h).bytes, big);
  assert.equal(B2.view().find((e) => e.op === 'rows+').body.rows[0].v.f1, text);
  assert.ok(names(B2).includes('after the large ones'));
});

test('5. a file from another space is refused, and brings nothing', async () => {
  const A = await open(), other = await open(); add(A, 'mine'); add(other, 'theirs'); const B2 = await fromFile(A);
  const foreign = await bytesOf(await other.exportFile({ password: PASSWORD }));
  await assert.rejects(B2.importFile(foreign), (e) => e.code === 'OTHER_SPACE');
  assert.ok(!names(B2).includes('theirs'));
  const solo = await open(); await assert.rejects(solo.importFile(foreign), (e) => e.code === 'OTHER_SPACE', 'a space never shared holds no key for any file');
});

test('6. a file that is cut off is refused whole; one altered inside says so and brings only what still checks out', async () => {
  const A = await open(); add(A, 'start'); const B2 = await fromFile(A);
  A.append('rows+', { tb: 't1', rows: [{ id: 'first', v: { f1: 'x'.repeat(400_000) } }] });   // large, so that it is a part of the file on its own
  add(A, 'news'); const h = putFile(A, 'f.bin', noise(4000)); await A.settle();
  const out = await bytesOf(await A.exportFile());
  await assert.rejects(B2.importFile(out.slice(0, out.length - 7)), (e) => e.code === 'BAD_FILE');
  await assert.rejects(B2.importFile(new TextEncoder().encode('just some other file')), (e) => e.code === 'BAD_FILE');
  assert.ok(!names(B2).includes('news'), 'nothing came from a cut-off file');
  // the file's own list of what is in it is kept, as someone tampering with a file would leave it
  const inside = await readSpaceFile(out), objects = new Map(); for (const n of [...inside.names, '@list']) objects.set(n, new Uint8Array(await inside.carrier.get(n)));
  const intact = new Map([...objects].map(([n, b]) => [n, new Uint8Array(b)]));
  const seg = [...objects.keys()].filter((n) => n.endsWith('.seg')).sort((a, b) => objects.get(b).length - objects.get(a).length)[0]; objects.get(seg)[20] ^= 1;
  const res = await B2.importFile(await bytesOf({ blob: writeSpaceFile(objects) }));
  assert.ok(res.damaged >= 1, 'said out loud');
  assert.deepEqual(B2.blobs.get(h).bytes, noise(4000), 'what is intact still arrives');
  assert.ok(names(B2).includes('news')); assert.ok(!B2.view().some((e) => e.op === 'rows+'), 'the altered part brought nothing');
  // every part of the log altered: still this space's file, and still said to be damaged
  const all = new Map(objects); for (const [n, b] of all) if (n.endsWith('.seg')) { const c = new Uint8Array(b); c[30] ^= 1; all.set(n, c); }
  assert.ok((await B2.importFile(await bytesOf({ blob: writeSpaceFile(all) }))).damaged >= 1);
  // a part removed altogether (and the file written out again as if whole) is noticed too
  assert.equal((await B2.importFile(await bytesOf({ blob: writeSpaceFile(intact) }))).damaged, 0, 'the whole file, untouched, is fine');
  const fewer = new Map(intact); fewer.delete([...fewer.keys()].find((n) => n.startsWith('blob/')));
  assert.ok((await B2.importFile(await bytesOf({ blob: writeSpaceFile(fewer) }))).damaged >= 1);
});

test('7. the same signature checks as a relay: a member\'s key is not enough to add what is not signed under the space', async () => {
  const A = await open(); add(A, 'start'); const out = await bytesOf(await A.exportFile({ password: PASSWORD }));
  const j = parseJoin(await openFileLink(out, PASSWORD)); const B2 = await open({ join: await openFileLink(out, PASSWORD), file: out });
  const rogue = await open(); add(rogue, 'INJECTED'); await rogue.settle();
  const objects = new Map(), raw = { list: () => [...objects.keys()], get: (n) => objects.get(n) || null, putNew: (n, b) => { objects.set(n, b); } };
  await C.publish(rogue._handle, N.segmentCarrier(raw, await N.importKey(j.key), 'x'));
  assert.ok(objects.size > 0);
  const res = await B2.importFile(await bytesOf({ blob: writeSpaceFile(objects) }));
  assert.ok(!names(B2).includes('INJECTED')); assert.ok(res.refused > 0, 'and it says some were refused'); assert.equal(res.changes, 0);
  // other bytes put under a real file's name, sealed with that file's key: not that file, so not taken
  const real = new TextEncoder().encode('the real contents'), h = sha(real), fake = new TextEncoder().encode('SUBSTITUTED'), payload = new Uint8Array(1 + fake.length); payload.set(fake, 1);
  A.append('file+', { ws: 'w1', hash: h, name: 'x.txt', size: real.length, type: 'text/plain', at: 'now' }); await A.settle();
  const honest = await readSpaceFile(await bytesOf(await A.exportFile())), swapped = new Map(); for (const n of honest.names) swapped.set(n, await honest.carrier.get(n));
  await N.putFile({ putNew: async (n, b) => { swapped.set(n, b); } }, await N.importKey(await N.deriveFileKeyHex(j.key, h)), await A.blobName(h), payload, { pieceName: async () => 'unused' });
  const took = await B2.importFile(await bytesOf({ blob: writeSpaceFile(swapped) }));
  assert.equal(B2.blobs.has(h), false); assert.ok(took.damaged >= 1);
});

test('8. without a password the file is only for linked devices; a password must be long enough, and the right one', async () => {
  const A = await open(); add(A, 'x');
  await assert.rejects(A.exportFile(), (e) => e.code === 'NEEDS_PASSWORD', 'nothing else could open a never-shared space');
  await assert.rejects(A.exportFile({ password: 'short' }), (e) => e.code === 'WEAK_PASSWORD');
  const locked = await bytesOf(await A.exportFile({ password: PASSWORD }));
  await assert.rejects(openFileLink(locked, 'wrong password here'), /Wrong password/);
  const plain = await bytesOf(await A.exportFile());
  assert.equal((await readSpaceFile(plain)).locked, false);
  await assert.rejects(openFileLink(plain, PASSWORD), (e) => e.code === 'NOT_FOR_NEW');
  const B2 = await open({ join: await openFileLink(locked, PASSWORD), file: locked });
  await assert.rejects(B2.exportFile({ password: PASSWORD }), (e) => e.code === 'NOT_FOUNDER', 'only the maker lets new devices in');
});

test('9. a file the person keeps elsewhere is left out, and the export says which', async () => {
  const A = await open(); const kept = putFile(A, 'everywhere.bin', noise(100, 3)); const h = sha(noise(100, 4));
  A.keepAt(h, [A.nodeId]); putFile(A, 'only-here.bin', noise(100, 4)); await A.settle();
  const res = await A.exportFile({ password: PASSWORD });
  assert.deepEqual(res.leftOut.map((x) => x.name), ['only-here.bin']); assert.equal(res.files, 1);
  const out = await bytesOf(res);
  assert.ok(!(await readSpaceFile(out)).names.includes(await A.blobName(h)), 'it is not in the file at all, sealed or otherwise');
  const B2 = await open({ join: await openFileLink(out, PASSWORD), file: out });
  assert.ok(B2.blobs.has(kept)); assert.ok(!B2.blobs.has(h));
});

test('9b. what is referred to but not on this device is named, a voice note included', async () => {
  const A = await open(); const f = sha(noise(10, 5)), v = sha(noise(10, 6));
  A.append('file+', { ws: 'w1', hash: f, name: 'elsewhere.bin', size: 10, type: '', at: 'now' }); A.append('voice+', { doc: 'd1', hash: v, secs: 1, mime: 'audio/webm' }); await A.settle();
  assert.deepEqual((await A.exportFile({ password: PASSWORD })).missing.map((x) => x.name).sort(), ['a voice note', 'elsewhere.bin']);
});

test('10. a device removed from the space gets nothing new by file either; one that stays moves to the new key', async () => {
  const A = await open(); add(A, 'start'); const K = await fromFile(A), L = await fromFile(A);
  for (const s of [K, L]) await A.importFile(await bytesOf(await s.exportFile()));
  assert.equal(A.devices().length, 2); assert.ok(A.devices().every((d) => d.ready));
  await A.removeDevices([L.devicePub]); add(A, 'after removal'); await A.settle();
  const out = await bytesOf(await A.exportFile());
  await K.importFile(out); assert.ok(names(K).includes('after removal'));
  const lost = await L.importFile(out); assert.equal(lost.removed, true); assert.ok(!names(L).includes('after removal'));
  assert.equal(L.report().share.removed, true);
  add(K, 'kept still writes'); await K.settle(); await A.importFile(await bytesOf(await K.exportFile())); assert.ok(names(A).includes('kept still writes'));
});

test('11. what arrives by hand goes on over the other routes: a device with a relay passes it to the rest', async () => {
  const r = await relay();
  const A = await open(); add(A, 'start'); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const carrier = await open({ join: link }), other = await open({ join: link }), away = await open({ join: link });
  for (const s of [carrier, other, away, A]) await s.syncOnce();
  add(away, 'written away from any network'); await away.settle();
  await carrier.importFile(await bytesOf(await away.exportFile()));
  await carrier.syncOnce(); await other.syncOnce(); await A.syncOnce();
  assert.ok(names(other).includes('written away from any network')); assert.ok(names(A).includes('written away from any network'));
});

test('12. a space passed only by file says what is not yet in a file, and reports no failure for having no network', async () => {
  const A = await open(); add(A, 'one'); await A.settle();
  await A.exportFile({ password: PASSWORD });
  assert.equal(A.report().share.byHand, true); assert.equal(A.report().share.pending, 0);
  add(A, 'two'); await A.settle(); const res = await A.syncOnce();
  assert.equal(res.error, undefined); assert.equal(A.report().share.error, null); assert.ok(A.report().share.pending >= 1);
  await A.exportFile(); assert.equal(A.report().share.pending, 0);
});

test('13. a link that goes with a file, opened without the file, says so', async () => {
  const A = await open(); add(A, 'x'); const out = await bytesOf(await A.exportFile({ password: PASSWORD }));
  await assert.rejects(open({ join: await openFileLink(out, PASSWORD) }), /goes with a file/);
});

/* ---- a file from outside may ask only so much of this device ------------------------------------------------------------------------- */

/** the layout written by hand, so that it can say what it likes */
const layout = (objects, count = objects.length) => {
  const u16 = (n) => [n >>> 8, n & 255], u32 = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255], parts = [new TextEncoder().encode('FOLDBASE-SEALED/1\n')];
  for (const [name, bytes] of objects) { const n = new TextEncoder().encode(name); parts.push(new Uint8Array(u16(n.length)), n, new Uint8Array(u32(bytes.length)), bytes); }
  parts.push(new Uint8Array([...u16(0), ...u32(count)]));
  return new Blob([Buffer.concat(parts)]);
};

test('14. a file whose layout asks for more than can be held is refused before anything is read from it', async (t) => {
  const real = FILE_LIMITS.objects; FILE_LIMITS.objects = 50; t.after(() => { FILE_LIMITS.objects = real; });   // the real ceiling takes many reads to reach
  await assert.rejects(readSpaceFile(layout([['n'.repeat(FILE_LIMITS.name + 1), new Uint8Array(1)]])), /more than can be opened/);
  await assert.rejects(readSpaceFile(layout([['@link', new Uint8Array(FILE_LIMITS.link + 1)]])), /more than can be opened/);
  const many = Array.from({ length: FILE_LIMITS.objects + 1 }, (_, i) => [`x${i}`, new Uint8Array(0)]);
  await assert.rejects(readSpaceFile(layout(many)), /more than can be opened/);
  assert.equal((await readSpaceFile(layout([['@link', new Uint8Array(FILE_LIMITS.link)]]))).locked, true, 'what is within them opens');
  assert.throws(() => writeSpaceFile(new Map([['@link', new Uint8Array(FILE_LIMITS.link + 1)]])), /too large to move by file/, 'and none is written that would be refused');
});

test('15. a list of pieces cannot ask for more room than its pieces take, by naming one over and over or ones not there', async () => {
  const key = await N.importKey(N.newSpaceKey()), objects = new Map();
  const raw = { list: async () => [...objects.keys()], get: async (n) => objects.get(n) || null, putNew: async (n, b) => { objects.set(n, b); } };
  const piece = `blob/${'a'.repeat(64)}`, name = 'someone/000001-1-00000000.seg';
  await N.sealedCarrier(raw, key, { aad: 'eodb-seg-piece/1' }).putNew(piece, new Uint8Array(10));
  const say = async (list) => { objects.delete(name); await N.sealedCarrier(raw, key, { aad: 'eodb-seg-list/1' }).putNew(name, new TextEncoder().encode(JSON.stringify(list))); return N.segmentCarrier(raw, key, 't').get(name); };
  assert.equal(await say({ size: 50_000 * 900 * 1024, pieces: Array(50_000).fill(piece) }), null);
  assert.equal(await say({ size: 50_000 * 900 * 1024, pieces: Array.from({ length: 50_000 }, (_, i) => `blob/${String(i).padStart(64, '0')}`) }), null);
  assert.equal((await say({ size: 10, pieces: [piece] })).length, 10);
});

test('16. a linked device writing an address into the log does not stop a space moving by file', async () => {
  const A = await open(); add(A, 'start'); const B2 = await fromFile(A);
  B2.announceRoute('relay:https://elsewhere.example'); await B2.settle();
  await A.importFile(await bytesOf(await B2.exportFile()));
  const res = await A.syncOnce();
  assert.equal(res.error, undefined); assert.equal(A.report().share.byHand, true);
  assert.ok(!A.routeList().some((r) => r.uri.includes('elsewhere') && r.ok), 'and it is not used');
});

/* ---- beside the phones (nearby.mjs): the two routes that only exist while someone is there --------------------------------------------- */

test('17. a space moving by file still hands a changed key to a phone beside it that has not heard', async (t) => {
  const w = air(); t.after(w.close);
  const a = w.phone(), k = w.phone();
  const A = await a.open(); add(A, 'start'); const out = await bytesOf(await A.exportFile({ password: PASSWORD }));
  const K = await k.open({ join: await openFileLink(out, PASSWORD), file: out });
  const L = await fromFile(A);
  for (const s of [K, L]) await A.importFile(await bytesOf(await s.exportFile()));
  await A.removeDevices([L.devicePub]);
  add(A, 'after the removal'); await A.settle();
  await A.syncOnce(); await K.syncOnce();                       // both radios on; no route to anyone yet
  w.meet(a, k);
  // under the new key the radios start over, so (as two radios would) they are brought together again whenever they are apart
  await until(async () => { await A.syncOnce(); await K.syncOnce(); if (!w.wires.size) w.meet(a, k); return names(K).includes('after the removal'); }, 'the phone to follow the new key and be brought up to date', 20_000);
  assert.equal(K.report().share.removed, false);
});

test('18. with a phone beside it and a browser connected at once, what the browser sent is still let go of', async (t) => {
  const had = globalThis.RTCPeerConnection; install(); t.after(() => { globalThis.RTCPeerConnection = had; });
  const rtc = { pollMs: 30, listenMs: 0, answerMs: 3000, callMs: 1500, waits: [0, 100, 300] };
  const w = air(); t.after(w.close);
  const r = await relay(); const a = w.phone(), g = w.phone();
  const A = await a.open({ rtc }); add(A, 'start'); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const G = await g.open({ join: link, rtc });
  await A.setDirect(true); await G.setDirect(true);
  w.meet(a, g);
  await until(async () => { await A.syncOnce(); await G.syncOnce(); return A.directPeers().length === 1 && a.hub.status().phones === 1; }, 'both ways to be up');
  const h = putFile(A, 'passing.bin', noise(200_000)); add(A, 'news'); await A.settle();
  await until(async () => { await A.syncOnce(); await G.syncOnce(); return G.blobs.has(h) && names(G).includes('news') && A.directBytes() === 0 && G.directBytes() === 0; }, 'it all to arrive and be let go');
});
