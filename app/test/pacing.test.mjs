// pacing.mjs and the engine's sync loop: a device looks less often while it finds nothing, never more often than its own setting, and at once again when it writes or finds.
// The rule is the one tools/netsim simulated (arm PR); what is tested here is what it must guarantee, with the clock faked for the pure part and real engines on real relays for the rest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makePacer, PACE } from '../pacing.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const clockOf = () => { let t = 1_000_000; const f = () => t; f.go = (ms) => { t += ms; }; return f; };
// a pacer that is looked at every `every()` ms, finding what `found(i)` says
const drive = (base, over, found, n) => { const clock = clockOf(), p = makePacer(base, over, clock), seen = []; for (let i = 0; i < n; i++) { clock.go(p.every()); p.pass({ found: found(i) }); seen.push(p.every()); } return { p, seen, clock }; };

test('the device\'s own setting is the ceiling: whatever arrives, it never looks more often than that', () => {
  const base = 2500;
  for (const found of [() => true, (i) => i % 2 === 0, (i) => i % 7 === 0, () => false, (i) => i < 300]) {
    const { seen } = drive(base, {}, found, 2000);
    assert.ok(Math.min(...seen) >= base, `min ${Math.min(...seen)}`);
  }
  // a flood of fake arrivals, a find on every single pass, is the case a hostile relay could make: still no faster than the setting
  const flood = drive(base, {}, () => true, 5000);
  assert.ok(Math.min(...flood.seen) >= base && flood.p.state().factor <= 1);
});

test('a device that has not looked `warm` times has seen nothing to call quiet; after that, finding nothing, it falls to the lowest share and no further', () => {
  const base = 1000, clock = clockOf(), p = makePacer(base, {}, clock);
  for (let i = 0; i < PACE.warm; i++) { assert.equal(p.every(), base, `pass ${i}`); clock.go(base); p.pass({ found: false }); }
  for (let i = 0; i < 400; i++) { clock.go(p.every()); p.pass({ found: false }); }
  assert.equal(p.every(), Math.round(base / PACE.gMin), 'four times slower at most');
  for (let i = 0; i < 400; i++) { clock.go(p.every()); p.pass({ found: false }); }
  assert.equal(p.every(), Math.round(base / PACE.gMin), 'and no further, however long it is quiet');
});

test('finding things brings it back toward its own rate, and silence slows it again', () => {
  const base = 1000, clock = clockOf(), p = makePacer(base, {}, clock);
  for (let i = 0; i < 300; i++) { clock.go(p.every()); p.pass({ found: false }); }
  const quiet = p.every();
  assert.ok(quiet > base * 3);
  for (let i = 0; i < 12; i++) { clock.go(p.every()); p.pass({ found: true }); }
  const busy = p.every();
  assert.ok(busy < quiet * 0.6, `busy ${busy}, quiet ${quiet}`);
  for (let i = 0; i < 600; i++) { clock.go(p.every()); p.pass({ found: false }); }
  assert.ok(p.every() > busy * 1.5, 'quiet again');
});

test('its own write is activity: it looks at the full rate for `hold` passes, then lets go', () => {
  const base = 1000, clock = clockOf(), p = makePacer(base, {}, clock);
  for (let i = 0; i < 300; i++) { clock.go(p.every()); p.pass({ found: false }); }
  assert.ok(p.every() > base);
  p.touch();
  for (let i = 0; i < PACE.hold; i++) { assert.equal(p.every(), base, `held, pass ${i}`); clock.go(base); p.pass({ found: false }); }
  assert.ok(p.every() > base, 'and then it is quiet again');
});

// ---- real engines on real relays ----
const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
const FAST = { warm: 4, hold: 4, fast: 4, slow: 16, halfLifeStart: 100 };   // the same rule at 30 ms a pass, with short windows (and a half-life of a few passes) so a test does not take minutes
const open = async (x = {}) => { const sp = await openSpace({ name: 'eodb', ...mk(), cells, autosync: true, syncMs: 30, pace: FAST, ...x }); opened.push(sp); return sp; };
const counted = async () => { const r = await startRelay({ port: 0 }); r.n = 0; r.server.on('request', () => { r.n++; }); relays.push(r); return r; };
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });
const waitFor = async (f, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await new Promise((r) => setTimeout(r, 15)); } return false; };
const names = (d) => d.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

test('an idle device sends far fewer requests than one at a fixed rate, and says how often it is looking', async () => {
  const [Rp, Rf] = [await counted(), await counted()];
  const P = await open(), Fx = await open({ pace: false });
  await P.share({ routes: [`relay:${Rp.url}`] }); await Fx.share({ routes: [`relay:${Rf.url}`] });
  assert.equal(Fx.pace(), null, 'no pacing: no state');
  assert.ok(await waitFor(() => P.pace() && P.pace().factor <= PACE.gMin + 1e-9), 'it found nothing and slowed to the lowest share');
  assert.equal(P.pace().every, Math.round(30 / PACE.gMin));
  const [p0, f0] = [Rp.n, Rf.n]; await nap(1200);
  const [dp, df] = [Rp.n - p0, Rf.n - f0];
  assert.ok(df > 40, `the fixed device looked ${df} times`);
  assert.ok(dp < df * 0.6, `paced ${dp} against fixed ${df}`);
});

test('a quiet device still gets a change, within about four of its own intervals; the sender\'s write is at once at the full rate; and the one that found it speeds up', async () => {
  const R = await counted();
  const A = await open(); A.append('ws+', { id: 'w0', name: 'start' });
  const link = await A.share({ routes: [`relay:${R.url}`] }); await A.settle();
  const Bd = await open({ join: link });
  assert.ok(await waitFor(() => names(Bd).includes('start')), 'it arrived');
  assert.ok(await waitFor(() => A.pace().factor <= PACE.gMin + 1e-9 && Bd.pace().factor <= PACE.gMin + 1e-9), 'both are quiet');
  A.append('ws+', { id: 'w1', name: 'after a quiet time' });
  assert.equal(A.pace().every, 30, 'the writer is at its full rate the moment it writes');
  const began = Date.now();
  assert.ok(await waitFor(() => names(Bd).includes('after a quiet time'), 5000), 'the quiet device got it');
  const took = Date.now() - began;
  assert.ok(took < 30 / PACE.gMin * 8 + 600, `took ${took} ms for a device looking every ${30 / PACE.gMin} ms`);
  assert.ok(await waitFor(() => Bd.pace().level > 0), 'what it found is in its own record (the pass that found it records it a few steps after the data lands)');
  // and its own write wakes it
  await nap(40);
  Bd.append('ws+', { id: 'w2', name: 'from the quiet one' });
  assert.equal(Bd.pace().every, 30);
  assert.ok(await waitFor(() => names(A).includes('from the quiet one'), 5000));
});

test('a pass that fails is not counted as a quiet one: a device whose route is down does not slow down for it', async () => {
  const R = await counted();
  const A = await open(); const link = await A.share({ routes: [`relay:${R.url}`] }); await A.settle();
  await waitFor(() => A.pace().passes >= 6);
  await R.close(); relays.splice(relays.indexOf(R), 1);
  const before = A.pace().passes; await nap(400);
  assert.ok(A.pace().passes - before <= 1, `passes counted while the relay was down: ${A.pace().passes - before}`);
  assert.equal(A.pace().every, Math.round(30 / A.pace().factor), 'its state is unchanged by the failures');
  assert.ok(link);
});
