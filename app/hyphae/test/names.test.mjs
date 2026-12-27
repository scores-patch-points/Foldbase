// names.mjs beside a plain Map: the same answers in the same order, and what is shared stays apart.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Names } from '../names.mjs';
test('it is a Map, and a snapshot is not touched by what comes after', () => {
  let x = 5; const rnd = (n) => (x = (x * 48271) % 2147483647) % n, pairs = [[new Names(), new Map()]];
  for (let i = 0; i < 60000; i++) {
    const [n, m] = pairs[rnd(pairs.length)], k = `d${rnd(9)}/f${rnd(700)}`; if (rnd(3)) { const v = rnd(50); n.set(k, v); m.set(k, v); } else assert.equal(n.delete(k), m.delete(k)); assert.equal(n.get(k), m.get(k)); assert.equal(n.size, m.size);
    if (rnd(4000) === 0) pairs.push([n.snap(), new Map(m)]);
  }
  assert.ok(pairs.length > 5); for (const [n, m] of pairs) { assert.deepEqual([...n], [...m]); const [o, p] = pairs[rnd(pairs.length)]; assert.deepEqual(n.diff(o).sort(), [...new Set([...m.keys(), ...p.keys()])].filter((k) => m.get(k) !== p.get(k)).sort()); const seen = new Set(); assert.deepEqual([...n.fresh(seen)].sort(), [...m.values()].sort()); assert.ok(n.size < 2 || ![...n.fresh(seen)].length); }
});
test('names with one hash are kept apart', () => {
  // found by trying: two names that this hash does not tell from each other
  const h = (s) => { let v = 0x811c9dc5; for (let i = 0; i < s.length; i++) v = Math.imul(v ^ s.charCodeAt(i), 0x01000193); return v >>> 0; }, seen = new Map(); let two = null; for (let i = 0; !two && i < 1e6; i++) { const s = `n${i.toString(36)}`, was = seen.get(h(s)); if (was) two = [was, s]; else seen.set(h(s), s); }
  const n = new Names([[two[0], 1], [two[1], 2], ['z', 3]]), then = n.snap(); assert.deepEqual([...n], [[two[0], 1], [two[1], 2], ['z', 3]]); n.set(two[1], 9); assert.deepEqual(n.diff(then), [two[1]]); n.delete(two[0]); assert.deepEqual([n.has(two[0]), n.get(two[1]), then.get(two[0]), then.get(two[1])], [false, 9, 1, 2]);
});
