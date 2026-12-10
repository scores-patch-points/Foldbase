// The repair ladder on its own: when to send a name again. Pure, no engine. Exploratory (invented sequences).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeLadder, SUSPECT_AFTER, RECORDS } from '../commons-repair.mjs';
import { CEILING } from '../commons-pace.mjs';
import * as T from '../vendor/pharos/transport.mjs';
import { memoryCarrier, hash8 } from '../vendor/pharos/carrier.mjs';

const memory = (names = []) => { const store = new Map(names.map((n) => [n, new Uint8Array([1])])); return { store, list: async () => [...store.keys()], get: async (n) => store.get(n) || null, putNew: async (n, b) => { store.set(n, b); }, version: () => 'v1', verify: true }; };

test('1. a name never sent has no wait: the first send is at once, as today', () => {
  const l = makeLadder(); l.begin(); assert.deepEqual(l.held('r'), []);
});

test('2. a name sent and not shown waits 2, 4, 8, 16 passes, and never longer than the ceiling', () => {
  const l = makeLadder(); const waits = [];
  for (let k = 0; k < 7; k++) { l.begin(); l.pushed('r', 'seg'); let w = 0; while (l.held('r').includes('seg')) { l.begin(); w++; } waits.push(w); }
  assert.deepEqual(waits.slice(0, 5), [2, 4, 8, 16, 16].map((x) => x - 0)); assert.ok(waits.every((w) => w <= CEILING));
});

test('3. THE CEILING: a name that never shows is sent again at least every `ceiling` passes, for ever', () => {
  const l = makeLadder(); let last = 0, longest = 0;
  for (let p = 1; p <= 3000; p++) { l.begin(); if (!l.held('r').includes('seg')) { l.pushed('r', 'seg'); longest = Math.max(longest, p - last); last = p; } }
  assert.ok(longest <= CEILING + 1, `longest gap ${longest} passes`);
});

test('4. when the name shows, its record is gone: the next time it is missing it is sent AT ONCE (a real repair is never slowed)', () => {
  const l = makeLadder(); l.begin(); l.pushed('r', 'seg'); l.begin(); l.pushed('r', 'seg');
  assert.ok(l.held('r').includes('seg')); l.listed('r', ['seg']); assert.deepEqual(l.held('r'), []);
  l.begin(); assert.deepEqual(l.held('r'), [], 'it was lost again; nothing holds the repair back');
});

test('5. suspect is DERIVED: three sends of one name that never shows note the route; the names showing clears it', () => {
  const l = makeLadder();
  for (let k = 0; k < SUSPECT_AFTER - 1; k++) { l.begin(); l.pushed('r', 'a'); } assert.equal(l.suspect('r'), false);
  l.begin(); l.pushed('r', 'a'); assert.equal(l.suspect('r'), true);
  l.listed('r', ['a']); assert.equal(l.suspect('r'), false, 'forgiven by the facts');
  assert.equal(l.suspect('never-seen'), false);
});

test('6. a route that shows SOME of its names is still noted for the ones it does not: forgiveness is per name, not per route', () => {
  const l = makeLadder(); for (let k = 0; k < SUSPECT_AFTER; k++) { l.begin(); l.pushed('r', 'censored'); l.pushed('r', 'fine'); }
  l.listed('r', ['fine']); assert.equal(l.suspect('r'), true);
});

test('7. THE CONTRACT WITH bridge(): a waiting name is neither read from another route nor sent; a name with no record is', async () => {
  const b1 = new Uint8Array([1, 1, 1]), b2 = new Uint8Array([2, 2, 2]);
  const seg = (seq, b) => `w/${String(seq).padStart(6, '0')}-1-${hash8(b)}.seg`, n1 = seg(1, b1), n2 = seg(2, b2);
  const from = memoryCarrier(new Map([[n1, b1], [n2, b2]])), read = [];
  const spy = { list: () => from.list(), get: async (n) => { read.push(n); return from.get(n); } };
  const to = memoryCarrier(), l = makeLadder();
  l.begin(); l.pushed('r', n1);   // n1 was sent, did not show: it waits
  const out = await T.bridge(spy, l.gate('r', to));
  assert.deepEqual(out.bad, []); assert.equal(out.copied, 1);
  assert.deepEqual(read, [n2], 'only the name with no record was read from the other route');
  assert.deepEqual([...(await to.list())], [n2], 'and only that one was sent');
  // control: with no ladder both go
  const plain = memoryCarrier(); await T.bridge(from, plain); assert.deepEqual([...(await plain.list())].sort(), [n1, n2].sort());
});

test('8. the gate never lists a name twice, never hides a name the route really lists, and passes everything else through', async () => {
  const to = memory(['x', 'y']), l = makeLadder(); l.begin(); l.pushed('r', 'x'); l.pushed('r', 'z');
  const names = await l.gate('r', to).list(); assert.deepEqual([...names].sort(), ['x', 'y', 'z']);
  const g = l.gate('r', to); assert.equal(g.version(), 'v1'); assert.equal(g.verify, true);
  await g.putNew('n', new Uint8Array([9])); assert.ok(to.store.has('n'), 'putNew is the carrier\'s own');
});

test('9. a list that fails still fails: the gate does not swallow the route saying no', async () => {
  const bad = { list: async () => { throw Object.assign(new Error('x'), { status: 503 }); } };
  await assert.rejects(makeLadder().gate('r', bad).list(), /x/);
});

test('10. routes are independent, and memory is bounded however many names are sent', () => {
  const l = makeLadder(); l.begin(); l.pushed('a', 's'); l.pushed('a', 's'); l.pushed('a', 's'); assert.equal(l.suspect('a'), true); assert.equal(l.suspect('b'), false);
  for (let i = 0; i < 10_000; i++) l.pushed('c', `n${i}`); assert.ok(l.size() <= 2 + RECORDS + 3);
});

test('11. ENTRIES: the first send of an entry to a route is free; a re-send of one that has not shown waits 2, 4, 8, 16 passes; showing clears it', () => {
  const l = makeLadder(); l.begin(true);
  assert.equal(l.waitingEntry('r', 'e1'), false, 'never sent: nothing holds it back');
  const waits = [];
  for (let k = 0; k < 6; k++) { l.begin(true); l.sentEntries('r', ['e1']); let w = 0; while (l.waitingEntry('r', 'e1')) { l.begin(true); w++; } waits.push(w); }
  assert.deepEqual(waits, [2, 4, 8, 16, 16, 16]);
  l.sentEntries('r', ['e1']); assert.equal(l.waitingEntry('r', 'e1'), true); l.shown('r', new Set(['e1'])); assert.equal(l.waitingEntry('r', 'e1'), false, 'it showed: forgiven, and a later loss is re-sent at once');
});

test('12. a pass someone ASKED FOR is not engaged: nothing waits, the gate is the carrier itself, and the pass counter does not move', async () => {
  const l = makeLadder(); l.begin(true); l.sentEntries('r', ['e']); l.pushed('r', 'n'); const p = l.passes;
  assert.equal(l.waitingEntry('r', 'e'), true);
  l.begin(false); assert.equal(l.engaged, false); assert.equal(l.waitingEntry('r', 'e'), false); assert.equal(l.passes, p);
  const to = memoryCarrier(); assert.equal(l.gate('r', to), to, 'the very carrier, unchanged');
  l.begin(true); assert.equal(l.engaged, true); assert.equal(l.waitingEntry('r', 'e'), true, 'the waits were not forgotten, only suspended');
});

test('13. suspect counts entries as well as names; an entry that shows clears it', () => {
  const l = makeLadder(); for (let k = 0; k < SUSPECT_AFTER; k++) { l.begin(true); l.sentEntries('r', ['e']); }
  assert.equal(l.suspect('r'), true); l.shown('r', new Set(['e'])); assert.equal(l.suspect('r'), false);
});

test('14. the entry ledger is bounded however many entries are sent, and a forgotten entry is simply re-sent at once (it fails open)', () => {
  const l = makeLadder({ entries: 100 }); l.begin(true);
  for (let i = 0; i < 5000; i++) l.sentEntries('r', [`e${i}`]);
  assert.ok(l.size() <= 100 + 5); assert.equal(l.waitingEntry('r', 'e0'), false, 'the oldest record fell out: nothing holds that entry back'); assert.equal(l.waitingEntry('r', 'e4999'), true);
});
