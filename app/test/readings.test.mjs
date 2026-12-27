// readings.mjs: what Elinor's readings are kept in. Held here: everything goes through the sealed store it is given and nowhere else, there is a fixed number of places, the reading asked for longest ago gives its place up, and one let
// go is written over.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeReadings } from '../readings.mjs';
const box = () => { const m = new Map(); return { m, get: async (n) => m.get(n) ?? null, put: async (n, b) => { m.set(n, b); } }; };
const text = (b) => new TextDecoder().decode(b);

test('a reading is kept by its text\'s hash and is there again after a restart; the names of the places say nothing of what is in them', async () => {
  const s = box(), r = makeReadings(s); assert.equal(await r.get('h1'), null); assert.equal(await r.put('h1', 'doc:1', { a: 'Ada' }), true); assert.deepEqual(await makeReadings(s).get('h1'), { a: 'Ada' }); assert.deepEqual([...s.m.keys()].sort(), ['reading-0', 'readings']);
});
test('the number of places is fixed: the one asked for longest ago gives its place up; one too large is not kept', async () => {
  const s = box(), r = makeReadings(s, { slots: 2, largest: 50 }); await r.put('a', 'doc:1', 1); await r.put('b', 'doc:2', 2); await r.get('a'); await r.put('c', 'doc:3', 3); assert.deepEqual([await r.get('a'), await r.get('b'), await r.get('c')], [1, null, 3]); assert.equal(s.m.size, 3);
  assert.equal(await r.put('d', 'doc:4', 'x'.repeat(60)), false); assert.equal(await r.get('d'), null); await r.put('a', 'doc:1', 9); assert.equal(await r.get('a'), 9); assert.deepEqual(await r.of('doc:1'), ['a']);
});
test('letting go of a thing\'s readings writes over them and leaves the others; the small notes stay', async () => {
  const s = box(), r = makeReadings(s); await r.put('a', 'doc:1', { secret: 'Ada' }); await r.put('b', 'web', 2); await r.keepNote('pages', [1]); assert.equal(await r.forget((of) => of === 'doc:1'), 1); assert.equal(await r.get('a'), null); assert.equal(await r.get('b'), 2); assert.ok(![...s.m.values()].some((b) => text(b).includes('Ada'))); assert.deepEqual(await makeReadings(s).note('pages'), [1]); assert.equal(await r.note('none'), null);
});
test('many at once do not take each other\'s places; a store that cannot be read is as if empty', async () => {
  const s = box(), r = makeReadings(s); await Promise.all([1, 2, 3, 4].map((n) => r.put('k' + n, 'doc:' + n, n))); assert.deepEqual(await Promise.all([1, 2, 3, 4].map((n) => r.get('k' + n))), [1, 2, 3, 4]);
  const bad = makeReadings({ get: async () => new TextEncoder().encode('{no'), put: async () => {} }); assert.equal(await bad.get('x'), null);
});
