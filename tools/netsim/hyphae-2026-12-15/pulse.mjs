// Pulse and DMD simulation for pulse-prereg.md. EXPLORATORY. Uses the repo's own dmdValue/p95 (app/commons-dmd.mjs).
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const { dmdValue, p95, mulberry32 } = await import(pathToFileURL('/Users/mlacy/Foldbase/app/commons-dmd.mjs').href);

const M = 40, D = 4000, BIN = 10, REPS = 4, T0 = 5, SHAPE_BIN = 50;
const exp = (r, mean) => -Math.log(1 - r()) * mean;
const gauss = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
const sd = (xs) => { const m = mean(xs); return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, xs.length - 1)); };
const median = (xs) => { const a = [...xs].sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : NaN; };

function device(r) {
  const lo = 0.02 * Math.exp(r() * 1.6), hi = lo * 10, ev = []; let t = 0, hiState = false, until = exp(r, 200);
  while (t < D) {
    const rate = hiState ? hi : lo, dt = exp(r, 1 / rate);
    if (t + dt >= until) { t = until; hiState = !hiState; until = t + exp(r, hiState ? 50 : 200); continue; }
    t += dt; if (t < D) ev.push(t);
  }
  return ev;
}
const binCounts = (times, w, upto = D) => { const n = Math.ceil(upto / w), c = new Array(n).fill(0); for (const t of times) if (t < upto) c[Math.min(n - 1, Math.floor(t / w))]++; return c; };
const demandP95 = (ev, upto) => { const s = binCounts(ev, BIN, upto); const v = dmdValue(s, p95, { frame: { route: 'own', conclusion: 'demand p95', for: 'this device' }, draws: 99 }); return v.value == null ? Math.max(1, p95(s)) : Math.max(1, v.value); };
const dmdWindowUnits = (ev) => { const s = binCounts(ev, BIN); const v = dmdValue(s, p95, { frame: { route: 'own', conclusion: 'demand p95', for: 'this device' }, draws: 99 }); return v.window ? v.window * BIN : 100; };

/** ticks at a (possibly changing) interval, jittered 10%, with a random phase */
function ticks(r, intervalAt) { const out = []; let t = r() * intervalAt(0); while (t < D) { out.push(t); t += intervalAt(t) * (1 + (r() * 0.2 - 0.1)); } return out; }
const nextAfter = (arr, x) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] >= x) hi = m; else lo = m + 1; } return arr[lo]; };

function stream(strategy, ev, r, shelf, ctx) {
  const lambda = Math.max(ev.length / D, 1e-4);
  switch (strategy) {
    case 'S0': return { obs: ev.map((t) => t + r() * 0.01), lat: 0 };
    case 'S1': { const o = ev.map((t) => t + exp(r, 10 / lambda)); return { obs: o.sort((a, b) => a - b), lat: 10 / lambda }; }
    case 'S2': case 'S2b': {
      const tk = ticks(r, () => T0); let obs = tk;
      if (strategy === 'S2b') { obs = []; let prev = 0, j = 0; for (const t of tk) { let any = false; while (j < ev.length && ev[j] <= t) { if (ev[j] > prev) any = true; j++; } if (any) obs.push(t); prev = t; } }
      const lat = ev.map((t) => (nextAfter(obs, t) ?? D) - t); return { obs, lat: mean(lat) };
    }
    case 'S3': case 'S4': {
      const Ti = BIN / ctx.d95; const f = strategy === 'S4' ? Math.exp(0.5 * gauss(r)) : 1;
      const tk = ticks(r, () => Ti * f); const lat = ev.map((t) => (nextAfter(tk, t) ?? D) - t); return { obs: tk, lat: mean(lat) };
    }
    case 'S5': {
      const W = ctx.W, cum = ev;
      const rate = (t) => { let lo = 0, hi = cum.length; const f = (x) => { let a = 0, b = cum.length; while (a < b) { const m = (a + b) >> 1; if (cum[m] <= x) a = m + 1; else b = m; } return a; }; return (f(t) - f(Math.max(0, t - W))) / W; };
      const tk = ticks(r, (t) => 1 / Math.max(2 * rate(t), 0.1)); const lat = ev.map((t) => (nextAfter(tk, t) ?? D) - t); return { obs: tk, lat: mean(lat) };
    }
    case 'S6': case 'S7': {
      const EP = 500; const out = []; let lat = [];
      for (let e = 0; e * EP < D; e++) {
        ctx.ep ??= {}; const d95 = e === 0 ? ctx.d95 : (ctx.ep[e] ??= demandP95(ev, e * EP)), cls = 2 ** Math.round(Math.log2(d95));
        const lvl = strategy === 'S7' ? cls * [0.5, 1, 2][Math.floor(r() * 3)] : cls, Ti = BIN / Math.max(1, lvl);
        let t = e * EP + r() * Ti; while (t < (e + 1) * EP && t < D) { out.push(t); t += Ti * (1 + (r() * 0.2 - 0.1)); }
      }
      const l = ev.map((t) => (nextAfter(out, t) ?? D) - t); return { obs: out, lat: mean(l) };
    }
  }
}

const pearson = (a, b) => { const ma = mean(a), mb = mean(b), sa = sd(a), sb = sd(b); if (!sa || !sb) return 0; let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - ma) * (b[i] - mb); return s / ((a.length - 1) * sa * sb); };
const gapOf = (obs) => { const g = []; for (let i = 1; i < obs.length; i++) g.push(obs[i] - obs[i - 1]); return median(g); };

function attack(A, B) {
  const n = A.length, cadA = A.map((o) => gapOf(o)), cadB = B.map((o) => gapOf(o)), shA = A.map((o) => binCounts(o, SHAPE_BIN)), shB = B.map((o) => binCounts(o, SHAPE_BIN));
  const acc = (score) => { const pairs = []; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) pairs.push([score(i, j), i, j]); pairs.sort((x, y) => y[0] - x[0]); const ua = new Set(), ub = new Set(); let right = 0; for (const [, i, j] of pairs) { if (ua.has(i) || ub.has(j)) continue; ua.add(i); ub.add(j); if (i === j) right++; } return right / n; };
  const cad = (i, j) => (cadA[i] > 0 && cadB[j] > 0 ? -Math.abs(Math.log(cadA[i]) - Math.log(cadB[j])) : -9);
  const shp = (i, j) => pearson(shA[i], shB[j]);
  return { cadence: acc(cad), shape: acc(shp), both: acc((i, j) => shp(i, j) + 0.5 * cad(i, j)) };
}

const strategies = ['S0', 'S1', 'S2', 'S2b', 'S3', 'S4', 'S5', 'S6', 'S7'];
const agg = Object.fromEntries(strategies.map((s) => [s, { cadence: [], shape: [], both: [], best: [], leak: [], lat: [], msgs: [], rate: [] }]));
for (let rep = 0; rep < REPS; rep++) {
  const r = mulberry32(1000 + rep), devs = Array.from({ length: M }, () => device(r));
  const ctx = devs.map((ev) => ({ d95: demandP95(ev, D), W: dmdWindowUnits(ev) }));
  for (const s of strategies) {
    const A = [], Bs = [], lat = [], leaks = [], msgs = [];
    devs.forEach((ev, i) => {
      const a = stream(s, ev, r, 'A', ctx[i]), b = stream(s, ev, r, 'B', ctx[i]);
      A.push(a.obs); Bs.push(b.obs); lat.push((a.lat + b.lat) / 2); msgs.push(a.obs.length / Math.max(1, ev.length));
      leaks.push(pearson(binCounts(a.obs, SHAPE_BIN), binCounts(ev, SHAPE_BIN)));
    });
    const res = attack(A, Bs), g = agg[s];
    g.cadence.push(res.cadence); g.shape.push(res.shape); g.both.push(res.both); g.best.push(Math.max(res.cadence, res.shape, res.both));
    g.leak.push(mean(leaks)); g.lat.push(mean(lat)); g.msgs.push(median(msgs)); g.rate.push(mean(A.map((o) => o.length / D * 1000)));
  }
}
const row = (s) => { const g = agg[s], f = (x, d = 3) => +mean(x).toFixed(d); const se = (x) => +(sd(x) / Math.sqrt(x.length)).toFixed(3); return { variant: s, accBest: f(g.best), accBestSE: se(g.best), accCadence: f(g.cadence), accShape: f(g.shape), timesChance: +(mean(g.best) / (1 / M)).toFixed(1), rateLeakCorr: f(g.leak, 2), meanAddedDelay: +mean(g.lat).toFixed(1), messagesPerRealEventMedian: +mean(g.msgs).toFixed(1), messagesPer1000Units: +mean(g.rate).toFixed(0) }; };
const out = { stamp: 'exploratory, simulated, M=40, 4 reps, seeded', chance: 1 / M, rows: strategies.map(row) };
fs.writeFileSync('/private/tmp/claude-501/s/652665459944/scratchpad/pulse-results.json', JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
process.exit(0);
