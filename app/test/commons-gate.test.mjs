// THE GATE for any adaptive feature: with it on or off, every device ends in the same state (pharos/lib/sig.mjs: "PHAROS_NO_SIG=1 ... changes no answer").
// Here the commons trace is a SHADOW: it records and compares and decides nothing. These tests run the REAL engine over REAL relays.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
const open = async (b, extra = {}) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', ...b, cells, autosync: false, ...extra }); opened.push(sp); return sp; };
const relay = async () => { const r = await startRelay({}); relays.push(r); return r; };
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });
const BASE = [['ws+', { id: 'w1', name: 'Shared work' }], ['tb+', { id: 't1', ws: 'w1', name: 'T' }], ['fld+', { tb: 't1', id: 'f1', n: 'N', t: 'text' }], ['row+', { tb: 't1', id: 'r1', v: { f1: 'start' } }]];
const valuesOf = (sp) => sp.view().filter((x) => x.op === 'cell=').map((x) => x.body.v).sort();
const clean = (log) => log.every((r) => !r.error && !r.quarantined);   // no pass of either device reported an error or quarantined anything
const sums = (r) => ({ published: r.published, fetched: r.fetched, quarantined: r.quarantined, routes: r.routes, error: r.error ?? null });
// a relay route that takes every write and never lists any of it
const hole = (url) => ({ relay: (uri, spaceKey) => { const c = N.httpCarrier(uri.slice('relay:'.length), { spaceKey }); const isHole = uri === `relay:${url}`; return { list: async () => (isHole ? [] : c.list()), get: (n) => c.get(n), putNew: (n, b) => c.putNew(n, b) }; } });

async function scenario(commons, { routes = 1, adapters, passes = 12 } = {}) {
  const rs = []; for (let i = 0; i < routes; i++) rs.push(await relay());
  const A = await open(mk(), { commons, adapters }); for (const [op, body] of BASE) A.append(op, body);
  const link = await A.share({ routes: rs.map((r) => `relay:${r.url}`) }); await A.settle();
  const G = await open(mk(), { join: link, commons, adapters });
  G.append('row+', { tb: 't1', id: 'r2', v: { f1: 'start' } });   // a row of its own: one that somebody else wrote is changed by nobody but them (whose.mjs)
  const log = [];
  for (let i = 0; i < passes; i++) {
    A.append('cell=', { tb: 't1', rid: 'r1', fid: 'f1', v: `A${i}` }); G.append('cell=', { tb: 't1', rid: 'r2', fid: 'f1', v: `G${i}` });
    log.push(sums(await A.syncOnce()), sums(await G.syncOnce()));
  }
  await A.syncOnce(); await G.syncOnce(); await A.syncOnce();
  return { A, G, rs, log, entries: [A.report().entries, G.report().entries], objects: rs.map((r) => r.store.size), views: [A.view().length, G.view().length] };
}

test('1. it is OFF by default, and then there is nothing to read', async () => {
  const s = await scenario(false, { passes: 2 }); assert.equal(s.A.commons(), null);
});

// WHAT THE GATE IS. The state a device ends in: what it holds, and that the two devices agree. NOT the count each pass reports: an earlier version asserted those equal between two runs, and
// they are not (timers in the engine, signing and debounced flushes, shift which pass an entry lands in; two runs with the trace OFF differed in 1 of 8 trials under CPU load, 2026-12-10,
// exploratory). The final state was identical in every trial, quiet (12 of 12) and loaded (8 of 8), with the trace on and off.
test('2. THE GATE: with the trace on, both devices end holding exactly what they hold with it off, and agree', async () => {
  const off = await scenario(false), on = await scenario(true);
  assert.deepEqual(valuesOf(on.A), valuesOf(off.A)); assert.deepEqual(valuesOf(on.G), valuesOf(off.G));
  assert.deepEqual(valuesOf(on.A), valuesOf(on.G), 'the two devices converged'); assert.equal(valuesOf(on.A).length, 24, '12 writes from each');
  assert.ok(clean(on.log) && clean(off.log), 'no pass reported an error or quarantined anything');
  assert.ok(on.A.commons().length >= 1, 'and the trace did record something');
});

test('3. a shadow that fails inside cannot reach the engine: sabotaged on purpose, the devices still end the same', async () => {
  const boom = () => { throw new Error('the shadow is broken'); };
  const off = await scenario(false, { passes: 8 }), sab = await scenario({ listed: boom, answered: boom, pushed: boom, failed: boom, report: boom, forget: boom }, { passes: 8 });
  assert.deepEqual(valuesOf(sab.A), valuesOf(off.A)); assert.deepEqual(valuesOf(sab.G), valuesOf(off.G)); assert.deepEqual(valuesOf(sab.A), valuesOf(sab.G));
  assert.ok(clean(sab.log), 'and no pass reported an error'); assert.deepEqual(sab.A.commons(), []);
});

test('4. a relay that takes writes and never lists them is flagged "refuses" by the device that uses it; its honest sibling "sticks"; the data still converges', async () => {
  const r2 = await relay(); const adapters = hole(r2.url);
  const r1 = await relay();
  const A = await open(mk(), { commons: true, adapters }); for (const [op, body] of BASE) A.append(op, body);
  const link = await A.share({ routes: [`relay:${r1.url}`, `relay:${r2.url}`] }); await A.settle();
  const G = await open(mk(), { join: link, commons: true, adapters });
  for (let i = 0; i < 40; i++) { A.append('cell=', { tb: 't1', rid: 'r1', fid: 'f1', v: `A${i}` }); await A.syncOnce(); await G.syncOnce(); }
  await A.syncOnce(); await G.syncOnce();
  const rows = A.commons(), holeRow = rows.find((x) => x.route === `relay:${new URL(r2.url).host}`), okRow = rows.find((x) => x.route === `relay:${new URL(r1.url).host}`);
  assert.ok(holeRow && okRow, `rows: ${rows.map((x) => x.route)}`);
  assert.equal(holeRow.sticks.verdict, 'refuses', JSON.stringify(holeRow.sticks));
  assert.equal(okRow.sticks.verdict, 'sticks', JSON.stringify(okRow.sticks));
  assert.ok(holeRow.differs.some((d) => /do not stay repaired/.test(d)));
  assert.equal(A.view().length, G.view().length, 'correctness is untouched: both devices hold the same');
});

test('5. what the trace holds never reaches the report, the network view or the relay', async () => {
  const s = await scenario(true, { passes: 4 });
  const seen = JSON.stringify([s.A.report(), s.A.network()]);
  for (const word of ['sticks', 'refuses', 'verdict', 'flapping']) assert.ok(!seen.includes(word), `${word} leaked into report() or network()`);
  for (const r of s.rs) for (const [name, bytes] of r.store.entries()) assert.ok(!/sticks|refuses|flapping/.test(name), 'a relay name carries a verdict');
});
