// Contested places, in the page's own terms (app/contested.mjs). When two devices change the same place before either has seen the other's change, both changes are kept in the log and the page's fold
// shows one of them and says nothing. These tests are about the model that finds those places and writes the person's choice. The page's own fold (the FOLD section of index.html, run in a vm as
// page-fold.test.mjs does) is the oracle for what the page shows; an independent brute-force reading of the causal order (every entry's whole ancestry as a set) is the oracle for what is contested.
// A world of writers: each knows some of the entries, and an entry's `seen` is the heads of what its writer knew, as in pharos (core.mjs: weave puts the whole frontier in `seen`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../contested.mjs';
import { seeded } from './fixtures/page-fold-ops.mjs';
import { foldOf, A, A2, B, Cw, S, world, scaffold, edit, cell, put, shownBlock } from './fixtures/contested-world.mjs';

const { contested, settle, elsewhere, GAPS } = C;
const read = (w, log = w.L, o = {}) => contested(log, foldOf(log), o);

test('1. two devices edit the same block at once: it is listed with both texts, who and when, and which one the page shows', () => {
  const w = scaffold(); const a = edit(w, A, 'alpha'), b = edit(w, B, 'beta'); w.syncAll();
  const D = foldOf(w.L), got = contested(w.L, D, { self: A });
  assert.equal(got.length, 1, 'one place is contested');
  const p = got[0];
  assert.deepEqual([p.kind, p.id, p.where], ['block', 'block:d1:b1', { doc: 'd1', block: 'b1' }]);
  assert.equal(p.label.doc, 'Plan', 'the page\'s own name for the document');
  assert.deepEqual(p.versions.map((v) => v.text).sort(), ['alpha', 'beta'], 'both texts');
  const va = p.versions.find((v) => v.text === 'alpha'), vb = p.versions.find((v) => v.text === 'beta');
  assert.deepEqual(va.entries.map((e) => [e.id, e.writer, e.device, e.at, e.who]), [[a.id, A, 'aaaa1111', a.ts, 'here']], 'who and when, and that it is this device');
  assert.deepEqual(vb.entries.map((e) => [e.id, e.writer, e.device, e.at, e.who]), [[b.id, B, 'bbbb2222', b.ts, 'other']]);
  assert.deepEqual(p.heads, [a.id, b.id].sort(), 'the entries a choice has to come after');
  assert.equal(p.versions[p.shown].text, shownBlock(D), 'the version marked as shown is the one the page\'s own fold shows');
  assert.equal(shownBlock(D), 'beta', 'and (positive control for that check) it is the later of the two, which is what the fold keeps');
  assert.deepEqual(p.versions.map((v) => v.entries[0].id), [a.id, b.id].sort(), 'versions come in a fixed order (by entry id), the same on every device');
});

test('2. an edit that SAW the other is not a clash: it is a later edit (and without the sight, the same pair is listed)', () => {
  const w = scaffold(); edit(w, A, 'alpha'); edit(w, B, 'beta'); w.syncAll();
  assert.equal(read(w).length, 1, 'positive control: written unseen, the pair is listed');
  const v = scaffold(); edit(v, A, 'alpha'); v.sync(A, B); edit(v, B, 'beta');
  assert.deepEqual(read(v), [], 'B saw A\'s edit first, so its edit is later, not a rival');
  const u = scaffold(); edit(u, A, 'alpha'); edit(u, B, 'beta'); u.syncAll(); edit(u, A, 'gamma');
  assert.deepEqual(read(u), [], 'a third edit that saw both ends it');
});

test('3. a place edited twice by one device is not a clash; two windows of one device at once are', () => {
  const w = scaffold(); edit(w, A, 'one'); edit(w, A, 'two'); edit(w, A, 'three'); w.syncAll();
  assert.deepEqual(read(w), [], 'one writer\'s edits are in a line');
  const x = scaffold(); edit(x, A, 'in one window'); edit(x, A2, 'in the other'); x.syncAll();
  const got = read(x, x.L, { self: A });
  assert.equal(got.length, 1, 'positive control: two windows of the same device, unseen by each other, clash');
  assert.deepEqual(got[0].versions.map((v) => v.entries[0].who).sort(), ['here', 'window'], 'and it says which is this window and which is another window of this device');
});

test('4. a settled place is no longer listed, on any device that holds the choice; the page then shows the choice', () => {
  for (const pick of [{ version: 0 }, { version: 1 }, { text: 'a text of my own' }]) {
    const w = scaffold(); edit(w, A, 'alpha'); edit(w, B, 'beta'); w.syncAll();
    const p = read(w)[0]; assert.ok(p, 'positive control: it is listed before the choice');
    const s = settle(p, pick);
    assert.equal(s.op, 'blk=');
    const want = pick.text !== undefined ? pick.text : p.versions[pick.version].text;
    assert.deepEqual(s.body, { doc: 'd1', id: 'b1', x: want, h: null }, 'an ordinary edit of the block, like any the page writes');
    assert.deepEqual(s.of, p.heads, 'it cites every entry it settles, so it is after them all');
    // another device settles; the choice reaches A and B
    const e = w.add(S, s.op, s.body, s.of);
    for (const who of [S, A, B]) { w.sync(who, S); const log = w.viewOf(who); assert.deepEqual(contested(log, foldOf(log)), [], `${who} no longer sees it as contested`); }
    assert.equal(shownBlock(foldOf(w.L)), want, 'and the page shows the choice');
    assert.ok(w.byId.get(e.id));
  }
  // before it arrives a device still sees the clash: nothing is hidden by deciding somewhere else
  const w = scaffold(); edit(w, A, 'alpha'); edit(w, B, 'beta'); w.sync(A, B);
  const p = read(w, w.viewOf(A))[0]; put(w, S, settle(p, { version: 0 }));
  assert.equal(read(w, w.viewOf(A)).length, 1, 'a device that has not received the choice yet still lists the place');
});

test('5. a table cell: two devices set one cell at once, it is listed with both values; another cell of the same row is not a clash', () => {
  const w = scaffold(); cell(w, A, 'ten'); cell(w, B, 'twenty'); w.syncAll();
  const D = foldOf(w.L), got = contested(w.L, D, { self: B });
  assert.equal(got.length, 1);
  const p = got[0];
  assert.deepEqual([p.kind, p.id, p.where], ['cell', 'cell:t1:r1:f1', { tb: 't1', row: 'r1', field: 'f1' }]);
  assert.deepEqual([p.label.table, p.label.field, p.label.row], ['Budget', 'Amount', 'Row 1'], 'the page\'s names: the table, the column, and the row (by number here: the first column is the one in question)');
  const second = scaffold(); cell(second, A, 'x', 'f2'); cell(second, B, 'y', 'f2'); second.syncAll();
  assert.equal(read(second)[0].label.row, 'one', 'a row is named by what its first column says');
  assert.deepEqual(p.versions.map((v) => v.value).sort(), ['ten', 'twenty']);
  assert.equal(p.versions[p.shown].value, D.tb[0].r[0].v.f1, 'the shown value is the one in the page\'s fold');
  assert.deepEqual(p.versions.map((v) => v.entries[0].who).sort(), ['here', 'other']);
  const v = scaffold(); cell(v, A, 'ten', 'f1'); cell(v, B, 'twenty', 'f2'); v.syncAll();
  assert.deepEqual(read(v), [], 'different cells of one row do not clash');
  const u = scaffold(); cell(u, A, 'ten'); u.sync(A, B); cell(u, B, 'twenty');
  assert.deepEqual(read(u), [], 'a cell set by a device that had seen the other\'s value is a later edit');
  const s = settle(p, { version: 0 }); assert.equal(s.op, 'cell='); assert.deepEqual(s.body, { tb: 't1', rid: 'r1', fid: 'f1', v: p.versions[0].value }); assert.deepEqual(s.of, p.heads);
  w.sync(S, A); w.sync(S, B); w.add(S, s.op, s.body, s.of); w.syncAll();
  assert.deepEqual(read(w), [], 'settled, on every device'); assert.equal(foldOf(w.L).tb[0].r[0].v.f1, p.versions[0].value);
  const t = settle(p, { value: 42 }); assert.equal(t.body.v, 42, 'a value of the person\'s own is an edit too');
});

test('6. a retraction is not a false clash: a retracted side leaves nothing to clash, the retraction is not a version, and taking it back brings the clash back', () => {
  const w = scaffold(); const a = edit(w, A, 'alpha'); const b = edit(w, B, 'beta'); w.syncAll();
  assert.equal(read(w).length, 1, 'positive control: both sides stand');
  const r = w.retract(B, b); w.syncAll();
  assert.deepEqual(read(w), [], 'B took its edit back: one side is left');
  assert.equal(shownBlock(foldOf(w.L)), 'alpha', 'and the page agrees: it shows the one that stands');
  const back = w.retract(B, r); w.syncAll();
  const got = read(w); assert.equal(got.length, 1, 'taking the retraction back (the undo of an undo) brings the clash back');
  assert.ok(got[0].versions.every((v) => v.entries.every((e) => [a.id, b.id].includes(e.id))), 'only the two edits are versions, never the retractions');
  const x = scaffold(); edit(x, A, 'alpha'); const y = edit(x, B, 'beta'); x.syncAll(); x.tomb(A, y); x.syncAll();
  assert.deepEqual(read(x), [], 'an edit erased for good is not a rival either');
  assert.ok(back);
});

test('7. two devices that wrote the same words do not clash; a different way of marking them up does', () => {
  const w = scaffold(); edit(w, A, 'same words'); edit(w, B, 'same words'); w.syncAll();
  assert.deepEqual(read(w), [], 'agreeing edits are one version');
  const v = scaffold(); edit(v, A, 'same words'); edit(v, B, 'same words', '<b>same words</b>'); v.syncAll();
  assert.equal(read(v).length, 1, 'positive control: the same words with different marking are two versions');
  const u = scaffold(); edit(u, A, 'x'); edit(u, B, 'y'); edit(u, Cw, 'x'); u.syncAll();
  const p = read(u)[0]; assert.equal(p.versions.length, 2, 'three edits, two different texts'); assert.equal(p.versions.find((x) => x.text === 'x').entries.length, 2, 'and the text two devices agree on lists both');
  assert.equal(p.heads.length, 3, 'a choice still comes after all three');
});

test('8. only the text counts: a tick-box or a style set on the other side at once is not a text clash, and does not hide one', () => {
  const w = scaffold(); edit(w, A, 'alpha'); w.add(B, 'blk=', { doc: 'd1', id: 'b1', done: true }); w.syncAll();
  assert.deepEqual(read(w), [], 'a tick and a text change do not contradict each other (the page keeps both)');
  assert.equal(foldOf(w.L).docs[0].blocks[0].done, true); assert.equal(shownBlock(foldOf(w.L)), 'alpha');
  const v = scaffold(); edit(v, A, 'alpha'); edit(v, B, 'beta'); v.syncAll(); assert.equal(read(v).length, 1, 'positive control');
  v.add(Cw, 'blk=', { doc: 'd1', id: 'b1', done: true });   // a device that has both, ticks the box
  assert.equal(read(v).length, 1, 'ticking the box did not choose between the texts: still listed');
  const u = scaffold(); u.add(A, 'blk=', { doc: 'd1', id: 'b1', done: true }); u.add(B, 'blk=', { doc: 'd1', id: 'b1', done: false }); u.syncAll();
  assert.deepEqual(read(u), [], 'typed gap, shown by this: a tick-box set to different things is not presented (GAPS says so)');
});

test('9. a block or cell the page does not show is not listed (its document or row was deleted), and one it shows is', () => {
  const w = scaffold(); edit(w, A, 'alpha'); edit(w, B, 'beta'); cell(w, A, 'ten'); cell(w, B, 'twenty'); w.syncAll();
  assert.equal(read(w).length, 2, 'positive control: the block and the cell are both listed');
  const v = scaffold(); edit(v, A, 'alpha'); edit(v, B, 'beta'); cell(v, A, 'ten'); cell(v, B, 'twenty'); v.syncAll();
  const doc = v.L.find((e) => e.op === 'doc+'), row = v.L.find((e) => e.op === 'row+');
  v.retract(A, doc); v.syncAll();
  assert.deepEqual(read(v).map((p) => p.kind), ['cell'], 'the document is deleted: its block clash is gone from the page, so from the list');
  v.retract(A, row); v.syncAll();
  assert.deepEqual(read(v), [], 'and the row too');
  const u = scaffold(); edit(u, A, 'alpha'); edit(u, B, 'beta'); u.syncAll(); const blk = u.L.find((e) => e.op === 'blk+'); u.retract(A, blk); u.syncAll();
  assert.deepEqual(read(u), [], 'a deleted paragraph is not shown, so its clash is not either');
});

test('10. a block whose id appears twice in a document is left out (which block an edit belongs to is not clear): typed gap, and the rest still listed', () => {
  const w = scaffold(); w.add(A, 'blk+', { doc: 'd1', id: 'b1', t: 'p', x: 'again', after: 'b1' }); w.add(A, 'blk+', { doc: 'd1', id: 'b2', t: 'p', x: 'other', after: 'b1' });
  w.sync(A, B); edit(w, A, 'alpha'); edit(w, B, 'beta'); w.add(A, 'blk=', { doc: 'd1', id: 'b2', x: 'p' }); w.add(B, 'blk=', { doc: 'd1', id: 'b2', x: 'q' }); w.syncAll();
  assert.deepEqual(read(w).map((p) => p.id), ['block:d1:b2'], 'the block with a repeated id is not presented; the clean one is');
});

test('11. three devices, three texts: all three are listed, and a choice cites all three heads', () => {
  const w = scaffold(); edit(w, A, 'one'); edit(w, B, 'two'); edit(w, Cw, 'three'); w.syncAll();
  const p = read(w)[0]; assert.deepEqual(p.versions.map((v) => v.text).sort(), ['one', 'three', 'two']); assert.equal(p.heads.length, 3);
  const s = settle(p, { version: 2 }); assert.deepEqual(s.of, p.heads); w.sync(S, A); w.sync(S, B); w.sync(S, Cw);
  w.add(S, s.op, s.body, s.of); assert.deepEqual(read(w), []);
  // two choices made at once on two devices are themselves a clash, and are listed in turn (the honest outcome of settling twice)
  const x = scaffold(); edit(x, A, 'one'); edit(x, B, 'two'); x.syncAll(); const q = read(x)[0];
  put(x, A, settle(q, { text: 'mine' })); put(x, B, settle(q, { text: 'yours' })); x.syncAll();
  const again = read(x); assert.equal(again.length, 1, 'two different choices made at once are listed again'); assert.deepEqual(again[0].versions.map((v) => v.text).sort(), ['mine', 'yours']);
  const y = scaffold(); edit(y, A, 'one'); edit(y, B, 'two'); y.syncAll();
  const q2 = read(y)[0]; put(y, A, settle(q2, { text: 'same' })); put(y, B, settle(q2, { text: 'same' })); y.syncAll();
  assert.deepEqual(read(y), [], 'but two devices that chose the same words agree');
});

test('12. the choice is refused when it does not name something that can be chosen', () => {
  const w = scaffold(); edit(w, A, 'alpha'); edit(w, B, 'beta'); w.syncAll(); const p = read(w)[0];
  for (const bad of [{ version: 2 }, { version: -1 }, { version: 'x' }, {}, { text: 5 }, { value: 1 }, null, undefined]) assert.throws(() => settle(p, bad), (e) => e.code === 'NO_CHOICE', JSON.stringify(bad));
  assert.doesNotThrow(() => settle(p, { version: 1 }), 'positive control: a real version is accepted');
  assert.doesNotThrow(() => settle(p, { text: '' }), 'an empty text is a choice too (the paragraph left empty)');
  const c = scaffold(); cell(c, A, 1); cell(c, B, 2); c.syncAll(); const q = read(c)[0];
  assert.throws(() => settle(q, { text: 'x' }), (e) => e.code === 'NO_CHOICE', 'a cell takes a value, not a text');
});

test('13. the reading changes nothing: the log and the page\'s state are as they were, and asking twice gives the same answer', () => {
  const w = scaffold(); edit(w, A, 'alpha'); edit(w, B, 'beta'); cell(w, A, 'ten'); cell(w, B, 'twenty'); w.syncAll();
  const D = foldOf(w.L), before = JSON.stringify([w.L, D]);
  const deep = (o) => { if (o && typeof o === 'object') { Object.freeze(o); for (const k of Object.keys(o)) deep(o[k]); } return o; };
  const L = deep(JSON.parse(JSON.stringify(w.L))), S2 = deep(JSON.parse(JSON.stringify(D)));
  const a = contested(L, S2, { self: A }), b = contested(L, S2, { self: A });
  assert.equal(a.length, 2, 'positive control: there is something to read'); assert.deepEqual(a, b);
  assert.equal(JSON.stringify([w.L, D]), before);
  for (const p of a) { const s = settle(p, { version: 0 }); assert.ok(Object.isFrozen(L) && s); }
  assert.deepEqual(JSON.parse(JSON.stringify(a)), a, 'the answer is plain data: it can be kept, compared and sent');
});

test('14. with branches the log shown is only one line of the history: ancestry through entries it hides must still count (graph), or an edit that saw the other looks like a clash', () => {
  const w = scaffold(); const first = edit(w, A, 'alpha');
  const hidden = w.add(A, 'cell=', { tb: 't1', rid: 'r1', fid: 'f2', v: 'on a branch' });   // written on a branch: not in the log the page shows
  edit(w, A, 'omega');                                                                         // seen = [hidden]; first is reached only THROUGH hidden
  const shown = w.L.filter((e) => e.id !== hidden.id), D = foldOf(shown);
  assert.deepEqual(contested(shown, D, { graph: w.L }), [], 'with the whole history to walk through, it is a later edit');
  assert.equal(contested(shown, D).length, 1, 'positive control: without it, the walk loses the path and calls a later edit a clash (so the page must pass the whole history)');
  assert.ok(first);
});

test('15. what the engine reports as conflicts but this does not present is named (elsewhere), so nothing is silently dropped', () => {
  const found = [
    { addr: 'blk:d1:b1', cell: 'DEF·Figure', a: 'x', b: 'y', by: ['p', 'q'] }, { addr: 'cell:t1:r1:f1', cell: 'DEF·Figure', a: 'x', b: 'y', by: ['p', 'q'] },
    { addr: 'doc:d1', cell: 'DEF·Figure', a: 'x', b: 'y', by: ['p', 'q'] }, { addr: 'blk:d1:b1:at', cell: 'DEF·Figure', a: 'x', b: 'y', by: ['p', 'q'] },
    { addr: 'tb:t1', cell: 'DEF·Figure', a: 'x', b: 'y', by: ['p', 'q'] }, { addr: 'auto-claim:tr1', cell: 'INS·Figure', a: 'x', b: 'y', by: ['p', 'q'] },
  ];
  assert.deepEqual(elsewhere(found).map((c) => c.addr), ['doc:d1', 'blk:d1:b1:at', 'tb:t1', 'auto-claim:tr1'], 'a paragraph\'s text and a cell are presented; a title, a move, a name and a claim are not');
  assert.deepEqual(elsewhere([]), []);
  assert.ok(elsewhere(found).every((c) => c.what && typeof c.what === 'string'), 'each says what it is, in words');
});

// ---- the property test: many random worlds, an independent brute-force reading, and the page's own fold as the oracle for what is shown ----
function randomWorld(seed, steps = 90) {
  const R = seeded(seed), int = (k) => Math.floor(R() * k), pick = (a) => a[int(a.length)];
  const w = scaffold(); w.add(A, 'blk+', { doc: 'd1', id: 'b2', t: 'p', x: 'second', after: 'b1' }); w.add(A, 'row+', { tb: 't1', id: 'r2', v: { f1: 'two', f2: 'm' } }); w.add(A, 'doc+', { id: 'd2', ws: 'w1', title: 'Notes', kind: 'note' }); w.add(A, 'blk+', { doc: 'd2', id: 'b1', t: 'p', x: 'n', after: null });
  w.syncAll();
  const writers = [A, A2, B, Cw];
  for (let i = 0; i < steps; i++) {
    const who = pick(writers), r = R();
    if (r < 0.34) w.add(who, 'blk=', { doc: pick(['d1', 'd1', 'd2']), id: pick(['b1', 'b1', 'b2']), x: pick(['p', 'q', 'r', 'p']) + int(3), h: R() < 0.2 ? '<b>x</b>' : null });
    else if (r < 0.62) w.add(who, 'cell=', { tb: 't1', rid: pick(['r1', 'r2']), fid: pick(['f1', 'f2']), v: pick(['u', 'v', 'w']) + int(3) });
    else if (r < 0.68) w.add(who, 'blk=', { doc: 'd1', id: 'b1', done: R() < 0.5 });
    else if (r < 0.88) w.sync(who, pick(writers));
    else if (r < 0.97) { const mine = w.L.filter((e) => e.op !== 'retract' && e.op !== 'tomb+' && w.viewOf(who).includes(e)); if (mine.length) w.retract(who, pick(mine.slice(-12))); }
    else { const mine = w.viewOf(who); w.tomb(who, pick(mine.slice(-8))); }
  }
  return w;
}
/** the independent reading: every entry's whole ancestry as a set, dead entries by the page's rule, the places the page's state shows */
function brute(L, D) {
  const anc = new Map(); for (const e of L) { const s = new Set(); for (const p of [...e.seen, ...e.of]) { s.add(p); for (const q of anc.get(p) || []) s.add(q); } anc.set(e.id, s); }
  const dead = new Set(); for (const e of L) if (e.op === 'tomb+') dead.add(e.body.of); for (let i = L.length - 1; i >= 0; i--) if (L[i].op === 'retract' && !dead.has(L[i].id)) dead.add(L[i].body.of);
  const places = new Map(), push = (id, e, content) => (places.get(id) || places.set(id, []).get(id)).push({ e, content });
  const shownBlocks = new Set(D.docs.flatMap((d) => d.blocks.map((b) => `${d.id}\u0000${b.id}`))), shownCells = new Set(D.tb.flatMap((t) => t.r.flatMap((r) => t.f.map((f) => `${t.id}\u0000${r.id}\u0000${f.id}`))));
  for (const e of L) {
    if (dead.has(e.id)) continue;
    if (e.op === 'blk=' && e.body.x != null && shownBlocks.has(`${e.body.doc}\u0000${e.body.id}`)) push(`block:${e.body.doc}:${e.body.id}`, e, JSON.stringify([e.body.x, 'h' in e.body ? e.body.h : '-']));
    if (e.op === 'cell=' && shownCells.has(`${e.body.tb}\u0000${e.body.rid}\u0000${e.body.fid}`)) push(`cell:${e.body.tb}:${e.body.rid}:${e.body.fid}`, e, JSON.stringify(e.body.v));
  }
  const out = new Map();
  for (const [id, xs] of places) {
    const heads = xs.filter((a) => !xs.some((b) => b !== a && anc.get(b.e.id).has(a.e.id)));
    if (new Set(heads.map((h) => h.content)).size > 1) out.set(id, { heads: heads.map((h) => h.e.id).sort(), contents: [...new Set(heads.map((h) => h.content))].sort(), last: xs[xs.length - 1].e.id });
  }
  return out;
}
test('16. 300 random worlds: what is listed is exactly what an independent reading finds contested, what is shown is what the page\'s own fold shows, and settling every place leaves none', () => {
  let places = 0, quiet = 0, withRetract = 0, withTomb = 0, cells = 0, blocks = 0, settled = 0, windows = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const w = randomWorld(seed), D = foldOf(w.L), want = brute(w.L, D), got = contested(w.L, D, { self: A });
    assert.deepEqual(got.map((p) => p.id).sort(), [...want.keys()].sort(), `seed ${seed}: the same places`);
    for (const p of got) {
      const x = want.get(p.id);
      assert.deepEqual(p.heads, x.heads, `seed ${seed} ${p.id}: the same heads`);
      assert.equal(p.versions.length, x.contents.length, `seed ${seed} ${p.id}: the same number of versions`);
      // shown: what the page's fold shows, by the fold itself
      const folded = p.kind === 'block' ? D.docs.find((d) => d.id === p.where.doc).blocks.find((b) => b.id === p.where.block).x : D.tb.find((t) => t.id === p.where.tb).r.find((r) => r.id === p.where.row).v[p.where.field];
      assert.ok(p.shown !== null && p.shown !== undefined, `seed ${seed} ${p.id}: one of the versions is the one the page shows`);
      assert.deepEqual(p.kind === 'block' ? p.versions[p.shown].text : p.versions[p.shown].value, folded, `seed ${seed} ${p.id}: shown is what the page's fold shows`);
      assert.ok(p.versions[p.shown].entries.some((e) => e.id === x.last), `seed ${seed} ${p.id}: the shown version holds the last live entry in log order, which is the one the fold applied last`);
      places++; if (p.kind === 'cell') cells++; else blocks++;
      if (p.versions.some((v) => v.entries.some((e) => e.who === 'window'))) windows++;
    }
    // without the page's state the same places are found by the log alone (existence is then not checked, so it may list more, never fewer)
    const bare = contested(w.L, null, { self: A });
    for (const p of got) assert.ok(bare.some((q) => q.id === p.id && q.shown === p.shown), `seed ${seed} ${p.id}: found without the state, and shown the same by the log's own order`);
    if (!got.length) quiet++;
    withRetract += w.L.some((e) => e.op === 'retract') ? 1 : 0; withTomb += w.L.some((e) => e.op === 'tomb+') ? 1 : 0;
    // settle them all, from a device that has everything: none is left, and the page shows each choice
    if (got.length) {
      w.syncAll(); let log = w.L;
      for (const p of got) {
        const D2 = foldOf(w.L), here = contested(w.L, D2).find((q) => q.id === p.id); if (!here) continue;
        const k = seed % here.versions.length, s = settle(here, { version: k }); w.add(S, s.op, s.body, s.of); w.syncAll(); settled++;
        const D3 = foldOf(w.L), after = contested(w.L, D3);
        assert.ok(!after.some((q) => q.id === p.id), `seed ${seed} ${p.id}: settled, so no longer listed`);
        const got3 = p.kind === 'block' ? D3.docs.find((d) => d.id === p.where.doc).blocks.find((b) => b.id === p.where.block).x : D3.tb.find((t) => t.id === p.where.tb).r.find((r) => r.id === p.where.row).v[p.where.field];
        assert.deepEqual(got3, p.kind === 'block' ? here.versions[k].text : here.versions[k].value, `seed ${seed} ${p.id}: the page shows the choice`);
      }
      assert.deepEqual(contested(w.L, foldOf(w.L)), [], `seed ${seed}: every place settled, none left`);
      log = null; assert.equal(log, null);
    }
  }
  // positive controls: the worlds really contain what is being claimed about them
  assert.ok(places > 150 && cells > 40 && blocks > 60, `the worlds have clashes to find (${places}: ${blocks} blocks, ${cells} cells; floors are typed in, chosen below what the first run found)`);
  assert.ok(quiet > 8, `and worlds with none (${quiet}; the floor is typed in, below the 21 the first run had), so a listing that never stops would show`);
  assert.ok(withRetract > 150 && withTomb > 60, `with withdrawals (${withRetract}) and deletions for good (${withTomb})`);
  assert.ok(windows > 5, `and two windows of one device (${windows})`);
  assert.ok(settled > 150, `and many settled (${settled})`);
});

test('17. what the page\'s fold shows is unchanged by any of this: the page\'s state is the same with and without a settle, except the text that was chosen', () => {
  const w = scaffold(); edit(w, A, 'alpha'); edit(w, B, 'beta'); cell(w, A, 'ten', 'f2'); w.syncAll();
  const before = foldOf(w.L), p = read(w)[0]; const s = settle(p, { version: 0 }); w.add(S, s.op, s.body, s.of);
  const after = foldOf(w.L);
  const strip = (D) => JSON.stringify({ ...D, docs: D.docs.map((d) => ({ ...d, blocks: d.blocks.map((b) => ({ ...b, x: '', eid: '' })) })) });
  assert.equal(strip(after), strip(before), 'everything but the chosen block\'s words is as it was');
  assert.equal(after.docs[0].blocks[0].x, p.versions[0].text);
  assert.deepEqual(after.tb[0].r[0].v, before.tb[0].r[0].v);
});

// ---- the index that tells who came after whom (it replaced a walk that cost 17.8 s at 32,000 entries) ----
function randomDag(seed, n) {
  const R = seeded(seed), int = (k) => Math.floor(R() * k), out = [];
  for (let k = 0; k < n; k++) {
    const seen = [], of = [], add = (arr, q) => { if (q >= 0 && q < k && !arr.includes(`e${q}`)) arr.push(`e${q}`); };
    if (k > 0 && R() < 0.7) add(seen, k - 1);                           // most entries cite the one before: the runs the index skips
    for (let j = int(3); j > 0 && k > 0; j--) add(R() < 0.5 ? seen : of, int(k));
    if (R() < 0.05) seen.push('not-in-this-history');                   // something that never arrived
    out.push({ id: `e${k}`, seen, of });
  }
  return out;
}
const closure = (L) => { const anc = new Map(); for (const e of L) { const a = new Set(); for (const p of [...e.seen, ...e.of]) { if (!anc.has(p)) continue; a.add(p); for (const q of anc.get(p)) a.add(q); } anc.set(e.id, a); } return anc; };
test('18. the index agrees with the whole ancestry of every entry, on 300 random histories with merges, citations and entries that never arrived; and it counts what it should (runs and merges both occur)', () => {
  let pairs = 0, yes = 0, no = 0, merges = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const L = randomDag(seed, 8 + (seed % 50)), anc = closure(L), ix = C.historyIndex().extend(L);
    merges += ix.exAt.length;
    for (let q = 0; q < L.length; q++) for (let p = 0; p <= q; p++) {
      const want = p === q || anc.get(L[q].id).has(L[p].id);
      assert.equal(ix.descends(q, p), want, `seed ${seed}: entry ${q} after entry ${p}?`);
      pairs++; if (want && p !== q) yes++; else if (!want) no++;
    }
    for (let q = 0; q < L.length; q++) for (let p = q + 1; p < L.length; p++) assert.equal(ix.descends(q, p), false, 'nothing comes after what is later than it');
  }
  assert.ok(yes > 3000 && no > 3000 && merges > 500, `both answers occur (${yes} came after, ${no} did not; ${merges} entries cite something besides the one before): ${pairs} pairs`);
});
test('19. the index only grows at the end: extending in pieces gives the same as reading it all, and a list that does not begin with what it held starts it again', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const L = randomDag(seed, 40), whole = C.historyIndex().extend(L), parts = C.historyIndex();
    for (const upto of [5, 5, 17, 40]) parts.extend(L.slice(0, upto));
    for (let q = 0; q < L.length; q++) for (let p = 0; p <= q; p++) assert.equal(parts.descends(q, p), whole.descends(q, p), `seed ${seed}: ${q} after ${p}`);
    const other = randomDag(seed + 1000, 30).map((e) => ({ ...e, id: `x${e.id}`, seen: e.seen.map((i) => `x${i}`), of: e.of.map((i) => `x${i}`) })), fresh = C.historyIndex().extend(other), reused = parts.extend(other);
    assert.equal(reused.n, 30, 'what it held was not the start of this list, so it began again');
    for (let q = 0; q < other.length; q++) for (let p = 0; p <= q; p++) assert.equal(reused.descends(q, p), fresh.descends(q, p));
    const shorter = parts.extend(other.slice(0, 10)); assert.equal(shorter.n, 10, 'a shorter list is a different list');
  }
});

// ---- typed gaps: what is not built, as todo tests that fail until it is ----
test('typed gap: two texts combined, word by word or letter by letter, into one that keeps what both devices wrote', { todo: 'typed gap: text merge. It needs (1) the text both sides started from, which the same walk that finds the heads can give (the last edit before the fork), (2) a rule that gives the same combined text on every device (a three-way merge on that base, or a text CRDT: characters with ids, edits recorded as inserts and deletes instead of whole texts), and (3) for a CRDT, a new kind of entry for those edits, since today an edit is the whole new text and nothing says what changed' }, () => {
  assert.equal(typeof C.mergeTexts, 'function', 'a function that takes the base and two texts and returns one');
});
test('typed gap: a tick-box or a block\'s style set to different things at once is not presented', { todo: 'typed gap: only a block\'s words and a table cell are presented; done and t (and titles, names, moves, spreadsheet cells) clash silently as before: elsewhere() names them from the engine\'s own list' }, () => {
  const w = scaffold(); w.add(A, 'blk=', { doc: 'd1', id: 'b1', done: true }); w.add(B, 'blk=', { doc: 'd1', id: 'b1', done: false }); w.syncAll();
  assert.equal(read(w).length, 1);
});
test('typed gap: a place that arrived twice by an import (the same row id made by two devices) is not presented', { todo: 'typed gap: row+ and rows+ made twice with one id by two devices are folded as one row by the page (the first); the clash between their starting values is not listed' }, () => {
  const w = scaffold(); w.add(A, 'row+', { tb: 't1', id: 'r9', v: { f1: 'a' } }); w.add(B, 'row+', { tb: 't1', id: 'r9', v: { f1: 'b' } }); w.syncAll();
  assert.equal(read(w).length, 1);
});
test('the typed gaps are listed in GAPS, one line each, in plain words', () => {
  assert.ok(Array.isArray(GAPS) && GAPS.length >= 4, `GAPS names what is not built (${GAPS.length})`);
  for (const g of GAPS) assert.ok(typeof g.what === 'string' && g.what.length > 10 && typeof g.needs === 'string' && g.needs.length > 10, JSON.stringify(g));
  assert.ok(GAPS.some((g) => /text/i.test(g.what) && /merge|combin/i.test(g.what)), 'text merge is one of them');
});
