// Lines of time: each has its own names and past over the same pieces; what the two sides changed is brought together, and never guessed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePieces } from '../pieces.mjs';
import { compare, together } from '../lines.mjs';

const T = (n) => new Date(1e12 + n * 1000).toISOString(), t = (n) => 1e12 + n * 1000, f = (...recipe) => ({ size: 10 * recipe.length, hash: '', recipe, note: { t: 'f', mtime: 0, mode: 0o644 } }), dir = { size: 0, hash: '', recipe: [], note: { t: 'd', mtime: 0, mode: 0o755 } };
const begin = () => { const s = makePieces(), log = [], say = (...es) => { for (const e of es) { s.apply(e); log.push(e); } }; say(['at', T(0), true], ...Array.from({ length: 12 }, (_, i) => ['piece', `h${i}`, 1, i * 10, 10]), ['made', 'a', f(0)], ['made', 'b', f(1)], ['made', 'd', dir], ['made', 'd/x', f(2)]); return { s, log, say }; };
const seen = (L) => [...L.made].filter(([, m]) => m.note.t === 'f').map(([p, m]) => `${p}:${m.recipe}`).sort().join(' ');

test('a line of a line: each its own, the past before the split is shared, and the log says it all again', () => {
  const { s, log, say } = begin(); say(['at', T(1), true], ['made', 'a', f(3)], ['at', T(2), true], ['line+', 'x', { name: 'x', from: '', at: t(0), in: '' }], ['on', 'x'], ['at', T(3), true], ['made', 'b', f(4)], ['line+', 'y', { name: 'y', from: 'x', at: null, in: 'd' }], ['on', 'y'], ['at', T(4), true], ['made', 'd/x', f(5)], ['on', ''], ['at', T(5), true], ['gone', 'b']);
  for (const w of [s, log.reduce((n, e) => { n.apply(e); return n; }, makePieces())]) {
    const [m, x, y] = ['', 'x', 'y'].map((l) => w.lines.get(l)); assert.deepEqual([m, x, y].map(seen), ['a:3 d/x:2', 'a:0 b:4 d/x:2', 'd/x:5']);
    const v = w.line('y'); assert.equal(seen({ made: v.asOf(t(4)).made }), 'd/x:5'); assert.equal(seen({ made: v.asOf(t(3)).made }), 'd/x:2'); assert.deepEqual(v.versions('d/x').map((z) => z.m.recipe), [[2], [5]]); assert.deepEqual(w.line('x').versions('a').length, 1, 'what the first line did after the split is not of this one');
    assert.deepEqual(w.line('x').between(t(2)).DEF.names, [['b']]); assert.equal(w.between(t(4)).NUL.n, 1); assert.equal(w.mine.has('d/x'), true);
  }
  assert.throws(() => s.apply(['freed', [5]]), /in use/, 'a piece only a line of a line uses is in use'); say(['line-', 'y', true]); assert.ok(s.wanted('all').has(5)); assert.ok(!s.wanted('now').has(5)); s.apply(['freed', [5]]);
  assert.throws(() => s.apply(['line+', 'z', { name: 'z', from: 'no', at: null, in: '' }])); assert.throws(() => s.apply(['on', 'no'])); assert.throws(() => s.apply(['merged', 'y', '']), /belong/);
});

test('brought together: one side is taken, both is asked, and once done nothing is left to bring', () => {
  const { s, say } = begin(); say(['line+', 'x', { name: 'x', from: '', at: null, in: '' }], ['on', 'x'], ['made', 'a', f(3)], ['gone', 'd/x'], ['made', 'n.txt', f(4)], ['made', 'same', f(6)], ['made', 'c.v1/q', f(7)], ['on', ''], ['made', 'a', f(5)], ['made', 'own', f(8)], ['made', 'same', f(6)], ['made', 'c.v1/q', f(9)]);
  const x = s.lines.get('x'), m = s.lines.get(''), c = compare(x, m); assert.deepEqual([c.brings.map((b) => b.name + b.op), c.clashes.map((b) => b.name), c.stays.map((b) => b.name)], [['d/xNUL', 'n.txtINS'], ['a', 'c.v1/q'], ['own']]);
  assert.throws(() => together(x, m), (e) => e.clashes.length === 2); assert.throws(() => together(x, m, { a: 'both', 'c.v1/q': 'perhaps' }), /choose/);
  const { goal, only } = together(x, m, { a: 'both', 'c.v1/q': 'from' }, 'x'); assert.equal(seen({ made: goal }), 'a (x):3 a:5 b:1 c.v1/q:7 n.txt:4 own:8 same:6'); assert.deepEqual([...only].sort(), ['a (x)', 'c.v1/q', 'd/x', 'n.txt']);
  for (const p of only) say(goal.has(p) ? ['made', p, goal.get(p)] : ['gone', p]); say(['merged', 'x', '']); const again = compare(x, m); assert.deepEqual([again.brings, again.clashes], [[], []]);
  say(['on', 'x'], ['made', 'b', f(10)]); assert.deepEqual(compare(x, m).brings.map((b) => b.name), ['b'], 'only what is new since'); assert.deepEqual(compare(m, x).brings.map((b) => b.name), ['a', 'a (x)', 'own'], 'and the other way round');
  assert.equal(together(x, m, { a: 'from' }).goal.get('a').recipe[0], 3, 'what would stay can be taken after all');
  say(['made', 'own2', dir], ['made', 'own2/k', f(1)], ['on', ''], ['made', 'own2/k/z', f(2)]); assert.throws(() => together(x, m), /file on one side/);
});

test('any two histories: what one side alone did is there afterwards, whatever the order', () => {
  let r = 7; const rnd = (n) => { r = r * 48271 % 2147483647; return r % n; };
  for (let k = 0; k < 300; k++) {
    const { s, say } = begin(); say(['line+', 'x', { name: 'x', from: '', at: null, in: '' }]); const names = ['a', 'b', 'd/x', 'e', 'g'], base = new Map(s.made), did = { '': new Set(), x: new Set() };
    for (let i = rnd(9); i > 0; i--) { const L = rnd(2) ? 'x' : '', p = names[rnd(5)]; say(['on', L]); if (rnd(3) === 0 && s.lines.get(L).made.has(p)) say(['gone', p]); else say(['made', p, f(rnd(12))]); did[L].add(p); }
    const x = s.lines.get('x'), m = s.lines.get(''), rec = (M, p) => String(M.get(p)?.recipe), c = compare(x, m), chosen = Object.fromEntries(c.clashes.map((z) => [z.name, ['from', 'into'][rnd(2)]])), { goal } = together(x, m, chosen);
    for (const p of names) { const a = rec(x.made, p), b = rec(m.made, p), o = rec(base, p), g = rec(goal, p); assert.equal(g, a === b ? a : a === o ? b : b === o ? a : chosen[p] === 'from' ? a : b); if (!did.x.has(p)) assert.equal(g, b); }
  }
});

test('a move on one line is followed: the other line\'s edit goes to the new name, not into a second file', () => {
  const s = makePieces(), say = (...e) => s.apply(e), made = (n, p) => say('made', n, { size: 10, hash: '', recipe: [p], note: { t: 'f', mtime: 1, mode: 420 } });
  for (let i = 0; i < 4; i++) say('piece', `m${i}`, 1, i * 10, 10);
  say('at', new Date(1e12).toISOString(), true); made('a.txt', 0); made('still', 3);
  say('line+', 'x', { name: 'x', from: '', at: null, in: '' }); say('on', 'x'); made('a.txt', 1);
  say('on', ''); say('at', new Date(1e12 + 1e3).toISOString(), true); say('named', 'a.txt', 'b.txt'); say('named', 'still', 'moved');
  const x = s.lines.get('x'), m = s.lines.get(''), old = compare(x, m); assert.equal(old.clashes.length, 1, 'without the moves it is a question and two files');
  const c = compare(x, m, s.acts); assert.deepEqual([c.clashes, c.brings.map((b) => `${b.name} ${b.op}`)], [[], ['b.txt DEF']]);
  const into = together(x, m, {}, 'x', s.acts); assert.deepEqual([...into.goal].map(([n, v]) => `${n}:${v.recipe}`).sort(), ['b.txt:1', 'moved:3']);
  const back = together(m, x, {}, 'main', s.acts); assert.deepEqual([...back.goal].map(([n, v]) => `${n}:${v.recipe}`).sort(), ['b.txt:1', 'moved:3'], 'the other way round, the line that edited takes the move and keeps its edit'); assert.ok(back.only.has('a.txt') && back.only.has('b.txt'));
  const left = together(m, x, { moved: 'into' }, 'main', s.acts); assert.ok(left.goal.has('still') && !left.goal.has('moved'), 'a move can be left');
});
