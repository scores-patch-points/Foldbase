// pacing.mjs and the engine's sync loop: a device looks less often while it finds nothing, never more often than its own setting, and at once again when it writes or finds.
// The rule is the one tools/netsim simulated (arm PR); what is tested here is what it must guarantee, with the clock faked for the pure part and real engines on real relays for the rest.
// Its one setting, the longest a quiet device waits, is GENERATED from what the owner does (writes soon after finds) by the project's null, unless the owner declares it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makePacer, coupled, lags, PACE } from '../pacing.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const clockOf = () => { let t = 1_000_000; const f = () => t; f.go = (ms) => { t += ms; }; return f; };
const rngOf = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
// a pacer that is looked at every `every()` ms, finding what `found(i)` says
const drive = (base, over, found, n) => { const clock = clockOf(), p = makePacer(base, over, clock), seen = []; for (let i = 0; i < n; i++) { clock.go(p.every()); p.pass({ found: found(i) }); seen.push(p.every()); } return { p, seen, clock }; };
// a person: finds arrive at random times; after each find the person writes `after(i)` ms later (null: writes at unrelated random times instead). Returns the pacer after `n` finds.
function household(base, { after, n = 14, seed = 5, over = {}, reply = null }) {
  const clock = clockOf(), p = makePacer(base, over, clock), r = rngOf(seed); let t = 0;
  const events = [];
  for (let i = 0; i < n; i++) { t += 20_000 + r() * 40_000; events.push([t, 'find']); events.push([after ? t + after(i) : 20_000 + r() * (n * 60_000), 'write']); if (reply) events.push([t + after(i) + reply, 'find']); }
  events.sort((a, b) => a[0] - b[0]);
  for (const [at, what] of events) { clock.go(at - (clock() - 1_000_000)); if (what === 'find') p.pass({ found: true }); else p.touch(); }
  return { p, clock };
}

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

test('before it has looked a few times it has seen nothing to call quiet; after that, finding nothing, it falls to the ceiling and no further', () => {
  const base = 1000, clock = clockOf(), p = makePacer(base, {}, clock);
  for (let i = 0; i < PACE.warmLooks; i++) { assert.equal(p.every(), base, `look ${i}`); clock.go(base); p.pass({ found: false }); }
  for (let i = 0; i < 400; i++) { clock.go(p.every()); p.pass({ found: false }); }
  assert.equal(p.every(), base * PACE.ceilingShare, 'four times slower at most, when nothing says otherwise');
  assert.equal(p.state().waitFrom, 'ceiling');
  for (let i = 0; i < 400; i++) { clock.go(p.every()); p.pass({ found: false }); }
  assert.equal(p.every(), base * PACE.ceilingShare, 'and no further, however long it is quiet');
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

test('an owner who declares the longest wait is not overruled, and it is never shorter than the device\'s own interval', () => {
  const quiet = drive(1000, { maxWait: 30_000 }, () => false, 600);
  assert.equal(quiet.p.every(), 30_000); assert.equal(quiet.p.state().waitFrom, 'declared');
  assert.equal(drive(1000, { maxWait: 10 }, () => false, 600).p.every(), 1000, 'a wait shorter than its own interval is its interval');
});

test('the wait is GENERATED from what the owner does: a person who writes soon after something arrives, sooner than chance, shortens it; one who writes at random times does not', () => {
  const base = 1000;
  const a = household(base, { after: () => 2500 });
  const s = a.p.state(); assert.equal(s.waitFrom, 'owner'); assert.ok(Math.abs(s.wait - 2500) < 1, `wait ${s.wait}`);
  assert.ok(s.wait < base * PACE.ceilingShare, 'shorter than the ceiling');
  // writes at unrelated times show nothing about how long a change may wait: over 30 different people the null lets a chance coupling through about once in n + 1 (n = 14 lags)
  let chance = 0, found = 0; for (let seed = 1; seed <= 30; seed++) { if (household(base, { after: null, seed }).p.state().waitFrom === 'owner') chance++; if (household(base, { after: () => 2500, seed }).p.state().waitFrom === 'owner') found++; }
  assert.ok(chance <= 5, `${chance} of 30 unrelated writers looked coupled (about 2 expected)`); assert.ok(found >= 27, `${found} of 30 real ones seen (a perfectly regular reader is missed when a slide lands within a lag of zero, about n times in the span)`);
  // a person quicker than the device's own interval cannot make it look faster than that interval
  const c = household(base, { after: () => 200 }); assert.ok(c.p.state().wait >= base);
  // fewer than two writes cannot be decided: a gap, never a pass
  assert.equal(household(base, { after: () => 2500, n: 1 }).p.state().waitFrom, 'ceiling');
  // and the generated wait is what a quiet device then waits
  const quiet = household(base, { after: () => 2500 });
  for (let i = 0; i < 600; i++) { quiet.clock.go(quiet.p.every()); quiet.p.pass({ found: false }); }
  assert.equal(quiet.p.every(), 2500);
});

test('coupling is read against a null with no cut-off: the observed lags must be shorter than every draw, and fewer than two cannot be decided', () => {
  const finds = [10_000, 70_000, 130_000, 200_000], writes = finds.map((f) => f + 3_000);
  assert.deepEqual(lags(writes, finds), [3000, 3000, 3000, 3000]);
  assert.equal(coupled(writes, finds, 0, 260_000, 7), 3000);
  assert.equal(coupled([13_000], finds, 0, 260_000, 7), null, 'one lag is a gap');
  assert.equal(coupled(writes, [10_000], 0, 260_000, 7), null, 'one event is a gap');
});

test('how long replies have been taking is how long a write holds the full rate, and typing counts as one write', () => {
  const base = 1000;
  // the owner writes; a reply is found 2 s later, again and again
  const { p, clock } = household(base, { after: () => 4000, reply: 2000, n: 12 });
  for (let i = 0; i < 200; i++) { clock.go(p.every()); p.pass({ found: false }); }
  assert.ok(p.every() > base, 'quiet');
  const before = p.state().writes;
  for (let i = 0; i < 20; i++) { p.touch(); clock.go(10); }   // typing: twenty keystrokes inside one interval of its own
  assert.equal(p.state().writes, before + 1, 'one write');
  assert.equal(p.every(), base, 'at the full rate after its own write');
  assert.ok(p.state().replyLag != null && Math.abs(p.state().replyLag - 2000) < 1500, `reply lag ${p.state().replyLag}`);
  clock.go(p.state().replyLag + 100); assert.ok(p.every() > base, 'and back to quiet once replies would have come');
  // a device that has seen no replies holds nothing: its next look is its own interval, then it paces as before
  const fresh = makePacer(base, {}, clockOf()); for (let i = 0; i < 300; i++) fresh.pass({ found: false }); fresh.touch(); assert.equal(fresh.state().holding, false);
});

// ---- real engines on real relays ----
const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
const open = async (x = {}) => { const sp = await openSpace({ name: 'eodb', ...mk(), cells, autosync: true, syncMs: 50, idlePace: true, ...x }); opened.push(sp); return sp; };   // a 50 ms pass: every window of the rule is in passes, so a test takes seconds
const counted = async () => { const r = await startRelay({ port: 0 }); r.n = 0; r.server.on('request', () => { r.n++; }); relays.push(r); return r; };
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });
const waitFor = async (f, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await new Promise((r) => setTimeout(r, 15)); } return false; };
const names = (d) => d.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

test('an idle device with idlePace on sends far fewer requests than one at a fixed rate, and says how often it is looking', async () => {
  const [Rp, Rf] = [await counted(), await counted()];
  const P = await open(), Fx = await open({ idlePace: false, push: false, quick: false });   // "a fixed rate": not told by the relay, and without the quick lane, which itself looks less often
  await P.share({ routes: [`relay:${Rp.url}`] }); await Fx.share({ routes: [`relay:${Rf.url}`] });
  assert.equal(Fx.idlePace(), null, 'no pacing: no state');
  assert.ok(await waitFor(() => P.idlePace() && P.idlePace().every >= 50 * PACE.ceilingShare, 20000), 'it found nothing and slowed to the ceiling');
  assert.equal(P.idlePace().every, 50 * PACE.ceilingShare);
  const [p0, f0, passes0] = [Rp.n, Rf.n, P.idlePace().passes]; await nap(2000);
  const [dp, df, dpass] = [Rp.n - p0, Rf.n - f0, P.idlePace().passes - passes0];
  assert.ok(dpass <= 2000 / (50 * PACE.ceilingShare) + 2, `the quiet device made ${dpass} passes in 2 s at a ceiling of ${50 * PACE.ceilingShare} ms`);
  assert.ok(dp < df * 0.8, `paced ${dp} against fixed ${df} (a loaded machine narrows the gap: a pass can take longer than the interval)`);
});

test('a quiet device still gets a change, within about four of its own intervals, and the one that found it has it in its own record', async () => {
  const R = await counted();
  const A = await open(); A.append('ws+', { id: 'w0', name: 'start' });
  const link = await A.share({ routes: [`relay:${R.url}`] }); await A.settle();
  const Bd = await open({ join: link });
  assert.ok(await waitFor(() => names(Bd).includes('start')), 'it arrived');
  assert.ok(await waitFor(() => A.idlePace().every >= 50 * PACE.ceilingShare && Bd.idlePace().every >= 50 * PACE.ceilingShare, 20000), 'both are quiet (about seventy passes after the last find)');
  A.append('ws+', { id: 'w1', name: 'after a quiet time' });
  const began = Date.now();
  assert.ok(await waitFor(() => names(Bd).includes('after a quiet time'), 5000), 'the quiet device got it');
  const took = Date.now() - began;
  assert.ok(took < 50 * PACE.ceilingShare * 8 + 600, `took ${took} ms for a device looking every ${50 * PACE.ceilingShare} ms`);
  assert.ok(await waitFor(() => Bd.idlePace().level > 0), 'what it found is in its own record (the pass that found it records it a few steps after the data lands)');
  // and its own write wakes it
  await nap(40);
  Bd.append('ws+', { id: 'w2', name: 'from the quiet one' });
  assert.ok(Bd.idlePace().writes >= 1, 'its own write reached the pacer (soon() is the one place every local write passes)');
  assert.ok(await waitFor(() => names(A).includes('from the quiet one'), 5000));
});

test('a pass that fails is not counted as a quiet one: a device whose route is down does not slow down for it', async () => {
  const R = await counted();
  const A = await open(); const link = await A.share({ routes: [`relay:${R.url}`] }); await A.settle();
  await waitFor(() => A.idlePace().passes >= 6);
  await R.close(); relays.splice(relays.indexOf(R), 1);
  const before = A.idlePace().passes; await nap(400);
  assert.ok(A.idlePace().passes - before <= 1, `passes counted while the relay was down: ${A.idlePace().passes - before}`);
  assert.equal(A.idlePace().every, Math.round(50 / A.idlePace().factor), 'its state is unchanged by the failures');
  assert.ok(link);
});
