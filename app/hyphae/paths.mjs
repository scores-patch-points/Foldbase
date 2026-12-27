// paths.mjs: which things to lay together, from what is read after what. Pure: it proposes and moves nothing. PATHS.md has the reasons and the tests.
import { bootstrapSpread } from '../commons-dmd.mjs';

/** things joined end to end where one is read after the other more often than their numbers alone would give: [[a, b, c], ...], most surprising join first, each thing in one path */
export function paths(reads) {
  const n = new Map(), c = new Map(), joins = [];
  for (const x of reads) n.set(x, (n.get(x) || 0) + 1);
  for (let i = 1; i < reads.length; i++) if (reads[i] !== reads[i - 1]) { let m = c.get(reads[i - 1]); if (!m) c.set(reads[i - 1], m = new Map()); m.set(reads[i], (m.get(reads[i]) || 0) + 1); }
  for (const [a, m] of c) for (const [b, k] of m) { const e = n.get(a) * n.get(b) / reads.length; if (k > e) joins.push({ a, b, s: k * Math.log(k / e) - (k - e) }); }
  const next = new Map(), prev = new Map(), end = new Map();   // end: the other end of the path that starts or stops here
  for (const { a, b } of joins.sort((p, q) => q.s - p.s)) {
    if (next.has(a) || prev.has(b) || end.get(a) === b) continue;   // the last: it would close a ring
    next.set(a, b); prev.set(b, a);
    const first = end.get(a) ?? a, last = end.get(b) ?? b; end.set(first, last); end.set(last, first);
  }
  return [...next.keys()].filter((a) => !prev.has(a)).map((a) => { const p = [a]; while (next.has(p.at(-1))) p.push(next.get(p.at(-1))); return p; });
}
const sum = (l) => l.reduce((n, x) => n + x, 0);
/** for each read, how many blocks it brings in, when the last `held` are remembered. blocks(x) -> the names of the blocks x lies in */
export function misses(reads, blocks, held) {
  const have = new Set();
  return reads.map((x) => { let n = 0; for (const b of blocks(x)) { if (!have.delete(b)) n++; have.add(b); if (have.size > held) have.delete(have.values().next().value); } return n; });
}
export const fetches = (...a) => sum(misses(...a));

/** what to lay together, in this order, or null: leave it. Only what makes a difference: it must save more than moving it costs and more than the reads vary by themselves.
 *  Learned on the first half of `reads`. Each group is chosen by itself on the next quarter, if it saves what moving it costs: a group is read too seldom to be told from chance alone. What was chosen is weighed against the spread together, on the last quarter, which chose nothing (typed gap: the half and the quarters).
 *  cost(front, reads) -> for each read what it takes, with `front` laid together and the rest where it is; moving(front) -> what laying it takes, in the same unit (one block read, one written: 2) */
export function better(reads, { cost, moving }) {
  const h = Math.floor(reads.length / 2), q = Math.floor(reads.length * 3 / 4), learn = reads.slice(0, h), choose = reads.slice(h, q), confirm = reads.slice(q), n = new Map();
  for (const x of learn) n.set(x, (n.get(x) || 0) + 1);
  const long = Math.max(1, Math.ceil(Math.sqrt(confirm.length)));   // typed gap: reads in a row are judged as one run, since one read leans on the last; a run is the root of how many there are
  const use = (p) => sum(p.map((x) => n.get(x))) / p.length;
  const blocks = (l) => { const out = []; let g = [], size = 0; for (const x of l) { g.push(x); size += moving([x]); if (size >= 2) { out.push(g); g = []; size = 0; } } return g.length ? [...out, g] : out; };   // by the block: a favourite has no neighbour of its own
  const nowChoose = cost([], choose), nowConfirm = cost([], confirm); let best = null;
  for (const [way, groups] of [['habits', paths(learn).map((p) => [use(p), p]).sort((a, b) => b[0] - a[0]).map(([, p]) => p)], ['favourites', blocks([...n].sort((a, b) => b[1] - a[1]).map(([x]) => x))]]) {
    const of = new Map(groups.flatMap((g, i) => g.map((x) => [x, i]))), then = cost(groups.flat(), choose), saved = groups.map(() => 0);
    choose.forEach((x, i) => { const g = of.get(x); if (g !== undefined) saved[g] += nowChoose[i] - then[i]; });
    let had = { front: [], price: 0, takes: nowConfirm, saves: 0 };
    for (const front of [groups.filter((g, i) => saved[i] > moving(g)).flat(), groups.flat()]) {   // then all of it: where nearly every read is a habit, groups too rare to show it alone show it together. Only what it adds counts for it
      if (front.length <= had.front.length) continue;
      const takes = cost(front, confirm), price = moving(front), runs = new Array(Math.ceil(confirm.length / long)).fill(0); confirm.forEach((x, i) => { runs[Math.floor(i / long)] += had.takes[i] - takes[i]; });
      const more = sum(runs) - (price - had.price); if (more > 0 && more > bootstrapSpread(runs, sum)) had = { front, price, takes, saves: had.saves + more };
    }
    if (had.saves > (best?.saves ?? 0)) best = { way, front: had.front, saves: had.saves };
  }
  return best;
}
