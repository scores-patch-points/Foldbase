// branches.mjs: a view of the data is a function of the log. Synthetic logs, built the way the core builds them (an entry's `seen` is the frontier its writer held),
// so a fork cut, a merge snapshot and concurrent writers can be set up exactly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAIN, BRANCHABLE, branchesOf, visibility, viewOf, compare, headsOf, historyMap } from '../branches.mjs';

function world() {
  const L = []; let n = 0, ts = 1_000_000;
  const frontier = () => { const r = new Set(L.flatMap((e) => [...e.seen, ...e.of])); return L.filter((e) => !r.has(e.id)).map((e) => e.id).sort(); };
  const add = (op, body, { br = null, writer = 'aaaaaaaa.t', of = [], seen = frontier(), addr, ok = true } = {}) => {
    const e = { id: `e${++n}`, op, body, writer, ok, ts: (ts += 1000), of, seen, br, addr: addr || `${op}:${body.id || body.tb + body.rid + body.fid}`, seq: n };
    L.push(e); return e;
  };
  const cell = (rid, v, o) => add('cell=', { tb: 't1', rid, fid: 'f1', v }, { addr: `cell:t1:${rid}:f1`, ...o });
  const row = (id, o) => add('row+', { tb: 't1', id, v: {} }, o);
  const branch = (id, o = {}) => add('branch+', { id, name: `${id} branch`, from: o.from || MAIN }, o);
  const merge = (from, into, o = {}) => add('branch-merge+', { id: `m${++n}`, from, into, take: o.take || 'all' }, { br: into === MAIN ? null : into, of: headsOf(L, from), ...o });
  const names = (v) => v.map((e) => e.id);
  return { L, add, cell, row, branch, merge, names };
}
const sees = (w, view, e) => visibility(w.L, view).visible(e);

test('with no branches the view is the log itself', () => {
  const w = world(); w.row('r1'); w.cell('r1', 1);
  assert.equal(viewOf(w.L), w.L, 'the very same array: nothing is copied or filtered');
  assert.ok(BRANCHABLE.has('cell=') && !BRANCHABLE.has('auto-claim+') && !BRANCHABLE.has('infer+'), 'data is branchable and machinery is not');
});

test('a branch starts from where it was made: what came before is its past, what main did after is not, and its own work is not main\'s', () => {
  const w = world();
  const before = w.cell('r1', 'before');
  const b = w.branch('x');
  const own = w.cell('r1', 'on x', { br: 'x' });
  const later = w.cell('r2', 'main later');                     // main goes on, having seen the branch begin
  assert.deepEqual([before, own, later].map((e) => sees(w, 'x', e)), [true, true, false], 'the branch sees its past and itself, not main\'s later work');
  assert.deepEqual([before, own, later].map((e) => sees(w, MAIN, e)), [true, false, true], 'main does not see the branch');
  assert.ok(sees(w, MAIN, b) && sees(w, 'x', b), 'the record that a branch exists is everyone\'s');
});

test('a write main made without having seen the branch begin is not in the branch\'s past, even if it was written later', () => {
  const w = world();
  const base = w.cell('r1', 'base');
  const concurrent = w.cell('r2', 'elsewhere', { writer: 'bbbbbbbb.t', seen: [base.id] });   // B wrote having seen only `base`
  w.branch('x', { seen: [base.id] });                                                       // A branches having seen only `base`
  assert.equal(sees(w, 'x', concurrent), false, 'neither had seen the other: it is not in the fork');
  assert.equal(sees(w, 'x', base), true);
});

test('machinery belongs to no branch: every view has every claim, device note and run', () => {
  const w = world(); w.branch('x');
  const claim = w.add('auto-claim+', { trigger: 't' }, { addr: 'auto-claim:t' });
  const lateMain = w.add('auto-run+', { id: 'r' }, { addr: 'auto-run:r' });
  assert.ok([claim, lateMain].every((e) => sees(w, 'x', e) && sees(w, MAIN, e)));
});

test('an entry is shown nowhere if its branch is not in the log, was never verified, or does not exist: never main\'s by accident', () => {
  const w = world();
  const stray = w.cell('r1', 'tagged to nothing', { br: 'ghost' });
  w.add('branch+', { id: 'unverified', name: 'u', from: MAIN }, { ok: false });
  const lost = w.cell('r1', 'on an unverified branch', { br: 'unverified' });
  assert.deepEqual([stray, lost].map((e) => sees(w, MAIN, e)), [false, false]);
  assert.equal(viewOf(w.L, 'ghost').length, viewOf(w.L, MAIN).length, 'asking for a branch that does not exist shows main');
  assert.equal(branchesOf(w.L).has('unverified'), false);
});

test('merging into main adopts what the branch had when the merge was written: a snapshot, not a link', () => {
  const w = world();
  w.cell('r0', 'base'); w.branch('x');
  const a = w.cell('r1', 'one', { br: 'x' }), b = w.cell('r2', 'two', { br: 'x' });
  assert.equal(sees(w, MAIN, a), false);
  w.merge('x', MAIN);
  assert.deepEqual([a, b].map((e) => sees(w, MAIN, e)), [true, true], 'both came in');
  const after = w.cell('r3', 'three, after the merge', { br: 'x' });
  assert.equal(sees(w, MAIN, after), false, 'work done on the branch after the merge is not main\'s until it is merged again');
  w.merge('x', MAIN);
  assert.equal(sees(w, MAIN, after), true);
  assert.equal(sees(w, 'x', a) && sees(w, 'x', after), true, 'and the branch still has all its own');
});

test('a merge can take only some entries', () => {
  const w = world(); w.branch('x');
  const a = w.cell('r1', 'one', { br: 'x' }), b = w.cell('r2', 'two', { br: 'x' });
  w.merge('x', MAIN, { take: [a.id] });
  assert.deepEqual([a, b].map((e) => sees(w, MAIN, e)), [true, false]);
});

test('merging main into a branch brings the branch up to date with what main did since', () => {
  const w = world();
  w.cell('r0', 'base'); w.branch('x');
  const mine = w.cell('r1', 'branch work', { br: 'x' });
  const main1 = w.cell('r2', 'main work');
  assert.equal(sees(w, 'x', main1), false);
  w.merge(MAIN, 'x');
  assert.equal(sees(w, 'x', main1), true, 'caught up');
  assert.equal(sees(w, 'x', mine), true);
  const main2 = w.cell('r3', 'main, later still');
  assert.equal(sees(w, 'x', main2), false, 'and only as far as the merge');
});

test('a branch made on a branch stands on it as it was at that moment, and on main as it was at the first fork', () => {
  const w = world();
  const m0 = w.cell('r0', 'main 0'); w.branch('x');
  const x1 = w.cell('r1', 'x 1', { br: 'x' });
  const m1 = w.cell('r2', 'main 1');                            // main after x began
  w.branch('y', { from: 'x' });
  const x2 = w.cell('r3', 'x 2, after y began', { br: 'x' });
  const y1 = w.cell('r4', 'y 1', { br: 'y' });
  assert.deepEqual([m0, x1, m1, x2, y1].map((e) => sees(w, 'y', e)), [true, true, false, false, true], 'y: main and x as they were at its fork, and itself');
  assert.deepEqual([m0, x1, m1, x2, y1].map((e) => sees(w, 'x', e)), [true, true, false, true, false]);
  assert.deepEqual(visibility(w.L, 'y').lineage, ['y', 'x', MAIN]);
});

test('a merge that is itself merged brings what it merged: y into x, then x into main, and y\'s work is main\'s', () => {
  const w = world();
  w.cell('r0', 'base'); w.branch('x'); w.branch('y', { from: 'x' });
  const y1 = w.cell('r1', 'y work', { br: 'y' }), x1 = w.cell('r2', 'x work', { br: 'x' });
  w.merge('y', 'x');
  assert.equal(sees(w, 'x', y1), true);
  assert.equal(sees(w, MAIN, y1), false, 'not yet');
  w.merge('x', MAIN);
  assert.deepEqual([y1, x1].map((e) => sees(w, MAIN, e)), [true, true]);
});

test('a branch taken back is gone from every view, merged work stays, and putting it back restores it', () => {
  const w = world(); const b = w.branch('x');
  const a = w.cell('r1', 'one', { br: 'x' }); w.merge('x', MAIN); const unmerged = w.cell('r2', 'two', { br: 'x' });
  const gone = w.add('retract', { of: b.id, why: 'removed' }, { addr: `retract:${b.id}` });
  assert.equal(branchesOf(w.L).has('x'), false);
  assert.equal(sees(w, MAIN, a), true, 'what was merged is main\'s now');
  assert.equal(sees(w, MAIN, unmerged), false);
  w.add('retract', { of: gone.id, why: 'restore' }, { addr: `retract:${gone.id}` });
  assert.equal(branchesOf(w.L).has('x'), true);
});

test('a retraction made inside a branch is that branch\'s own: it does not take the branch back for everyone', () => {
  const w = world(); const b = w.branch('x');
  w.add('retract', { of: b.id, why: 'sneaky' }, { br: 'x', addr: `retract:${b.id}` });
  assert.equal(branchesOf(w.L).has('x'), true);
});

test('the first branch to take an id keeps it, main is not an id, and one made on a branch that is gone stands on main', () => {
  const w = world();
  w.add('branch+', { id: 'x', name: 'first', from: MAIN });
  w.add('branch+', { id: 'x', name: 'second', from: MAIN });
  w.add('branch+', { id: MAIN, name: 'impostor', from: MAIN });
  w.add('branch+', { id: 'orphan', name: 'o', from: 'nowhere' });
  const bs = branchesOf(w.L);
  assert.equal(bs.get('x').name, 'first'); assert.equal(bs.has(MAIN), false); assert.equal(bs.get('orphan').parent, MAIN);
});

test('compare: what each side has that the other lacks, and where both changed the same thing', () => {
  const w = world();
  w.cell('r1', 'base'); w.branch('x');
  const bx = w.cell('r1', 'branch says', { br: 'x' }), by = w.row('r9', { br: 'x' });
  const mx = w.cell('r1', 'main says'), my = w.cell('r2', 'main only');
  const c = compare(w.L, 'x', MAIN);
  assert.deepEqual(w.names(c.adds), [bx.id, by.id]);
  assert.deepEqual(w.names(c.theirs), [mx.id, my.id]);
  assert.equal(c.conflicts.length, 1);
  assert.deepEqual({ addr: c.conflicts[0].addr, from: c.conflicts[0].from, into: c.conflicts[0].into }, { addr: 'cell:t1:r1:f1', from: bx.id, into: mx.id });
});

test('compare: the same value written on both sides is not a conflict, and nor is deleting the same thing', () => {
  const w = world();
  const r = w.row('r1'); w.branch('x');
  w.cell('r1', 'same', { br: 'x' }); w.cell('r1', 'same');
  w.add('retract', { of: r.id, why: 'a' }, { br: 'x', addr: `retract:${r.id}` }); w.add('retract', { of: r.id, why: 'b' }, { addr: `retract:${r.id}` });
  assert.equal(compare(w.L, 'x', MAIN).conflicts.length, 0);
});

test('after a merge there is nothing left to compare, and two branches compare through what they share', () => {
  const w = world(); w.branch('x'); w.branch('y');
  w.cell('r1', 'x', { br: 'x' }); w.cell('r2', 'y', { br: 'y' });
  const xy = compare(w.L, 'x', 'y');
  assert.equal(xy.adds.length, 1); assert.equal(xy.theirs.length, 1); assert.equal(xy.conflicts.length, 0);
  w.merge('x', MAIN);
  const c = compare(w.L, 'x', MAIN);
  assert.equal(c.adds.length, 0, 'main has everything x has');
});

test('headsOf: the newest entries of a line, which a merge record names so the join shows in the history', () => {
  const w = world(); w.branch('x');
  const a = w.cell('r1', 'a', { br: 'x' }); const b = w.cell('r1', 'b', { br: 'x' });
  assert.deepEqual(headsOf(w.L, 'x'), [b.id], 'a is named by b: only b is a head');
  const m = w.merge('x', MAIN);
  assert.deepEqual(m.of, [b.id]);
  assert.equal(a.id.length > 0, true);
});

test('historyMap: a lane for main and each branch, where each began and merged, and where each device\'s newest change stands', () => {
  const w = world();
  w.cell('r0', 'base'); const b = w.branch('x');
  w.cell('r1', 'x', { br: 'x', writer: 'bbbbbbbb.t' }); w.cell('r2', 'main');
  const m = w.merge('x', MAIN);
  const h = historyMap(w.L, { self: 'aaaaaaaa', deviceOf: (x) => String(x).split('.')[0] });
  assert.deepEqual(h.lanes.map((l) => [l.id, l.count]), [[MAIN, 2], ['x', 1]]);
  assert.equal(h.lanes[1].parent, MAIN); assert.equal(typeof h.lanes[1].forkAt, 'number');
  assert.deepEqual(h.merges.map((x) => [x.from, x.into, x.take]), [['x', MAIN, 'all']]);
  assert.equal(h.merges[0].id, m.id);
  const byDev = Object.fromEntries(h.devices.map((d) => [d.device, d]));
  assert.equal(byDev.bbbbbbbb.lane, 'x'); assert.equal(byDev.aaaaaaaa.lane, MAIN); assert.equal(byDev.aaaaaaaa.self, true);
  assert.equal(b.id.length > 0, true);
});
