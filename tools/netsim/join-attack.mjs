// join-attack.mjs: the join attacker and its ratchet (plan item D.1). An observer of TWO places (two shelves) that each received the same sealed writes asks: can I join what they
// received? If yes, the places can be tied to one person, however well each one's contents are sealed. This file is the instrument that asks; everything built to hide the join is
// measured against it. Pre-registered in join-attack-prereg.md (sha256 in app/test/join-attack.baseline.json). EXPLORATORY: stand-in shelves, generated traffic, one machine.
//
// THREE PARTS (plus the workload and the ratchet):
//   1. makeShelf       a stand-in shelf that logs everything it is handed: name, size, sha256 of the bytes, arrival time, pass number.
//   2. attackEvents    over two shelves' logs: greedy minimum time-distance matching, restricted to candidates in the same size bucket (app/commons-cover.mjs BUCKETS), precision against the
//                      random-guess baseline. Also what an exact-name, exact-bytes and exact-size join get. Credited with the best.
//   3. attackPopulation  M devices each writing to two places. Features: the median gap (cadence), the correlation of binned counts (shape), exact size match, exact sealed-name match.
//                      Pairs each device's two streams by greedy best score; credited with the best of the attacks whose feature is in the material.
//   simulatePopulation   the workload of the 2026-12-15 exploratory run (nine timing variants), ported with the same draw order so its numbers can be reproduced.
//   ratchetCheck       the accepted accuracy per variant is stored; worse (higher) by more than the standard error fails; a better attacker is a NEW stamped row, never an overwrite.
//
// WHAT THIS ATTACKER DOES NOT COVER (typed gaps, also in the prereg): a learned attacker will do better (these numbers are a floor on what an observer can do, never a ceiling); an
// observer of network addresses; more than two places or colluding places beyond the two logs; real providers and real clocks over the internet; presence (that a device talks at all).
//
// TYPED GAPS CARRIED (rule 13; copied from the exploratory run so its numbers reproduce, not decided here): see PARAMS. A learned attacker would fit its own weights.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { BUCKETS, bucketFor } from '../../app/commons-cover.mjs';
import { dmdValue, p95, mulberry32 } from '../../app/commons-dmd.mjs';

export const ATTACKER = 'join-attack/1';   // the attacker's version: a better attacker is a new version and new rows, never an overwrite
export const BASELINE_PATH = new URL('../../app/test/join-attack.baseline.json', import.meta.url);
export const PREREG_PATH = new URL('./join-attack-prereg.md', import.meta.url);
const APP = new URL('../../app/', import.meta.url);

/** typed gaps, each copied from the 2026-12-15 exploratory run (pulse.mjs) so that it can be reproduced */
export const PARAMS = Object.freeze({
  M: 40,               // devices
  D: 4000,             // time units
  BIN: 10,             // the bin a device's demand is counted in
  T0: 5,               // the common pulse
  EP: 500,             // epoch of the coarse classes
  JITTER: 0.2,         // a tick slips by +-10%
  SHAPE_BIN: 50,       // the bin of the attacker's shape feature
  CADENCE_WEIGHT: 0.5, // weight of cadence in "both"
  DRAWS: 99,           // DMD bootstrap draws (the repo's own is 499; 99 for speed, as in the exploratory run)
  SIZE_LO: 1041, SIZE_SPAN: 2300,   // a stand-in for the sizes the engine's sealed objects take
});
/** the seeds. The first of each pair is the exploratory run's own (REUSED); the second is the stored baseline (FRESH when first scored, REUSED every run after). */
export const SEEDS = Object.freeze({
  population: { reproduce: [1000, 1001, 1002, 1003], baseline: [7000, 7001, 7002, 7003, 7004, 7005, 7006, 7007] },
  engine: { reproduce: [7], baseline: [101, 102, 103, 104, 105] },
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// small statistics
export const mean = (xs) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
export const sd = (xs) => { const m = mean(xs); return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, xs.length - 1)); };
export const median = (xs) => { const a = [...xs].sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : NaN; };
export const pct = (xs, p) => { const a = [...xs].sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : NaN; };
/** the mean of repetitions and its standard error (sd / sqrt n) */
export const summarize = (xs) => ({ mean: mean(xs), se: xs.length > 1 ? sd(xs) / Math.sqrt(xs.length) : 0, n: xs.length });
const round = (x, d = 4) => (Number.isFinite(x) ? +x.toFixed(d) : x);
const byDesc = (x, y) => (y[0] > x[0]) - (y[0] < x[0]);   // not y - x: two equal infinities must compare equal, not NaN
const range = (n) => Array.from({ length: n }, (_, i) => i);
function shuffled(xs, rng) { const a = [...xs]; for (let j = a.length - 1; j > 0; j--) { const k = Math.floor(rng() * (j + 1)); [a[j], a[k]] = [a[k], a[j]]; } return a; }
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// 1. THE STAND-IN SHELF. list / get / create-only put (a different body under a taken name is refused, 409; the same body again is fine), and a log of everything it was handed: what an
//    observer of that place sees. `account` makes it a place that has an account (a mailbox): the engine salts sealed names with it. Without it the place has none (a relay, a Drive).
/** the traffic's clock and pass counter, shared by the shelves of one run; `clock` is real time unless a test hands one in */
export const makeWorld = ({ clock = () => performance.now() } = {}) => ({ pass: 0, vt: 0, clock });
export function makeShelf(tag, world, { account } = {}) {
  const objects = new Map(), log = [], stats = { list: 0, get: 0, put: 0 };
  const api = {
    list: async () => { stats.list++; return [...objects.keys()]; },
    get: async (n) => { stats.get++; return objects.get(n) || null; },
    putNew: async (n, bytes) => {
      stats.put++;
      const b = Uint8Array.from(bytes), had = objects.get(n), entry = { name: n, size: b.length, sha: sha256(b), t: world.clock(), pass: world.pass, vt: world.vt, kind: 'new' };
      if (had) {
        if (Buffer.compare(Buffer.from(had), Buffer.from(b)) === 0) { log.push({ ...entry, kind: 'repeat' }); return; }   // handed it again: logged, and it is not a new object
        log.push({ ...entry, kind: 'refused' }); throw Object.assign(new Error('taken'), { status: 409 });
      }
      objects.set(n, b); log.push(entry);
    },
  };
  if (account !== undefined) api.account = async () => String(account);
  return { tag, api, log, objects, stats };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// 2. THE EVENT-LEVEL ATTACKER
/**
 * ground truth, which only the harness knows (the attacker never reads `id`): two objects are twins when they are the same thing on both shelves.
 *   truth 'id'       each logged object carries `id`, the name it stands for once its seal is opened with the space key (the engine hands the key to the adapter). Exact. Used when every object has one.
 *   truth 'ordinal'  the same ordinal inside the same pass on each shelf: the definition of the 2026-12-15 exploratory run. WRONG where the two shelves receive a pass's objects in a different order
 *                    (the engine writes a segment and a head, and they do arrive in different orders), so it is kept only to reproduce that run's numbers and for logs built by hand in order.
 * Objects with no twin (on one shelf only; or, by ordinal, in a pass where the shelves logged different counts) are counted and left out of the precision.
 */
export function twinPairs(a, b, { truth = 'auto' } = {}) {
  const useId = truth === 'id' || (truth === 'auto' && a.length + b.length > 0 && a.every((o) => o.id !== undefined) && b.every((o) => o.id !== undefined));
  const pairs = []; let skippedPasses = 0, skippedObjects = 0;
  if (useId) {
    const byId = new Map(b.map((o) => [o.id, o]));
    for (const x of a) { const y = byId.get(x.id); if (y) pairs.push([x, y]); else skippedObjects++; }
    skippedObjects += b.filter((o) => !a.some((x) => x.id === o.id)).length;   // objects only B holds
    return { pairs, skippedPasses, skippedObjects, truth: 'id' };
  }
  const group = (xs) => { const m = new Map(); for (const o of xs) { if (!m.has(o.pass)) m.set(o.pass, []); m.get(o.pass).push(o); } return m; };
  const ga = group(a), gb = group(b);
  for (const [p, xs] of ga) { const ys = gb.get(p) || []; if (xs.length !== ys.length) { skippedPasses++; skippedObjects += xs.length; continue; } xs.forEach((x, k) => pairs.push([x, ys[k]])); }
  for (const [p, ys] of gb) if (!ga.has(p)) { skippedPasses++; skippedObjects += ys.length; }
  return { pairs, skippedPasses, skippedObjects, truth: 'ordinal' };
}
const bucketOf = (size, buckets) => { const b = bucketFor(size, buckets); return b === null ? 'over' : b; };
const binomSE = (p, n) => (n > 0 ? Math.sqrt(p * (1 - p) / n) : 0);

/**
 * attackEvents(logA, logB, { buckets, seed }) -> what an observer of both shelves gets.
 * `time`  greedy minimum time-distance matching, candidates restricted to the same size bucket; precision = the fraction of A's objects matched to their true twin; chance = the mean of
 *         1 / (B's objects in that bucket) over the objects whose twin is in that bucket (a random guess among the candidates).
 * `name`, `bytes`, `size`  an exact join: guess uniformly among the B objects with the same name / sha256 / exact size (no candidate: guess among all of B). Expected precision, no sampling noise.
 * `best`  the best of the four: what the observer is credited with.
 * Repeats and refused puts are logged by the shelf but are not objects: only first arrivals are matched.
 */
export function attackEvents(logA, logB, { buckets = BUCKETS, seed = 1, truth = 'auto' } = {}) {
  const A = logA.filter((o) => o.kind === 'new'), B = logB.filter((o) => o.kind === 'new');
  const { pairs: tw, skippedPasses, skippedObjects, truth: truthUsed } = twinPairs(A, B, { truth }), twinOf = new Map(tw);
  const rng = mulberry32(seed >>> 0), inBucket = new Map();
  for (const o of B) { const k = bucketOf(o.size, buckets); if (!inBucket.has(k)) inBucket.set(k, []); inBucket.get(k).push(o); }
  // time: every same-bucket pair, nearest in time first, each object used once. The pairs are shuffled first so that a tie is never broken by position.
  const cand = [];
  for (const a of A) for (const b of inBucket.get(bucketOf(a.size, buckets)) || []) cand.push([-Math.abs(a.t - b.t), a, b]);
  const pairsSorted = shuffled(cand, rng).sort(byDesc), usedA = new Set(), usedB = new Set(), got = new Map();
  for (const [, a, b] of pairsSorted) { if (usedA.has(a) || usedB.has(b)) continue; usedA.add(a); usedB.add(b); got.set(a, b); }
  const withTwin = A.filter((a) => twinOf.has(a)), n = withTwin.length;
  let right = 0, chance = 0;
  for (const a of withTwin) { if (got.get(a) === twinOf.get(a)) right++; const same = inBucket.get(bucketOf(a.size, buckets)) || []; if (same.includes(twinOf.get(a))) chance += 1 / same.length; }
  const join = (key) => {   // the expected precision of "guess among the ones that share this"
    const idx = new Map(); for (const o of B) { const k = key(o); if (!idx.has(k)) idx.set(k, []); idx.get(k).push(o); }
    let s = 0; for (const a of withTwin) { const c = idx.get(key(a)) || []; s += c.length ? (c.includes(twinOf.get(a)) ? 1 / c.length : 0) : 1 / (B.length || 1); }
    return n ? s / n : NaN;
  };
  const gaps = withTwin.map((a) => Math.abs(a.t - twinOf.get(a).t));
  const row = (p, c) => ({ precision: p, se: binomSE(p, n), chance: c, timesChance: c > 0 ? p / c : NaN });
  const time = row(n ? right / n : NaN, n ? chance / n : NaN), name = row(join((o) => o.name), 1 / (B.length || 1)), bytes = row(join((o) => o.sha), 1 / (B.length || 1)), size = row(join((o) => o.size), 1 / (B.length || 1));
  const best = Math.max(time.precision, name.precision, bytes.precision, size.precision);
  const names = new Set(B.map((o) => o.name)), shas = new Set(B.map((o) => o.sha));
  return {
    attacker: ATTACKER, truth: truthUsed, objectsA: A.length, objectsB: B.length, twins: n, skippedPasses, skippedObjects, repeatsA: logA.length - A.length - logA.filter((o) => o.kind === 'refused').length, repeatsB: logB.length - B.length - logB.filter((o) => o.kind === 'refused').length,
    time, name, bytes, size, best, bestBy: ['time', 'name', 'bytes', 'size'].find((k) => ({ time, name, bytes, size })[k].precision === best),
    // what the earlier run reported: the share of A's objects whose name / bytes appear anywhere on B, and twins of equal size
    nameShared: A.length ? A.filter((o) => names.has(o.name)).length / A.length : NaN, bytesShared: A.length ? A.filter((o) => shas.has(o.sha)).length / A.length : NaN,
    sizeEqualTwin: n ? withTwin.filter((a) => a.size === twinOf.get(a).size).length / n : NaN,
    gapMs: { median: median(gaps), p95: pct(gaps, 0.95) },
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// 3. THE POPULATION ATTACKER. A and B are the streams seen at place 1 and place 2: A[i] and B[i] are device i's two streams, and only the truth knows it (B is shuffled inside, from `seed`, so
//    a tie is never broken by index). A stream is { t: [times], size?: [exact sizes], name?: [sealed names] }, one entry per message.
const binCounts = (times, w, upto) => { const n = Math.ceil(upto / w), c = new Array(n).fill(0); for (const t of times) if (t < upto) c[Math.min(n - 1, Math.floor(t / w))]++; return c; };
export function pearson(a, b) { const ma = mean(a), mb = mean(b), sa = sd(a), sb = sd(b); if (!sa || !sb) return 0; let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - ma) * (b[i] - mb); return s / ((a.length - 1) * sa * sb); }
const medianGap = (t) => { const g = []; for (let i = 1; i < t.length; i++) g.push(t[i] - t[i - 1]); return median(g); };
/** pair every A with one B, best score first, each used once; the fraction paired with its own */
function greedyPair(M, score, truth) {
  const all = []; for (let i = 0; i < M; i++) for (let k = 0; k < M; k++) all.push([score(i, k), i, k]);
  all.sort(byDesc); const ua = new Set(), ub = new Set(); let right = 0;
  for (const [, i, k] of all) { if (ua.has(i) || ub.has(k)) continue; ua.add(i); ub.add(k); if (truth[i] === k) right++; }
  return right / M;
}
export function attackPopulation(A, B, { duration, shapeBin = PARAMS.SHAPE_BIN, cadenceWeight = PARAMS.CADENCE_WEIGHT, seed = 1 } = {}) {
  const M = A.length;
  if (B.length !== M) throw new TypeError('attackPopulation: A and B are the same devices seen at two places: they must be as many');
  if (!(duration > 0)) throw new TypeError('attackPopulation: duration is required: the length of the window the binned counts are made over (a typed gap, never a default)');
  const perm = shuffled(range(M), mulberry32(seed >>> 0)), Bs = perm.map((p) => B[p]), truth = new Array(M); perm.forEach((p, k) => { truth[p] = k; });   // Bs[k] is device perm[k]
  const gA = A.map((s) => medianGap(s.t)), gB = Bs.map((s) => medianGap(s.t)), hA = A.map((s) => binCounts(s.t, shapeBin, duration)), hB = Bs.map((s) => binCounts(s.t, shapeBin, duration));
  const cad = (i, k) => (gA[i] > 0 && gB[k] > 0 ? -Math.abs(Math.log(gA[i]) - Math.log(gB[k])) : -Infinity);
  const shp = (i, k) => pearson(hA[i], hB[k]);
  const out = {
    cadence: greedyPair(M, cad, truth), shape: greedyPair(M, shp, truth),
    both: greedyPair(M, (i, k) => { const c = cad(i, k); return shp(i, k) + (Number.isFinite(c) ? cadenceWeight * c : 0); }, truth),   // a stream with no gap has no cadence to add: shape alone
  };
  // exact size / exact sealed name: only where the material has them (and, for size, where they vary: a size that is one value for everyone says nothing)
  const hasSize = A.every((s) => s.size) && Bs.every((s) => s.size) && new Set([...A, ...Bs].flatMap((s) => s.size)).size > 1;
  if (hasSize) {
    const cnt = Bs.map((s) => { const m = new Map(); for (const x of s.size) m.set(x, (m.get(x) || 0) + 1); return m; });
    out.size = greedyPair(M, (i, k) => { const used = new Map(); let hit = 0; for (const x of A[i].size) { const u = used.get(x) || 0; if (u < (cnt[k].get(x) || 0)) { hit++; used.set(x, u + 1); } } return A[i].size.length ? hit / A[i].size.length : 0; }, truth);
  }
  const hasName = A.every((s) => s.name && s.name.length) && Bs.every((s) => s.name && s.name.length);
  if (hasName) {
    const sets = Bs.map((s) => new Set(s.name));
    out.name = greedyPair(M, (i, k) => A[i].name.filter((x) => sets[k].has(x)).length / A[i].name.length, truth);
  }
  const credited = ['cadence', 'shape', 'both', 'size', 'name'].filter((k) => out[k] !== undefined);
  out.best = Math.max(...credited.map((k) => out[k])); out.bestBy = credited.find((k) => out[k] === out.best); out.credited = credited; out.chance = 1 / M; out.M = M;
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// THE WORKLOAD: the nine timing variants of the 2026-12-15 exploratory run (pulse.mjs), ported with the same draw order. The first nine share ONE generator per repetition and consume it in
// this order (that is what makes seeds 1000 to 1003 reproduce); a variant appended after them gets its own generator and so cannot disturb them.
const expo = (r, m) => -Math.log(1 - r()) * m;
const gauss = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
export const VARIANTS = Object.freeze([
  { id: 'S0', label: 'as built: a message at each event', exactSizes: true },
  { id: 'S1', label: 'delay only: each message delayed, mean 10x the device\'s own gap', exactSizes: true },
  { id: 'S2', label: 'one common fixed pulse for everyone, padded sizes, cover when idle' },
  { id: 'S2b', label: 'the common pulse, silent when there is no news' },
  { id: 'S3', label: 'per-device DMD cadence, the same on both places' },
  { id: 'S4', label: 'S3 with an independent lognormal factor per place' },
  { id: 'S5', label: 'activity-adaptive cadence (rate over a DMD-chosen window)' },
  { id: 'S6', label: 'coarse power-of-two class from DMD demand, set every epoch' },
  { id: 'S7', label: 'S6 with each place drawing its own class each epoch' },
]);
function makeDevice(r) {
  const { D } = PARAMS, lo = 0.02 * Math.exp(r() * 1.6), hi = lo * 10, ev = []; let t = 0, hiState = false, until = expo(r, 200);
  while (t < D) {
    const rate = hiState ? hi : lo, dt = expo(r, 1 / rate);
    if (t + dt >= until) { t = until; hiState = !hiState; until = t + expo(r, hiState ? 50 : 200); continue; }
    t += dt; if (t < D) ev.push(t);
  }
  return ev;
}
const demandP95 = (ev, upto) => { const s = binCounts(ev, PARAMS.BIN, upto); const v = dmdValue(s, p95, { frame: { route: 'own', conclusion: 'demand p95', for: 'this device' }, draws: PARAMS.DRAWS }); return v.value == null ? Math.max(1, p95(s)) : Math.max(1, v.value); };
const dmdWindowUnits = (ev) => { const s = binCounts(ev, PARAMS.BIN, PARAMS.D); const v = dmdValue(s, p95, { frame: { route: 'own', conclusion: 'demand p95', for: 'this device' }, draws: PARAMS.DRAWS }); return v.window ? v.window * PARAMS.BIN : 100; };
/** ticks at a (possibly changing) interval, slipped by the jitter, from a random phase */
function ticks(r, intervalAt) { const out = []; let t = r() * intervalAt(0); while (t < PARAMS.D) { out.push(t); t += intervalAt(t) * (1 + (r() * PARAMS.JITTER - PARAMS.JITTER / 2)); } return out; }
const nextAfter = (arr, x) => { let lo = 0, hi = arr.length; while (hi > lo) { const m = (lo + hi) >> 1; if (arr[m] >= x) hi = m; else lo = m + 1; } return arr[lo]; };
const PADDED = bucketFor(PARAMS.SIZE_LO + PARAMS.SIZE_SPAN);   // every size the stand-in draws pads to this one bucket

/** one place's stream for one device under one variant: { obs: times, size: per message, lat: mean wait for the next tick } */
function placeStream(id, ev, r, ctx) {
  const { D, BIN, T0, EP } = PARAMS, lambda = Math.max(ev.length / D, 1e-4), pad = (obs) => obs.map(() => PADDED);
  switch (id) {
    case 'S0': return { obs: ev.map((t) => t + r() * 0.01), size: ctx.sizes, lat: 0 };
    case 'S1': { const o = ev.map((t, k) => ({ t: t + expo(r, 10 / lambda), s: ctx.sizes[k] })).sort((a, b) => a.t - b.t); return { obs: o.map((x) => x.t), size: o.map((x) => x.s), lat: 10 / lambda }; }
    case 'S2': case 'S2b': {
      const tk = ticks(r, () => T0); let obs = tk;
      if (id === 'S2b') { obs = []; let prev = 0, j = 0; for (const t of tk) { let any = false; while (j < ev.length && ev[j] <= t) { if (ev[j] > prev) any = true; j++; } if (any) obs.push(t); prev = t; } }
      const lat = ev.map((t) => (nextAfter(obs, t) ?? D) - t); return { obs, size: pad(obs), lat: mean(lat) };
    }
    case 'S3': case 'S4': {
      const Ti = BIN / ctx.d95, f = id === 'S4' ? Math.exp(0.5 * gauss(r)) : 1, tk = ticks(r, () => Ti * f);
      const lat = ev.map((t) => (nextAfter(tk, t) ?? D) - t); return { obs: tk, size: pad(tk), lat: mean(lat) };
    }
    case 'S5': {
      const W = ctx.W, upTo = (x) => { let a = 0, b = ev.length; while (a < b) { const m = (a + b) >> 1; if (ev[m] <= x) a = m + 1; else b = m; } return a; };
      const rate = (t) => (upTo(t) - upTo(Math.max(0, t - W))) / W, tk = ticks(r, (t) => 1 / Math.max(2 * rate(t), 0.1));
      const lat = ev.map((t) => (nextAfter(tk, t) ?? D) - t); return { obs: tk, size: pad(tk), lat: mean(lat) };
    }
    case 'S6': case 'S7': {
      const out = [];
      for (let e = 0; e * EP < D; e++) {
        ctx.ep ??= {}; const d95 = e === 0 ? ctx.d95 : (ctx.ep[e] ??= demandP95(ev, e * EP)), cls = 2 ** Math.round(Math.log2(d95));
        const lvl = id === 'S7' ? cls * [0.5, 1, 2][Math.floor(r() * 3)] : cls, Ti = BIN / Math.max(1, lvl);
        let t = e * EP + r() * Ti; while (t < (e + 1) * EP && t < D) { out.push(t); t += Ti * (1 + (r() * PARAMS.JITTER - PARAMS.JITTER / 2)); }
      }
      const l = ev.map((t) => (nextAfter(out, t) ?? D) - t); return { obs: out, size: pad(out), lat: mean(l) };
    }
    default: throw new TypeError(`simulatePopulation: no variant ${id}`);
  }
}
/** the population for one seed: devices, their two streams under each variant. The variants share ONE generator, consumed in registry order: a subset draws differently from the whole,
 *  so numbers meant to be compared (the stored rows, the reproduction) always run the whole registry. */
export function simulatePopulation(seed, { variants = VARIANTS.map((v) => v.id), M = PARAMS.M } = {}) {
  const r = mulberry32(seed), devs = Array.from({ length: M }, () => makeDevice(r));
  const ctx = devs.map((ev, i) => {
    const sr = mulberry32(((0x5eed51 ^ seed) + i * 7919) >>> 0);   // a generator of its own for sizes, so the timing draws are not disturbed
    return { d95: demandP95(ev, PARAMS.D), W: dmdWindowUnits(ev), sizes: ev.map(() => PARAMS.SIZE_LO + Math.floor(sr() * PARAMS.SIZE_SPAN)) };
  });
  const out = {};
  for (const id of variants) {
    const a = [], b = [];
    devs.forEach((ev, i) => { a.push(placeStream(id, ev, r, ctx[i])); b.push(placeStream(id, ev, r, ctx[i])); });
    out[id] = { A: a, B: b, events: devs.map((ev) => ev.length) };
  }
  return { devices: devs, variants: out };
}
const asStream = (s) => ({ t: s.obs, size: s.size });

/** the population experiment: for each seed, each variant, the credited accuracy and its parts; rows with the mean over seeds and its standard error */
export function runPopulation({ seeds = SEEDS.population.baseline, variants = VARIANTS.map((v) => v.id), M = PARAMS.M } = {}) {
  const agg = Object.fromEntries(variants.map((id) => [id, { best: [], cadence: [], shape: [], both: [], size: [], bestBy: [], leak: [], lat: [], msgs: [], rate: [] }]));
  for (const seed of seeds) {
    const pop = simulatePopulation(seed, { variants, M });
    variants.forEach((id, vi) => {
      const { A, B, events } = pop.variants[id], res = attackPopulation(A.map(asStream), B.map(asStream), { duration: PARAMS.D, seed: ((seed * 31 + vi) >>> 0) }), g = agg[id];
      g.best.push(res.best); g.cadence.push(res.cadence); g.shape.push(res.shape); g.both.push(res.both); if (res.size !== undefined) g.size.push(res.size); g.bestBy.push(res.bestBy);
      g.leak.push(mean(A.map((s, i) => pearson(binCounts(s.obs, PARAMS.SHAPE_BIN, PARAMS.D), binCounts(pop.devices[i], PARAMS.SHAPE_BIN, PARAMS.D)))));
      g.lat.push(mean(A.map((s, i) => (s.lat + B[i].lat) / 2))); g.msgs.push(median(A.map((s, i) => s.obs.length / Math.max(1, events[i])))); g.rate.push(mean(A.map((s) => s.obs.length / PARAMS.D * 1000)));
    });
  }
  return variants.map((id) => {
    const g = agg[id], s = summarize(g.best), chance = 1 / M;
    return {
      kind: 'population', variant: id, label: VARIANTS.find((v) => v.id === id)?.label || id, reps: seeds.length, seeds: [...seeds], n: M, mean: s.mean, se: s.se, chance, timesChance: s.mean / chance,
      cadence: summarize(g.cadence), shape: summarize(g.shape), both: summarize(g.both), size: g.size.length ? summarize(g.size) : null, bestBy: g.bestBy,
      rateLeakCorr: mean(g.leak), meanAddedDelay: mean(g.lat), messagesPerRealEvent: mean(g.msgs), messagesPer1000Units: mean(g.rate), perRep: g.best,
    };
  });
}

// CONTROLS. The attacker must not find what is not there, and must find what is.
/** B drawn from a different set of devices than A, truth by index: nothing to join, so the attacker must be at chance. If it is not, it reads the index. */
export function nullPopulation({ seeds = SEEDS.population.baseline, M = PARAMS.M } = {}) {
  const accs = seeds.map((seed) => {
    const ra = mulberry32(seed), rb = mulberry32(seed ^ 0x9e3779b9), da = Array.from({ length: M }, () => makeDevice(ra)), db = Array.from({ length: M }, () => makeDevice(rb));
    const mk = (ev) => ({ t: ev.map((t) => t + 0.005), size: ev.map(() => PADDED) });
    return attackPopulation(da.map(mk), db.map(mk), { duration: PARAMS.D, seed: seed + 1 }).best;
  });
  return { ...summarize(accs), chance: 1 / M, perRep: accs };
}
/** every stream identical: every score ties everywhere. Chance only if ties are never broken by position. */
export function tiePopulation({ seeds = SEEDS.population.baseline, M = PARAMS.M } = {}) {
  const same = () => ({ t: [5, 15, 25, 35, 45, 55, 65, 75], size: new Array(8).fill(PADDED), name: ['x', 'y', 'z', 'w', 'v', 'u', 'q', 'p'] });
  const accs = seeds.map((seed) => attackPopulation(range(M).map(same), range(M).map(same), { duration: 100, seed }).best);
  return { ...summarize(accs), chance: 1 / M, perRep: accs };
}
/** devices with one common timing and nothing else in common, so that only sizes and names can tell them apart. `sizes`: 'exact' (shared by the two places) | 'padded'. `names`: 'shared' | 'salted' | 'none'. */
export function syntheticPopulation({ M = PARAMS.M, n = 20, sizes = 'exact', names = 'none', seed = 1 } = {}) {
  const r = mulberry32(seed), A = [], B = [];
  for (let i = 0; i < M; i++) {
    const t = range(n).map((k) => (k + 1) * 10), size = sizes === 'exact' ? range(n).map(() => PARAMS.SIZE_LO + Math.floor(r() * PARAMS.SIZE_SPAN)) : new Array(n).fill(PADDED);
    const sa = { t, size }, sb = { t, size };
    if (names !== 'none') { sa.name = range(n).map((k) => `s1/${i}.${k}.${names === 'shared' ? '' : 'a'}`); sb.name = range(n).map((k) => `s1/${i}.${k}.${names === 'shared' ? '' : 'b'}`); }
    A.push(sa); B.push(sb);
  }
  return attackPopulation(A, B, { duration: n * 10 + 10, seed: seed + 1 });
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// THE REAL ENGINE: openSpace with two stand-in shelves through the `adapters` option. The first (a Drive route) has no account(); the second (a Fastmail route) has one if `bAccount` is given.
// The traffic is the exploratory run's (seed 7 gives its 166 objects): 40 writes of a random name of 200 to 3000 characters, one pass each.
const ROUTES = ['gdrive:123-abc.apps.googleusercontent.com', 'jmap:api.fastmail.com'];
const randStr = (rnd, n) => { const chars = 'abcdefghijklmnopqrstuvwxyz0123456789 '; let s = ''; for (let i = 0; i < n; i++) s += chars[Math.floor(rnd() * chars.length)]; return s; };
export const ENGINE_VARIANTS = Object.freeze([
  { id: 'engine:no-account', label: 'engine as built, neither place has an account() (a Drive and a relay)', bAccount: undefined },
  { id: 'engine:b-account', label: 'engine as built, the second place has an account() (a mailbox)', bAccount: 'acct-b' },
]);
/** label every logged object with the name its seal opens to, so that twins are known exactly. The engine seals a name with the space key and the route's account (its address, for a place without one). */
async function labelTwins(log, sealer, salt) {
  for (const o of log) {
    const sealed = o.name.startsWith('s1/') ? 'seg' : o.name.startsWith('b1/') ? 'blob' : null;
    o.id = sealed ? (await sealer.open(sealed, salt, o.name)) ?? `unopened:${o.name}` : o.name;   // a name that was never sealed is its own
  }
}
export async function runEngineOnce({ seed = 7, writes = 40, bAccount, clock } = {}) {
  const [{ openSpace }, B, { nameSealer, routeSalt }] = await Promise.all([import(new URL('engine.mjs', APP).href), import(new URL('vendor/pharos/browser-store.mjs', APP).href), import(new URL('net.mjs', APP).href)]);
  const cells = JSON.parse(fs.readFileSync(new URL('vendor/pharos/cells.json', APP), 'utf8'));
  const world = makeWorld(clock ? { clock } : {}), A = makeShelf('A', world), Bs = makeShelf('B', world, { account: bAccount });
  let spaceKey = null;   // the engine hands each adapter the space key: the harness uses it only to know the truth, never to attack
  const F = await openSpace({ name: 'join-attack', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, adapters: { gdrive: (u, key) => { spaceKey = key; return A.api; }, jmap: (u, key) => { spaceKey = key; return Bs.api; } } });
  try {
    await F.addRoute(ROUTES[0]); await F.addRoute(ROUTES[1]);
    const rnd = mulberry32(seed);
    for (let i = 0; i < writes; i++) {
      world.vt += expo(rnd, 1); world.pass = i;   // generated traffic: the virtual time is drawn as in the earlier run (it keeps the names the same); arrival times are the real clock
      F.append('ws+', { id: `e${i}`, name: randStr(rnd, 200 + Math.floor(rnd() * 2800)) });
      await F.settle(); await F.syncOnce();
    }
  } finally { F.close(); }
  if (!spaceKey) throw new Error('runEngineOnce: the engine did not hand the adapter a space key, so twins cannot be known exactly (a typed gap in the engine, not guessed here)');
  const sealer = nameSealer(spaceKey); await labelTwins(A.log, sealer, routeSalt(ROUTES[0])); await labelTwins(Bs.log, sealer, bAccount === undefined ? routeSalt(ROUTES[1]) : String(bAccount));   // a place with no account salts its names with its own address (net.mjs)
  return {
    seed, writes, logA: A.log, logB: Bs.log, attack: attackEvents(A.log, Bs.log, { seed: seed + 1, truth: 'id' }),
    earlier: attackEvents(A.log, Bs.log, { seed: seed + 1, truth: 'ordinal' }),   // the earlier run's definition of a twin, kept to reproduce its numbers
  };
}
/** the engine experiment over seeds, for each engine variant: rows with the credited precision's mean and standard error over seeds */
export async function runEngine({ seeds = SEEDS.engine.baseline, variants = ENGINE_VARIANTS.map((v) => v.id), writes = 40 } = {}) {
  // The repetitions are independent engines, and an engine spends most of its time waiting on its own timers, so they run side by side. Arrival times are the real clock, shared by all of them.
  const rows = [], many = await Promise.all(variants.map((id) => {
    const v = ENGINE_VARIANTS.find((x) => x.id === id); if (!v) throw new TypeError(`runEngine: no variant ${id}`);
    return Promise.all(seeds.map((seed) => runEngineOnce({ seed, writes, bAccount: v.bAccount })));
  }));
  for (const [vi, id] of variants.entries()) {
    const v = ENGINE_VARIANTS.find((x) => x.id === id), both = many[vi];
    const runs = both.map((x) => x.attack), old = both.map((x) => x.earlier);
    const col = (f) => summarize(runs.map(f)), colOld = (f) => summarize(old.map(f)), s = col((a) => a.best);
    rows.push({
      kind: 'engine', variant: id, label: v.label, reps: seeds.length, seeds: [...seeds], n: mean(runs.map((a) => a.twins)), mean: s.mean, se: s.se, chance: mean(runs.map((a) => a.time.chance)), timesChance: NaN,
      time: col((a) => a.time.precision), name: col((a) => a.name.precision), bytes: col((a) => a.bytes.precision), size: col((a) => a.size.precision), bestBy: runs.map((a) => a.bestBy),
      nameShared: col((a) => a.nameShared), bytesShared: col((a) => a.bytesShared), sizeEqualTwin: col((a) => a.sizeEqualTwin), gapMsMedian: col((a) => a.gapMs.median), gapMsP95: col((a) => a.gapMs.p95),
      // the same two measures by the earlier run's definition of a twin (same ordinal in the same pass), to reproduce its numbers
      sizeEqualTwinOrdinal: colOld((a) => a.sizeEqualTwin), gapMsMedianOrdinal: colOld((a) => a.gapMs.median), timeOrdinal: colOld((a) => a.time.precision),
      objects: mean(runs.map((a) => a.objectsA)), twins: mean(runs.map((a) => a.twins)), skippedObjects: mean(runs.map((a) => a.skippedObjects)), repeats: mean(runs.map((a) => a.repeatsA + a.repeatsB)), perRep: runs.map((a) => a.best),
    });
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// THE RATCHET. Rows are appended, never rewritten. The accepted row for a variant under an attacker version is the LAST one (a revision supersedes an earlier one; the earlier stays, rule 11).
export function readBaseline(path = BASELINE_PATH) { return JSON.parse(fs.readFileSync(path, 'utf8')); }
export const fileSha256 = (path) => sha256(fs.readFileSync(path));
export function acceptedRow(baseline, variant, attacker = ATTACKER) { const rows = baseline.rows.filter((r) => r.variant === variant && r.attacker === attacker); return rows.length ? rows[rows.length - 1] : null; }
/** is the stored pre-registration the one that was stamped? */
export function preregIntact(baseline, path = PREREG_PATH) { return fileSha256(path) === baseline.prereg.sha256; }
/**
 * ratchetCheck(baseline, measured) -> { ok, failures, improved }. Pure: it never changes the baseline.
 *   worse   the measured mean exceeds the accepted mean by more than the standard error (sqrt(se_stored^2 + se_now^2), plus 1e-9 for float noise): a failure.
 *   missing a measured variant with no accepted row for this attacker version: a failure (a variant cannot dodge the ratchet by being new: record its row).
 *   improved lower than accepted by more than the standard error: reported, not a failure; it is not kept until a new row is recorded.
 */
export function ratchetCheck(baseline, measured, { attacker = ATTACKER } = {}) {
  const failures = [], improved = [];
  for (const m of measured) {
    const r = acceptedRow(baseline, m.variant, attacker);
    if (!r) { failures.push({ variant: m.variant, why: 'missing', message: `no accepted row for ${m.variant} under ${attacker}: record one (node tools/netsim/join-attack.mjs --record), never skip the variant` }); continue; }
    const tol = Math.sqrt(r.se ** 2 + m.se ** 2) + 1e-9, d = m.mean - r.mean;
    if (d > tol) failures.push({ variant: m.variant, why: 'worse', stored: r.mean, now: m.mean, tolerance: tol, message: `${m.variant}: the attacker joins ${round(m.mean)} now, ${round(r.mean)} accepted (more than its SE ${round(tol)} worse). An attacker that improves is a new stamped row under a new attacker version, never an overwrite.` });
    else if (-d > tol) improved.push({ variant: m.variant, stored: r.mean, now: m.mean, tolerance: tol });
  }
  return { ok: failures.length === 0, failures, improved };
}
/** the parts of a measured row worth keeping beside its credited number (not ratcheted; the credited number is) */
const componentsOf = (m) => {
  const q = (s) => (s ? { mean: round(s.mean, 4), se: round(s.se, 4) } : null);
  if (m.kind === 'population') return { cadence: q(m.cadence), shape: q(m.shape), both: q(m.both), size: q(m.size), meanAddedDelay: round(m.meanAddedDelay, 2), messagesPerRealEvent: round(m.messagesPerRealEvent, 2), rateLeakCorr: round(m.rateLeakCorr, 3) };
  return { time: q(m.time), name: q(m.name), bytes: q(m.bytes), size: q(m.size), nameShared: q(m.nameShared), bytesShared: q(m.bytesShared), sizeEqualTwin: q(m.sizeEqualTwin), gapMsMedian: q(m.gapMsMedian), objects: round(m.objects, 1), twins: round(m.twins, 1) };
};
/** a stamped row, from a measured one. */
export function stampRow(m, { split, note, date = new Date().toISOString().slice(0, 10), base } = {}) {
  return {
    id: `${m.variant}@${ATTACKER}#${date}`, attacker: ATTACKER, variant: m.variant, kind: m.kind, label: m.label, metric: m.kind === 'population' ? 'credited accuracy: best of cadence, shape, both (size, name where present)' : 'credited precision: best of time (same bucket), name, bytes, size',
    mean: round(m.mean, 6), se: round(m.se, 6), reps: m.reps, n_per_rep: m.n, chance: round(m.chance, 6), split, seeds: m.seeds, params: m.kind === 'population' ? PARAMS : { writes: 40, routes: ROUTES, buckets: [...BUCKETS] },
    stamp: { date, base, engineSha256: fileSha256(new URL('engine.mjs', APP)), prereg: readBaseline().prereg.sha256 }, note, components: componentsOf(m),
  };
}
/** appends rows for variants that have none under this attacker version; replaces nothing. A variant that has one needs `supersede` (and then the old row stays, and the new one comes after it). */
export function recordRows(rows, { path = BASELINE_PATH, supersede = false } = {}) {
  const b = readBaseline(path);
  for (const r of rows) { if (!supersede && acceptedRow(b, r.variant, r.attacker)) throw new Error(`recordRows: ${r.variant} already has an accepted row under ${r.attacker}; a revision needs --supersede and is appended, never an overwrite`); b.rows.push(r); }
  fs.writeFileSync(path, JSON.stringify(b, null, 2) + '\n'); return b;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// THE EXPLORATORY RUN'S OWN NUMBERS (2026-12-15, 4 repetitions at seeds 1000 to 1003, stand-in shelves, EXPLORATORY), which C1 reproduces
export const EARLIER = Object.freeze({
  S0: { mean: 1, se: 0 }, S1: { mean: 1, se: 0 }, S2: { mean: 0.037, se: 0.007 }, S2b: { mean: 1, se: 0 }, S3: { mean: 0.25, se: 0.042 },
  S4: { mean: 0.063, se: 0.022 }, S5: { mean: 1, se: 0 }, S6: { mean: 0.475, se: 0.051 }, S7: { mean: 0.069, se: 0.012 },
});
export const EARLIER_ENGINE = Object.freeze({ objects: 166, nameIdenticalNoAccount: 1, nameIdenticalAccount: 0, bytesIdentical: 0, sizeEqualTwin: 163 / 166, sizeEqualSE: 0.0103, gapMsMedian: { noAccount: 3.05, account: 5.92 } });
/** is `ours` within standard error of `earlier`? (the half unit of the earlier run's three-decimal rounding is allowed on top) */
export const withinSE = (ours, earlier) => { const tol = Math.sqrt(ours.se ** 2 + earlier.se ** 2) + 0.0005; return { ok: Math.abs(ours.mean - earlier.mean) <= tol, diff: ours.mean - earlier.mean, tolerance: tol }; };

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// THE CLI
const pad = (s, n) => String(s).padEnd(n), padL = (s, n) => String(s).padStart(n);
const f3 = (x) => (Number.isFinite(x) ? x.toFixed(3) : '-'), pm = (s) => `${f3(s.mean)} +-${s.se.toFixed(3)}`;
export function populationTable(rows) {
  const out = [`${pad('variant', 8)}${padL('accuracy +-SE', 17)}${padL('x chance', 10)}${padL('cadence', 9)}${padL('shape', 9)}${padL('both', 9)}${padL('delay', 8)}${padL('msgs/event', 12)}${padL('rate leak', 11)}  what`];
  for (const r of rows) out.push(`${pad(r.variant, 8)}${padL(pm(r), 17)}${padL(r.timesChance.toFixed(1), 10)}${padL(f3(r.cadence.mean), 9)}${padL(f3(r.shape.mean), 9)}${padL(f3(r.both.mean), 9)}${padL(r.meanAddedDelay.toFixed(1), 8)}${padL(r.messagesPerRealEvent.toFixed(1), 12)}${padL(r.rateLeakCorr.toFixed(2), 11)}  ${r.label}`);
  return out.join('\n');
}
export function engineTable(rows) {
  const out = [`${pad('variant', 20)}${padL('credited +-SE', 17)}${padL('time', 8)}${padL('chance', 8)}${padL('name', 7)}${padL('bytes', 7)}${padL('size', 7)}${padL('name shared', 13)}${padL('size equal', 12)}${padL('gap ms (median)', 17)}${padL('objects', 9)}`];
  for (const r of rows) out.push(`${pad(r.variant, 20)}${padL(pm(r), 17)}${padL(f3(r.time.mean), 8)}${padL(f3(r.chance), 8)}${padL(f3(r.name.mean), 7)}${padL(f3(r.bytes.mean), 7)}${padL(f3(r.size.mean), 7)}${padL(f3(r.nameShared.mean), 13)}${padL(f3(r.sizeEqualTwin.mean), 12)}${padL(r.gapMsMedian.mean.toFixed(1), 17)}${padL(r.objects.toFixed(0), 9)}`);
  return out.join('\n');
}
const seedsFrom = (spec, fallback) => { if (!spec) return fallback; const [a, b] = String(spec).split('..').map(Number); return b === undefined ? [a] : range(b - a + 1).map((i) => a + i); };
export async function main(argv = process.argv.slice(2)) {
  const flag = (n) => argv.includes(`--${n}`), val = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
  const what = argv.find((a) => ['population', 'engine', 'all', 'reproduce'].includes(a)) || 'all', json = flag('json');
  const base = (() => { try { return readBaseline(); } catch (e) { return null; } })();
  const doPop = what !== 'engine', doEng = what !== 'population' && what !== 'reproduce';
  const reproduce = what === 'reproduce', measured = [], say = (s) => { if (!json) console.log(s); };
  if (reproduce) {
    const rows = runPopulation({ seeds: SEEDS.population.reproduce }); say(`C1  population at seeds ${SEEDS.population.reproduce.join(', ')} (REUSED: the exploratory run's own), ${PARAMS.M} devices, chance ${f3(1 / PARAMS.M)}\n`); say(populationTable(rows));
    say(`\n${pad('variant', 8)}${padL('ours', 16)}${padL('earlier', 16)}${padL('diff', 9)}${padL('tolerance', 11)}  within SE`);
    for (const r of rows) { const w = withinSE(r, EARLIER[r.variant]); say(`${pad(r.variant, 8)}${padL(pm(r), 16)}${padL(pm(EARLIER[r.variant]), 16)}${padL(w.diff.toFixed(3), 9)}${padL(w.tolerance.toFixed(3), 11)}  ${w.ok ? 'yes' : 'NO'}`); }
    const eng = await runEngine({ seeds: SEEDS.engine.reproduce }); say(`\nC2  engine at seed ${SEEDS.engine.reproduce.join(', ')} (REUSED), 40 writes\n`); say(engineTable(eng));
    for (const r of eng) say(`  ${r.variant}: ${r.objects} objects (earlier ${EARLIER_ENGINE.objects}), names shared ${f3(r.nameShared.mean)}, bytes shared ${f3(r.bytesShared.mean)}, twin size equal by the earlier definition ${f3(r.sizeEqualTwinOrdinal.mean)} (earlier ${f3(EARLIER_ENGINE.sizeEqualTwin)}) and by exact twins ${f3(r.sizeEqualTwin.mean)}, median gap by the earlier definition ${r.gapMsMedianOrdinal.mean.toFixed(2)} ms (earlier ${r.variant === 'engine:no-account' ? EARLIER_ENGINE.gapMsMedian.noAccount : EARLIER_ENGINE.gapMsMedian.account} ms) and by exact twins ${r.gapMsMedian.mean.toFixed(2)} ms`);
    if (json) console.log(JSON.stringify({ population: rows, engine: eng }, null, 2)); return { population: rows, engine: eng };
  }
  if (doPop) {
    const seeds = seedsFrom(val('seeds'), SEEDS.population.baseline), rows = runPopulation({ seeds }), nul = nullPopulation({ seeds }); measured.push(...rows);
    say(`POPULATION  ${PARAMS.M} devices x 2 places, ${PARAMS.D} units, seeds ${seeds[0]}..${seeds[seeds.length - 1]} (${seeds.length} repetitions), chance ${f3(1 / PARAMS.M)}\ncredited accuracy = best of cadence, shape, both (size, name where present); EXPLORATORY, simulated traffic\n`); say(populationTable(rows));
    say(`\nnull: the same attacker on devices that are not the same (nothing to join): ${pm(nul)}. The credited number is the best of several attacks, so even with nothing to find it sits above 1/M; read a variant against this, not against chance.`);
  }
  if (doEng) { const seeds = seedsFrom(val('seeds'), SEEDS.engine.baseline), rows = await runEngine({ seeds }); measured.push(...rows); say(`\nENGINE  real openSpace, two stand-in shelves, 40 writes, seeds ${seeds.join(', ')}; credited = best of time (same bucket), name, bytes, size; EXPLORATORY, one machine\n`); say(engineTable(rows)); }
  if (flag('check') || flag('record')) {
    if (!base) throw new Error('no baseline file');
    if (flag('check')) { const c = ratchetCheck(base, measured); say(`\nRATCHET  ${c.ok ? 'holds' : 'BROKEN'}`); for (const x of c.failures) say(`  FAIL ${x.message}`); for (const x of c.improved) say(`  better: ${x.variant} ${round(x.now)} vs accepted ${round(x.stored)}: record a new row to keep it`); if (!c.ok) process.exitCode = 1; }
    if (flag('record')) { const baseCommit = val('base') || 'ca75f6c', rows = measured.map((m) => stampRow(m, { split: val('split') || 'fresh', base: baseCommit, note: val('note') || 'first scoring of these seeds' })); recordRows(rows, { supersede: flag('supersede') }); say(`\nrecorded ${rows.length} rows in ${BASELINE_PATH.pathname}`); }
  }
  if (json) console.log(JSON.stringify(measured, null, 2));
  return measured;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().then(() => process.exit(process.exitCode || 0), (e) => { console.error(e.stack || e); process.exit(1); });
