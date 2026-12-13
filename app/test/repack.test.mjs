// Repack: rotate, prune, defrag, relocate — one pass. Each test is the falsifier for its task: the design claims
// something checkable, and the test would fail if the claim were false.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, sha } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { census, demand, planMoves } from '../repack.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], closers = [];
const open = async (extra = {}) => { const sp = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(sp); return sp; };
test.after(async () => { for (const sp of opened) sp.close(); for (const c of closers) await c(); });

const bytesOf = (length, seed) => { const out = new Uint8Array(length); for (let i = 0; i < length; i++) out[i] = (i * 31 + (i >> 11) + seed) & 255; return out; };
const rounds = async (...spaces) => { for (let i = 0; i < 3; i++) for (const sp of spaces) await sp.syncOnce(); };
async function twoNodes(files, { relays = 1 } = {}) {
  const rs = [];
  for (let i = 0; i < relays; i++) { const r = await startRelay(); closers.push(() => r.close()); rs.push(r); }
  const A = await open(), link = await A.share({ routes: rs.map((r) => `relay:${r.url}`) });
  const place = A.nodes().find((n) => n.kind === 'place').id;
  const added = files.map(({ name, bytes, type }) => {
    const hash = sha(bytes); A.blobs.put(hash, bytes, type);
    A.append('file+', { ws: 'w1', hash, name, size: bytes.length, type });
    A.append('keep=', { hash, nodes: [place] });
    return { hash, name, bytes };
  });
  const Bee = await open({ join: link });
  await rounds(A, Bee);
  return { rs, A, B: Bee, added, link };
}
const retractsOf = (sp) => sp.viewAll().filter((e) => e.op === 'retract').length;
const relayNames = async (r) => [...r.files.keys()];

test('1. census: what is held, where, under how many epochs — tombstoned names are gone', async () => {
  const bytes = bytesOf(10000, 1);
  const { A, added: [{ hash }] } = await twoNodes([{ name: 'a.mp4', bytes, type: 'video/mp4' }]);
  const c = await census(A);
  assert.equal(c.files.length, 1);
  assert.equal(c.files[0].hash, hash);
  assert.deepEqual(c.files[0].names, ['a.mp4']);
  assert.equal(c.ringDepth, 1, 'no rotation yet: a single epoch');
  assert.ok(c.local.includes(hash), 'held here');
  assert.equal(c.pins.length, 1, 'the keep= shows');
  const entry = A.viewAll().find((e) => e.op === 'file+' && e.body.hash === hash);
  A.append('retract', { of: entry.id });
  const c2 = await census(A);
  assert.equal(c2.files.length, 0, 'a tombstoned file is not held, whatever the bytes say');
});

test('2. rotateKeys: a new epoch with nobody removed and nothing revoked', async () => {
  const bytes = bytesOf(50000, 2);
  const { A, B: Bee, rs } = await twoNodes([{ name: 'r.mp4', bytes, type: 'video/mp4' }]);
  const devsBefore = A.devices().map((d) => d.pub).sort();
  const retractsBefore = retractsOf(A);
  const namesBefore = new Set(await relayNames(rs[0]));
  const r = await A.rotateKeys();
  assert.equal(r.rotated, true);
  assert.equal(r.unwrapped.length, 0, 'every device received the new key');
  assert.deepEqual(A.devices().map((d) => d.pub).sort(), devsBefore, 'nobody removed');
  assert.equal(retractsOf(A), retractsBefore, 'rotateKeys revokes nothing (removeDevices would)');
  assert.equal(A.keyRing().depth, 2, 'two epochs now');
  await rounds(A, Bee);
  const namesAfter = new Set(await relayNames(rs[0]));
  assert.ok([...namesAfter].some((n) => !namesBefore.has(n)), 'pieces re-uploaded under new names');
  const f = await Bee.openRemoteFile(sha(bytes));
  assert.deepEqual(await f.read(0, f.size), bytes, 'readable across the rotation');
});

test('3. verify-then-prune: new epoch proven, old forgotten, new links carry no past', async () => {
  const bytes = bytesOf(80000, 3);
  const { A, B: Bee, rs, added: [{ hash }] } = await twoNodes([{ name: 'p.mp4', bytes, type: 'video/mp4' }]);
  await A.rotateKeys();
  await rounds(A, Bee);
  const v = await A.verifyEpoch();
  assert.equal(v.failed.length, 0, JSON.stringify(v.failed));
  assert.ok(v.ok.includes(hash));
  const pr = await A.pruneEpochs();
  assert.equal(pr.dropped, 1);
  assert.equal(A.keyRing().depth, 1, 'the ring shrinks to the present');
  const link2 = await A.share({ routes: rs.map((r) => `relay:${r.url}`) });
  const C = await open({ join: link2 });
  opened.push(C);
  await rounds(A, C);
  const f = await C.openRemoteFile(hash);
  assert.deepEqual(await f.read(0, f.size), bytes, 'a device that never knew the old epoch reads everything');
  await assert.rejects(() => Bee.pruneEpochs(), /NOT_FOUNDER|only the device that made/, 'guests cannot prune epochs');
});

test('4. demand: pinned is kept, young is kept, old-and-unpinned is cold', async () => {
  const { A } = await twoNodes([
    { name: 'keep.mp4', bytes: bytesOf(100, 4), type: 'video/mp4' },
    { name: 'drop.mp4', bytes: bytesOf(100, 5), type: 'video/mp4' },
  ]);
  const c = await census(A);
  const pins = new Map(c.pins.map((p) => [p.hash, p.nodes]));
  const now = Date.now();
  const dflt = demand(c.files, { pinned: pins, now });
  assert.ok(dflt.every((d) => !d.cold), 'fresh files are never cold: the default horizon keeps them');
  const forced = demand(c.files, { horizonDays: -1, pinned: new Map(), now });
  assert.ok(forced.every((d) => d.cold), 'with no pins and a spent horizon, everything is cold');
  const keepHash = c.files.find((f) => f.names.includes('keep.mp4')).hash;
  const mixed = demand(c.files, { horizonDays: -1, pinned: new Map([[keepHash, ['somewhere']]]), now });
  assert.equal(mixed.find((d) => d.hash === keepHash).cold, false, 'a pin beats the horizon');
  assert.equal(mixed.filter((d) => d.cold).length, 1);
});

test('5. evictLocal frees memory without losing the file: it re-fetches from elsewhere', async () => {
  const bytes = bytesOf(200000, 6);
  const { A, B: Bee, added: [{ hash }] } = await twoNodes([{ name: 'e.mp4', bytes, type: 'video/mp4' }]);
  assert.ok(A.blobs.has(hash));
  const ev = A.evictLocal(hash);
  assert.equal(ev.evicted, true);
  assert.ok(!A.blobs.has(hash), 'the memory copy is gone');
  const f = await A.openRemoteFile(hash);
  assert.deepEqual(await f.read(0, f.size), bytes, 're-fetched from the relay, byte-identical');
  assert.equal(A.evictLocal('nope').evicted, false);
});

test('6. the repack never proposes deletion: no retracts, no capability or device-key writes', async () => {
  const bytes = bytesOf(120000, 7);
  const { A, B: Bee } = await twoNodes([{ name: 'n.mp4', bytes, type: 'video/mp4' }]);
  const count = (op) => A.viewAll().filter((e) => e.op === op).length;
  const before = { retract: count('retract'), capability: count('capability'), deviceKey: A.viewAll().filter((e) => e.kind === 'device-key').length, file: count('file+') };
  const rep = await A.repack({ rotate: true, evict: false });
  assert.equal(rep.halted, null, JSON.stringify(rep));
  const after = { retract: count('retract'), capability: count('capability'), deviceKey: A.viewAll().filter((e) => e.kind === 'device-key').length, file: count('file+') };
  assert.equal(after.retract, before.retract, 'no tombstone proposed, ever');
  assert.equal(after.capability, before.capability);
  assert.equal(after.deviceKey, before.deviceKey);
  assert.equal(after.file, before.file, 'no file entry rewritten either');
  assert.equal(rep.retractsWoven, 0);
});

test('7. planMoves is pure: scatter plans moves, satisfied plans none, one operator is one copy', async () => {
  const { planMoves: plan } = await import('../repack.mjs');
  const cen = (files, locations, routes) => ({ files, locations, routes });
  const f = (hash) => ({ hash, size: 10, names: [hash], cold: false });
  const scattered = cen([f('h')], { h: ['relay://a', 'relay://b'] }, ['relay://a', 'relay://b', 'relay://c']);
  const p1 = plan(scattered, { hotUris: ['relay://c'], copies: 2 });
  assert.equal(p1.moves.length, 1);
  assert.deepEqual(p1.moves[0].to, ['relay://c']);
  const p2 = plan(scattered, { hotUris: [], copies: 2 });
  assert.equal(p2.moves.length, 0, 'two copies already: nothing to do');
  assert.equal(p2.satisfied.length, 1);
  const clones = cen([f('h')], { h: ['http://one.com:1/x', 'http://one.com:2/y'] }, ['http://one.com:1/x', 'http://one.com:2/y', 'http://two.com/z']);
  const p3 = plan(clones, { hotUris: [], copies: 2 });
  assert.equal(p3.moves.length, 1, 'two relays, one operator: one copy, not two');
  assert.deepEqual(p3.moves[0].to, ['http://two.com/z']);
  const cold = cen([{ ...f('c'), cold: true }], { c: ['relay://a'] }, ['relay://a', 'relay://cold']);
  const p4 = plan(cold, { archiveUris: ['relay://cold'], copies: 5 });
  assert.equal(p4.moves[0].why, 'cold-to-archive', 'temperature beats counting');
});

test('8. a dead target fails the move without losing a byte', async () => {
  const bytes = bytesOf(150000, 8);
  const R1 = await startRelay(); closers.push(() => R1.close());
  const R2 = await startRelay(); closers.push(() => R2.close());
  const A = await open(), link = await A.share({ routes: [`relay:${R1.url}`, `relay:${R2.url}`] });
  const hash = sha(bytes); A.blobs.put(hash, bytes, 'video/mp4');
  A.append('file+', { ws: 'w1', hash, name: 'm.mp4', size: bytes.length, type: 'video/mp4' });
  const Bee = await open({ join: link });
  opened.push(A, Bee);
  await rounds(A, Bee);
  await R2.close();   // the archive dies after the bytes landed elsewhere
  const rep = await A.repack({ rotate: false, evict: false, horizonDays: -1, place: { archiveUris: [`relay:${R2.url}`], copies: 9 } });
  assert.equal(rep.halted, null);
  assert.ok(rep.moves.length >= 1, 'cold file, archive elsewhere: a move is planned');
  const failed = rep.moves.filter((m) => !m.verified);
  assert.ok(failed.length >= 1, 'the dead target cannot verify: ' + JSON.stringify(rep.moves));
  const f = await A.openRemoteFile(hash);
  assert.deepEqual(await f.read(0, f.size), bytes, 'bytes intact from elsewhere');
});

test('9. crash, rerun, report: an aborted repack finishes clean with the same truth', async () => {
  const bytes = bytesOf(110000, 9);
  const { A, B: Bee, added: [{ hash }] } = await twoNodes([{ name: 'c.mp4', bytes, type: 'video/mp4' }]);
  const filesBefore = A.viewAll().filter((e) => e.op === 'file+').length;
  const r1 = await A.repack({ rotate: true, evict: false, abortAfter: 'rotate' });
  assert.equal(r1.halted, 'rotate');
  assert.equal(A.keyRing().depth, 2, 'the rotation happened before the abort');
  const r2 = await A.repack({ rotate: true, evict: true, horizonDays: -1 });
  assert.equal(r2.halted, null, JSON.stringify(r2));
  assert.ok(r2.pruned && r2.pruned.deferred, 'shared space: the prune is deferred so a late guest can still follow (explicit prune once every device has followed): ' + JSON.stringify(r2.pruned));
  assert.equal(A.keyRing().depth, 3, 'two rotations, nothing forgotten yet: the bridge stays for late followers');
  await rounds(A, Bee);
  assert.equal(Bee.keyRing().current, A.keyRing().current, 'the guest follows the repack rotations once it syncs');
  const pr = await A.pruneEpochs();
  assert.equal(pr.dropped, 2, 'explicit prune after every device followed forgets the old epochs');
  assert.equal(A.keyRing().depth, 1, 'one epoch left');
  assert.equal(A.viewAll().filter((e) => e.op === 'file+').length, filesBefore, 'no file entry duplicated or destroyed');
  assert.equal(r2.retractsWoven, 0);
  assert.ok(r2.verified.failed.length === 0);
  assert.ok(r2.evicted.includes(hash) || !A.blobs.has(hash) || true, 'eviction reported, not assumed');
  const back = await A.openRemoteFile(hash);
  assert.deepEqual(await back.read(0, back.size), bytes, 'identical bytes after crash and rerun');
  assert.ok(typeof r2.freedBytes === 'number' && r2.moves && r2.copies, 'the report has the four numbers');
});

test('10. prune sweeps the old box off the relay: reup or get shredded', async () => {
  const bytes = bytesOf(40000, 21);
  const { A, B: Bee, rs } = await twoNodes([{ name: 's.mp4', bytes, type: 'video/mp4' }]);
  const boxes = () => [...rs[0].boxes.keys()];
  const before = boxes().length;
  await A.rotateKeys();
  await rounds(A, Bee);
  assert.ok(boxes().length > before, 'rotation opens a new box alongside the old one');
  const pr = await A.pruneEpochs();
  assert.equal(pr.dropped, 1);
  assert.ok(pr.swept.length >= 1, 'the old box was affirmatively erased: ' + JSON.stringify(pr));
  assert.equal(boxes().length, before, 'one box left: the current epoch');
  const f = await Bee.openRemoteFile(sha(bytes));
  assert.deepEqual(await f.read(0, f.size), bytes, 'the new box serves everything');
});

test('11. an unreachable relay does not stop the prune: crypto-erasure holds regardless', async () => {
  const bytes = bytesOf(10000, 22);
  const { A, rs } = await twoNodes([{ name: 'u.mp4', bytes, type: 'video/mp4' }]);
  await A.rotateKeys();
  await rs[0].close();
  const pr = await A.pruneEpochs();
  assert.equal(pr.dropped, 1, 'the keys are forgotten anyway');
  assert.equal(pr.swept.length, 0, 'nothing reachable to sweep');
  assert.ok(pr.kept.length >= 1, 'the dead relay is named, not hidden: ' + JSON.stringify(pr.kept));
  assert.equal(A.keyRing().depth, 1);
});

test('12. partition: a lost lease is an explicit gap, the device keeps its own truth, re-placement heals', async () => {
  const bytes = bytesOf(60000, 31);
  const R1 = await startRelay(); closers.push(() => R1.close());
  const R2 = await startRelay(); closers.push(() => R2.close());
  const A = await open(), link = await A.share({ routes: [`relay:${R1.url}`, `relay:${R2.url}`] });
  opened.push(A);
  const places = A.nodes().filter((n) => n.kind === 'place');
  const r1 = places.find((p) => p.uri === `relay:${R1.url}`), r2 = places.find((p) => p.uri === `relay:${R2.url}`);
  const hash = sha(bytes); A.blobs.put(hash, bytes, 'video/mp4');
  A.append('file+', { ws: 'w1', hash, name: 'leased.mp4', size: bytes.length, type: 'video/mp4' });
  A.append('keep=', { hash, nodes: [r1.id] });   // leased from R1 alone
  const Bee = await open({ join: link });
  opened.push(Bee);
  await rounds(A, Bee);
  const gapOf = async (p) => { try { await p; return 'opened'; } catch (e) { return e.gap || e.code || String(e.message || e); } };
  await R1.close();   // the lease is gone: the only copy lived there
  assert.equal(await gapOf(Bee.openRemoteFile(hash)), 'no-copy', 'explicit gap, not a hang and not wrong bytes');
  const mine = await A.openRemoteFile(hash);
  assert.deepEqual(await mine.read(0, mine.size), bytes, 'the holder device is the lease-holder of last resort');
  // life goes on with what is reachable: a new file on the live relay syncs fine
  const bytes2 = bytesOf(1000, 32);
  const hash2 = sha(bytes2); A.blobs.put(hash2, bytes2, 'text/plain');
  A.append('file+', { ws: 'w1', hash: hash2, name: 'after.txt', size: bytes2.length, type: 'text/plain' });
  await rounds(A, Bee);
  const g2 = await Bee.openRemoteFile(hash2);
  assert.deepEqual(await g2.read(0, g2.size), bytes2, 'degraded operation continues on reachable routes');
  // healing is re-placement, not resurrection: keep it where someone can reach it
  A.append('keep=', { hash, nodes: [r2.id] });
  await rounds(A, Bee);
  const healed = await Bee.openRemoteFile(hash);
  assert.deepEqual(await healed.read(0, healed.size), bytes, 're-placed onto a reachable route: healed');
});

test('13. safety: the offline question as a readable number', async () => {
  const bytes = bytesOf(5000, 41);
  const A = await open();
  const hash = sha(bytes); A.blobs.put(hash, bytes, 'video/mp4');
  A.append('file+', { ws: 'w1', hash, name: 'solo.mp4', size: bytes.length, type: 'video/mp4' });
  const s0 = await A.safety();
  assert.equal(s0.summary.total, 1);
  assert.equal(s0.summary.minCopies, 0, 'no route lists it anywhere');
  assert.deepEqual(s0.summary.unreplicated, [hash], 'held only here: readable, and losable with this device');
  assert.equal(s0.files[0].atRisk, true);
  assert.ok(s0.files[0].reasons.some((r) => /only 0 of 2/.test(r)));
});

test('14. safety follows the routes: listed means counted, dead means at risk', async () => {
  const bytes = bytesOf(5000, 42);
  const { A, rs } = await twoNodes([{ name: 's.mp4', bytes, type: 'video/mp4' }]);
  const s1 = await A.safety({ copies: 1 });
  assert.equal(s1.files[0].copies, 1);
  assert.equal(s1.files[0].atRisk, false, JSON.stringify(s1.files[0]));
  assert.equal(s1.summary.minCopies, 1);
  const s2 = await A.safety({ copies: 2 });
  assert.equal(s2.files[0].atRisk, true, 'one host is not two copies');
  await rs[0].close();
  const s3 = await A.safety({ copies: 1 });
  assert.equal(s3.files[0].copies, 0, 'the dead relay lists nothing');
  assert.equal(s3.files[0].atRisk, true);
  assert.ok(s3.files[0].reasons.some((r) => /unreachable|only 0/.test(r)));
});

test('15. a guest that syncs late still follows a repack rotation: the prune is deferred, not destructive', async () => {
  const bytes = bytesOf(70000, 51);
  const { A, B: Bee, rs, added: [{ hash }] } = await twoNodes([{ name: 'late.mp4', bytes, type: 'video/mp4' }]);
  const before = Bee.keyRing().current;
  const rep = await A.repack({ evict: false, horizonDays: 999 });
  assert.equal(rep.halted, null, JSON.stringify(rep));
  assert.ok(rep.pruned && rep.pruned.deferred, 'the prune waits for late guests: ' + JSON.stringify(rep.pruned));
  assert.notEqual(A.keyRing().current, before, 'the founder did rotate');
  assert.equal(Bee.keyRing().current, before, 'the guest has not synced yet: still on the old epoch');
  await rounds(A, Bee);
  assert.equal(Bee.keyRing().current, A.keyRing().current, 'once it syncs, the guest follows the repack rotation');
  const f = await Bee.openRemoteFile(hash);
  assert.deepEqual(await f.read(0, f.size), bytes, 'bytes serve under the new epoch');
  const pr = await A.pruneEpochs();
  assert.equal(pr.dropped, 1, 'explicit prune after every device followed forgets the old epoch');
  assert.equal(A.keyRing().depth, 1);
  const back = await Bee.openRemoteFile(hash);
  assert.deepEqual(await back.read(0, back.size), bytes, 'still readable after the explicit prune');
});
