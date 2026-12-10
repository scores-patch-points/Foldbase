#!/usr/bin/env node
// run.mjs: the scenarios of netsim.mjs, several seeds each, printed as tables.
//   node tools/netsim/run.mjs [--nodes 1000] [--ticks 1200] [--seeds 3] [--only frontier,burst,radio,death,hostile]
// Split for every number: exploratory (a model, a few seeds, no held-out set). A figure is a mean over seeds; "±" is the half-range across them, not a confidence interval.
// Arms are PAIRED by seed (the same world and the same random stream), so a difference between two arms is tighter than the two half-ranges suggest: the 'paired' scenarios report it per seed.
import { build, run, ARMS, T } from './netsim.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => (x.startsWith('--') ? [...a, [x.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]] : a), []));
const nodes = Number(args.nodes || 1000), ticks = Number(args.ticks || 1200), seeds = Number(args.seeds || 3), only = String(args.only || 'frontier,burst,radio,death,hostile').split(',');
const ARM_LIST = ['F', 'U', 'A', 'P', 'S', 'S5', 'D', 'V', 'VD', 'UR', 'PR', 'SR', 'DR', 'VR'];
const mk = (extra = {}) => Array.from({ length: seeds }, (_, i) => build({ nodes, spaces: Math.max(10, Math.round(nodes * 0.06)), shelves: Math.max(8, Math.round(nodes / 40)), seed: i + 1, ...extra }));
const worlds = mk();
const many = (opts) => worlds.map((w, i) => run(w, { ticks, seed: 100 + i, ...opts }));
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
// p95 against cost, between two measured points: on log-log axes (latency falls about as 1/rate; a straight line between two points of a convex curve lies above it and flatters whichever arm is read where the points are far apart)
const interp = (points, cost) => { const p = [...points].filter((q) => q[0] > 0 && q[1] > 0).sort((a, b) => a[0] - b[0]); if (p.length < 2 || cost < p[0][0] || cost > p.at(-1)[0]) return null; for (let i = 1; i < p.length; i++) if (cost <= p[i][0]) { const u = Math.log(cost / p[i - 1][0]) / Math.log(p[i][0] / p[i - 1][0]); return Math.exp(Math.log(p[i - 1][1]) + u * (Math.log(p[i][1]) - Math.log(p[i - 1][1]))); } return null; };
const f = (xs, d = 2) => { const m = mean(xs), h = (Math.max(...xs) - Math.min(...xs)) / 2; return `${m.toFixed(d)}${seeds > 1 ? ` ±${h.toFixed(d)}` : ''}`; };
const col = (key) => (rs) => f(rs.map((r) => r[key]));
const table = (title, head, rows) => { console.log(`\n### ${title}\n\n| ${head.join(' | ')} |\n|${head.map(() => '---').join('|')}|`); for (const r of rows) console.log(`| ${r.join(' | ')} |`); };
console.log(`netsim: ${nodes} nodes, ${worlds[0].shelves} shelves (one a radio), ${worlds[0].spaces.length} spaces, ${ticks} ticks, ${seeds} seeds. Typed gaps: ${JSON.stringify(T)}`);

if (only.includes('frontier')) {
  // equal COST, not equal limit: each arm over a range of budgets, then the p95 latency each one reaches at the same requests per device per tick
  const pts = {};
  const rows = [];
  for (const arm of ARM_LIST) for (const c of [0.1, 0.2, 0.4, 0.8]) {
    const rs = many({ arm, c });
    (pts[arm] ||= []).push([mean(rs.map((r) => r.requestsPerNodeTick)), mean(rs.map((r) => r.p95))]);
    rows.push([arm, c, f(rs.map((r) => r.requestsPerNodeTick), 3), f(rs.map((r) => r.p50), 1), f(rs.map((r) => r.p95), 1), f(rs.map((r) => r.undelivered * 100), 2)]);
  }
  table('Steady state: cost against latency', ['arm', 'budget c', 'requests / device / tick', 'p50 (ticks)', 'p95 (ticks)', 'undelivered %'], rows);
  const at = (arm, cost) => interp(pts[arm], cost);
  const costs = [0.3, 0.45, 0.6];
  table('p95 latency at the same cost (interpolated on log-log axes; blank = outside that arm\'s range)', ['requests / device / tick', ...ARM_LIST], costs.map((k) => [k, ...ARM_LIST.map((a) => { const v = at(a, k); return v == null ? '' : v.toFixed(1); })]));
  const rs = ['F', 'U', 'S', 'D', 'V', 'VD'].map((arm) => [arm, many({ arm })]);
  table('Do hubs form? (at c = 0.4)', ['arm', 'attention Gini over shelves', 'carrier Gini', 'top 5% of carriers do'], rs.map(([arm, r]) => [arm, col('attentionGini')(r), col('carrierGini')(r), f(r.map((x) => x.topCarrierShare * 100), 1) + ' %']));
}
if (only.includes('burst')) {
  const b = [Math.floor(ticks * 0.4), Math.floor(ticks * 0.6), 8];
  table('Self-regulation: a burst of activity (x8 for 20% of the run)', ['arm', 'cost before', 'cost during', 'during / before', 'cost after', 'p95 latency'], ['F', 'A', 'S', 'V', 'UR', 'PR', 'SR', 'DR', 'VR'].map((arm) => { const r = many({ arm, burst: b }); return [arm, f(r.map((x) => x.costBefore), 3), f(r.map((x) => x.costDuring), 3), f(r.map((x) => x.costDuring / x.costBefore), 2), f(r.map((x) => x.costAfter), 3), f(r.map((x) => x.p95), 1)]; }));
}
if (only.includes('radio')) {
  table('A shared radio shelf (capacity 2 requests a tick, shared by ~6% of devices)', ['arm', 'radio polls failed %', 'radio devices p95', 'radio devices undelivered %', 'ordinary devices p95'], ['F', 'U', 'A', 'S', 'V', 'UR', 'PR', 'SR', 'VR'].map((arm) => { const r = many({ arm, radioCap: 2 }); return [arm, f(r.map((x) => x.radio.failRate * 100), 1), f(r.map((x) => x.radio.p95), 1), f(r.map((x) => x.radio.undelivered * 100), 1), f(r.map((x) => x.p95), 1)]; }));
}
if (only.includes('death')) {
  const at = Math.floor(ticks / 2), rows = [];
  for (const arm of ['F', 'A', 'S', 'V']) for (const mode of ['none', 'abrupt', 'graceful']) {
    const r = many({ arm, die: mode === 'none' ? null : { at, mode, window: Math.floor(ticks / 12) } });
    rows.push([arm, mode, f(r.map((x) => x.undelivered * 100), 2), f(r.map((x) => x.undeliveredSurvivors * 100), 2), f(r.map((x) => x.p95), 1), f(r.map((x) => x.failsDead), 0), f(r.map((x) => x.handoverPuts), 0)]);
  }
  table('The busiest shelf ends (abrupt: it vanishes; graceful: a closing mark, trails cleared, its objects handed over)', ['arm', 'ending', 'undelivered % (all)', 'undelivered % (devices with another shelf)', 'p95', 'requests wasted on the dead shelf', 'objects handed over'], rows);
}
if (only.includes('hostile')) {
  const rows = [];
  for (const [arm, distrust] of [['A', true], ['S', false], ['S', true], ['D', false], ['V', false], ['V', true], ['VD', false], ['VD', true], ['P', true]]) {
    const r = worlds.map((w, i) => run(w, { arm, ticks, seed: 100 + i, hostile: (() => { const c = new Array(w.shelves).fill(0); for (const n of w.nodes) for (const s of n.reach) if (s !== w.radio) c[s]++; return c.indexOf(Math.max(...c)); })(), distrust }));
    rows.push([arm, distrust ? 'stops after 3 failed hints' : 'keeps following', f(r.map((x) => x.undelivered * 100), 2), f(r.map((x) => x.p95), 1), f(r.map((x) => x.requestsPerNodeTick), 3)]);
  }
  table('A lying shelf (claims the highest activity, serves nothing)', ['arm', 'trace followed', 'undelivered %', 'p95', 'requests / device / tick'], rows);
}

// PAIRED, at equal cost: for every seed, the arm's p95 (and undelivered %) is set against the baseline A read at the SAME cost on A's own curve for that seed. Negative = the arm is better. "better in k of N" counts seeds.
const paired = (label, ws, arms, budgets) => {
  const base = [0.1, 0.15, 0.2, 0.3, 0.4, 0.6, 0.8], runs = (arm, c) => ws.map((w, i) => run(w, { arm, c, ticks, seed: 100 + i }));
  const A = base.map((c) => runs('A', c)), rows = [];
  for (const arm of arms) for (const c of budgets) {
    const rs = runs(arm, c), dP = [], dU = [], rel = [];
    rs.forEach((r, i) => { const pts = base.map((_, j) => [A[j][i].requestsPerNodeTick, A[j][i].p95]), ptsU = base.map((_, j) => [A[j][i].requestsPerNodeTick, A[j][i].undelivered * 100]); const a = interp(pts, r.requestsPerNodeTick); if (a == null) return; dP.push(r.p95 - a); rel.push((r.p95 - a) / a * 100); const q = [...ptsU].sort((x, y) => x[0] - y[0]); for (let k = 1; k < q.length; k++) if (r.requestsPerNodeTick <= q[k][0]) { const u = (r.requestsPerNodeTick - q[k - 1][0]) / (q[k][0] - q[k - 1][0]); dU.push(r.undelivered * 100 - (q[k - 1][1] + u * (q[k][1] - q[k - 1][1]))); break; } });
    if (dP.length) rows.push([arm, c, mean(rs.map((r) => r.requestsPerNodeTick)).toFixed(3), `${mean(dP).toFixed(1)} (${mean(rel).toFixed(0)}%)`, `${dP.filter((x) => x < 0).length} of ${dP.length}`, mean(dU).toFixed(2), `${dU.filter((x) => x < 0).length} of ${dU.length}`]);
  }
  table(`Paired at equal cost against A: ${label}`, ['arm', 'budget c', 'requests / device / tick', 'p95 difference, ticks (and %)', 'p95 better in', 'undelivered difference, points', 'undelivered better in'], rows);
};
if (only.includes('fair')) {
  // who pays when a device spends less? p95 by how busy the SPACE is (spaces are ranked by their share of the news; thirds). Regulation might win the overall p95 by serving the busy and starving the quiet.
  const rows = [];
  for (const [arm, c] of [['A', 0.2], ['A', 0.3], ['A', 0.4], ['UR', 0.4], ['PR', 0.4], ['SR', 0.4], ['VR', 0.4], ['U', 0.4]]) {
    const r = many({ arm, c, rate: Number(args.rate || 0.5) });
    rows.push([arm, c, f(r.map((x) => x.requestsPerNodeTick), 3), f(r.map((x) => x.p95ByActivity[0]), 1), f(r.map((x) => x.p95ByActivity[1]), 1), f(r.map((x) => x.p95ByActivity[2]), 1), f(r.map((x) => x.p95), 1)]);
  }
  table(`Who pays: p95 latency by how busy the space is (${args.rate || 0.5} items a tick)`, ['arm', 'budget c', 'requests / device / tick', 'busiest third of spaces', 'middle third', 'quietest third', 'all'], rows);
}
if (only.includes('paired')) paired(`the standard world (${seeds} seeds)`, worlds, ['U', 'P', 'S', 'S5', 'V', 'VD', 'UR', 'PR', 'SR', 'DR', 'VR'], [0.2, 0.4, 0.8]);
if (only.includes('paired-lindy')) { paired(`the standard world (${seeds} seeds)`, worlds, ['PR', 'LR'], [0.2, 0.4, 0.8, 1.6]); paired(`a world where every device reaches 4 shelves (${seeds} seeds)`, mk({ reachCuts: [0, 0, 0], radioFrac: 0 }), ['PR', 'LR'], [0.2, 0.4, 0.8, 1.6]); }
if (only.includes('paired-rich')) paired(`a world where every device reaches 4 shelves and none is radio-only (${seeds} seeds): the most room for trails to allocate`, mk({ reachCuts: [0, 0, 0], radioFrac: 0 }), ['U', 'P', 'S', 'S5', 'V', 'VD', 'UR', 'PR', 'SR', 'DR', 'VR'], [0.2, 0.4, 0.8]);

// WHICH SETTINGS MAKE A DIFFERENCE? The pacer's typed gaps are moved one at a time (halved and doubled) in arm PR, and each move is set against a null: the SAME configuration
// again with a different random stream (same worlds). A setting makes a difference only if its effect is the same sign in EVERY seed and larger than every draw of the null (the suite's
// regional-null rule: no significance level, the number of seeds is the resolution). Two effects are asked about apart:
//   cost      does it move how many requests the device spends (it is a DIAL: a preference that slides along the frontier)?
//   frontier  does it change the p95 reached at the SAME cost (does it make the rule better or worse, not just cheaper or dearer)?
// A setting that does neither is SLACK: it can be dropped from the list of things anyone sets. One that only moves cost is a DIAL: its value is a preference, stays declared.
// One that moves the frontier is CORE: its value matters and has to be measured from the material.
if (only.includes('sweep')) {
  const arm = 'PR', budgets = [0.1, 0.2, 0.4, 0.8], C = 0.4;
  const go = (tune, c, sd = 100) => worlds.map((w, i) => run(w, { arm, c, tune, ticks, seed: sd + i }));
  const curve = budgets.map((c) => go({}, c)), base = curve[budgets.indexOf(C)];
  const relOf = (key) => (r, i) => { const a = interp(budgets.map((_, j) => [curve[j][i].requestsPerNodeTick, curve[j][i][key]]), r.requestsPerNodeTick); return a == null ? null : ((r[key] - a) / a) * 100; };
  const rel = relOf('p95'), relM = relOf('meanLat');   // the p95 of a run is noisy (a few hundred items); the mean latency is quieter, so both are asked
  const costOf = (rs) => rs.map((r, i) => ((r.requestsPerNodeTick - base[i].requestsPerNodeTick) / base[i].requestsPerNodeTick) * 100);
  const nul = go({}, C, 300), nulRel = nul.map(rel), nulRelM = nul.map(relM), nulCost = costOf(nul);
  const maxAbs = (xs) => Math.max(...xs.filter((x) => x != null).map(Math.abs));
  const same = (xs) => xs.every((x) => x > 0) || xs.every((x) => x < 0);
  const rows = [];
  for (const [key, vals] of [['fast', [10, 40]], ['slow', [100, 400]], ['gMin', [0.125, 0.5]], ['gaps', [8, 32]], ['halfLifeStart', [15, 60]], ['offset', [0.1, 0.4]]]) for (const v of vals) {
    const rs = go({ [key]: v }, C), dR = rs.map(rel), ok = dR.filter((x) => x != null), dM = rs.map(relM), okM = dM.filter((x) => x != null), dC = costOf(rs);
    const frontP = ok.length === dR.length && same(ok) && Math.abs(mean(ok)) > maxAbs(nulRel), frontM = okM.length === dM.length && same(okM) && Math.abs(mean(okM)) > maxAbs(nulRelM), front = frontP || frontM, cost = same(dC) && Math.abs(mean(dC)) > maxAbs(nulCost);
    rows.push([key, `${v} (default ${({ fast: 20, slow: 200, gMin: 0.25, gaps: 16, halfLifeStart: 30, offset: 0.2 })[key]})`, `${mean(dC).toFixed(1)}%`, cost ? 'yes' : 'no', ok.length ? `${mean(ok).toFixed(1)}%` : '-', okM.length ? `${mean(okM).toFixed(1)}% (${okM.filter((x) => x < 0).length} of ${okM.length} better)` : '-', front ? 'yes' : 'no', front ? 'CORE' : cost ? 'DIAL' : 'SLACK']);
  }
  console.log(`\nnull: the default again with another random stream. Over ${seeds} draws the largest cost change is ${maxAbs(nulCost).toFixed(1)}%, the largest equal-cost p95 change is ${maxAbs(nulRel).toFixed(1)}% and the largest equal-cost mean-latency change is ${maxAbs(nulRelM).toFixed(1)}%.`);
  table(`Which settings make a difference (arm PR at c = ${C}, ${seeds} seeds, one setting moved at a time)`, ['setting', 'value', 'cost change', 'beats the null on cost', 'equal-cost p95 change', 'equal-cost mean-latency change', 'beats the null on the frontier (p95 or mean)', 'reading'], rows);
}
