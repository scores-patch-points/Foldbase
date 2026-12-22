// F1 of PQ-FOLD-2026-12-22.md: the shared ratchet is a fold of the log. Written BEFORE the module (red first). EXPLORATORY: synthetic entries ({ id, parents }), one machine, seeded generator;
// counts below are typed in (rule 13), placeholders and not measured values. Not wired to the real log's entry shape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foldState, checkpoint, messageKey, FoldError } from '../keys/syn-pattern/fold-ratchet.mjs';

const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const rngOf = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const shuffle = (a, rnd) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const s0 = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
const id = (n) => `e${String(n).padStart(4, '0')}${(n * 2654435761 >>> 0).toString(16)}`;
/** a random DAG: each entry has 0 to 3 parents among the earlier ones */
function dag(n, rnd, from = 0) { const out = []; for (let i = from; i < from + n; i++) { const earlier = out.map((e) => e.id), parents = new Set(); const k = earlier.length ? Math.floor(rnd() * 4) : 0; for (let j = 0; j < k; j++) parents.add(earlier[Math.floor(rnd() * earlier.length)]); out.push({ id: id(i), parents: [...parents] }); } return out; }

test('F1a: the same entries in any arrival order give the same state', async () => {
  const rnd = rngOf(7), entries = dag(40, rnd), want = hex((await foldState(s0, entries)).s);
  for (let t = 0; t < 25; t++) assert.equal(hex((await foldState(s0, shuffle(entries, rnd))).s), want, `shuffle ${t} changed the state`);
});
test('F1b: concurrent entries are ordered by id, the same for every device', async () => {
  const root = { id: 'a-root', parents: [] }, x = { id: 'z-late-name', parents: ['a-root'] }, y = { id: 'b-early-name', parents: ['a-root'] };
  const one = await foldState(s0, [root, x, y]), two = await foldState(s0, [y, root, x]);
  assert.deepEqual(one.order, ['a-root', 'b-early-name', 'z-late-name']); assert.deepEqual(two.order, one.order); assert.equal(hex(one.s), hex(two.s));
});
test('F1c: a different set gives a different state (a missing or an extra entry is visible)', async () => {
  const entries = dag(20, rngOf(3)), all = hex((await foldState(s0, entries)).s);
  const tip = entries.at(-1), without = hex((await foldState(s0, entries.slice(0, -1))).s);
  assert.notEqual(all, without);
  assert.notEqual(all, hex((await foldState(s0, [...entries, { id: 'extra-entry', parents: [tip.id] }])).s));
  assert.notEqual(hex((await foldState(s0, [])).s), all);
  assert.notEqual(hex((await foldState(new Uint8Array(32).fill(9), entries)).s), all, 'and the starting state matters');
});
test('F1d: folding a stable prefix and then the rest equals folding everything, and an unsafe prefix is refused by name', async () => {
  const rnd = rngOf(11), seg = dag(25, rnd), tips = seg.filter((e) => !seg.some((o) => o.parents.includes(e.id))).map((e) => e.id);
  const barrier = { id: 'barrier-entry', parents: tips }, rest = [barrier];
  for (let i = 0; i < 15; i++) { const earlier = rest.map((e) => e.id); rest.push({ id: id(100 + i), parents: [earlier[Math.floor(rnd() * earlier.length)]] }); }
  const all = [...seg, ...rest], stable = new Set(seg.map((e) => e.id));
  const whole = await foldState(s0, all);
  const cp = await checkpoint(s0, all, stable), later = await foldState(cp.s, rest, { applied: cp.applied });
  assert.equal(hex(later.s), hex(whole.s));
  // not closed: a child without its parent
  const child = seg.find((e) => e.parents.length), lone = new Set([child.id]);
  await assert.rejects(checkpoint(s0, all, lone), (e) => e instanceof FoldError && e.code === 'NOT_CLOSED');
  // not stable: an entry that does not descend from every tip could still sort before the prefix
  const sneaky = [...all, { id: 'a-concurrent-with-everything', parents: [] }];
  await assert.rejects(checkpoint(s0, sneaky, stable), (e) => e instanceof FoldError && e.code === 'NOT_STABLE');
});
test('F1e: a device given only a checkpoint derives the same later keys, and its state is not the starting one', async () => {
  const rnd = rngOf(13), seg = dag(12, rnd), tips = seg.filter((e) => !seg.some((o) => o.parents.includes(e.id))).map((e) => e.id);
  const rest = [{ id: 'barrier-2', parents: tips }, { id: 'after-1', parents: ['barrier-2'] }, { id: 'after-2', parents: ['after-1'] }];
  const all = [...seg, ...rest], full = await foldState(s0, all), cp = await checkpoint(s0, all, new Set(seg.map((e) => e.id)));
  const joined = await foldState(cp.s, rest, { applied: cp.applied });
  assert.equal(hex(await messageKey(joined.s)), hex(await messageKey(full.s)));
  assert.notEqual(hex(cp.s), hex(s0)); assert.ok(!hex(cp.s).includes(hex(s0)));
  assert.deepEqual(Object.keys(cp).sort(), ['applied', 's']);   // nothing of the earlier states travels with a checkpoint
});
test('F1f: a cycle, a duplicate id and an unknown parent are refused by name', async () => {
  await assert.rejects(foldState(s0, [{ id: 'a', parents: ['b'] }, { id: 'b', parents: ['a'] }]), (e) => e.code === 'CYCLE');
  await assert.rejects(foldState(s0, [{ id: 'a', parents: [] }, { id: 'a', parents: [] }]), (e) => e.code === 'DUPLICATE');
  await assert.rejects(foldState(s0, [{ id: 'a', parents: ['ghost'] }]), (e) => e.code === 'MISSING_PARENT');
  await assert.rejects(foldState(s0, [{ id: '', parents: [] }]), (e) => e.code === 'BAD_ENTRY');
  await assert.rejects(foldState(new Uint8Array(8), []), (e) => e.code === 'BAD_STATE');
});

// ---- on the log's real entry shape (written first; red before `fromEntries` and `refsOf` exist). Entries are built with the real core's entryId, as in pin-head.test.mjs.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as core from '../vendor/pharos/core.mjs';
import { fromEntries } from '../keys/syn-pattern/fold-ratchet.mjs';
import { refsOf } from '../keys/entry-refs.mjs';
const cells = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../vendor/pharos/cells.json', import.meta.url)), 'utf8')); core.configure({ cells });
const real = (n, of = [], seen = []) => { const e = { v: 1, cell: cells.cells[0].id, kind: 'note', addr: `a/${n}`, by: 'dev', at: `2026-12-22T00:00:${String(n % 60).padStart(2, '0')}Z`, of, seen, basis: {}, body: { n } }; return { ...e, id: core.entryId(e) }; };
const realLog = (count, rnd) => { const out = []; for (let i = 0; i < count; i++) { const refs = i ? [...new Set([out[i - 1].id, ...(rnd() < 0.5 ? [out[Math.floor(rnd() * i)].id] : [])])] : []; out.push(real(i, refs.slice(0, 1), refs.slice(1))); } return out; };

test('REAL: refsOf reads both `of` and `seen`, once each, and tolerates an entry with neither', () => {
  assert.deepEqual(refsOf({ of: ['a'], seen: ['b', 'a'] }).sort(), ['a', 'b']);
  assert.deepEqual(refsOf({}), []);
  assert.deepEqual(refsOf({ of: ['a'] }), ['a']);
});
test('REAL: fromEntries maps real entries to { id, parents } and keeps nothing else', () => {
  const a = real(1), b = real(2, [a.id], [a.id]);
  assert.deepEqual(fromEntries([a, b]), [{ id: a.id, parents: [] }, { id: b.id, parents: [a.id] }]);
});
test('REAL: real entries in any arrival order give one state, and a different log gives another', async () => {
  const rnd = rngOf(21), log = realLog(30, rnd), want = hex((await foldState(s0, fromEntries(log))).s);
  for (let t = 0; t < 15; t++) assert.equal(hex((await foldState(s0, fromEntries(shuffle(log, rnd)))).s), want);
  assert.notEqual(hex((await foldState(s0, fromEntries(log.slice(0, -1)))).s), want);
});
test('REAL: a checkpoint over real entries is the same as folding all of them', async () => {
  const rnd = rngOf(22), seg = realLog(10, rnd), tip = seg.at(-1).id;
  const rest = [real(100, [tip]), real(101, [tip]), real(102, [], [tip])];   // every later entry descends from the segment's single tip
  rest.push(real(103, [rest[0].id], [rest[1].id]));
  const all = [...seg, ...rest], whole = await foldState(s0, fromEntries(all)), cp = await checkpoint(s0, fromEntries(all), new Set(seg.map((e) => e.id)));
  const later = await foldState(cp.s, fromEntries(rest), { applied: cp.applied });
  assert.equal(hex(later.s), hex(whole.s));
});
