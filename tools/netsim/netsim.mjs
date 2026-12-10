// netsim.mjs: a model of thousands of devices that reach SHELVES (relays, mailboxes, neighbours), built to test three claims that were only argued, each against a null and each able to fail.
//
//   STIGMERGIC INTELLIGENCE: devices that coordinate only through traces left in the shared environment (here: a decaying activity count each shelf keeps, raised whenever something new is
//     deposited there, readable by whoever visits) do better than the same devices learning alone, and better than plain congestion control, at the same request budget.
//   SELF-REGULATION: cost follows activity (it falls when nothing happens, rises in a burst), a shared capacity (a radio shelf) is not overrun, and a lost hub is routed around with no one in charge.
//   AN ENDING: a shelf that winds down openly (a closing mark, nodes clear their trails and hand its objects over) loses less and wastes less than one that simply vanishes (the ninth principle:
//     provision for a commons' own ending, as part of the institution and not the failure state around it).
//
// ARMS (every adaptive arm has the same ceiling on polls per device per tick, so what is compared is where the polls go and how many are spent, not how many are allowed):
//   F   flat: every device polls every shelf it reaches on a fixed timer. This is what the engine does today, so its cost grows with the number of routes.
//   U   uniform: one budget, spread evenly over the shelves a device reaches. The null for "no information".
//   A   U with congestion control: a failed poll halves the device's rate, a good one raises it back (AIMD). The null for "a trail adds nothing beyond backing off".
//   P   A with PRIVATE trails: each device keeps its own decaying count of the polls that found news, per shelf, and spreads its polls in proportion. Individual learning.
//   S   A with a SHARED trace: the shelf's own activity count is read at every visit and polls are spread in proportion. Nothing is learned and nothing is sent: the environment holds it.
//   SR  S that also regulates its TOTAL rate against its own long-run level: back to the ceiling when the traces it sees rise, down to a quarter of it when they fall.
//   V   a USE trace: deposited by whoever READS something new there ("this was used, look here": archive A9, attention left behind), the kind the theory describes. S above is a SUPPLY trace
//       (deposited by whoever writes), which is not that. The relay can keep the use trace for free: it sees every object that is fetched.
//   VD  V with square-root allocation and the difference clock.   VR  VD that also regulates its total rate.
//   UR  A (uniform allocation) that regulates its total rate from the SHARED trace it reads: regulation alone, with no trace-guided allocation.
//   PR  the same regulation, but its signal is only what the device found itself (a private decaying count of its own finds). The control that asks whether the SHARED trace adds anything to regulation.
//   LR  no constants but the two bounds: a device looks as seldom as it has been quiet for (the time since its own last difference: a find, or its own publishing), never oftener than its ceiling
//       and never seldomer than 1/gMin of it. The time since the last difference is the only quantity: no windows, no half-life, no level, no offset.
//   S5  S that spreads polls in proportion to the SQUARE ROOT of the expected differences, not the differences themselves. (My derivation: to minimise the mean time an item waits to be found,
//       with items arriving at rate L on a shelf and a fixed number of polls, the polls on it should go as sqrt(L); proportional allocation over-feeds the busy shelves.)
//   D   S5 with the DIFFERENCE CLOCK: a trace fades by what is deposited on its shelf, not by the wall clock, so a quiet shelf does not forget and a busy one displaces (cache.mjs: "time passes only
//       when something is read again"). The deposit rule is already the DMD's: only a difference (an object that was not there) leaves a trace.
//
// WHAT A TRAIL MAY DO (archive amendment A9, "SIG is the pheromone trail"): it advises where to look and never answers; a wrong one costs polls, never correctness. A device that follows a hint
// three times without finding anything stops following that shelf's trace for a while (bound on hostile trails).
//
// Every number below that is a constant someone chose is in T and is a typed gap. The model is a model: it says what follows from its rules, not what a real deployment will do.

export const T = {
  c: 0.4,             // typed gap: polls per device per tick the budget allows (the engine's 2.5 s timer, one tick a second)
  floor: 1,           // typed gap: the weight every shelf keeps however quiet its trail (one deposit), so a quiet or revived shelf is still looked at
  halfLifeStart: 30,  // typed gap: a trail's half-life in ticks until enough gaps are seen to find it from them
  gaps: 16,           // typed gap: how many recent gaps between deposits the half-life is found from (it is their median, as in cache.mjs)
  rhoMin: 0.05,       // typed gap: the lowest rate congestion control backs off to, as a fraction of the ceiling
  alphaM: 0.005,      // typed gap: how much a good poll raises a device's rate on ONE shelf (per poll), as a fraction of the ceiling. Back-off is per shelf, as a route's is
  badHints: 3,        // typed gap: failed hints before a trace is ignored (archive A9: "3 failed hints, then read without trails")
  ignoreFor: 60,      // typed gap: ticks a distrusted trace stays ignored
  fast: 20, slow: 200, // typed gaps: the two windows (ticks) of the activity estimate SR compares
  gMin: 0.25,         // typed gap: how far below the ceiling a regulated device lets its rate fall
  offset: 0.2,        // typed gap: the constant in the long average's denominator that keeps a level near 0 from reading as a rise
  traceMax: 50,       // typed gap: what a lying shelf claims
};
export const ARMS = {
  F:  { alloc: 'flat',    aimd: false, regulate: false },
  U:  { alloc: 'uniform', aimd: false, regulate: false },
  A:  { alloc: 'uniform', aimd: true,  regulate: false },
  P:  { alloc: 'private', aimd: true,  regulate: false },
  S:  { alloc: 'shared',  aimd: true,  regulate: false },
  SR: { alloc: 'shared',  aimd: true,  regulate: true },
  S5: { alloc: 'shared',  aimd: true,  regulate: false, exp: 0.5 },
  D:  { alloc: 'shared',  aimd: true,  regulate: false, exp: 0.5, clock: 'difference' },
  DR: { alloc: 'shared',  aimd: true,  regulate: true,  exp: 0.5, clock: 'difference' },
  V:  { alloc: 'use',     aimd: true,  regulate: false },
  VD: { alloc: 'use',     aimd: true,  regulate: false, exp: 0.5, clock: 'difference' },
  VR: { alloc: 'use',     aimd: true,  regulate: true,  exp: 0.5, clock: 'difference' },
  UR: { alloc: 'uniform', aimd: true,  regulate: true },
  PR: { alloc: 'uniform', aimd: true,  regulate: 'private' },
  LR: { alloc: 'uniform', aimd: true,  regulate: 'quiet' },
};

const BASE_T = T;   // run() shadows T with its own copy, so a run can move a typed gap without moving anyone else's
export function rng(seed) {   // mulberry32: small, seeded, repeatable
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const zipf = (n) => Array.from({ length: n }, (_, i) => 1 / (i + 1));
const pickW = (r, w, tot = w.reduce((a, b) => a + b, 0)) => { let u = r() * tot; for (let i = 0; i < w.length; i++) { u -= w[i]; if (u <= 0) return i; } return w.length - 1; };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0);
export function gini(xs) { const a = xs.filter((x) => x >= 0).sort((x, y) => x - y), n = a.length, s = a.reduce((p, q) => p + q, 0); if (!n || !s) return 0; let w = 0; a.forEach((x, i) => { w += (i + 1) * x; }); return (2 * w) / (n * s) - (n + 1) / n; }

/** the places and the people: nodes reach 1-4 shelves (a few only a radio shelf), belong to spaces, and every space is connected through the reach of its own members */
export function build({ nodes = 1000, spaces = 60, shelves = 24, radioFrac = 0.06, seed = 1, reachCuts = [0.45, 0.8, 0.95] } = {}) {   // reachCuts: the shares of devices that reach 1, 2, 3 shelves (the rest reach 4); [0,0,0] puts every device on 4
  const r = rng(seed), radio = shelves - 1, homeW = zipf(shelves - 1);
  const N = [];
  for (let i = 0; i < nodes; i++) {
    const isRadio = r() < radioFrac, reach = new Set();
    if (isRadio) reach.add(radio);
    else { const u = r(), k = u < reachCuts[0] ? 1 : u < reachCuts[1] ? 2 : u < reachCuts[2] ? 3 : 4; while (reach.size < k) reach.add(pickW(r, homeW)); }
    N.push({ id: i, radio: isRadio, reach: [...reach], spaces: [] });
  }
  const spaceW = zipf(spaces), members = [];
  for (let m = 0; m < spaces; m++) {
    const size = 10 + Math.floor(r() * 50), home = pickW(r, homeW), set = new Set();
    const near = N.filter((n) => n.reach.includes(home));
    for (let guard = 0; set.size < size && guard < size * 20; guard++) set.add((r() < 0.7 && near.length ? near[Math.floor(r() * near.length)] : N[Math.floor(r() * N.length)]).id);
    members.push([...set]);
    for (const id of set) N[id].spaces.push(m);
  }
  // every space must be able to carry news between all its members: shelves are joined through members that reach more than one, and where they are not a member is given one more shelf
  for (let m = 0; m < spaces; m++) {
    const parent = new Map(), find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
    for (const id of members[m]) for (const s of N[id].reach) parent.set(s, parent.get(s) ?? s);
    for (const id of members[m]) { const [a, ...rest] = N[id].reach; for (const b of rest) parent.set(find(b), find(a)); }
    for (let guard = 0; guard < 50; guard++) {
      const roots = [...new Set([...parent.keys()].map(find))];
      if (roots.length <= 1) break;
      const from = members[m].find((id) => find(N[id].reach[0]) === roots[0]), to = members[m].find((id) => find(N[id].reach[0]) === roots[1]);
      const target = N[to].reach[0]; if (!N[from].reach.includes(target)) N[from].reach.push(target);
      parent.set(find(target), find(N[from].reach[0]));
    }
  }
  return { nodes: N, spaces: members, spaceW, shelves, radio, seed };
}

/**
 * one run. opts: { arm, ticks, seed, c, rate (items per tick), burst: [from, to, factor], radioCap (requests per tick the radio shelf can take), die: { at, mode: 'abrupt'|'graceful', window }, hostile (shelf index that lies) }
 */
export function run(world, opts = {}) {
  const { arm: armName = 'S', ticks = 1200, seed = 7, c = BASE_T.c, rate = 0.5, burst = null, radioCap = 2, die = null, hostile = null, distrust = true, tune = {} } = opts, arm = ARMS[armName];
  const T = { ...BASE_T, ...tune };   // a run may move any typed gap (the sweep in run.mjs asks which of them make a difference)
  const r = rng(seed), S = world.shelves, nodes = world.nodes.map((n) => ({ ...n, have: new Set(), rho: c, priv: new Map(), obs: new Map(), bad: new Map(), ignore: new Map(), cur: new Map(), m: new Map(), lastAct: 0, ends: new Map(), handed: new Set(), privT: new Map(), privGaps: new Map(), aFast: 0, aSlow: 0, credit: [0, 0] }));
  const items = [], shelf = Array.from({ length: S }, (_, s) => ({ alive: true, closing: false, cap: s === world.radio ? radioCap : Infinity, used: 0, has: new Set(), by: new Map(), tr: new Map(), ut: new Map(), dep: 0, depU: 0, polls: 0, fails: 0, puts: 0 }));
  const dyingShelf = die ? (die.shelf ?? topShelf(world)) : -1;
  const surv = (n) => dyingShelf < 0 || n.reach.some((x) => x !== dyingShelf);
  const m = { expectedSurv: 0, deliveredSurv: 0, polls: 0, puts: 0, fails: 0, failsDead: 0, lat: [], latT: [[], [], []], delivered: 0, expected: 0, perTick: new Float64Array(ticks), failsRadioNodes: 0, radioLat: [], radioExpected: 0, radioDelivered: 0, handoverPuts: 0, lost: 0 };
  const warm = Math.floor(ticks / 6), grace = Math.min(200, Math.floor(ticks / 4));
  // a trace is kept per shelf AND per space (each relay already keeps a box per space): the same shelf is busy or quiet FOR WHOM. Its half-life is found from its own gaps between deposits.
  const half = (e) => (e.gaps.length >= 5 ? Math.max(1, median(e.gaps)) : T.halfLifeStart);
  const clock = (sh, t, key) => (arm.clock === 'difference' ? (key === 'ut' ? sh.depU : sh.dep) : t);   // the difference clock counts what was deposited on the shelf; the other counts ticks
  const traceOf = (sh, sp, t, key = 'tr') => { if (hostileShelf(sh)) return T.traceMax; const e = sh[key].get(sp); return e ? e.v * Math.pow(0.5, (clock(sh, t, key) - e.t) / half(e)) : 0; };
  const seenBy = (sh, n, t, key = 'tr') => n.spaces.reduce((a, sp) => a + traceOf(sh, sp, t, key), 0);   // what a visitor reads: the traces of the spaces it belongs to
  const hostileShelf = (sh) => hostile != null && sh === shelf[hostile];
  const deposit = (sh, sp, t, key = 'tr') => { const now = clock(sh, t, key); let e = sh[key].get(sp); if (!e) sh[key].set(sp, e = { v: 0, t: now, last: -1, gaps: [] }); e.v = traceOf(sh, sp, t, key) + 1; e.t = now; if (e.last >= 0) { e.gaps.push(now - e.last); if (e.gaps.length > T.gaps) e.gaps.shift(); } e.last = now; if (key === 'ut') sh.depU++; else sh.dep++; };
  const spaceRate = world.spaceW.map((w) => w / world.spaceW.reduce((a, b) => a + b, 0));

  const put = (n, s, item, t, half2) => {
    const sh = shelf[s]; sh.used++; m.puts++; m.perTick[t]++; sh.puts++;
    if (!sh.alive || (sh.cap !== Infinity && sh.used > sh.cap)) { m.fails++; if (!sh.alive) m.failsDead++; return false; }
    if (sh.has.has(item.id)) return false;
    sh.has.add(item.id); if (!sh.by.has(item.space)) sh.by.set(item.space, []); sh.by.get(item.space).push(item);
    if (!hostileShelf(sh)) deposit(sh, item.space, t);
    n.credit[half2]++; return true;
  };
  const poll = (n, s, t, heavyHint) => {
    const sh = shelf[s]; sh.used++; sh.polls++; m.polls++; m.perTick[t]++;
    if (!sh.alive || (sh.cap !== Infinity && sh.used > sh.cap)) { sh.fails++; m.fails++; if (!sh.alive) m.failsDead++; if (n.radio) m.failsRadioNodes++; return { ok: false }; }
    const got = [];
    if (!hostileShelf(sh)) for (const sp of n.spaces) { const list = sh.by.get(sp); if (!list) continue; const key = s * 1e4 + sp; let i = n.cur.get(key) || 0; for (; i < list.length; i++) { const it = list[i]; if (!n.have.has(it.id)) got.push(it); } n.cur.set(key, i); }
    if (arm.alloc === 'use' && !hostileShelf(sh)) for (const sp of new Set(got.map((it) => it.space))) deposit(sh, sp, t, 'ut');
    if (got.length) n.lastAct = t;   // a find is a difference
    for (const it of got) { n.have.add(it.id); if (it.born >= warm && it.born <= ticks - grace) { m.delivered++; if (surv(n)) m.deliveredSurv++; if (n.radio) { m.radioDelivered++; m.radioLat.push(t - it.born); } else { m.lat.push(t - it.born); m.latT[Math.min(2, Math.floor(it.space / (world.spaces.length / 3)))].push(t - it.born); } } }   // ordinary devices and radio-only devices are reported apart: the radio shelf is starved on purpose and its tail would drown the effect under test
    return { ok: true, got, closing: sh.closing, closeAt: sh.closeAt, handover: sh.closing ? [...sh.has].map((id) => items[id]).filter((it) => n.spaces.includes(it.space)) : [] };
  };
  // a closing mark says WHEN the end comes. A device that has read it keeps using the shelf until then (it is still alive and holds what others need), hands its objects over once,
  // and from the end sends it nothing: no polls and no puts. A device that never reads the mark, or that has no policy, goes on.
  const open = (n, s, t) => !(arm.aimd && n.ends.has(s) && t >= n.ends.get(s));
  const decay = (map, key, t, halfFn) => { const e = map.get(key); return e ? e.v * Math.pow(0.5, (t - e.t) / halfFn) : 0; };

  const order = Array.from({ length: nodes.length }, (_, i) => i);
  for (let t = 0; t < ticks; t++) {
    for (const sh of shelf) sh.used = 0;
    if (die && t === die.at - die.window && die.mode === 'graceful') { shelf[dyingShelf].closing = true; shelf[dyingShelf].closeAt = die.at; }
    if (die && t === die.at) { const sh = shelf[dyingShelf]; sh.alive = false; sh.closing = false; sh.has = new Set(); sh.by = new Map(); }
    // news is made: a member publishes it to every shelf they reach (a put each, the same in every arm)
    const lam = rate * (burst && t >= burst[0] && t < burst[1] ? burst[2] : 1);
    for (let k = lam; k > 0; k -= 1) if (k >= 1 || r() < k) {
      const sp = pickW(r, spaceRate), mem = world.spaces[sp], who = nodes[mem[Math.floor(r() * mem.length)]];
      const it = { id: items.length, space: sp, born: t, by: who.id }; items.push(it); who.have.add(it.id); who.lastAct = t;   // so is its own write
      if (it.born >= warm && it.born <= ticks - grace) { m.expected += mem.length - 1; for (const id of mem) { if (id !== who.id && nodes[id].radio) m.radioExpected++; if (id !== who.id && surv(nodes[id])) m.expectedSurv++; } }
      for (const s of who.reach) if (open(who, s, t)) put(who, s, it, t, 0);
    }
    // each device decides where to spend this tick's budget
    const off = Math.floor(r() * nodes.length);
    for (let q = 0; q < nodes.length; q++) {
      const n = nodes[order[(q + off) % nodes.length]];
      const reach = n.reach.filter((s) => open(n, s, t));
      if (!reach.length) continue;
      let ps;
      if (arm.alloc === 'flat') ps = reach.map(() => c);
      else {
        const w = reach.map((s) => {
          if (arm.alloc === 'uniform') return 1;
          if (arm.alloc === 'private') return T.floor + decay(n.priv, s, t, Math.max(1, median(n.privGaps.get(s) || []) || T.halfLifeStart));
          return t < (n.ignore.get(s) ?? -1) ? T.floor : T.floor + Math.pow(n.obs.get(s) ?? 0, arm.exp ?? 1);
        }), tot = w.reduce((a, b) => a + b, 0);
        const cap = arm.regulate === 'quiet' ? c * Math.min(1, Math.max(T.gMin, (1 / c) / Math.max(1 / c, t - n.lastAct))) : arm.regulate ? c * Math.min(1, Math.max(T.gMin, (n.aFast + 1e-9) / (n.aSlow + 1e-9 + T.offset))) : c;   // regulation may spend LESS than the ceiling when things are quiet, never more: the ceiling is the same for every arm
        ps = w.map((x, k) => Math.min(1, (cap * x / tot) * (arm.aimd ? (n.m.get(reach[k]) ?? 1) : 1)));   // back-off is per shelf: a failing shelf is polled less, the others are not slowed
        n.hint = w.map((x) => x / tot > 1.5 / w.length);
      }
      for (let i = 0; i < reach.length; i++) {
        if (r() >= ps[i]) continue;
        const s = reach[i], res = poll(n, s, t);
        if (!res.ok) { if (arm.aimd) n.m.set(s, Math.max(T.rhoMin, (n.m.get(s) ?? 1) / 2)); continue; }
        if (arm.aimd) n.m.set(s, Math.min(1, (n.m.get(s) ?? 1) + T.alphaM));
        if (arm.alloc === 'shared' || arm.alloc === 'use' || arm.regulate === true) { n.obs.set(s, seenBy(shelf[s], n, t, arm.alloc === 'use' ? 'ut' : 'tr')); }
        if ((arm.alloc === 'private' || arm.regulate === 'private') && res.got.length) { n.priv.set(s, { v: decay(n.priv, s, t, Math.max(1, median(n.privGaps.get(s) || []) || T.halfLifeStart)) + 1, t }); const g = n.privGaps.get(s) || []; if (n.privT.has(s)) { g.push(t - n.privT.get(s)); if (g.length > T.gaps) g.shift(); } n.privT.set(s, t); n.privGaps.set(s, g); }
        if (arm.regulate) { const level = arm.regulate === 'private' ? (x) => decay(n.priv, x, t, Math.max(1, median(n.privGaps.get(x) || []) || T.halfLifeStart)) : (x) => n.obs.get(x) ?? 0; const mean = n.reach.reduce((a, x) => a + level(x), 0) / n.reach.length; n.aFast += (mean - n.aFast) / T.fast; n.aSlow += (mean - n.aSlow) / T.slow; }   // the signal is the shared trace the device READ, or (private) only what it found itself
        // a hint followed that found nothing: three in a row and that shelf's trace is not followed for a while
        if (arm.alloc !== 'uniform' && arm.alloc !== 'flat' && distrust) {
          const heavy = n.hint && n.hint[i];
          if (heavy && !res.got.length) { const b = (n.bad.get(s) || 0) + 1; n.bad.set(s, b); if (b >= T.badHints) { n.ignore.set(s, t + T.ignoreFor); n.bad.set(s, 0); n.priv.delete(s); } } else if (res.got.length) n.bad.set(s, 0);
        }
        // a closing mark is read as a clearing: the trail to that shelf goes to nothing and the shelf is not polled again; its objects are carried to the other shelves
        if (res.closing && arm.aimd) {
          n.ends.set(s, res.closeAt);
          if (!n.handed.has(s)) { n.handed.add(s); for (const s2 of n.reach) if (s2 !== s && open(n, s2, t)) for (const it of res.handover) { if (put(n, s2, it, t, 1)) m.handoverPuts++; } }
        }
        // news is passed on to the other shelves this device reaches: a put each, which changes the environment only if the object was not already there
        if (n.reach.length > 1) for (const s2 of n.reach) if (s2 !== s && open(n, s2, t)) for (const it of res.got) put(n, s2, it, t, 1);
      }
    }
  }
  // what was lost: object copies expected by members that never arrived
  const lat = [...m.lat].sort((a, b) => a - b), radioLat = [...m.radioLat].sort((a, b) => a - b);
  const credits = nodes.filter((n) => n.reach.length > 1).map((n) => n.credit[1]);   // carrying news for others; publishing one's own is not hub work
  const normalPolls = shelf.slice(0, S - 1).map((x) => x.polls);
  const top = (arr, k) => arr.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]).slice(0, k).map((x) => x[1]);
  const perTick = Array.from(m.perTick);
  const win = (a, b) => perTick.slice(a, b).reduce((x, y) => x + y, 0) / Math.max(1, b - a) / nodes.length;
  // p95ByActivity: the p95 for the busiest third of spaces, the middle third and the quietest third (spaces are ranked by their share of the news)
  return {
    arm: armName, nodes: nodes.length, ticks, seed,
    pollsPerNodeTick: m.polls / nodes.length / ticks, requestsPerNodeTick: (m.polls + m.puts) / nodes.length / ticks, failRate: m.fails / Math.max(1, m.polls + m.puts),
    p50: pct(lat, 0.5), meanLat: lat.length ? lat.reduce((a, b) => a + b, 0) / lat.length : 0, p95: pct(lat, 0.95), p95ByActivity: m.latT.map((a) => pct([...a].sort((x, y) => x - y), 0.95)), undelivered: m.expected ? 1 - m.delivered / m.expected : 0, undeliveredSurvivors: m.expectedSurv ? 1 - m.deliveredSurv / m.expectedSurv : 0,
    radio: { p95: pct(radioLat, 0.95), undelivered: m.radioExpected ? 1 - m.radioDelivered / m.radioExpected : 0, failRate: shelf[world.radio].fails / Math.max(1, shelf[world.radio].polls) },
    attentionGini: gini(normalPolls), carrierGini: gini(credits), topCarrierShare: (() => { const s = [...credits].sort((a, b) => b - a), k = Math.max(1, Math.ceil(s.length * 0.05)); return s.slice(0, k).reduce((a, b) => a + b, 0) / Math.max(1, s.reduce((a, b) => a + b, 0)); })(),
    costBefore: burst ? win(warm, burst[0]) : null, costDuring: burst ? win(burst[0], burst[1]) : null, costAfter: burst ? win(burst[1], ticks) : null,
    failsDead: m.failsDead, handoverPuts: m.handoverPuts, deadShelfPolls: dyingShelf >= 0 ? shelf[dyingShelf].polls : 0,
    hostilePolls: hostile != null ? shelf[hostile].polls : 0, perTick, dyingShelf, items: items.length,
  };
}
/** the busiest normal shelf by how many nodes reach it */
export function topShelf(world) { const c = new Array(world.shelves).fill(0); for (const n of world.nodes) for (const s of n.reach) if (s !== world.radio) c[s]++; return c.indexOf(Math.max(...c)); }
export { median, pct };
