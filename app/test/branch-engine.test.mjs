// Branching histories and the sync map through real spaces: devices over a real relay, the page's own fold() as the oracle of what a line of the history shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { actions, bin, restore } from '../history.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const oracleSrc = fs.readFileSync(path.join(here, 'oracle-fold.js'), 'utf8');
const pageState = (space) => new Function('LOG', `${oracleSrc}; return fold;`)(space.view())();
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
const open = async (extra = {}, b = mk()) => { const sp = await openSpace({ name: 'eodb', ...b, cells, autosync: false, ...extra }); opened.push(sp); return sp; };
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });

async function world(n = 2, onePerson = false) {
  const r = await startRelay({ port: 0 }); relays.push(r);
  const A = await open(); A.append('ws+', { id: 'w1', name: 'Work' }); A.append('tb+', { id: 't1', ws: 'w1', name: 'Contracts' }); A.append('fld+', { tb: 't1', id: 'f1', n: 'Amount', t: 'number' });
  A.append('row+', { tb: 't1', id: 'r1', v: { f1: 1 } }); A.append('row+', { tb: 't1', id: 'r2', v: { f1: 2 } });
  const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle(); await A.syncOnce();
  const rest = []; for (let i = 1; i < n; i++) rest.push(await open({ join: link }));
  if (onePerson) {   // both devices are one person's: a row is changed by nobody but whoever wrote it (whose.mjs)
    const pass = async () => { for (let i = 0; i < 2; i++) for (const s of [...rest, A]) { await s.settle(); await s.syncOnce(); } };
    await pass(); for (const D of rest) { assert.equal(await A.verifyMember(D.devicePub, await D.myCode()), true); await A.markMine(D.devicePub); } await pass(); await pass();
  }
  return { all: [A, ...rest], link, relay: r };
}
const sync = async (...s) => { for (const x of s) { await x.settle(); await x.syncOnce(); } };
const rows = (space) => Object.fromEntries((pageState(space).tb[0]?.r || []).map((r) => [r.id, r.v.f1]));
const edit = (space, rid, v) => space.append('cell=', { tb: 't1', rid, fid: 'f1', v });

test('with no branch, nothing changes: the view is every entry and nothing is tagged', async () => {
  const { all: [A] } = await world(1);
  assert.equal(A.branch.open, 'main');
  assert.deepEqual(A.branch.list().map((b) => [b.id, b.open]), [['main', true]]);
  assert.ok(A.view().every((e) => e.br === null));
  assert.deepEqual(A.view().map((e) => e.id), A.viewAll().map((e) => e.id));
});

test('a branch: what is written on it stays on it, main is as it was, and opening main again shows exactly that', async () => {
  const { all: [A] } = await world(1);
  const b = await A.branch.create({ name: 'what if' });
  assert.equal(A.branch.open, b.id);
  edit(A, 'r1', 100); A.append('row+', { tb: 't1', id: 'r3', v: { f1: 3 } });
  assert.deepEqual(rows(A), { r1: 100, r2: 2, r3: 3 }, 'on the branch');
  A.branch.checkout('main');
  assert.deepEqual(rows(A), { r1: 1, r2: 2 }, 'on main: untouched');
  const lines = Object.fromEntries(A.branch.list().map((x) => [x.name, x.own]));
  assert.equal(lines['what if'], 2, 'two changes were written on it'); assert.ok(lines.main >= 5, 'and main\'s own are untouched');
  assert.ok(A.viewAll().some((e) => e.br === b.id && e.op === 'cell='), 'the entry is in the log, tagged');
  assert.ok(!A.view().some((e) => e.br === b.id), 'and not in main\'s view');
});

test('the open line is this device\'s choice and survives closing it; a branch taken back sends the device to main', async () => {
  const b = mk();
  const A = await open({}, b); A.append('ws+', { id: 'w1', name: 'W' });
  const x = await A.branch.create({ name: 'x' }); A.append('ws+', { id: 'w2', name: 'on x' });
  await A.settle();   // written to disk, as the page does before it lets go
  A.close();
  const A2 = await open({}, b);
  assert.equal(A2.branch.open, x.id, 'reopened where it was');
  assert.deepEqual(A2.view().filter((e) => e.op === 'ws+').map((e) => e.body.id), ['w1', 'w2']);
  await A2.branch.remove(x.id);
  assert.equal(A2.branch.open, 'main');
  assert.deepEqual(A2.view().filter((e) => e.op === 'ws+').map((e) => e.body.id), ['w1']);
});

test('two devices: a branch made on one is listed on the other, is not in its main, and can be opened and added to there', async () => {
  const { all: [A, G] } = await world(2, true);
  const b = await A.branch.create({ name: 'draft' }); edit(A, 'r1', 111);
  await sync(A, G);
  assert.deepEqual(rows(G), { r1: 1, r2: 2 }, 'G\'s main is untouched');
  assert.deepEqual(G.branch.list().map((x) => x.name), ['main', 'draft']);
  G.branch.checkout(b.id);
  assert.deepEqual(rows(G), { r1: 111, r2: 2 }, 'G opens the branch and sees A\'s work on it');
  edit(G, 'r2', 222);
  await sync(G, A);
  assert.deepEqual(rows(A), { r1: 111, r2: 222 }, 'A, still on the branch, sees G\'s work');
  A.branch.checkout('main'); assert.deepEqual(rows(A), { r1: 1, r2: 2 });
});

test('merge: the branch\'s work arrives in main on every device, and not before', async () => {
  const { all: [A, G] } = await world(2);
  const b = await A.branch.create({ name: 'draft' }); edit(A, 'r1', 111); A.append('row+', { tb: 't1', id: 'r3', v: { f1: 3 } });
  await sync(A, G);
  G.branch.checkout('main');
  const plan = G.branch.compare(b.id, 'main');
  assert.equal(plan.adds.length, 2); assert.equal(plan.conflicts.length, 0);
  const done = await G.branch.merge({ from: b.id, into: 'main' });
  assert.equal(done.adopted, 2);
  assert.deepEqual(rows(G), { r1: 111, r2: 2, r3: 3 });
  await sync(G, A); A.branch.checkout('main');
  assert.deepEqual(rows(A), { r1: 111, r2: 2, r3: 3 }, 'A\'s main has it too');
  assert.equal(G.branch.compare(b.id, 'main').adds.length, 0, 'nothing is left to merge');
  const words = actions(A.view()).map((a) => `${a.verb} ${a.what}`);
  assert.ok(words.some((w) => /^Created branch/.test(w)) && words.some((w) => /^Merged “draft” into main/.test(w)), words.join(' | '));   // regex-ok: asserting on our own labels
});

test('a conflict stops the merge and names the place; naming a side settles it the same way on every device, whichever side', async () => {
  for (const side of ['from', 'into']) {
    const { all: [A, G] } = await world(2, true);
    const b = await A.branch.create({ name: 'x' }); edit(A, 'r1', 'branch'); await sync(A, G);
    G.branch.checkout('main'); edit(G, 'r1', 'main'); await sync(G, A);
    const err = await G.branch.merge({ from: b.id, into: 'main' }).then(() => null, (e) => e);
    assert.equal(err.code, 'CONFLICTS');
    assert.deepEqual(err.conflicts.map((c) => c.addr), ['cell:t1:r1:f1']);
    assert.deepEqual(rows(G), { r1: 'main', r2: 2 }, 'nothing was merged');
    await G.branch.merge({ from: b.id, into: 'main', resolve: { 'cell:t1:r1:f1': side } });
    const want = side === 'from' ? 'branch' : 'main';
    await sync(G, A); A.branch.checkout('main');
    assert.equal(rows(G).r1, want, `G, ${side} wins`); assert.equal(rows(A).r1, want, `A, ${side} wins`);
  }
});

test('deleting on a branch hides it there only; merging brings the deletion', async () => {
  const { all: [A] } = await world(1);
  const row = A.view().find((e) => e.op === 'row+' && e.body.id === 'r2');
  const b = await A.branch.create({ name: 'tidy' });
  A.append('retract', { of: row.id });
  assert.deepEqual(rows(A), { r1: 1 });
  A.branch.checkout('main'); assert.deepEqual(rows(A), { r1: 1, r2: 2 }, 'main still has it');
  await A.branch.merge({ from: b.id, into: 'main' });
  assert.deepEqual(rows(A), { r1: 1 });
});

test('machinery written while a branch is open belongs to no branch, and an older device\'s untagged entries are main\'s', async () => {
  const { all: [A, G] } = await world(2, true);
  const b = await A.branch.create({ name: 'x' });
  A.append('auto-claim+', { trigger: 'tr', worker: A.writer }); A.append('dev=', { device: 'ffffffffffffffff', alwaysOn: true });
  assert.ok(A.viewAll().filter((e) => e.op === 'auto-claim+' || e.op === 'dev=').every((e) => e.br === null), 'untagged');
  await sync(A, G); G.branch.checkout('main');
  assert.ok(G.view().some((e) => e.op === 'auto-claim+'), 'main has the claim');
  // a device that knows nothing of branches writes an ordinary entry
  G.weaveRaw({ cell: 'DEF·Figure', kind: 'cell-set', addr: 'cell:t1:r2:f1', body: { tb: 't1', rid: 'r2', fid: 'f1', v: 'from an old device' } }); await sync(G, A);
  assert.equal(rows(G).r2, 'from an old device');
  A.branch.checkout('main'); assert.equal(rows(A).r2, 'from an old device', 'it is main\'s, on every device');
  assert.ok(b.id);
});

test('a file added on a branch is not in main\'s view, but its bytes are kept and never let go', async () => {
  const { all: [A] } = await world(1);
  const bytes = new TextEncoder().encode('only on the branch'), hash = A.sha(bytes);
  await A.branch.create({ name: 'files' });
  A.blobs.put(hash, bytes, 'text/plain'); A.append('file+', { ws: 'w1', hash, name: 'draft.txt', size: bytes.length, type: 'text/plain', at: 'Today' });
  A.branch.checkout('main');
  assert.ok(!A.view().some((e) => e.op === 'file+'), 'not a file of main');
  await A.sweepTombstones();
  assert.ok(A.blobs.has(hash), 'the bytes are still here');
  assert.ok(A.viewAll().some((e) => e.op === 'file+' && e.body.hash === hash));
});

test('the same file held by main and by a branch: deleting main\'s copy for good must not destroy the bytes the branch still holds', async () => {
  const { all: [A] } = await world(1);
  const bytes = new TextEncoder().encode('shared bytes'), hash = A.sha(bytes), meta = { ws: 'w1', hash, size: bytes.length, type: 'text/plain', at: 'Today' };
  A.blobs.put(hash, bytes, 'text/plain');
  const onMain = A.append('file+', { ...meta, name: 'main copy.txt' });
  await A.branch.create({ name: 'keeps it' });
  A.append('file+', { ...meta, name: 'branch copy.txt' });
  A.branch.checkout('main');
  A.append('tomb+', { of: onMain.id, kind: 'file' }); await A.settle();   // main deletes its copy for good
  await A.sweepTombstones();
  assert.ok(A.blobs.has(hash), 'the branch\'s copy still needs the bytes');
});

test('holdings: the log is the same everywhere but the bytes need not be, so a file held elsewhere is "read on demand", never "behind"', async () => {
  const { all: [A] } = await world(1);
  const mkFile = (name, text, type, hold) => { const bytes = new TextEncoder().encode(text), hash = A.sha(bytes); if (hold) A.blobs.put(hash, bytes, type); A.append('file+', { ws: 'w1', hash, name, size: bytes.length, type, at: 'Today' }); return hash; };
  mkFile('notes.txt', 'held here', 'text/plain', true);
  mkFile('film.mp4', 'x'.repeat(5000), 'video/mp4', false);            // the bytes live on another device
  mkFile('film2.mp4', 'y'.repeat(7000), 'video/mp4', false);
  mkFile('song.mp3', 'z'.repeat(300), 'audio/mpeg', true);
  const h = A.holdings();
  assert.equal(h.policy, 'asked');
  assert.deepEqual([h.files, h.here.files, h.bytes, h.here.bytes], [4, 2, 9 + 5000 + 7000 + 300 + 0, 9 + 300].map((n, i) => (i === 2 ? 12309 : n)));
  assert.deepEqual([h.kinds.video.files, h.kinds.video.here, h.kinds.video.bytes], [2, 0, 12000]);
  assert.deepEqual([h.kinds.audio.files, h.kinds.audio.here], [1, 1]);
  assert.deepEqual([h.kinds.other.files, h.kinds.other.here], [1, 1]);
  // the sync map never counts bytes: nothing here makes a device behind
  assert.equal(A.syncMap().level, 'solo');
  // a file that is retracted, or only derived, is not counted
  const gone = A.view().find((e) => e.op === 'file+' && e.body.name === 'film2.mp4');
  A.append('retract', { of: gone.id }); A.append('file+', { ws: 'w1', hash: 'd'.repeat(64), name: 'a kept copy', size: 99, type: 'video/mp4', derived: true, at: 'Today' });
  assert.equal(A.holdings().files, 3);
  assert.equal(A.holdings().kinds.video.files, 1);
});

test('holdings: the same bytes added twice are one file, and a file on an unmerged branch is counted too (its bytes are kept)', async () => {
  const { all: [A] } = await world(1);
  const bytes = new TextEncoder().encode('same'), hash = A.sha(bytes); A.blobs.put(hash, bytes, 'text/plain');
  A.append('file+', { ws: 'w1', hash, name: 'one.txt', size: 4, type: 'text/plain', at: 'Today' }); A.append('file+', { ws: 'w1', hash, name: 'two.txt', size: 4, type: 'text/plain', at: 'Today' });
  assert.equal(A.holdings().files, 1, 'content-addressed: one file');
  const other = new TextEncoder().encode('only on a branch'), oh = A.sha(other); await A.branch.create({ name: 'b' }); A.blobs.put(oh, other, 'text/plain');
  A.append('file+', { ws: 'w1', hash: oh, name: 'b.txt', size: other.length, type: 'text/plain', at: 'Today' });
  A.branch.checkout('main');
  assert.equal(A.holdings().files, 2, 'held bytes are counted whichever line is open');
});

test('a mirror may look at branches but not make one; a branch cannot start from nowhere, be named nothing, or merge into itself', async () => {
  const { all: [A], relay } = await world(1);
  const M = await open({ join: await A.mirrorLink({ routes: [`relay:${relay.url}`] }) });
  await assert.rejects(M.branch.create({ name: 'x' }), (e) => e.code === 'READ_ONLY');
  assert.deepEqual(M.branch.list().map((b) => b.id), ['main']);
  await assert.rejects(A.branch.create({ name: '  ' }), (e) => e.code === 'BAD_BRANCH');
  await assert.rejects(A.branch.create({ name: 'x', from: 'ghost' }), (e) => e.code === 'NO_BRANCH');
  const b = await A.branch.create({ name: 'x' });
  await assert.rejects(A.branch.merge({ from: b.id, into: b.id }), (e) => e.code === 'BAD_MERGE');
  await assert.rejects(A.branch.merge({ from: 'ghost', into: 'main' }), (e) => e.code === 'NO_BRANCH');
  assert.throws(() => A.branch.checkout('ghost'), (e) => e.code === 'NO_BRANCH');
});

test('a branch taken back is in the bin, and bringing it back brings its work back', async () => {
  const { all: [A] } = await world(1);
  const b = await A.branch.create({ name: 'oops' }); edit(A, 'r1', 'x');
  await A.branch.remove(b.id);
  assert.deepEqual(A.branch.list().map((x) => x.id), ['main']);
  const item = bin(A.view()).find((i) => i.kind === 'branch');
  assert.equal(item.name, 'oops');
  const r = restore(item); A.append(r.op, r.body); await A.settle();
  assert.deepEqual(A.branch.list().map((x) => x.name), ['main', 'oops']);
  A.branch.checkout(b.id); assert.equal(rows(A).r1, 'x');
});

test('a branch taken back and restored is there on a fresh engine over the same log too (a restore is a withdrawal of the withdrawal)', async () => {
  const b = mk();
  const A = await open({}, b);
  A.append('ws+', { id: 'w1', name: 'W' }); A.append('tb+', { id: 't1', ws: 'w1', name: 'T' }); A.append('fld+', { tb: 't1', id: 'f1', n: 'N', t: 'text' });
  const br = await A.branch.create({ name: 'oops' });
  await A.branch.remove(br.id);
  const item = bin(A.view()).find((i) => i.kind === 'branch');
  const r = restore(item); A.append(r.op, r.body); await A.settle();
  assert.deepEqual(A.branch.list().map((x) => x.name), ['main', 'oops'], 'the running engine has it');
  const F = await open({}, b);
  assert.deepEqual(F.branch.list().map((x) => x.name), ['main', 'oops'], 'a fresh engine over the same log has it too (access.mjs: effective retractions only)');
});

test('a withdrawal this device signs takes the entry out at once, matching a fresh engine (signNow applies the same rule as verifyAccess)', async () => {
  const b = mk();
  const A = await open({}, b);
  A.append('ws+', { id: 'w1', name: 'W' }); A.append('tb+', { id: 't1', ws: 'w1', name: 'T' }); A.append('fld+', { tb: 't1', id: 'f1', n: 'N', t: 'text' });
  A.append('row+', { tb: 't1', id: 'gone', v: { f1: 1 } });
  const gone = A.viewAll().find((e) => e.op === 'row+' && e.body.id === 'gone');
  assert.equal(gone.ok, false, 'control: written, not yet signed, so not counted');
  A.append('retract', { of: gone.id });
  await A.settle();   // signs the withdrawal; signNow must take the target out, not only add the retraction
  const running = A.viewAll().find((e) => e.op === 'row+' && e.body.id === 'gone');
  const F = await open({}, b);
  const fresh = F.viewAll().find((e) => e.op === 'row+' && e.body.id === 'gone');
  assert.equal(running.ok, false, 'the running engine has the withdrawn entry out, without a recompute being asked');
  assert.equal(fresh.ok, false, 'a fresh engine agrees');
  assert.equal(running.ok, fresh.ok, 'the two agree');
});

test('the sync map: a device is in step once its words show it saw everything, behind as soon as there is more it has not shown it saw, and in step again when it writes', async () => {
  const { all: [A, G] } = await world(2);
  await sync(A, G);
  const dev = (m, who) => m.devices.find((d) => d.device === who.network().self);
  let m = A._syncMapEveryone();
  assert.equal(dev(m, G).writes, 0, 'G has made no change of its own');
  assert.ok(dev(m, G).heardAt, 'but it has spoken: a joined device writes its own housekeeping, which shows what it had seen');
  assert.equal(dev(m, G).level, 'in-sync'); assert.equal(m.level, 'in-sync');
  A.append('ws+', { id: 'w3', name: 'more from A' }); A.append('ws+', { id: 'w4', name: 'and more' }); await sync(A, G);
  m = A._syncMapEveryone();
  assert.equal(dev(m, G).level, 'behind'); assert.equal(dev(m, G).lag, 2, 'two changes it has not shown it saw'); assert.equal(m.level, 'behind');
  assert.deepEqual(dev(m, G).lagging.map((x) => x.kind), ['ws', 'ws']);
  G.append('ws+', { id: 'w5', name: 'G catches up' }); await sync(G, A);
  m = A._syncMapEveryone();
  assert.equal(dev(m, G).level, 'in-sync'); assert.equal(dev(m, G).writes, 1);
  assert.equal(G._syncMapEveryone().devices.find((d) => d.self).device, G.network().self, 'and each device sees itself as itself');
  assert.ok(A._syncMapEveryone().network.routes >= 1 && A._syncMapEveryone().network.up >= 1, 'the routes it reaches are in the map');
});

test('a space with one device is solo: only itself is on the map', async () => {
  const { all: [A] } = await world(1);
  const m = A.syncMap();
  assert.deepEqual(m.devices.map((d) => d.self), [true], 'alone: only itself');
  assert.equal(m.level, 'solo');
});

test('the sync map from a real mirror: a view-only device is listed as a mirror, not as behind, however much has been written since it joined', async () => {
  const { all: [A], relay } = await world(1);
  const M = await open({ join: await A.mirrorLink({ routes: [`relay:${relay.url}`] }) });
  await sync(M, A);
  for (let i = 0; i < 4; i++) A.append('ws+', { id: `x${i}`, name: `after ${i}` });
  await sync(A, M, A);
  const m = A.syncMap(), mir = m.devices.find((d) => d.device === M.network().self);
  assert.ok(mir, 'the mirror is on the map');
  assert.equal(mir.level, 'mirror');
  assert.equal(m.level, 'mirrors');
  assert.equal(m.counts.behind, 0);
});

test('the history map: lanes for main and a branch, where the branch began, the merge, and where each device stands', async () => {
  const { all: [A, G] } = await world(2);
  const b = await A.branch.create({ name: 'x' }); edit(A, 'r1', 'x'); await sync(A, G);
  G.branch.checkout('main'); await G.branch.merge({ from: b.id, into: 'main' }); await sync(G, A);
  const h = A.historyMap();
  assert.deepEqual(h.lanes.map((l) => l.id), ['main', b.id]);
  assert.equal(h.merges.length, 1); assert.equal(h.merges[0].from, b.id);
  assert.ok(h.lanes[1].forkAt > 0 && h.lanes[1].xs.length === 1);
  assert.ok(h.devices.some((d) => d.self && d.lane === b.id), 'A\'s newest change is on the branch');
});
