// syncmap.mjs: how far in step a device is with each other one, from `seen` alone. Synthetic logs, built the way the core builds them (an entry's `seen` is the
// frontier its writer held), so concurrent histories that one relay cannot easily make can be made here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncMap, ancestors, deviceOf } from '../syncmap.mjs';

/** a log as a core holds it: { id, by, seen, of, at, kind }. `write(by, { seen })` lets a device write having seen only some of it. */
function world() {
  const E = []; let n = 0, t = Date.parse('2026-12-09T10:00:00Z');
  const referenced = () => new Set(E.flatMap((e) => [...e.seen, ...e.of]));
  const frontier = () => { const r = referenced(); return E.filter((e) => !r.has(e.id)).map((e) => e.id).sort(); };
  const write = (by, { seen = frontier(), of = [], kind = 'row' } = {}) => { const e = { id: `e${++n}`, by, seen, of, kind, at: new Date(t += 60_000).toISOString() }; E.push(e); return e; };
  return { E, write, frontier };
}
const A = 'aaaaaaaa', B = 'bbbbbbbb', C = 'cccccccc';
const lv = (m, d) => m.devices.find((x) => x.device === d);

test('a device that has written since it last heard everything is in step; one that has not written since is behind by exactly what it has not shown it saw', () => {
  const w = world();
  w.write(`${A}.t1`); w.write(`${B}.t1`);          // B wrote having seen A's
  const m1 = syncMap({ entries: w.E, self: A });
  assert.equal(lv(m1, B).level, 'in-sync');
  assert.equal(lv(m1, B).lag, 0);
  w.write(`${A}.t1`); w.write(`${A}.t1`);          // A goes on; B has not written since
  const m2 = syncMap({ entries: w.E, self: A });
  assert.equal(lv(m2, B).level, 'behind');
  assert.equal(lv(m2, B).lag, 2, 'two entries it has not shown it saw');
  assert.equal(lv(m2, B).share, 2 / 4);
  assert.deepEqual(lv(m2, B).lagging.map((x) => x.by), [A, A], 'and they are A\'s own');
  assert.equal(m2.level, 'behind');
});

test('a device the space let in that has never written is unheard: nothing can be read, and nothing is guessed', () => {
  const w = world(); w.write(`${A}.t1`);
  assert.deepEqual(syncMap({ entries: w.E, self: A }).devices.map((d) => d.device), [A], 'without being told of it, a silent device cannot be known');
  const m = syncMap({ entries: w.E, self: A, known: [B] });
  assert.equal(lv(m, B).level, 'unheard'); assert.equal(lv(m, B).heardAt, null);
  assert.equal(m.counts.unheard, 1); assert.equal(m.level, 'unheard', 'with no one heard from, nothing is said to be in step');
  assert.equal(syncMap({ entries: [], self: A }).level, 'solo');
});

test('ahead: its words name entries I do not hold. Diverged: and some of mine are not shown seen by it', () => {
  const w = world();
  const a1 = w.write(`${A}.t1`);
  const b1 = w.write(`${B}.t1`, { seen: [a1.id] });
  const b2 = w.write(`${B}.t1`, { seen: [b1.id] }); w.E.pop();      // b2 exists elsewhere; A never got it
  w.write(`${C}.t1`, { seen: [b2.id, b1.id, a1.id] });              // C wrote having seen all of it: its words name b2
  const m = syncMap({ entries: w.E, self: A });
  assert.equal(m.missing, 1, 'one entry A knows exists and does not have');
  assert.equal(lv(m, C).missing, 1);
  assert.equal(lv(m, C).lag, 0);
  assert.equal(lv(m, C).level, 'ahead', 'C had seen all A holds, and named something more');
  w.write(`${A}.t1`, { seen: [a1.id, b1.id] });                      // A wrote something C has not shown it saw
  const m2 = syncMap({ entries: w.E, self: A });
  assert.equal(lv(m2, C).level, 'diverged');
  assert.equal(m2.level, 'diverged', 'the whole is as bad as its worst device');
  assert.equal(m2.counts.diverged, 1);
});

test('a device\'s words are read only through entries I hold: what lies behind one I lack is out of reach, and the verdict says so by not calling it in step', () => {
  const w = world();
  const a1 = w.write(`${A}.t1`);
  w.write(`${C}.t1`, { seen: ['zz-unheld'] });                      // C's only word points at something A does not have
  const m = syncMap({ entries: w.E, self: A });
  assert.ok(['ahead', 'diverged'].includes(lv(m, C).level), `got ${lv(m, C).level}: it is never "in-sync" while it names what is not held`);
  assert.equal(lv(m, C).lag, 1, 'and a1 cannot be shown seen by it');
  assert.equal(a1.id.length > 0, true);
});

test('signatures and other machinery prove what a device had seen, but only the person\'s own changes are counted', () => {
  const w = world(); const isApp = (e) => e.kind !== 'signature';
  w.write(`${A}.t1`); w.write(`${A}.t1`);
  w.write(`${B}.t1`, { kind: 'signature' });                        // B only signed: its word still shows it had seen both of A's
  const m = syncMap({ entries: w.E, self: A, isApp });
  assert.equal(lv(m, B).level, 'in-sync');
  assert.equal(lv(m, B).writes, 0, 'it wrote no changes of its own');
  assert.equal(m.entries, 2);
});

test('a guest keeps its own name, a tab is not a device, and a device\'s name is the person\'s', () => {
  assert.equal(deviceOf('abcd1234.tab9'), 'abcd1234');
  assert.equal(deviceOf('guest.abcd1234.tab9'), 'guest.abcd1234');
  const w = world(); w.write(`guest.${B}.t1`); w.write(`${A}.t1`);
  const m = syncMap({ entries: w.E, self: A, names: { [B]: 'Kitchen tablet' } });
  assert.equal(lv(m, `guest.${B}`).name, 'Kitchen tablet', 'a guest is found under its bare id');
});

test('the history is forked while concurrent writes stand unjoined, and joined by the next write', () => {
  const w = world(); const a1 = w.write(`${A}.t1`);
  w.write(`${A}.t1`, { seen: [a1.id] }); w.write(`${B}.t1`, { seen: [a1.id] });   // two writers, neither having seen the other
  const m = syncMap({ entries: w.E, self: A });
  assert.equal(m.forked, true); assert.equal(m.heads.length, 2);
  w.write(`${A}.t1`);                                                              // it has seen both: it joins them
  assert.equal(syncMap({ entries: w.E, self: A }).forked, false);
});

test('the network block carries what the engine reports, and "offline" means every route is down and nothing else', () => {
  const w = world(); w.write(`${A}.t1`); w.write(`${B}.t1`);
  const share = { routes: 2, routesUp: 0, last: 1700000000000, error: 'x', pending: 3, quarantined: 1 };
  const m = syncMap({ entries: w.E, self: A, report: share, routes: [{ uri: 'relay:https://h', scheme: 'relay', ok: false }] });
  assert.equal(m.level, 'offline'); assert.equal(m.network.pending, 3); assert.equal(m.routes[0].ok, false);
  assert.equal(syncMap({ entries: w.E, self: A, report: { ...share, routesUp: 1 } }).level, 'in-sync');
  assert.equal(syncMap({ entries: w.E, self: A, report: { ...share, removed: true } }).level, 'removed');
  assert.equal(syncMap({ entries: w.E, self: A, report: { routes: 0, routesUp: 0, byHand: true } }).level, 'in-sync', 'a space moved by hand has no route to be down');
});

test('ancestors walks seen and of, stops at what is not held, and includes its starts', () => {
  const byId = new Map([['a', { id: 'a', seen: [], of: [] }], ['b', { id: 'b', seen: ['a'], of: [] }], ['c', { id: 'c', seen: ['b'], of: ['gone'] }]]);
  assert.deepEqual([...ancestors(byId, ['c'])].sort(), ['a', 'b', 'c']);
  assert.deepEqual([...ancestors(byId, ['zzz'])], []);
});

test('a view-only mirror is not measured: it writes almost nothing by design, so it is never called behind, and it does not decide the whole', () => {
  const w = world();
  w.write(`${A}.t1`); w.write(`guest.${B}.t1`, { kind: 'device-key' });   // all a mirror ever writes: its join
  for (let i = 0; i < 5; i++) w.write(`${A}.t1`);
  const m = syncMap({ entries: w.E, self: A, readOnly: [`guest.${B}`] });
  const mirror = m.devices.find((d) => d.device === `guest.${B}`);
  assert.equal(mirror.level, 'mirror');
  assert.equal(m.level, 'mirrors', 'only view-only devices: nothing to measure, nothing wrong');
  assert.equal(m.counts.mirrors, 1); assert.equal(m.counts.behind, 0);
  const withWriter = syncMap({ entries: [...w.E, ...[w.write(`${C}.t1`)]], self: A, readOnly: [`guest.${B}`] });
  assert.equal(withWriter.level, 'in-sync', 'a mirror does not drag a healthy space down');
  assert.equal(syncMap({ entries: w.E, self: A }).devices.find((d) => d.device === `guest.${B}`).level, 'behind', 'control: the same device without the read-only mark is what it used to be');
});

test('`only` lists the person\'s own devices and nobody else: another device is not a row and its id is not in the result anywhere', () => {
  const w = world();
  w.write(`${A}.t1`); w.write(`${B}.t1`); w.write(`${C}.t1`); w.write(`${A}.t1`);
  const all = syncMap({ entries: w.E, self: A }), own = syncMap({ entries: w.E, self: A, only: [A, B] });
  assert.deepEqual(all.devices.map((d) => d.device).sort(), [A, B, C]);
  assert.deepEqual(own.devices.map((d) => d.device).sort(), [A, B], 'C is not the person\'s');
  assert.ok(!JSON.stringify(own).includes(C), 'the id of a device that is not theirs appears nowhere in the result (heads and lagging included)');
  assert.ok(lv(own, B).lag >= 0 && own.counts.unheard === 0);
});
