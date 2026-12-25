// dmd-sites-check.mjs — does the suite's own DMD code give the right answer on the shapes the NETWORK would feed it?
// Imports the REAL modules, read-only, from paths given in the environment: a measured loop (Koopman sense) and dmdWindow (difference-that-makes-a-difference sense).
// EXPLORATORY: invented series with the shape of each site; no real traffic. A series that fools the module is a finding.
// The two libraries are handed in by whoever runs this (no default): a repo stands on its own.
const MEASURED_LOOP = process.env.MEASURED_LOOP_MODULE; // path to a measured-loop.mjs
const DMD_ACTIVATION = process.env.DMD_ACTIVATION_MODULE; // path to an activation.js exporting dmdWindow
if (!MEASURED_LOOP || !DMD_ACTIVATION) {
  console.error('TYPED GAP: set MEASURED_LOOP_MODULE and DMD_ACTIVATION_MODULE to the library files to check; there is no default.');
  process.exit(2);
}
const { makeMeasuredLoop } = await import(MEASURED_LOOP);
const { dmdWindow } = await import(DMD_ACTIVATION);

console.log('PART 1: measured-loop (growth, stillness, cycling). One number per round = how much is still unresolved.\n');
const first = (series) => { const L = makeMeasuredLoop({ ceiling: 64 }); const trace = []; for (const x of series) { L.push(x); const v = L.verdict(); trace.push(v.verdict); if (!v.continue) return { stopAt: L.rounds.length, verdict: v.verdict, trace }; } return { stopAt: null, verdict: 'never stopped', trace }; };
const cases = [
  ['hole shelf: entries it still lacks after each repair round',      [10, 10, 10, 10, 10],            'stop early: it is not mending'],
  ['honest SLOW shelf, mends after a delay',                          [10, 10, 6, 2, 0],               'keep going, then resolved (a stop at round 2 is a FALSE ALARM)'],
  ['honest shelf, mends from the first round',                        [10, 7, 4, 2, 0],                'keep going, then resolved'],
  ['flapping route: failures in the last 4 calls, visit by visit',    [3, 1, 3, 1, 3, 1],              'stop: cycling'],
  ['flood: one box\'s size per window, doubling',                     [1, 2, 4, 8, 16],                'stop: diverging'],
  ['noisy backlog with no trend (real data is noisy)',                [10, 9, 10, 11, 10, 9, 10, 10],  'stop: nothing moving'],
  ['noisy backlog that IS mending',                                   [12, 10, 11, 8, 9, 6, 5, 3],     'keep going'],
];
for (const [name, s, want] of cases) { const r = first(s); console.log(`${name}\n   series ${JSON.stringify(s)}\n   verdict by round: ${r.trace.join(' > ')}\n   stops at round ${r.stopAt ?? '-'} as "${r.verdict}"      wanted: ${want}\n`); }

console.log('PART 2: dmdWindow (shallowest depth of the material that already gives the whole\'s conclusion).\n');
// (a) a DISCRETE conclusion: is this route usually answering? candidates are the depths worth testing (declared by the caller: dmdWindow refuses to guess them)
const rng = (seed) => { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
const R = rng(7);
const usually = (obs) => (obs.reduce((s, x) => s + x, 0) / obs.length >= 0.5 ? 'answers' : 'silent');
const steady = Array.from({ length: 128 }, () => (R() < 0.9 ? 1 : 0));
const shifted = [...Array.from({ length: 96 }, () => (R() < 0.9 ? 1 : 0)), ...Array.from({ length: 32 }, () => (R() < 0.05 ? 1 : 0))];
const cand = [2, 4, 8, 16, 32, 64];
for (const [name, obs] of [['route that always behaves (90% answers, 128 calls)', steady], ['route that behaved for 96 calls then went dark for 32', shifted]]) {
  const w = dmdWindow(obs, usually, { candidates: cand });
  console.log(`(a) discrete: ${name}\n    whole says "${usually(obs)}"; result ${JSON.stringify({ window: w.window, gap: w.gap ?? null, tried: w.tried })}\n`);
}
// (b) a CONTINUOUS conclusion: a timeout (95th percentile of round trips). Default equality is exact, so nothing ever agrees.
const ln = () => Math.exp(Math.log(200) + 0.6 * Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(2 * Math.PI * R()));
const rtt = Array.from({ length: 256 }, ln);
const p95 = (obs) => { const s = [...obs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))]; };
const bigCand = [8, 16, 32, 64, 128];
const exact = dmdWindow(rtt, p95, { candidates: bigCand });
console.log(`(b) continuous, default exact equality: ${JSON.stringify({ window: exact.window, gap: exact.gap ?? null })}   <- exact equality of a quantile never holds on noisy data: a hidden hand-set number would have to be added`);
const boot = Array.from({ length: 400 }, () => p95(Array.from({ length: rtt.length }, () => rtt[Math.floor(R() * rtt.length)])));
const mean = boot.reduce((s, x) => s + x, 0) / boot.length, sd = Math.sqrt(boot.reduce((s, x) => s + (x - mean) ** 2, 0) / boot.length);
const tol = dmdWindow(rtt, p95, { candidates: bigCand, equal: (a, b) => Math.abs(a - b) <= sd });
console.log(`(b) continuous, tolerance DERIVED from the material (the bootstrap spread of the whole's own p95 = ${sd.toFixed(1)} ms): ${JSON.stringify({ window: tol.window, gap: tol.gap ?? null })}   whole p95 = ${p95(rtt).toFixed(0)} ms`);
