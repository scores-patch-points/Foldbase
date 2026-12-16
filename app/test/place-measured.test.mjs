// The two numbers that were typed and are now worked out from this device's own measurements (CLAUDE.md rule 13): how many owners a file should be at (copy-target.mjs) and how long a route that does not answer
// is waited for (route-memory.mjs). Both against a null from commons-dmd.mjs, both with a declared fallback. Every number here is DEV: synthetic records, fixed seeds, no real place was measured.
// FALSIFIERS: a conclusion from a record too thin to support one; owners that fail separately raising the target; misses that do not clump being waited for longer; a fallback that does not say it is one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyTarget, describeTarget, record, stateOf } from '../copy-target.mjs';
import { beatsColumnNull, mulberry32 } from '../commons-dmd.mjs';
import { routeMemory, waitsFrom, MAX_DOUBLINGS } from '../route-memory.mjs';
import { makeRedundancy } from '../redundancy.mjs';

const A = 'alpha.test', Bo = 'beta.test', G = 'gamma.test';
/** `n` outages, each followed by everything answering again; `who(i)` says which owners go in outage i */
const outages = (n, who) => Array.from({ length: n }, (_, i) => [who(i), []]).flat();
const together = (n) => outages(n, () => [A, Bo]);
const apart = (n, seed = 7) => { const R = mulberry32(seed); return Array.from({ length: n }, () => [A, Bo, G].filter(() => R() < 0.35)); };

test('1. the column null: two columns that are always on together beat it, two that are on separately do not', () => {
  const both = (m) => m.reduce((n, r) => n + (r[0] && r[1] ? 1 : 0), 0);
  const tied = Array.from({ length: 60 }, (_, i) => (i % 3 ? [0, 0] : [1, 1]));
  assert.equal(beatsColumnNull(tied, both).beats, true);
  const R = mulberry32(3), free = Array.from({ length: 200 }, () => [R() < 0.3 ? 1 : 0, R() < 0.3 ? 1 : 0]);
  assert.equal(beatsColumnNull(free, both).beats, false);
  assert.deepEqual(tied[0], [1, 1], 'the rows given are not the rows shuffled');
});

test('2. nothing seen, one owner failing, or one joint afternoon: the fallback of 2, and it says it is the fallback', () => {
  for (const rows of [[], outages(40, () => [A]), [[A, Bo], []], [[A], [], [Bo], []]]) {
    const t = copyTarget(rows);
    assert.deepEqual([t.copies, t.from], [2, 'fallback'], JSON.stringify(rows.slice(0, 6)));
    assert.ok(describeTarget(t).includes('typed gap') && describeTarget(t).includes('not measured'), describeTarget(t));
  }
});

test('3. owners that fail separately: measured, and 2', () => {
  const t = copyTarget(apart(300));
  assert.deepEqual([t.copies, t.from, t.together], [2, 'measured', 1]);
  assert.ok(describeTarget(t).startsWith('measured on this device: no two owners have failed together'));
});

test('4. two owners that keep failing together: measured, and 3, because two copies could both be theirs', () => {
  const t = copyTarget(together(30));
  assert.deepEqual([t.copies, t.from, t.together], [3, 'measured', 2]);
  assert.ok(describeTarget(t).includes('2 owners have failed together more often than chance'));
});

test('5. three that keep failing together: 4', () => {
  assert.deepEqual([copyTarget(outages(30, () => [A, Bo, G])).copies], [4]);
});

test('6. the record: one row per change, started by the first failure; an owner is down only when every place of theirs is', () => {
  const rows = [], P = (host, ok) => ({ uri: `relay:http://${host}`, ok });
  assert.deepEqual(stateOf([P('p1.alpha.test', false), P('p2.alpha.test', true), P('p3.beta.test', false), P('p4.gamma.test', null)]), { owners: [A, Bo], down: [Bo] });
  assert.equal(record(rows, stateOf([P('p1.alpha.test', true), P('p3.beta.test', true)])), false, 'nothing has failed yet');
  assert.equal(record(rows, stateOf([P('p1.alpha.test', false), P('p3.beta.test', true)])), true);
  for (let i = 0; i < 50; i++) assert.equal(record(rows, stateOf([P('p1.alpha.test', false), P('p3.beta.test', true)])), false, 'a long outage is one observation');
  assert.equal(record(rows, stateOf([P('p1.alpha.test', true), P('p3.beta.test', true)])), true);
  assert.deepEqual(rows, [[A], []]);
});

test('7. the organ uses it: after its places have kept failing together it wants a third owner, copies there by itself, and remembers across a restart', async () => {
  const hosts = ['p1.alpha.test', 'p3.beta.test', 'p4.gamma.test'], ok = new Map(hosts.map((h) => [h, true])), held = new Set(['p1.alpha.test', 'p3.beta.test']);
  const U = (h) => `relay:http://${h}`, entries = [{ id: 'e1', op: 'file+', body: { hash: 'h1', name: 'a.bin', size: 5, type: 'x' }, at: '2026-12-01T00:00:00.000Z' }];
  const space = { viewAll: () => entries, keyRing: () => ({ depth: 1 }), blobs: { has: () => true }, nodes: () => [], keptAt: () => null, witness: () => ({ healed: [] }), commons: () => [],
    locations: async () => ({ h1: [...held].map(U) }), routeList: () => hosts.map((h) => ({ uri: U(h), ok: ok.get(h) })), copyFileTo: async (uri) => { held.add(new URL(uri.slice(6)).hostname); return { ok: true }; } };
  const saved = new Map(), keep = { get: async () => saved.get('r') || null, put: async (b) => { saved.set('r', b); } };
  const org = makeRedundancy(space, { keep });
  await org.check();
  assert.equal(org.summary().copies, 2); assert.ok(org.summary().copiesIs.includes('typed gap'));
  assert.ok(!held.has('p4.gamma.test'), 'two owners hold it, and two is the target');
  for (let i = 0; i < 30; i++) {
    ok.set('p1.alpha.test', false); ok.set('p3.beta.test', false); org.nudge({}); await org.settled();
    ok.set('p1.alpha.test', true); ok.set('p3.beta.test', true); org.nudge({}); await org.settled();
  }
  assert.equal(org.summary().copies, 3, org.summary().copiesIs);
  assert.ok(org.summary().copiesIs.startsWith('measured on this device'));
  assert.ok(held.has('p4.gamma.test'), 'and the file went to the third owner with nobody asking');
  await new Promise((r) => setTimeout(r, 10));
  const again = makeRedundancy(space, { keep }); await again.check();
  assert.equal(again.summary().copies, 3, 'a restart keeps the record');
  assert.equal(makeRedundancy(space, { copies: 2, keep }).summary().copiesIs, 'set by the caller, not measured');
});

// ---------------------------------------------------------------- how long a route is waited for
const clock = () => { let t = 1_000_000; const c = () => t; c.tick = (ms) => { t += ms; }; return c; };
/** `n` real outages on one route: answered for a while, then silent for `lasts(i)` ms, asked every pass of it */
function live(m, now, uri, n, lasts, base = 1000) {
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 6; k++) { m.answered(uri, 20); now.tick(base); }
    const long = lasts(i); m.missed(uri); now.tick(long / 2); m.missed(uri); now.tick(long / 2); m.missed(uri); now.tick(base);
    m.answered(uri, 20); now.tick(base);
  }
}

test('8. a route nobody has measured waits as before: the pass interval, doubling, at most 6 times', () => {
  const now = clock(), m = routeMemory({ now, base: 1000 });
  assert.deepEqual(m.waits('r'), { from: 'fallback', why: 'nothing measured yet' });
  m.missed('r'); m.missed('r'); assert.equal(m.state('r').retryIn, 1);
  for (let i = 0; i < 12; i++) { now.tick(10 ** 9); assert.ok(m.allow('r')); m.missed('r'); }
  assert.equal(m.state('r').retryIn, 2 ** MAX_DOUBLINGS);
  assert.equal(m.waits('r').from, 'fallback');
});

test('9. a route whose outages last about forty seconds is waited for about forty seconds: from the start, and no longer', () => {
  const now = clock(), m = routeMemory({ now, base: 1000 }), R = mulberry32(11);
  live(m, now, 'r', 40, () => 38_000 + Math.floor(R() * 4000));
  const w = m.waits('r');
  assert.equal(w.from, 'measured', JSON.stringify(w));
  assert.ok(w.first >= 38_000 && w.first <= 42_000, `first ${w.first}`);
  assert.ok(w.most >= w.first && w.most <= 42_000, `most ${w.most}`);
  m.missed('r'); m.missed('r');
  now.tick(30_000); assert.equal(m.allow('r'), false, 'not asked again after the old 1 s, 2 s, 4 s');
  now.tick(13_000); assert.equal(m.allow('r'), true);
  for (let i = 0; i < 20; i++) { m.missed('r'); now.tick(10 ** 9); assert.ok(m.allow('r')); }
  m.missed('r'); assert.ok(m.state('r').retryIn <= 43, `and never doubled past its longest measured outage: ${m.state('r').retryIn}`);
});

test('10. misses that come no closer together than chance are noise: the route is asked again at the pass interval', () => {
  const R = mulberry32(5), outcomes = Array.from({ length: 256 }, () => (R() < 0.3 ? 0 : 1));
  const w = waitsFrom({ outcomes, outages: [] }, 1000);
  assert.deepEqual([w.from, w.first, w.most], ['measured', 1000, 1000]);
  assert.ok(w.why.includes('no closer together than chance'));
});

test('11. too short a record, or too few outages, is the fallback and says why', () => {
  assert.deepEqual(waitsFrom({ outcomes: [1, 1, 0] }), { from: 'fallback', why: 'too few misses to say anything' });
  assert.deepEqual(waitsFrom({ outcomes: [0, 0, 1] }), { from: 'fallback', why: 'too short a record to tell an outage from noise' });
  const clumped = Array.from({ length: 200 }, (_, i) => (Math.floor(i / 25) % 2 ? 0 : 1));
  assert.deepEqual(waitsFrom({ outcomes: clumped, outages: [5000, 6000, 7000] }), { from: 'fallback', why: 'too few outages to measure one' });
});

test('12. outages that changed length altogether support nothing yet: the fallback, never an average of two kinds', () => {
  const clumped = Array.from({ length: 200 }, (_, i) => (Math.floor(i / 25) % 2 ? 0 : 1));
  const shifted = [...Array.from({ length: 48 }, (_, i) => 5000 + i), ...Array.from({ length: 16 }, (_, i) => 600_000 + i * 1000)];
  assert.deepEqual(waitsFrom({ outcomes: clumped, outages: shifted }), { from: 'fallback', why: 'how long its outages last has changed' });
});

test('13. the record survives a restart under a hash of the address: no address and no token is kept', async () => {
  let saved = null;
  const keep = { load: async () => saved && JSON.parse(saved), save: async (o) => { saved = JSON.stringify(o); } };
  const uri = 'mailbox:https://box.example/v1#secret-token', now = clock(), m = routeMemory({ now, base: 1000, keep });
  await m.hydrate();
  live(m, now, uri, 40, () => 40_000);
  assert.ok(saved && !saved.includes('secret-token') && !saved.includes('box.example'));
  const again = routeMemory({ now, base: 1000, keep }); await again.hydrate();
  assert.equal(again.waits(uri).from, 'measured');
  assert.equal(again.state(uri), null, 'and no miss is carried over: a device that has just opened tries the route');
  assert.ok(again.allow(uri));
});
