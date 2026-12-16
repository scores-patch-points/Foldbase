#!/usr/bin/env node
// commons-sim.mjs — a MODEL of the stigmergic design in foldbase-commons-design.md. It is not a measurement of Foldbase.
//
// Run:  node commons-sim.mjs [seeds]        (default 12; same worlds across policies, so every comparison is paired)
//
// The world (all of it a typed gap: hand-built, not measured from real use):
//   24 devices in 4 households of 6. Each household has a laptop that is always on (3 of the 4 households), the rest are phones that
//   are awake about a third of the time. Two phones travel between households every ~17 minutes (couriers).
//   3 blind relays reachable over the internet. Devices in the same household reach each other while both are awake (Bluetooth/LAN-like,
//   90% of attempts succeed). One tick is one 2.5 s pass, the engine's own timer. Horizon: 6 hours.
//   Scenarios: quiet (almost nothing is written: this is idle cost), outage (internet down for hours 2 to 4),
//   outage+hole (the same, plus relay 0 silently drops every entry written in household 1: put succeeds, the entry never appears).
//
// The policies. Every one of them writes at once to every route that answers (that is the engine today and it is not touched),
// and every one backs a route off after two misses by doubling the wait to 64 passes (route-memory.mjs today).
//   A    the engine as measured on 2026-12-09: every awake device contacts every route every pass, 6 listings per contact.
//   A1   the same with one listing per pass (the simplest fix, no stigmergy: what `listedOnce` does on lora: routes).
//   B*   a route's revisit interval is its own trail: doubles on every empty contact, drops to one pass on news, ceiling C passes (typed gap).
//        A new neighbour appearing is an event: contact at once. A repair that does not stick is retried on a doubling wait (sanction ladder).
//   P64  B64 without the ladder (to see what the pacing alone does).
//   N64  the NULL for B64: same code, but each route is given the interval of a random OTHER route, so the trail carries no information.
//        If B64 does not beat N64, what the trail knows is not doing the work.
// Nothing here knows the whole: a device keeps only its own per-route intervals and its own repair records. No device reads another's.

const SEEDS = Number(process.argv[2] || 12);
const HORIZON = 8640, OUT = [2880, 5760], TICK_S = 2.5;
const NC = 4, PER = 6, ND = NC * PER, NR = 3, W = 8, MAXE = W * 32, Q_LINK = 0.9;

function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const has = (b, i) => (b[i >> 5] >>> (i & 31)) & 1;
const add = (b, i) => { b[i >> 5] |= (1 << (i & 31)); };
function* diff(a, b) { for (let w = 0; w < W; w++) { let x = a[w] & ~b[w]; while (x) { const bit = x & -x; yield (w << 5) + 31 - Math.clz32(bit); x ^= bit; } } }
const med = (v) => { v = v.filter((x) => Number.isFinite(x)).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : NaN; };
const pct = (v, p) => { v = v.filter((x) => Number.isFinite(x)).sort((a, b) => a - b); return v.length ? v[Math.min(v.length - 1, Math.floor(v.length * p))] : NaN; };

const POL = {
  A:   { lists: 6, kind: 'poll' },
  A1:  { lists: 1, kind: 'poll' },
  B8:  { lists: 1, kind: 'trail', C: 8,  ladder: true },
  B16: { lists: 1, kind: 'trail', C: 16, ladder: true },
  B64: { lists: 1, kind: 'trail', C: 64, ladder: true },
  B64c:{ lists: 1, kind: 'trail', C: 64, ladder: true, canary: true },
  P64: { lists: 1, kind: 'trail', C: 64, ladder: false },
  N64: { lists: 1, kind: 'trail', C: 64, ladder: true, shuffle: true },
};
const SCEN = {
  quiet:  { writeP: 1 / 30000, outage: false, hole: false },
  outage: { writeP: 1 / 800,   outage: true,  hole: false },
  hole:   { writeP: 1 / 800,   outage: true,  hole: true  },
};

function run(seed, scen, pol) {
  const Rw = rng(seed * 7919 + 13), Rc = rng((seed * 104729) ^ 0x9e3779b9);
  const devs = [];
  for (let i = 0; i < ND; i++) {
    const c = Math.floor(i / PER), k = i % PER;
    devs.push({ i, home: c, at: c, always: k === 0 && c < 3, courier: k === 1 && (c === 0 || c === 2), awake: false, have: new Uint32Array(W),
      next: new Map(), iv: new Map(), fails: new Map(), nextTry: new Map(), pushed: new Map(), canary: new Map(), linked: new Set(), suspectAt: null, suspect: new Set() });
  }
  for (const d of devs) d.awake = d.always || Rw() < 0.33;
  const relays = Array.from({ length: NR }, () => ({ store: new Uint32Array(W) }));
  const writerOf = [], birth = [], holders = [], clusterHold = [], tAll = [], tClu = [];
  const S = { requests: 0, transfers: 0, repeat: 0, awakeTicks: 0, localContacts: 0, localToAlways: 0 };
  const dropped = (r, e) => scen.hole && r === 0 && devs[writerOf[e]].home === 1;

  const give = (d, e, t) => {
    if (has(d.have, e)) return false;
    add(d.have, e); holders[e]++; clusterHold[e][d.home]++;
    if (holders[e] === ND) tAll[e] = t;
    const wh = devs[writerOf[e]].home; if (clusterHold[e][wh] === PER) tClu[e] = t;
    return true;
  };
  const markSuspect = (d, key, t) => { if (!d.suspect.has(key)) { d.suspect.add(key); if (d.suspectAt === null) d.suspectAt = t; } };

  function contactRelay(d, r, t, pol) {
    S.requests += pol.lists;
    const rel = relays[r]; let pulled = 0;
    for (const e of [...diff(rel.store, d.have)]) { give(d, e, t); pulled++; S.transfers++; }
    if (pol.canary && d.suspect.has(r)) { const c = d.canary.get(r); if (c !== undefined && has(rel.store, c)) d.suspect.delete(r); }   // forgiven: the one probe stuck
    let sent = 0;
    for (const e of [...diff(d.have, rel.store)]) {
      const k = r * 1000 + e, rec = d.pushed.get(k);
      if (pol.canary && d.suspect.has(r) && sent >= 1) break;       // a suspect shelf gets ONE probe per visit, not every entry
      if (pol.ladder && rec && t < rec.next) continue;              // the sanction: a repair that did not stick waits, doubling
      S.transfers++; sent++; d.canary.set(r, e);
      if (rec) { S.repeat++; rec.n++; rec.next = t + Math.min(64, 2 ** rec.n); if (rec.n >= 3) markSuspect(d, r, t); }
      else d.pushed.set(k, { n: 1, next: t + 2 });
      if (!dropped(r, e)) add(rel.store, e);
    }
    return pulled;
  }
  function contactPeer(d, v, t, pol) {
    S.requests += pol.lists; S.localContacts++; if (v.always) S.localToAlways++;
    let pulled = 0, theirs = 0;
    for (const e of [...diff(v.have, d.have)]) { give(d, e, t); pulled++; S.transfers++; }
    for (const e of [...diff(d.have, v.have)]) { give(v, e, t); theirs++; S.transfers++; }
    if (theirs && pol.kind === 'trail') v.iv.set('d' + d.i, 1), v.next.set('d' + d.i, t + 1);   // news for the other side too
    return pulled;
  }
  function pace(d, key, t, pol, news) {                           // this route's own trail sets its next visit
    let iv = news ? 1 : Math.min(pol.C, (d.iv.get(key) || 1) * 2);
    d.iv.set(key, iv);
    if (pol.shuffle) { const o = [...d.iv.values()]; iv = o[Math.floor(Rc() * o.length)]; }
    d.next.set(key, t + Math.max(1, iv));
  }
  const neighbours = (d) => devs.filter((v) => v !== d && v.awake && v.at === d.at);

  for (let t = 0; t < HORIZON; t++) {
    if (t > 0 && t % 400 === 0) for (const d of devs) if (d.courier) d.at = (d.at + 1) % NC;
    for (const d of devs) if (!d.always) { if (d.awake) { if (Rw() < 1 / 40) d.awake = false; } else if (Rw() < 1 / 80) { d.awake = true; d.next.clear(); } }
    const net = !(scen.outage && t >= OUT[0] && t < OUT[1]);
    // writes: the same for every policy, and always pushed at once to every route that answers (not touched by any policy)
    for (const d of devs) if (d.awake) {
      S.awakeTicks++;
      if (Rw() < scen.writeP && writerOf.length < MAXE) {
        const e = writerOf.length; writerOf.push(d.i); birth.push(t); holders.push(0); clusterHold.push(new Array(NC).fill(0));
        give(d, e, t);
        if (net) for (let r = 0; r < NR; r++) { S.transfers++; d.pushed.set(r * 1000 + e, { n: 1, next: t + 2 }); if (!dropped(r, e)) add(relays[r].store, e); }
        for (const v of neighbours(d)) if (Rc() < Q_LINK) { give(v, e, t); S.transfers++; }
      }
    }
    for (const d of devs) {
      if (!d.awake) { d.linked = new Set(); continue; }
      const pol = POL[CURRENT];
      const nb = neighbours(d), nbKeys = new Set(nb.map((v) => 'd' + v.i));
      // relays
      for (let r = 0; r < NR; r++) {
        const key = 'r' + r;
        if (pol.kind === 'trail' && t < (d.next.get(key) || 0)) continue;
        if ((d.fails.get(key) || 0) >= 2 && t < (d.nextTry.get(key) || 0)) continue;
        if (!net) { const f = (d.fails.get(key) || 0) + 1; d.fails.set(key, f); if (f >= 2) d.nextTry.set(key, t + 2 ** Math.min(f - 2, 6)); S.requests += 1; if (pol.kind === 'trail') d.next.set(key, t + 1); continue; }
        d.fails.set(key, 0);
        const pulled = contactRelay(d, r, t, pol);
        if (pol.kind === 'trail') pace(d, key, t, pol, pulled > 0);
      }
      // local neighbours
      for (const v of nb) {
        const key = 'd' + v.i;
        if (pol.kind === 'trail') { const fresh = !d.linked.has(key); if (!fresh && t < (d.next.get(key) || 0)) continue; }
        if (Rc() >= Q_LINK) continue;
        const pulled = contactPeer(d, v, t, pol);
        if (pol.kind === 'trail') pace(d, key, t, pol, pulled > 0);
      }
      d.linked = nbKeys;
    }
  }
  const phase = (e) => (birth[e] < OUT[0] ? 'pre' : birth[e] < OUT[1] ? 'during' : 'post');
  const lat = (arr, filt) => writerOf.map((_, e) => (filt(e) && arr[e] !== undefined ? (arr[e] - birth[e]) * TICK_S : NaN));
  const all = () => true, during = (e) => phase(e) === 'during';
  const n = writerOf.length || 1;
  const sus = devs.filter((d) => d.suspectAt !== null).map((d) => d.suspectAt * TICK_S / 60);
  return {
    reqPerAwakeHour: S.requests / (S.awakeTicks * TICK_S / 3600), transfersPerEntry: S.transfers / n, repeatPerEntry: S.repeat / n,
    cluMed: med(lat(tClu, all)), cluP95: pct(lat(tClu, all), 0.95),
    gloMed: med(lat(tAll, all)) / 60, gloP95: pct(lat(tAll, all), 0.95) / 60, gloDuringMed: med(lat(tAll, during)) / 60,
    undelivered: 100 * writerOf.filter((_, e) => tAll[e] === undefined).length / n,
    hubShare: S.localContacts ? 100 * S.localToAlways / S.localContacts : NaN, entries: writerOf.length,
    flagged: devs.filter((d) => d.suspect.has(0) && d.home !== 1).length, flagMin: med(sus),
  };
}

let CURRENT = 'A';
const results = {};
for (const sc of Object.keys(SCEN)) for (const p of Object.keys(POL)) {
  CURRENT = p; const rows = [];
  for (let s = 1; s <= SEEDS; s++) rows.push(run(s, SCEN[sc], POL[p]));
  results[`${sc}/${p}`] = rows;
}
const M = (sc, p, k) => med(results[`${sc}/${p}`].map((r) => r[k]));
const f = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '-');
const paired = (sc, p, base, k) => { const a = results[`${sc}/${p}`], b = results[`${sc}/${base}`]; let w = 0; for (let i = 0; i < a.length; i++) if (a[i][k] < b[i][k]) w++; return `${w}/${a.length}`; };

console.log(`commons-sim: ${SEEDS} seeds x ${HORIZON} passes (6 h), 24 devices. Medians over seeds. EXPLORATORY: a model of the design, not a measurement of Foldbase.\n`);
for (const sc of Object.keys(SCEN)) {
  console.log(`== scenario: ${sc}   (entries written per run, median: ${M(sc, 'A', 'entries')})`);
  console.log('policy  req/awake-h  transfers/entry  repeat-pushes/entry  household-latency s (med/p95)  global-latency min (med/p95)  never-delivered %  hub-share %');
  for (const p of Object.keys(POL)) console.log(`${p.padEnd(6)}  ${f(M(sc, p, 'reqPerAwakeHour'), 0).padStart(10)}  ${f(M(sc, p, 'transfersPerEntry'), 0).padStart(15)}  ${f(M(sc, p, 'repeatPerEntry'), 1).padStart(19)}  ${(f(M(sc, p, 'cluMed'), 0) + '/' + f(M(sc, p, 'cluP95'), 0)).padStart(28)}  ${(f(M(sc, p, 'gloMed'), 1) + '/' + f(M(sc, p, 'gloP95'), 1)).padStart(27)}  ${f(M(sc, p, 'undelivered'), 1).padStart(17)}  ${f(M(sc, p, 'hubShare'), 0).padStart(10)}`);
  if (sc === 'hole') console.log(`        devices outside household 1 that flagged relay 0 as suspect (median of 18): B64 ${f(M(sc, 'B64', 'flagged'), 0)}, P64 ${f(M(sc, 'P64', 'flagged'), 0)}; first flag after ${f(M(sc, 'B64', 'flagMin'), 0)} min`);
  console.log(`        paired vs A1, seeds where the policy used FEWER requests: ${['B8', 'B16', 'B64', 'B64c', 'N64'].map((p) => `${p} ${paired(sc, p, 'A1', 'reqPerAwakeHour')}`).join(', ')}`);
  if (sc !== 'quiet') console.log(`        paired vs A1, seeds where the policy had LOWER median global latency: ${['B8', 'B16', 'B64', 'B64c', 'N64'].map((p) => `${p} ${paired(sc, p, 'A1', 'gloMed')}`).join(', ')}`);
  if (sc === 'hole') console.log(`        paired vs A1, seeds with FEWER repeat pushes: ${['B64', 'B64c', 'P64', 'N64'].map((p) => `${p} ${paired(sc, p, 'A1', 'repeatPerEntry')}`).join(', ')}`);
  console.log();
}
