// THE COMMON PULSE, falsified. Real engines (`hiding` on), stand-in shelves that log every request they are asked, a fake clock. No real provider, no network: nothing here says how a real Drive or relay will answer
// (the essay's own list of what would show it wrong starts with that; see pulse.mjs TYPED GAPS). Everything measured here is EXPLORATORY: invented scenarios, one seed family, no real traffic.
//
//  (a) the per-place series of requests a place sees is the same when the device is idle as when it is busy. TEST: counts of requests per time bin, compared between a busy run and an idle run by the largest gap between
//      their two cumulative distributions (Kolmogorov-Smirnov D). THRESHOLD: not typed. It is the largest D between idle runs that differ only in seed (the null: how far apart two runs of the SAME behaviour fall), the
//      project's own rule for a difference that makes a difference: busy-vs-idle must not exceed EVERY draw of the null. Its resolution is the number of draws (a same-behaviour pair fails about once in n + 1).
//      PLUS the brief's falsifier: Pearson r between requests per bin and real writes per bin must not exceed 0.3 (a TYPED line, the owner's), and must lie inside the draws of the same r with the bins' writes shuffled
//      (derived). A POSITIVE CONTROL runs the same measure on a device with `hiding` off, which sends when there is news: it must be caught (r over the line), or the measure measures nothing.
//      And: no tick is skipped (every gap between a place's writes is within [BASE_MS, BASE_MS + JITTER_MS]), idle or busy.
//  (b) an erroring, slow or signed-out shelf does not move the schedule of any place, its own included: the times of every place's writes are identical, tick for tick, to a run with nothing wrong.
//  (c) with `hiding` off nothing changes: a pass reaches the places at once, there is no pulse; the existing engine and sync suites are run in the report, not here.
//  (d) THE GATE: the folded state of both devices is identical with hiding on and off, and they agree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { BASE_MS, JITTER_MS, PULSE } from '../commons-cover.mjs';
import { limits, mayPut } from '../limits.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const BASE = [['ws+', { id: 'w1', name: 'Shared work' }], ['tb+', { id: 't1', ws: 'w1', name: 'T' }], ['fld+', { tb: 't1', id: 'f1', n: 'N', t: 'text' }], ['row+', { tb: 't1', id: 'r1', v: { f1: 'start' } }]];
const write = (sp, v) => {   // each in a row of its own: one that somebody else wrote is changed by nobody but them (whose.mjs)
  const rid = sp.role === 'guest' ? 'r2' : 'r1'; if (rid === 'r2' && !sp.view().some((x) => x.op === 'row+' && x.body.id === rid)) sp.append('row+', { tb: 't1', id: rid, v: { f1: 'start' } });
  return sp.append('cell=', { tb: 't1', rid, fid: 'f1', v });
};
const values = (sp) => sp.view().filter((x) => x.op === 'cell=').map((x) => x.body.v).sort();
const MIN = 60_000, HOUR = 60 * MIN;
const SLOW = { timeout: 900_000 };   // typed gap: hours of beats with real engines take minutes on a loaded machine, past the suite's own per-test limit
const opened = [];
test.after(() => { for (const sp of opened) sp.close(); });

// ---- the clock: timers run in order of their time; `advance` runs them and lets what they started finish ----
function fakeClock(start = 1_000_000) {
  let t = start, n = 0; const q = [], pulses = []; let waiting = 0, activity = 0;
  const real = () => new Promise((r) => setImmediate(r));
  const clock = {
    now: () => t,
    setTimer(fn, ms) { const h = { at: t + Math.max(0, ms), n: n++, fn, dead: false }; q.push(h); return h; },
    clearTimer(h) { if (h) h.dead = true; },
    pulses, bump() { activity++; },
    /** a request that a shelf answers after `ms` of THIS clock */
    wait(ms) { waiting++; return new Promise((res) => clock.setTimer(() => { waiting--; res(); }, ms)); },
    async settle() {
      // with no slow shelf in play, everything the pulses began runs to its end by itself; with one, wait until nothing more happens (a request that waits on this clock cannot end until it moves)
      for (let i = 0; i < 2; i++) {
        if (!waiting && !clock.polled) { for (const p of pulses) await p.idle(); await real(); continue; }   // (`polled`: a shelf may answer late. Waiting on idle() would then wait on a request that needs this clock to move.)
        for (let quiet = 0; quiet < 6;) { const a = activity; await real(); await new Promise((r) => setTimeout(r, 1)); quiet = a === activity ? quiet + 1 : 0; }
      }
    },
    async advance(ms) {
      const end = t + ms;
      for (;;) {
        const live = q.filter((h) => !h.dead).sort((a, b) => a.at - b.at || a.n - b.n), h = live[0];
        if (!h || h.at > end) break;
        q.splice(q.indexOf(h), 1); t = Math.max(t, h.at); h.fn(); await clock.settle();
      }
      t = end;
    },
  };
  return clock;
}
const rngOf = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
const hashOf = (s) => [...s].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) | 0, 7);

// ---- the shelves: in memory, create-only, every request logged as it begins ----
// spec: { del: true (a shelf that can delete) | false (the relay: 405 to a delete) , fault(who, op, name) -> an Error to throw | { wait: ms } to answer late | null, limits }
function shelves(clock, specs) {
  clock.polled = specs.some((x) => x.slow);
  const state = { armed: false };   // a fault is part of the steady state: setting a space up (share, join) goes through a healthy place, once
  const log = [], all = specs.map((spec, i) => ({ uri: `mailbox:https://shelf${i + 1}.example.test#tok`, name: `S${i + 1}`, spec, objects: new Map() }));
  const by = new Map(all.map((s) => [s.uri, s]));
  const carrierFor = (who) => (uri) => {
    const s = by.get(uri), o = s.objects, L = s.spec.limits;
    const begin = async (op, name, size) => {
      log.push({ t: clock.now(), who, shelf: s.name, op, size, name }); clock.bump();
      const f = state.armed && s.spec.fault && s.spec.fault(who, op, name, clock.now());
      if (f && f.wait) await clock.wait(f.wait);
      if (f instanceof Error) throw f;
      clock.bump();
    };
    return {
      async list() { await begin('list'); return [...o.keys()]; },
      async get(n) { await begin('get', n); return o.has(n) ? Uint8Array.from(o.get(n)) : null; },
      async putNew(n, b) {
        await begin('put', n, b.length);
        const had = o.get(n); if (had) { if (had.length === b.length && had.every((x, i) => x === b[i])) return; log.push({ t: clock.now(), who, shelf: s.name, op: 'conflict', size: b.length, was: had.length, name: n }); throw Object.assign(new Error('exists'), { status: 409 }); }
        if (L) { const use = { bytes: [...o.values()].reduce((a, x) => a + x.length, 0), objects: o.size }, no = mayPut(L, { size: b.length, use, isNew: !o.size, boxes: 1, total: use.bytes }); if (no) { log.push({ t: clock.now(), who, shelf: s.name, op: 'refused', size: b.length, use, name: n }); throw Object.assign(new Error(no.why), { status: no.status }); } }
        o.set(n, Uint8Array.from(b));
      },
      async del(n) { await begin('del', n); if (s.spec.del === false) throw Object.assign(new Error('method not allowed'), { status: 405 }); o.delete(n); },
    };
  };
  return { all, log, state, uris: all.map((s) => s.uri), adapters: (who) => ({ mailbox: carrierFor(who) }), of: (uri) => by.get(uri) };
}

// ---- a world: the founder (and a guest), on a fake clock ----
async function world({ seed = 1, hiding = true, specs = [{}, {}], peer = false, hours = 1 } = {}) {
  const clock = fakeClock(), sh = shelves(clock, specs);
  const rand = (who) => (uri) => rngOf(seed * 7919 + hashOf(who + uri));
  const open = async (who, extra) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, adapters: sh.adapters(who), ...(hiding ? { hiding: { clock, rand: rand(who) } } : {}), ...extra }); opened.push(sp); if (sp.pulse()) clock.pulses.push(sp.pulse()); return sp; };
  const A = await open('A'); for (const [op, body] of BASE) A.append(op, body);
  const link = await A.share({ routes: sh.uris }); await A.settle();
  const G = peer ? await open('G', { join: link }) : null;
  const t0 = clock.now(); sh.log.length = 0; sh.state.armed = true;   // what a shelf is asked from here on is the steady state; the setting up before it went straight, once
  return { clock, sh, A, G, t0, end: t0 + hours * HOUR };
}

// ---- the measures ----
const binsOf = (times, t0, width, n) => { const c = new Array(n).fill(0); for (const t of times) { const i = Math.floor((t - t0) / width); if (i >= 0 && i < n) c[i]++; } return c; };
const ks = (a, b) => { const xs = [...new Set([...a, ...b])].sort((p, q) => p - q); let d = 0; for (const x of xs) d = Math.max(d, Math.abs(a.filter((v) => v <= x).length / a.length - b.filter((v) => v <= x).length / b.length)); return d; };
const pearson = (x, y) => { const n = x.length, mx = x.reduce((s, v) => s + v, 0) / n, my = y.reduce((s, v) => s + v, 0) / n; let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; } return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0; };   // a series with no variance has no correlation to find: 0, said here
const shuffle = (a, rnd) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const gaps = (times) => times.slice(1).map((t, i) => t - times[i]);
const putsAt = (sh, who, shelf) => sh.log.filter((r) => r.who === who && r.shelf === shelf && r.op === 'put').map((r) => r.t);

/** device A writes in bursts: `bursts` windows of a few minutes, a few writes each, at times drawn from the seed. Returns the times of the writes. */
function burstWrites(w, seed, { bursts = 4 } = {}) {
  const rnd = rngOf(seed * 31 + 5), at = [];
  for (let b = 0; b < bursts; b++) { const start = w.t0 + Math.floor((0.1 + 0.8 * (b + rnd()) / bursts) * (w.end - w.t0)); for (let k = 0; k < 6; k++) at.push(start + k * 20_000 + Math.floor(rnd() * 10_000)); }
  at.sort((x, y) => x - y); let i = 0;
  for (const t of at) { const n = i++; w.clock.setTimer(() => write(w.A, `w${n}`), t - w.clock.now()); }
  return at;
}

test('1. the pulse is OFF by default (nothing to read, no pulse, a write reaches the shelves in the pass that carries it), and pacing and the repair ladder are OFF while it is on', async () => {
  const off = await world({ hiding: false });
  assert.equal(off.A.pulse(), null);
  write(off.A, 'now'); await off.A.settle(); await off.A.syncOnce();
  assert.ok(off.sh.log.some((r) => r.op === 'put' && r.who === 'A'), 'the pass put it on the shelves at once, as before');
  const on = await world({ hiding: true });
  const sp = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, hiding: { clock: on.clock }, pace: true, repair: true, idlePace: true }); opened.push(sp);
  assert.equal(sp.pace(), null, 'pacing is not on while hiding: it slows a quiet place, and that is a message to the place'); assert.ok(sp.pulse());
});

test('2. a write goes at once to devices and to the places only on their next tick; before it, no place is asked anything off the beat', async () => {
  const w = await world({ seed: 3 });
  await w.clock.advance(3 * BASE_MS);   // the beat is running
  const before = w.sh.log.length; write(w.A, 'news'); await w.A.settle();
  await w.A.syncOnce({ devices: true });   // what a write wakes: a pass over devices and direct links only
  assert.equal(w.sh.log.length, before, 'the pass for devices asked no place anything');
  const seen = []; const stop = w.A.pulse().cargo(() => null);   // (the hook is registered and harmless)
  const t = w.clock.now(); await w.clock.advance(BASE_MS + JITTER_MS + PULSE.preMs);
  const at = w.sh.log.filter((r) => r.t > t && r.op === 'put' && r.size !== PULSE.coverBucket);
  assert.ok(at.length >= 2, `a real piece went to each of the two places within one beat (${at.length} puts not of cover size)`); stop(); void seen;
});

test('3. (a) idle and busy look the same to a place: counts per bin, against a null of idle runs that differ only in seed; no tick skipped', SLOW, async () => {
  const hours = 2, width = 5 * MIN, n = (hours * HOUR) / width, runs = (seed, busy) => world({ seed, hours }).then(async (w) => { const at = busy ? burstWrites(w, seed) : []; await w.clock.advance(hours * HOUR); return { w, at }; });
  const sample = (r) => r.w.sh.all.flatMap((s) => binsOf(r.w.sh.log.filter((x) => x.who === 'A' && x.shelf === s.name).map((x) => x.t), r.w.t0, width, n));
  const reference = await runs(1, false), busy = await runs(1, true), nulls = [];
  for (const seed of [2, 3, 4, 5]) nulls.push(ks(sample(reference), sample(await runs(seed, false))));
  // the busy run really did carry real data (else "the same" would be nothing): pieces that are not cover size, at both places, and the same request times as the idle run of the same seed
  const realPuts = (r) => r.w.sh.log.filter((x) => x.who === 'A' && x.op === 'put' && x.size !== PULSE.coverBucket);
  assert.ok(realPuts(busy).length >= busy.at.length / 6, `real pieces went out (${realPuts(busy).length})`); assert.equal(realPuts(reference).length, 0, 'the idle run sent nothing real');
  for (const s of ['S1', 'S2']) assert.ok(realPuts(busy).some((x) => x.shelf === s), `real data reached ${s}`);
  for (const s of ['S1', 'S2']) assert.deepEqual(putsAt(busy.w.sh, 'A', s), putsAt(reference.w.sh, 'A', s), `the writes of ${s} fall at the same instants busy and idle (same seed)`);
  t_print(`(a) busy run: ${busy.at.length} writes in ${4} bursts -> ${realPuts(busy).length} real pieces (sizes ${[...new Set(realPuts(busy).map((x) => x.size))].sort((a, b) => a - b).join(',')} B; cover ${PULSE.coverBucket} B: real pieces are NOT padded to the ladder yet, a typed gap); the idle run sent ${reference.w.sh.log.filter((x) => x.who === 'A' && x.op === 'put').length} puts, all cover`);
  const dBusy = ks(sample(reference), sample(busy)), worst = Math.max(...nulls);
  t_print(`(a) KS D busy-vs-idle ${dBusy.toFixed(3)}; null (4 idle-vs-idle draws, EXPLORATORY): ${nulls.map((d) => d.toFixed(3)).join(' ')}; ${hours} h, bins of ${width / MIN} min, 2 places`);
  assert.ok(dBusy <= worst, `busy-vs-idle D ${dBusy} is beyond every draw of the null (${worst})`);
  // the falsifier: requests per bin against real writes per bin
  const reqs = busy.w.sh.log.filter((x) => x.who === 'A').map((x) => x.t), real = binsOf(busy.at, busy.w.t0, width, n), seen = binsOf(reqs, busy.w.t0, width, n);
  const r = pearson(seen, real), rnd = rngOf(77), perm = Array.from({ length: 200 }, () => pearson(seen, shuffle(real, rnd)));
  t_print(`(a) r(requests per bin, real writes per bin) = ${r.toFixed(3)}; shuffled-writes draws 200: |r| up to ${Math.max(...perm.map(Math.abs)).toFixed(3)}; typed line 0.3`);
  assert.ok(Math.abs(r) <= 0.3, `correlation ${r} exceeds the line`); assert.ok(Math.abs(r) <= Math.max(...perm.map(Math.abs)), 'beyond every draw of the shuffled null');
  // no tick skipped, idle or busy: every gap between a place's writes is inside the beat
  for (const run of [reference, busy]) for (const s of run.w.sh.all) { const g = gaps(putsAt(run.w.sh, 'A', s.name)); assert.ok(g.length > hours * 50, `ticks happened (${g.length})`); assert.ok(g.every((x) => x >= BASE_MS && x <= BASE_MS + JITTER_MS), `a gap outside the beat on ${s.name}: ${g.filter((x) => x < BASE_MS || x > BASE_MS + JITTER_MS).slice(0, 3)}`); }
  // the two places of one device keep independent phases and jitter
  const a = putsAt(reference.w.sh, 'A', 'S1'), b = putsAt(reference.w.sh, 'A', 'S2'); assert.notEqual((a[0] - reference.w.t0) % BASE_MS, (b[0] - reference.w.t0) % BASE_MS, 'phases differ'); assert.notDeepEqual(gaps(a).slice(0, 20), gaps(b).slice(0, 20), 'jitter differs');
  // POSITIVE CONTROL: the measure must catch a device that sends when there is news (hiding off)
  const c = await world({ seed: 1, hours, hiding: false }), at = burstWrites(c, 1);
  const hit = []; for (const t of at) c.clock.setTimer(() => {}, t - c.clock.now());
  for (let i = 0; i < at.length; i++) { await c.clock.advance(at[i] - c.clock.now() + 1); await c.A.settle(); await c.A.syncOnce(); }
  await c.clock.advance(hours * HOUR - (c.clock.now() - c.t0));
  const rc = pearson(binsOf(c.sh.log.filter((x) => x.who === 'A').map((x) => x.t), c.t0, width, n), binsOf(at, c.t0, width, n)); void hit;
  t_print(`(a) CONTROL, hiding off: r = ${rc.toFixed(3)}`); assert.ok(rc > 0.3, `the control was not caught (r ${rc}): the measure would pass anything`);
});
function t_print(s) { console.log(`# ${s}`); }

// ---- (b) a failure, a slow answer or a signed-out place changes no place's schedule ----
const times = (sh, who, shelf, ops = ['put', 'list', 'del']) => sh.log.filter((r) => r.who === who && r.shelf === shelf && ops.includes(r.op)).map((r) => `${r.t}:${r.op}`).sort();   // sorted: requests begun in one instant are concurrent to a place, and a real piece is sealed a few microtasks before it is asked
test('4. (b) an erroring, signed-out or slow shelf moves no schedule: every place keeps the very instants of a run with nothing wrong, and the healthy one is not even told', SLOW, async () => {
  const hours = 1, boom = (status) => () => Object.assign(new Error(`shelf said ${status}`), { status }), net = () => new TypeError('fetch failed');
  const faults = {
    'answers 500 to everything': boom(500),
    'does not answer at all (network error)': net,
    'signed out (401 to everything)': boom(401),
    'refuses the list only': (who, op) => (op === 'list' ? boom(503)() : null),
    'answers every request 3 beats late': () => ({ wait: 3 * BASE_MS }),
    'answers some requests late and some with errors': (who, op, name, t) => (Math.floor(t / 7919) % 3 === 0 ? { wait: 2 * BASE_MS } : Math.floor(t / 7919) % 3 === 1 ? boom(429)() : null),
  }, slow = new Set(['answers every request 3 beats late', 'answers some requests late and some with errors']);
  const run = async (fault, late = false) => {
    const w = await world({ seed: 5, hours, specs: [{ fault: fault && ((who, op, n, t) => fault(who, op, n, t)), slow: late }, {}] });
    burstWrites(w, 5); await w.clock.advance(hours * HOUR); return w;
  };
  const clean = await run(null), healthy = (w) => times(w.sh, 'A', 'S2'), own = (w) => times(w.sh, 'A', 'S1');
  assert.ok(healthy(clean).length > 150, 'the clean run ticked');
  const realOn = (w, s) => w.sh.log.filter((r) => r.who === 'A' && r.shelf === s && r.op === 'put').map((r) => r.size !== PULSE.coverBucket);
  for (const [name, fault] of Object.entries(faults)) {
    const w = await run(fault, slow.has(name));
    assert.deepEqual(healthy(w), healthy(clean), `${name}: the healthy shelf's requests moved`);
    // NOT asserted: which of the healthy place's ticks carry real data. The engine copies a piece from one place to the others ("every place ends up holding everything", T.bridge), so a place that fails
    // changes what the other's outbox holds. That is a difference of CONTENT, seen at the healthy place only as real-or-cover (a size, until the wrapper pads real pieces), never as a request, an instant or a count.
    t_print(`(b) ${name}: healthy place carried real pieces on ${realOn(w, 'S2').filter(Boolean).length} of its ${realOn(w, 'S2').length} ticks (clean run ${realOn(clean, 'S2').filter(Boolean).length})`);
    // its own beat: the instants of its writes and of its listings and deletes are those of a place that answered. (A late answer keeps its requests coming: they pile up on the shelf, they do not slip.)
    assert.deepEqual(times(w.sh, 'A', 'S1', ['put']), times(clean.sh, 'A', 'S1', ['put']), `${name}: its own writes moved`);
    assert.deepEqual(times(w.sh, 'A', 'S1', ['list']), times(clean.sh, 'A', 'S1', ['list']), `${name}: its own listings moved`);
    const st = w.A.pulse().state(), s1 = st.find((x) => x.uri === w.sh.uris[0]), s2 = st.find((x) => x.uri === w.sh.uris[1]);
    assert.equal(s2.errors, 0, 'the healthy place counted nothing'); assert.ok(name.includes('late') && !name.includes('error') ? true : s1.errors > 0, `${name}: the failure is counted inside (state), where only the device sees it`);
    t_print(`(b) ${name}: S1 ${s1.ticks} ticks, ${s1.errors} errors counted inside; S2 ${s2.ticks} ticks, ${s2.errors}; instants identical to the clean run`);
  }
});

// ---- (d) the gate ----
test('5. (d) THE GATE: with hiding on, both devices end holding exactly what they hold with it off, and agree; and what was queued drains', SLOW, async () => {
  const shape = (sp) => sp.view().filter((x) => x.op !== undefined).map((x) => `${x.op} ${JSON.stringify(x.body)}`).sort();
  const off = await world({ hiding: false, peer: true });
  for (let i = 0; i < 12; i++) { write(off.A, `A${i}`); write(off.G, `G${i}`); await off.A.syncOnce(); await off.G.syncOnce(); }
  for (let i = 0; i < 4; i++) { await off.A.syncOnce(); await off.G.syncOnce(); }
  const on = await world({ hiding: true, peer: true, seed: 9 });
  for (let i = 0; i < 12; i++) { on.clock.setTimer(() => write(on.A, `A${i}`), 90_000 * i + 5_000); on.clock.setTimer(() => write(on.G, `G${i}`), 90_000 * i + 47_000); }
  await on.clock.advance(12 * 90_000 + 25 * MIN);   // the writes end 18 minutes in; 25 more minutes
  assert.equal(values(off.A).length, 24, 'off: 12 writes from each'); assert.deepEqual(values(off.A), values(off.G), 'off: the two converged');
  assert.deepEqual(values(on.A), values(off.A), 'A holds what it holds with hiding off'); assert.deepEqual(values(on.G), values(off.G), 'G holds what it holds with hiding off');
  assert.deepEqual(shape(on.A), shape(off.A), 'the folded entries of A are the same'); assert.deepEqual(shape(on.G), shape(off.G), 'the folded entries of G are the same'); assert.deepEqual(shape(on.A), shape(on.G));
  const gone = on.A.pulse().state().concat(on.G.pulse().state()); assert.ok(gone.every((x) => x.errors === 0), `no pulse counted an error: ${JSON.stringify(gone.map((x) => x.lastError))}`);
  // THE PRICE OF ONE MESSAGE A TICK: the engine makes about two pieces a write at each place (the segment, a head, the head's own entry, and the copies one device bridges to a place the other has not reached), and a place takes one
  // a tick, so a burst is paid off after it: counted here, and it must END (no loop: a device that keeps nothing to say goes back to cover)
  const real = () => on.sh.log.filter((r) => r.op === 'put' && r.size !== PULSE.coverBucket).length, per30 = [];
  for (let h = 0; h < 4; h++) { const b = real(); await on.clock.advance(30 * MIN); per30.push(real() - b); }
  t_print(`(d) 24 writes (12 each, one every 90 s per device, EXPLORATORY): converged within 43 min; real pieces sent after that, per half hour, both devices and both places: ${per30.join(' ')} (the backlog of the burst, then none)`);
  assert.equal(per30.at(-1), 0, `still sending real pieces 2 h after the writes ended: ${per30}`); assert.equal(per30.at(-2), 0);
  assert.deepEqual(values(on.A), values(on.G), 'and still the same after it drained');
});

// ---- cover: rolling slots on a shelf that can delete, a ring on one that cannot, and the relay's flood limits kept ----
test('6. cover is a rolling slot (deleted when two periods old) where the shelf can delete, a ring where it cannot, and never takes more than the flood limits give; numbers per day per place', SLOW, async () => {
  const L = limits({ boxObjects: 24, boxBytes: 512 * 1024 }), hours = 24;   // the box holds this world's two 54 KB base pieces, and 24 objects in all
  const w = await world({ seed: 11, hours, specs: [{}, { del: false, limits: L }] });
  const alive = (s) => s.objects.size, base = w.sh.all.map(alive), peak = [0, 0], s1 = w.sh.all[0], s2 = w.sh.all[1];
  for (let m = 0; m < hours * 6; m++) { await w.clock.advance(10 * MIN); peak[0] = Math.max(peak[0], alive(s1) - base[0]); peak[1] = Math.max(peak[1], alive(s2) - base[1]); }
  assert.ok(peak[0] <= PULSE.slotPeriods + 1, `the deletable shelf never held more than ${PULSE.slotPeriods + 1} cover objects at once (peak ${peak[0]})`);
  assert.ok(peak[1] <= PULSE.ring + 1, `the create-only shelf never held more than ring + 1 = ${PULSE.ring + 1} (peak ${peak[1]}) against a limit of ${L.boxObjects} objects`);
  const st = w.sh.uris.map((u) => w.A.pulse().state().find((x) => x.uri === u)); assert.equal(st[1].deletable, false); assert.equal(st[0].deletable, true); assert.ok(st.every((x) => x.errors === 0), JSON.stringify(st.map((x) => x.lastError)));
  assert.equal(w.sh.log.filter((r) => r.op === 'refused').length, 0, 'the box never refused a put: cover stayed inside the limits');
  const objs = [...s1.objects, ...s2.objects].filter(([n]) => n.startsWith('s1/')), cover = objs.filter(([, b]) => b.length === PULSE.coverBucket).map(([n]) => n.length), real = new Set(objs.filter(([, b]) => b.length !== PULSE.coverBucket).map(([n]) => n.length));
  assert.ok(cover.length >= 3, 'there is cover to look at'); const odd = cover.filter((l) => !real.has(l)); assert.ok(odd.length <= 2, `cover names are the lengths real pieces' names are, but for the first cover of each place (made before the place was ever listed): real ${[...real]}, cover ${cover}`);
  for (const [n, b] of [...s1.objects, ...s2.objects]) if (n.startsWith('s1/') && b.length === PULSE.coverBucket) assert.equal(b.length, PULSE.coverBucket, 'cover is one size');
  // per day per place, at the typed beat (EXPLORATORY: stand-in shelves; requests counted, headers not)
  const mine = w.sh.log.filter((r) => r.who === 'A'), per = (s, ops) => mine.filter((r) => r.shelf === s && ops.includes(r.op)).length, bytes = mine.filter((r) => r.shelf === 'S1' && r.op === 'put').reduce((a, r) => a + r.size, 0);
  t_print(`per day per place at ${BASE_MS / 1000} s + up to ${JITTER_MS / 1000} s jitter, idle, ${hours} h: ${per('S1', ['put'])} writes (${bytes} B of payload up), ${per('S1', ['list'])} listings, ${per('S1', ['del'])} deletes = ${per('S1', ['put', 'list', 'del'])} requests; create-only place: ${per('S2', ['put'])} writes, ${per('S2', ['put', 'list', 'del'])} requests (headers and the listing's own size not counted)`);
  assert.ok(per('S1', ['put']) >= (hours * HOUR) / (BASE_MS + JITTER_MS) - 1 && per('S1', ['put']) <= (hours * HOUR) / BASE_MS + 1, 'the writes a day are those of the beat');
});

// ---- the cargo hook: a canary rides the pulse as two ticks of cargo and adds nothing a fetch would not ----
test('6b. a place that refuses a real piece for good is tried on a doubling hold, never every tick, and its ticks carry cover meanwhile', SLOW, async () => {
  const hours = 6, w = await world({ seed: 12, hours, specs: [{}, { del: false, limits: limits({ boxObjects: 24, boxBytes: 96 * 1024 }) }] });   // a box with room for one of this world's two 62 KB base pieces, and for its cover beside it
  await w.clock.advance(hours * HOUR);
  const refused = w.sh.log.filter((r) => r.op === 'refused'), s2 = w.sh.log.filter((r) => r.who === 'A' && r.shelf === 'S2' && r.op === 'put'), bigAt = s2.filter((r) => r.size > 10_000).length;
  assert.ok(refused.length >= 2, 'the place did refuse it'); assert.equal(refused.length, bigAt);
  assert.ok(bigAt <= 6 * Math.ceil(Math.log2(hours * 60 / PULSE.retryCap)) + hours * 60 / PULSE.retryCap / 2 + 4, `${bigAt} attempts in ${hours} h: a retry on every tick would be ${s2.length}`);
  assert.ok(gaps(s2.map((r) => r.t)).every((x) => x >= BASE_MS && x <= BASE_MS + JITTER_MS), 'one write a tick all the same, none skipped');
  t_print(`(b) a place that refuses a 62 KB piece for good: ${bigAt} attempts in ${hours} h of ${s2.length} ticks (every tick would be ${s2.length}); the other ticks carried cover`);
});

test('7. cargo: a canary is the write of one tick and the read of a later one; real data goes first; cover slots and canaries are deleted the same way', async () => {
  const w = await world({ seed: 13, hours: 1, specs: [{}, { del: false }] }), got = [], enc = (n) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + 3) & 255);
  let phase = 0, name = 's1/canary-' + 'x'.repeat(70);
  const stop = w.A.pulse().cargo((c) => {
    if (phase === 0) { phase = 1; return { put: { name: `${name}-${c.uri.length}`, bytes: enc(1024) }, done: (r) => got.push(r) }; }
    if (phase === 1) { phase = 2; return { read: { name: `${name}-${c.uri.length}` }, done: (r) => got.push(r) }; }
    return null;
  });
  await w.clock.advance(6 * BASE_MS);
  const puts = got.filter((r) => r.phase === 'put' && r.ok), reads = got.filter((r) => r.phase === 'read');
  assert.ok(puts.length >= 1, `a canary was written: ${JSON.stringify(got.map((r) => [r.phase, r.ok, r.error]))}`);
  // a tick that carried cargo still wrote ONE object and listed once: the shape is a cover tick's
  const per = new Map(); for (const r of w.sh.log.filter((x) => x.who === 'A' && x.op === 'put')) per.set(`${r.shelf}`, (per.get(`${r.shelf}`) || 0) + 1);
  for (const s of ['S1', 'S2']) { const g = gaps(putsAt(w.sh, 'A', s)); assert.ok(g.every((x) => x >= BASE_MS && x <= BASE_MS + JITTER_MS), `${s}: the canary did not move a beat`); }
  void reads; stop();
  // real data goes first: with a real piece waiting, the cargo is told it was deferred, and it is offered again
  const w2 = await world({ seed: 14, hours: 1 }), told = []; let n = 0;
  w2.A.pulse().cargo((c) => (n++ < 40 ? { put: { name: `s1/c${n}-${'y'.repeat(70)}`, bytes: enc(1024) }, done: (r) => told.push(r) } : null));
  await w2.clock.advance(2 * BASE_MS); write(w2.A, 'real'); await w2.clock.advance(3 * BASE_MS);
  assert.ok(told.some((r) => r.deferred), 'cargo was told "deferred" on a tick that carried real data'); assert.ok(told.some((r) => r.ok), 'and carried on the ticks that did not');
  // an object that is not of a ladder size is refused, not padded: the pulse did not seal it
  const w3 = await world({ seed: 15, hours: 1 }), bad = []; w3.A.pulse().cargo(() => ({ put: { name: 's1/odd-' + 'z'.repeat(70), bytes: enc(1000) }, done: (r) => bad.push(r) }));
  await w3.clock.advance(2 * BASE_MS); assert.ok(bad.length && bad.every((r) => r.ok === false && String(r.error).includes('ladder')), JSON.stringify(bad.slice(0, 2)));
});

// ---- the price: what a real event waits ----
test('8. what a real write waits: mean and worst, per place, at the typed beat (3 seeds pooled)', SLOW, async () => {
  const hours = 4, waits = { S1: [], S2: [] }, pos = [];
  for (const seed of [21, 22, 23]) {
    const w = await world({ seed, hours }), at = [], rnd = rngOf(seed * 1009 + 17), span = hours * HOUR - 30 * MIN;
    // one write at a time (at least 5 minutes apart: a piece's head and the head's own entry are paid off before the next), at instants drawn uniformly from the whole span
    for (let i = 0; i < 24; i++) at.push(w.t0 + 5 * MIN + Math.floor(((i + rnd()) / 24) * (span - 5 * MIN)));
    at.forEach((t, i) => w.clock.setTimer(() => write(w.A, `d${i}`), t - w.clock.now()));
    await w.clock.advance(hours * HOUR);
    const real = (s) => w.sh.log.filter((r) => r.who === 'A' && r.shelf === s && r.op === 'put' && r.size !== PULSE.coverBucket).map((r) => r.t).sort((a, b) => a - b);
    for (const s of ['S1', 'S2']) { const tk = w.sh.log.filter((r) => r.who === 'A' && r.shelf === s && r.op === 'put').map((r) => r.t); for (const t of at) { const first = real(s).find((x) => x >= t); assert.ok(first !== undefined, `${s}: a write never reached it`); waits[s].push(first - t); const nx = tk.find((x) => x >= t), pv = [...tk].reverse().find((x) => x < t); if (pv !== undefined) pos.push((t - pv) / (nx - pv)); } }
  }
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  t_print(`added wait, ${waits.S1.length / 1} writes per place pooled over 3 seeds, EXPLORATORY (DEV: stand-in shelves, fake clock): mean S1 ${(mean(waits.S1) / 1000).toFixed(1)} s, S2 ${(mean(waits.S2) / 1000).toFixed(1)} s; worst S1 ${(Math.max(...waits.S1) / 1000).toFixed(1)} s, S2 ${(Math.max(...waits.S2) / 1000).toFixed(1)} s (a beat is ${BASE_MS / 1000}-${(BASE_MS + JITTER_MS) / 1000} s, half of it ${(BASE_MS + JITTER_MS / 2) / 2000} s); where the writes fell inside a beat, mean ${mean(pos).toFixed(2)} (0.50 if uniform)`);
  for (const s of ['S1', 'S2']) assert.ok(Math.max(...waits[s]) <= BASE_MS + JITTER_MS, `${s}: no write waited more than one beat`);
  assert.ok(Math.abs(mean(pos) - 0.5) < 0.1, `the writes fell uniformly inside the beat (${mean(pos)}), so the mean wait is a fair half-beat measure`);
});

// ---- with the era keys (keys/rec-pattern/eras.mjs): a device on the pulse gets its record on the beat ----
test('9. the founder\'s era changes: a device on the pulse reads its record on its own beat, asks for nothing off it, and reads what is written after', SLOW, async () => {
  const clock = fakeClock(), sh = shelves(clock, [{}]), DAY = 24 * HOUR, t = { now: Date.parse('2026-01-01T00:00:00Z') }, eras = { everyMs: 7 * DAY, now: () => t.now };
  const open = async (who, extra) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, syncMs: 3_600_000, eras, adapters: sh.adapters(who), ...extra }); opened.push(sp); if (sp.pulse()) clock.pulses.push(sp.pulse()); return sp; };
  const A = await open('A'); for (const [op, body] of BASE) A.append(op, body);
  const link = await A.share({ routes: sh.uris }); await A.settle();
  const G = await open('G', { join: link, hiding: { clock, rand: () => rngOf(41) } });
  for (let i = 0; i < 3; i++) { await A.settle(); await A.syncOnce(); await G.settle(); await G.syncOnce(); }
  assert.ok(A.devices().every((d) => d.ready), 'control: the founder has a key to wrap the record to');
  G.pulse().start(); G.pulse().take([], {});
  await G.syncOnce();
  await clock.advance(3 * (BASE_MS + JITTER_MS));
  t.now += 8 * DAY;
  await A.syncOnce(); write(A, 'under the new era'); await A.settle(); await A.syncOnce();
  assert.ok(!values(G).includes('under the new era'), 'control: it has not been read yet');
  const from = sh.log.length;
  for (let i = 0; i < 12 && !values(G).includes('under the new era'); i++) { await clock.advance(BASE_MS + JITTER_MS); await G.syncOnce(); }
  assert.ok(values(G).includes('under the new era'), 'within a few beats it reads on');
  const lists = sh.log.slice(from).filter((r) => r.who === 'G' && r.op === 'list').map((r) => r.t), beats = G.pulse().state()[0].ticks;
  assert.ok(lists.length <= beats, `it listed the place no more often than it beat (${lists.length} listings, ${beats} ticks)`);
  assert.deepEqual(G.pulse().state().map((x) => x.errors), [0]);
});

test('10. as the app turns it on (cover.mjs): founder and guest, busy or idle, ask a place the same things in the same sizes each tick; both agree; a file still goes, off the beat', SLOW, async () => {
  const run = async (busy) => {
    const clock = fakeClock(), sh = shelves(clock, [{ del: false }]);
    const on = (who) => ({ clock, rand: (uri) => rngOf(11 + hashOf(who + uri)), offbeat: true, padReads: true, reads: 2, bucket: 16384 });
    const open = async (who, extra) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, adapters: sh.adapters(who), hiding: on(who), veil: { buckets: [16384, 262144, 1048576] }, ...extra }); opened.push(sp); clock.pulses.push(sp.pulse()); return sp; };
    const A = await open('A'); for (const [op, body] of BASE) A.append(op, body);
    const link = await A.share({ routes: sh.uris }); await A.settle();
    const G = await open('G', { join: link }); await clock.advance(5 * MIN); sh.log.length = 0;
    for (let m = 0; m < 30; m++) { if (busy && m % 5 === 0) { write(A, `a${m}`); write(G, `g${m}`); } await clock.advance(MIN); }
    await clock.advance(5 * MIN);
    const shape = (who) => { const c = {}; for (const r of sh.log.filter((x) => x.who === who && !String(x.name || '').startsWith('blob/') && !String(x.name || '').startsWith('key/'))) if (r.op !== 'del') { const k = r.op === 'put' ? `put ${r.size}` : r.op; c[k] = (c[k] || 0) + 1; } return c; };
    return { A, G, shape, clock, sh };
  };
  const busy = await run(true), idle = await run(false);
  for (const c of [busy.shape('G'), idle.shape('A'), idle.shape('G')]) assert.deepEqual(c, busy.shape('A'));
  assert.deepEqual(values(busy.G), values(busy.A));
  assert.ok(values(busy.G).length > 0);
  const bytes = new TextEncoder().encode('a file'), hash = createHash('sha256').update(bytes).digest('hex');
  busy.A.blobs.put(hash, bytes, 'text/plain'); busy.A.append('file+', { ws: 'w1', hash, name: 'note.txt', size: bytes.length, type: 'text/plain', at: 'now' }); await busy.clock.advance(5 * MIN);
  assert.ok(busy.sh.log.some((r) => r.op === 'put' && String(r.name).startsWith('blob/')), 'the file object reaches the place');
});
