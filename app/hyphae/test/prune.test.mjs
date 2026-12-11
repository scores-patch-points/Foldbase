// The closure the Pruner takes (prune.mjs): the person's nodes, the nodes proved to be theirs, and everything any of them let in, to a fixed point.
// What would show it wrong: a device let in through a chain of sponsors that survives; a node reached only by pairing and then by a link (so a closure that does one step of each, not both, misses it);
// a node let in by nobody, or by the founder, going with a person; the founder named as a seed taking everyone the founder let in; a loop of sponsors that never ends; a pair only one node signed
// making two nodes one person; a path of kin that runs through the founder's own node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usePure, generateKey, signBytes } from '../../vendor/pharos/identity-pure.mjs';
import * as P from '../pair.mjs';
import { pruneSet, samePerson } from '../prune.mjs';

usePure();
const key = () => generateKey().pub;
const enc = (s) => new TextEncoder().encode(s);
/** sponsors: { node: [sponsor | null] } by letter; every letter is a key */
const world = (letters, sponsors, kin = []) => {
  const k = Object.fromEntries([...letters].map((l) => [l, generateKey()])), pub = Object.fromEntries(Object.entries(k).map(([l, x]) => [l, x.pub]));
  const who = new Map(Object.entries(sponsors).map(([n, s]) => [pub[n], s.map((x) => (x === null ? null : pub[x]))]));
  const bodies = kin.map(([e, y]) => P.completePair(P.halfPair({ elder: pub[e], younger: pub[y], sigYounger: signBytes(k[y].priv, enc(P.pairText(pub[e], pub[y]))) }), signBytes(k[e].priv, enc(P.pairText(pub[e], pub[y])))));
  const run = (seeds, nodes = letters) => pruneSet(seeds.map((s) => pub[s]), { nodes: [...nodes].map((n) => pub[n]), sponsorsOf: (p) => who.get(p) || [], kin: samePerson(bodies) }).map((p) => Object.keys(pub).find((l) => pub[l] === p)).sort();
  return { pub, run, bodies };
};

test('1. everything a person let in goes, however long the chain, and what the founder or someone else let in stays', () => {
  const w = world('XYZVWQ', { X: [null], Y: ['X'], Z: ['Y'], V: ['Z'], W: [null], Q: ['W'] });
  assert.deepEqual(w.run(['X']), ['V', 'X', 'Y', 'Z']);
  assert.deepEqual(w.run(['Z']), ['V', 'Z'], 'a branch from the middle');
  assert.deepEqual(w.run(['W']), ['Q', 'W']);
  assert.deepEqual(w.run(['V']), ['V'], 'a leaf goes alone');
});

test('2. a person\'s other devices go with them, and what those let in, in any order of pair and link', () => {
  // X let Y in; Y has a second device Y2 (paired); the founder made a link for Y2 and U came in by it; U has a second device U2 (paired), which came in by the founder's own link
  const w = world('XYUWabc', { X: [null], Y: ['X'], U: ['a'], a: [null], b: [null], W: [null], c: ['U'] }, [['Y', 'a'], ['U', 'b']]);
  assert.deepEqual(w.run(['X'], 'XYUWabc'), ['U', 'X', 'Y', 'a', 'b', 'c'].sort(), 'Y, then its pair a, then a\'s sponsee U, then U\'s pair b, then b-or-U\'s sponsee c');
  assert.ok(!w.run(['X'], 'XYUWabc').includes('W'));
});

test('3. a null seed (the founder), an empty one, and a loop of sponsors are all harmless', () => {
  const w = world('XYW', { X: ['Y'], Y: ['X'], W: [null] });
  assert.deepEqual(w.run(['X']), ['X', 'Y'], 'a loop ends, with both');
  assert.deepEqual(pruneSet([null, '', undefined], { nodes: [w.pub.W], sponsorsOf: () => [null] }), [], 'the founder is not a person to prune: nobody it let in goes');
});

test('4. a device that holds two links goes if either sponsor does', () => {
  const w = world('XYD', { X: [null], Y: [null], D: ['X', 'Y'] });
  assert.deepEqual(w.run(['X']), ['D', 'X']); assert.deepEqual(w.run(['Y']), ['D', 'Y']);
});

test('5. a seed that is no longer in the pocket still takes with it what it let in and its kin that remain; and no path of kin runs through a node that is not in the pocket', () => {
  const w = world('XYKF', { Y: ['X'], K: [null], F: [null] }, [['X', 'K'], ['F', 'K']]);
  assert.deepEqual(w.run(['X'], 'YK'), ['K', 'Y'], 'X was removed by hand: Y it let in, and K its second device, are still here');
  const v = world('XFKJ', { X: [null], J: [null], K: [null] }, [['X', 'F'], ['F', 'J']]);
  assert.deepEqual(v.run(['X'], 'XKJ'), ['X'], 'X is paired with the founder F, and F with J: F is not in the pocket as a node, so J is not reached through it');
});

test('6. a half-signed pair does not make two nodes one person', () => {
  const a = generateKey(), b = generateKey();
  const half = P.halfPair({ elder: a.pub, younger: b.pub, sigYounger: signBytes(b.priv, enc(P.pairText(a.pub, b.pub))) });
  assert.equal(samePerson([half]).size, 0);
  assert.deepEqual(pruneSet([a.pub], { nodes: [a.pub, b.pub], sponsorsOf: () => [null], kin: samePerson([half]) }), [a.pub]);
});
