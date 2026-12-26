// A simulation, not a test: node app/test/paths-sim.mjs [seed...]. The reads are generated; no disk is touched. Criteria: app/hyphae/PATHS.md
import { better, fetches, misses, paths } from '../hyphae/paths.mjs';
const rng = (s) => () => (s = (s * 48271) % 2147483647) / 2147483647, N = 2000, LEARN = 12000, JUDGE = 6000;
const mix = (n, r) => { const a = Array.from({ length: n }, (_, i) => i); for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
/** the rule of test 3: all or nothing, taken if it saved anything at all */
function before(reads, { cost, moving }) {
  const cut = Math.floor(reads.length * 2 / 3), learn = reads.slice(0, cut), trial = reads.slice(cut), n = new Map(); for (const x of learn) n.set(x, (n.get(x) || 0) + 1);
  const use = (p) => p.reduce((t, x) => t + n.get(x), 0) / p.length, now = cost([], trial); let best = null;
  for (const front of [paths(learn).map((p) => [use(p), p]).sort((a, b) => b[0] - a[0]).flatMap(([, p]) => p), [...n].sort((a, b) => b[1] - a[1]).map(([x]) => x)]) { const saves = now - cost(front, trial) - moving(front); if (saves > (best?.saves ?? 0)) best = { front, saves }; }
  return best;
}
function world(kind, r) {
  const ids = kind === 'read as written' ? Array.from({ length: N }, (_, i) => i) : mix(N, r), out = [], fav = () => Math.floor(N * r() ** 4);
  if (kind === 'favourites') while (out.length < LEARN + JUDGE) out.push(ids[fav()]);
  else if (kind === 'random') while (out.length < LEARN + JUDGE) out.push(Math.floor(r() * N));
  else if (kind === 'a few habits') while (out.length < LEARN + JUDGE) { if (r() < 0.2) { const h = Math.floor(8 * r()); for (let i = 0; i < 12; i++) out.push(ids[h * 12 + i]); } else out.push(Math.floor(r() * N)); }
  else { let h = 0; while (out.length < LEARN + JUDGE) {   // a habit is 12 things in order; 4 habits make a job; 1 read in 10 is something else
    h = r() < 0.6 ? (h % 4 === 3 ? h - 3 : h + 1) : Math.floor(160 * r() ** 2);
    for (let i = 0; i < 12; i++) { if (r() < 0.1) out.push(Math.floor(r() * N)); out.push(ids[h * 12 + i]); }
  } }
  return out.slice(0, LEARN + JUDGE);
}
const seeds = process.argv.slice(2).map(Number), written = Array.from({ length: N }, (_, i) => i);
let worst = -Infinity;
for (const BLOCK of [4e6, 1e6, 64e3]) for (const kind of ['habits', 'favourites', 'random', 'read as written', 'a few habits']) {
  const rows = seeds.map((seed) => {
    const r = rng(seed), sizes = written.map(() => 20e3 + r() * 180e3), reads = world(kind, r), learn = reads.slice(0, LEARN), judge = reads.slice(LEARN);
    const span = (tag, at, size) => { const o = []; for (let b = Math.floor(at / BLOCK); b * BLOCK < at + size; b++) o.push(tag + b); return o; }, lay = (l, tag) => { const m = new Map(); let o = 0; for (const x of l) { m.set(x, span(tag, o, sizes[x])); o += sizes[x]; } return m; };
    const was = lay(written, 'old'), cost = (front, rs) => { const m = lay(front, 'new'); return fetches(rs, (x) => m.get(x) || was.get(x), 16e6 / BLOCK); }, moving = (front) => 2 * Math.ceil(front.reduce((n, x) => n + sizes[x], 0) / BLOCK);
    const each = (front, rs) => { const m = lay(front, 'new'); return misses(rs, (x) => m.get(x) || was.get(x), 16e6 / BLOCK); }, part = (front) => 2 * front.reduce((n, x) => n + sizes[x], 0) / BLOCK;
    const got = better(learn, { cost: each, moving: part }), old = before(learn, { cost, moving }), count = new Map(); for (const x of learn) count.set(x, (count.get(x) || 0) + 1);
    const base = cost([], judge), now = got ? cost(got.front, judge) : base; worst = Math.max(worst, now / base - 1);
    return [base, cost([...count.keys()].sort((a, b) => count.get(b) - count.get(a)), judge), now, got?.way || 'left alone', got?.front.length || 0, old?.front.length || 0, now + (got ? moving(got.front) : 0), old ? cost(old.front, judge) + moving(old.front) : base];
  });
  const mean = (i) => (rows.reduce((n, x) => n + x[i], 0) / rows.length).toFixed(0);
  console.log(`${BLOCK / 1e3} KB blocks, ${kind}: as written ${mean(0)}, popular first ${mean(1)}, chosen ${mean(2)} | beats popular ${rows.filter((x) => x[2] < x[1]).length}/${rows.length} | ${rows.map((x) => x[3]).join(', ')} | moved ${rows.map((x) => x[4]).join(' ')}, before ${rows.map((x) => x[5]).join(' ')} | with moving ${mean(6)}, before ${mean(7)}`);
}
console.log(`worst against leaving it alone: ${(worst * 100).toFixed(1)}%`);
