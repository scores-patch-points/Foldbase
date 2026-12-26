// flux-nest.mjs: thousands of lines in a picture of a dozen rows. Nothing is left out: every line can be come to by opening, and every count is right.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makePieces } from '../hyphae/pieces.mjs';
import { makeNest, ROWS, thin } from '../flux-nest.mjs';
const begin = () => { const s = makePieces(); let t = 1.7e12; s.apply(['piece', 'h', 1, 0, 10]); const say = (...e) => s.apply(e), made = (n) => ['made', n, { size: 10, hash: '', recipe: [0], note: { t: 'f', mtime: 1, mode: 420 } }];
  const at = (by = 6e4) => say('at', new Date(t += by).toISOString(), true); at(); say(...made('a')); return { s, say, at, made, split(id, from) { at(); say('line+', id, { name: `name ${id}`, from, at: null, in: '' }); say('on', id); say(...made(id)); say('on', ''); } }; };

/** open everything there is to open: line -> how many steps it was away */
const walk = (nest) => { const seen = new Map(), todo = [[{ in: '' }, 0]], done = new Set(); while (todo.length) {
  const [q, deep] = todo.pop(), k = JSON.stringify(q); if (done.has(k)) continue; done.add(k); const v = nest.view(q); assert.ok(v.rows.length <= ROWS + 1, `${v.rows.length} rows`);
  for (const r of v.rows) if (r.more) { assert.ok(r.more >= 1); todo.push([{ in: v.of, a: r.a, b: r.b }, deep + 1]); } else { seen.set(r.id, Math.min(deep, seen.get(r.id) ?? Infinity)); if (!r.shown && r.inside) todo.push([{ in: r.id }, deep + 1]); }
} return seen; };

test('thousands of lines, some in others: twelve rows, few steps, none lost', () => {
  const w = begin(); let x = 5; const rnd = (n) => (x = (x * 48271) % 2147483647) % n, ids = ['']; for (let i = 0; i < 5000; i++) { const from = rnd(3) ? '' : ids[rnd(ids.length)]; w.split(`l${i}`, from); ids.push(`l${i}`); if (rnd(4)) { w.at(); w.say('merged', `l${i}`, from); } if (rnd(20) === 0) w.say('line-', `l${i}`, true); }
  const nest = makeNest(w.s), open = [...w.s.lines.values()].filter((L) => L.closed === null), t = performance.now(), v = nest.view({ in: '', line: '' }); assert.ok(performance.now() - t < 1500, 'drawn while you wait');
  assert.equal(nest.count(), open.length); assert.equal(v.rows.slice(1).reduce((n, r) => n + (r.more || 1) + r.inside, 0), open.length - 1, 'all of them are counted');
  const seen = walk(nest); assert.deepEqual([...seen.keys()].sort(), open.map((L) => L.id).sort()); assert.ok(Math.max(...seen.values()) < 16, `${Math.max(...seen.values())} steps`);
  for (const r of v.rows.filter((r) => r.more)) assert.equal(r.splits.reduce((n, [, k]) => n + k, 0), r.more);
  const far = open.filter((L) => L.parent?.parent).at(-1); assert.ok(nest.view({ in: '', line: far.id }).rows.some((r) => r.id === far.id || r.holds), 'the way to the chosen line has a row'); assert.equal(nest.find(far.name).lines[0].id, far.id);
});
test('a line in a line in a line, thousands deep', () => { const w = begin(); for (let i = 0; i < 3000; i++) w.split(`l${i}`, i ? `l${i - 1}` : ''); const v = makeNest(w.s).view({ in: '', line: 'l2999' }); assert.deepEqual([v.rows.length, v.rows[1].inside, v.rows[1].holds], [2, 2999, true]); assert.equal(makeNest(w.s).view({ in: 'l2990' }).rows.length, 10); });
test('few lines are all drawn, as they are; a line whose own was let go hangs from the next', () => { const w = begin(); w.split('x', ''); w.split('y', 'x'); w.split('z', 'y'); let v = makeNest(w.s).view({ in: '' }); assert.deepEqual(v.rows.map((r) => [r.id, r.from]), [['', null], ['x', ''], ['y', 'x'], ['z', 'y']]); w.say('line-', 'y', true); v = makeNest(w.s).view({ in: '' }); assert.deepEqual(v.rows.map((r) => [r.id, r.from]), [['', null], ['x', ''], ['z', 'x']]); });
test('marks put together keep their count', () => { const l = Array.from({ length: 3333 }, (_, i) => [i * 5000, 2]), o = thin(l, 100); assert.ok(o.length <= 100); assert.equal(o.reduce((n, m) => n + m[1], 0), 6666); });
