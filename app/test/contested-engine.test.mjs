// Contested places through real spaces: two devices over a real relay, and two tabs of one device, each writing before it has seen the other. The engine's own conflicts() (core.mjs findConflicts) is the second
// opinion on the same entries; the page's own fold (the FOLD section of index.html, in a vm) is the oracle for what is shown. The model's own cases are in contested.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { contested, settle, elsewhere, reader } from '../contested.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const page = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
const from = page.indexOf('/* ================= FOLD: state = fold(log)'), to = page.indexOf('/* ================= SEED', from);
const PAGE_FOLD = page.slice(from, to);
/** the page's state for a space, by the page's own fold over the log the page shows */
const stateOf = (space) => { const cx = vm.createContext({ LOG: JSON.parse(JSON.stringify(space.view())), window: {}, Chat: { foldEntry: () => {} } }); vm.runInContext(`${PAGE_FOLD}; globalThis.out = fold();`, cx); return JSON.parse(JSON.stringify(cx.out)); };
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
const open = async (extra = {}, b = mk()) => { const sp = await openSpace({ name: 'eodb', ...b, cells, autosync: false, ...extra }); opened.push(sp); return sp; };
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });

/** what the page would ask, on one device */
const ask = (space, self) => contested(space.view(), stateOf(space), { self, graph: space.raw() });   // raw(): every entry, the machinery's too, in causal order
async function world(n = 2) {
  const r = await startRelay({ port: 0 }); relays.push(r);
  const A = await open(); A.append('ws+', { id: 'w1', name: 'Work' }); A.append('doc+', { id: 'd1', ws: 'w1', title: 'Plan', kind: 'doc' }); A.append('blk+', { doc: 'd1', id: 'b1', t: 'p', x: 'start', after: null });
  A.append('tb+', { id: 't1', ws: 'w1', name: 'Budget' }); A.append('fld+', { tb: 't1', id: 'f1', n: 'Amount', t: 'text' }); A.append('row+', { tb: 't1', id: 'r1', v: { f1: 'one' } });
  const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle(); await A.syncOnce();
  const rest = []; for (let i = 1; i < n; i++) rest.push(await open({ join: link }));
  for (const s of rest) { await s.syncOnce(); await A.syncOnce(); }
  const mine = async (D) => { assert.equal(await A.verifyMember(D.devicePub, await D.myCode()), true); await A.markMine(D.devicePub); };   // both are one person's: a row is changed by nobody but whoever wrote it (whose.mjs)
  for (const s of rest) await mine(s);
  for (let i = 0; i < 2 && rest.length; i++) for (const s of [A, ...rest]) { await s.settle(); await s.syncOnce(); }
  return { all: [A, ...rest], link, relay: r };
}
const sync = async (...s) => { for (let i = 0; i < 2; i++) for (const x of s) { await x.settle(); await x.syncOnce(); } };
const editText = (s, x, extra = {}) => s.append('blk=', { doc: 'd1', id: 'b1', x, h: null, ...extra });
const editCell = (s, v) => s.append('cell=', { tb: 't1', rid: 'r1', fid: 'f1', v });
const shownText = (D) => D.docs[0].blocks[0].x;
const engineSays = (s, addr) => s.conflicts().filter((c) => c.addr === addr);

test('1. two devices edit one paragraph before either has seen the other: nothing is listed until both are held, then BOTH list the same place, with the same versions in the same order, and the page shows the one that is marked', async () => {
  const { all: [A, G] } = await world(2);
  const a = editText(A, 'from the first device'), g = editText(G, 'from the second device');
  assert.equal(A.view().length === A.viewAll().length, true);
  assert.deepEqual(ask(A, a.writer), [], 'before they meet, the first device sees only its own edit: nothing is contested');
  assert.deepEqual(ask(G, g.writer), [], 'and so does the second');
  assert.equal(shownText(stateOf(A)), 'from the first device', 'each page shows its own edit, and says nothing: the silence this is about');
  await sync(A, G);
  const pa = ask(A, a.writer), pg = ask(G, g.writer);
  assert.equal(pa.length, 1, 'the first device now lists the place'); assert.equal(pg.length, 1, 'and so does the second');
  const strip = (ps) => JSON.stringify(ps.map((p) => ({ ...p, versions: p.versions.map((v) => ({ ...v, entries: v.entries.map(({ who, ...e }) => e) })) })));   // `who` is relative to the device that asks
  assert.equal(strip(pa), strip(pg), 'both devices list the same place, the same versions in the same order, the same heads, and agree which one the page shows');
  assert.deepEqual(pa[0].versions.map((v) => v.text).sort(), ['from the first device', 'from the second device']);
  assert.deepEqual(pa[0].versions.map((v) => v.entries[0].who).sort(), ['here', 'other']); assert.deepEqual(pg[0].versions.map((v) => v.entries[0].who).sort(), ['here', 'other']);
  assert.deepEqual(pa[0].heads, [a.id, g.id].sort());
  for (const [s, p] of [[A, pa[0]], [G, pg[0]]]) assert.equal(p.versions[p.shown].text, shownText(stateOf(s)), 'shown is what the page\'s fold shows');
  assert.equal(shownText(stateOf(A)), shownText(stateOf(G)), 'and the two pages show the same text, which is why a silent keep was a coin toss');
  assert.equal(engineSays(A, 'blk:d1:b1').length, 1, 'positive control: the engine\'s own list has the same place (core.mjs findConflicts)');
  assert.deepEqual(elsewhere(A.conflicts()).filter((c) => c.addr === 'blk:d1:b1'), [], 'and it is not left over in "elsewhere"');
});

test('2. an edit that SAW the other is a later edit: nothing is listed on either device, and the engine agrees', async () => {
  const { all: [A, G] } = await world(2);
  const a = editText(A, 'first'); await sync(A, G);
  const g = editText(G, 'second, after seeing the first'); await sync(A, G);
  assert.deepEqual(ask(A, a.writer), []); assert.deepEqual(ask(G, g.writer), []);
  assert.deepEqual(engineSays(A, 'blk:d1:b1'), [], 'the engine finds no clash either');
  assert.ok(!g.seen.includes(a.id), 'positive control for what follows: the second edit does not name the first directly (what it saw last was something else, the machinery\'s own entry)');
  assert.equal(contested(A.view(), stateOf(A), { self: a.writer }).length, 1, 'and so a walk through only the log the page shows loses the path and calls it a clash: the whole history must be walked');
  assert.equal(shownText(stateOf(A)), 'second, after seeing the first');
  editText(A, 'third'); editText(A, 'fourth'); await sync(A, G);
  assert.deepEqual(ask(A, a.writer), [], 'one device editing again and again is not a clash'); assert.deepEqual(ask(G, g.writer), []);
});

test('3. the person\'s choice is an ordinary entry: once held, the place is no longer listed on EITHER device, the engine\'s own list loses it too, and the page shows the choice; taking the choice back brings the clash back', async () => {
  const { all: [A, G] } = await world(2);
  const a = editText(A, 'alpha'), g = editText(G, 'beta'); await sync(A, G);
  const p = ask(A, a.writer)[0]; assert.ok(p, 'positive control: listed before the choice'); assert.equal(engineSays(A, 'blk:d1:b1').length, 1);
  const s = settle(p, { version: p.versions.findIndex((v) => v.text === 'alpha') });
  const e = A.append(s.op, s.body, s.of);   // what the page's hook does: ENGINE.append(op, body, of)
  assert.deepEqual(ask(A, a.writer), [], 'at once, on the device that chose');
  assert.equal(ask(G, g.writer).length, 1, 'the other device lists it until the choice reaches it (nothing is hidden by deciding somewhere else)');
  await sync(A, G);
  assert.deepEqual(ask(G, g.writer), [], 'and once it is held, on that device too'); assert.deepEqual(ask(A, a.writer), []);
  assert.deepEqual(engineSays(A, 'blk:d1:b1'), [], 'the engine\'s own list has lost it, on the first device'); assert.deepEqual(engineSays(G, 'blk:d1:b1'), [], 'and the second');
  assert.equal(shownText(stateOf(A)), 'alpha'); assert.equal(shownText(stateOf(G)), 'alpha', 'both pages show the choice');
  assert.equal(A.viewAll().filter((x) => x.op === 'blk=' && x.body.x === 'beta').length, 1, 'nothing is erased: the other text is still in the history');
  // the same choice again (a double click) is the same entry, not a second one
  const n = A.viewAll().length; A.append(s.op, s.body, s.of); assert.equal(A.viewAll().length, n, 'choosing twice is one choice');
  // undo: the page's own undo is a retraction of the entry
  A.append('retract', { of: e.id, why: 'undo' }); await sync(A, G);
  assert.equal(ask(A, a.writer).length, 1, 'taking the choice back: the clash is back'); assert.equal(ask(G, g.writer).length, 1);
  // a choice of words of one's own
  const q = ask(A, a.writer)[0], own = settle(q, { text: 'both, rewritten' }); A.append(own.op, own.body, own.of); await sync(A, G);
  assert.deepEqual(ask(G, g.writer), []); assert.equal(shownText(stateOf(G)), 'both, rewritten');
});

test('4. a table cell, the same way: both devices list it with both values, the engine lists the same address, and a choice ends it everywhere', async () => {
  const { all: [A, G] } = await world(2);
  const a = editCell(A, 'ten'), g = editCell(G, 'twenty'); await sync(A, G);
  const pa = ask(A, a.writer), pg = ask(G, g.writer);
  assert.equal(pa.length, 1); assert.equal(pg.length, 1);
  assert.deepEqual(pa[0].versions.map((v) => v.value).sort(), ['ten', 'twenty']); assert.equal(pa[0].id, 'cell:t1:r1:f1');
  assert.deepEqual(engineSays(A, 'cell:t1:r1:f1').length, 1, 'positive control: the engine lists the cell');
  const D = stateOf(A); assert.equal(pa[0].versions[pa[0].shown].value, D.tb[0].r[0].v.f1);
  assert.equal(JSON.stringify(pa[0].versions.map((v) => v.entries.map((e) => e.id))), JSON.stringify(pg[0].versions.map((v) => v.entries.map((e) => e.id))), 'the same on both devices');
  const s = settle(pg[0], { version: 0 }); G.append(s.op, s.body, s.of); await sync(A, G);
  assert.deepEqual(ask(A, a.writer), []); assert.deepEqual(ask(G, g.writer), []); assert.deepEqual(engineSays(A, 'cell:t1:r1:f1'), []);
  assert.equal(stateOf(A).tb[0].r[0].v.f1, pg[0].versions[0].value); assert.equal(stateOf(G).tb[0].r[0].v.f1, pg[0].versions[0].value);
});

test('5. the engine\'s list is by address and this one is by field: a tick set at once is not a text clash (the engine lists it), and a tick set after seeing both texts does not hide one (the engine does not)', async () => {
  const { all: [A, G] } = await world(2);
  const a = editText(A, 'new words'), g = G.append('blk=', { doc: 'd1', id: 'b1', done: true }); await sync(A, G);
  assert.equal(engineSays(A, 'blk:d1:b1').length, 1, 'positive control: the engine reports the paragraph\'s address as contested (its two bodies differ)');
  assert.deepEqual(ask(A, a.writer), [], 'but the words were not contradicted: the page keeps the new words and the tick');
  const D = stateOf(A); assert.equal(D.docs[0].blocks[0].done, true); assert.equal(shownText(D), 'new words');
  const w2 = await world(2); const [A2, G2] = w2.all;
  const x = editText(A2, 'one'), y = editText(G2, 'two'); await sync(A2, G2);
  assert.equal(ask(A2, x.writer).length, 1, 'positive control: two texts, listed');
  A2.append('blk=', { doc: 'd1', id: 'b1', done: true }); await sync(A2, G2);
  assert.deepEqual(engineSays(A2, 'blk:d1:b1'), [], 'the engine now sees one latest entry at that address: it has gone quiet');
  assert.equal(ask(A2, x.writer).length, 1, 'but nobody chose between the texts, and this still lists them');
  assert.ok(g && y);
});

test('6. two tabs of one device, each unseen by the other (the case that was verified by hand): listed, and told apart from another device', async () => {
  const b = mk(), tab = (t) => open({ tab: t }, b);
  const a = await tab('a'); a.append('ws+', { id: 'w1', name: 'Work' }); a.append('doc+', { id: 'd1', ws: 'w1', title: 'Plan', kind: 'doc' }); a.append('blk+', { doc: 'd1', id: 'b1', t: 'p', x: 'start', after: null });
  await a.settle(); const c = await tab('b'); await c._store.refresh();
  const refresh = async () => { for (const s of [a, c]) await s.settle(); for (const s of [a, c]) await s._store.refresh(); };
  const e1 = editText(a, 'typed in one tab'), e2 = editText(c, 'typed in the other tab'); assert.notEqual(e1.writer, e2.writer, 'each tab writes under a name of its own');
  assert.deepEqual(ask(a, e1.writer), [], 'before they meet: nothing');
  await refresh();
  const pa = ask(a, e1.writer), pc = ask(c, e2.writer);
  assert.equal(pa.length, 1, 'the tabs see the clash'); assert.equal(pc.length, 1);
  assert.deepEqual(pa[0].versions.map((v) => v.entries[0].who).sort(), ['here', 'window'], 'one is this tab, the other is another window of this device');
  assert.equal(engineSays(a, 'blk:d1:b1').length, 1, 'positive control: the engine lists it');
  const s = settle(pa[0], { version: 0 }); a.append(s.op, s.body, s.of); await refresh();
  assert.deepEqual(ask(a, e1.writer), []); assert.deepEqual(ask(c, e2.writer), []);
});

test('7. with a branch open on this device, the page\'s log leaves out the branch\'s entries: asked with the whole history, an edit that saw the other is not a clash; asked with the shown log alone, it would be', async () => {
  const { all: [A] } = await world(1);
  const first = editText(A, 'before the branch');
  await A.branch.create({ name: 'what if' }); A.append('cell=', { tb: 't1', rid: 'r1', fid: 'f1', v: 'only on the branch' });
  A.branch.checkout('main');
  const later = editText(A, 'after, on main');
  const D = stateOf(A);
  assert.ok(!A.view().some((e) => e.op === 'cell=' && e.body.v === 'only on the branch'), 'the branch entry is not in the log the page shows');
  assert.equal(contested(A.view(), D, { self: later.writer }).length, 1, 'positive control: asked with that log alone, the walk loses the path through the branch entry and reports a clash');
  assert.deepEqual(contested(A.view(), D, { self: later.writer, graph: A.raw() }), [], 'asked with the whole history, there is none');
  assert.deepEqual(engineSays(A, 'blk:d1:b1'), [], 'and the engine, which reads everything, finds none');
  assert.ok(first);
});

test('8. the reader the page makes: it needs the whole history, remembers its answer while the log and the state are the same ones, and reads again for a new entry', async () => {
  const { all: [A, G] } = await world(2);
  const a = editText(A, 'alpha'); editText(G, 'beta'); await sync(A, G);
  assert.throws(() => reader({ self: a.writer }), (e) => e.code === 'NO_HISTORY', 'a reader will not be made without the whole history');
  let asked = 0; const read = reader({ raw: () => { asked++; return A.raw(); }, self: () => a.writer }), D = stateOf(A), first = read(A.view(), D);
  assert.equal(first.length, 1); assert.equal(asked, 1); assert.equal(read(A.view(), D), first, 'the very same answer while nothing changed'); assert.equal(asked, 1, 'and the history is not fetched again');
  const s = settle(first[0], { version: 0 }); A.append(s.op, s.body, s.of);
  assert.deepEqual(read(A.view(), stateOf(A)), [], 'a new entry, and it reads again'); assert.equal(asked, 2);
});
