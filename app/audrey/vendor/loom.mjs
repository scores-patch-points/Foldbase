// penelope/organs/loom.mjs — THE ONE FORMING PASS, pure (no log, no clock, no file). The same pass is run on doings and on motifs: nothing here knows a ply.
// Weaving words (organs/WEAVING.md) beside the operators they stand for:
//   THREAD  one thing met. It carries features.
//   SHED    the threads one feature lifts apart from the rest (a cut, SEG). Two features that lift the same threads are the same shed.
//   KNOT    two sheds that coincide beyond a dealt null (CON): their overlap is less likely than the most unlikely overlap found when every shed is dealt to random threads
//           (a seeded deal; score = minus the log of the exact chance). The measure and the null are the ones the parallel-text trial uses (its `score` and dealt threshold),
//           with one floor added: the line is never below the log of the number of pairs tried.
//   MOTIF   the threads that carry both sheds of a knot (SYN): a formed group that beat the null. This is what the older files call a neuron.
//           Two features that lift exactly the same threads are one shed with two names, and that too is a knot (the fullest), so it too may make a motif.
// A MOTIF EARNS ITS PLACE BY THE DIFFERENCE IT MAKES. Knots are taken strongest first, and one is kept only when more of what it accounts for (a thread carrying a shed)
// is new than is already accounted for by motifs kept before it. So the number kept is bounded by what was met, never by a count typed in, and nothing is listed and pruned after.
// AN ID IS A PATH: a shed's id is the hash of the thread ids it lifts; a motif's id is the hash of its sheds' ids. No feature name, word or label enters an id or an ordering.
import { createHash } from "node:crypto";

export const idOf = (s) => "n" + createHash("sha256").update(s).digest("hex").slice(0, 16);
/** a seeded generator (mulberry32 over the first 8 hex of sha256 of the label) */
export function dealer(seedStr) { let a = parseInt(createHash("sha256").update(seedStr).digest("hex").slice(0, 8), 16) >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const LF = [0]; const lf = (n) => { while (LF.length <= n) LF.push(LF[LF.length - 1] + Math.log(LF.length)); return LF[n]; }; const lc = (n, k) => lf(n) - lf(k) - lf(n - k);
const lse = (t) => { let m = -Infinity; for (const x of t) if (x > m) m = x; if (m === -Infinity) return -Infinity; let s = 0; for (const x of t) s += Math.exp(x - m); return m + Math.log(s); };
/** minus log of the exact chance that two sets of sizes a and b among N share k or more */
export function over(N, a, b, k) { const den = lc(N, b), t = []; for (let i = k; i <= Math.min(a, b); i++) { if (b - i > N - a) continue; t.push(lc(a, i) + lc(N - a, b - i) - den); } const v = -lse(t); return v > 0 ? v : 0; }
/** minus log of the exact chance that they share k or fewer (expected, and absent) */
export function under(N, a, b, k) { const den = lc(N, b), t = []; for (let i = Math.max(0, a + b - N); i <= Math.min(k, a, b); i++) t.push(lc(a, i) + lc(N - a, b - i) - den); const v = -lse(t); return v > 0 ? v : 0; }
/** BOUND: a set covering more than this share starts no knot (it is ambient: ground, not figure). HALF: a knot needs half of the smaller set inside the overlap.
 *  Both are the parallel-text trial's and wake's lines, typed in there and here: a typed gap (nexus rule 13), not derived. */
export const BOUND = 0.3, HALF = 0.5;
const dealt = (r, size, N) => { const s = new Set(); while (s.size < size) s.add(Math.floor(r() * N)); return [...s]; };

/** every pair of sets (lists of positions among N) that share 2 or more and half of the smaller: calls hit(i, j, k). Returns pairs tried */
function coincide(lists, N, hit, allow = null) { const maxSet = Math.floor(BOUND * N), inv = new Map(); lists.forEach((c, i) => { if (c.length < 2 || c.length > maxSet) return; for (const u of c) { let l = inv.get(u); if (!l) inv.set(u, (l = [])); l.push(i); } });
  const cnt = new Uint32Array(lists.length); let pairs = 0;
  for (let i = 0; i < lists.length; i++) { const a = lists[i]; if (a.length < 2 || a.length > maxSet) continue; const touched = []; for (const u of a) for (const j of inv.get(u) ?? []) { if (j <= i) continue; if (cnt[j]++ === 0) touched.push(j); }
    for (const j of touched) { const k = cnt[j]; cnt[j] = 0; if (k < 2 || k < HALF * Math.min(a.length, lists[j].length) || (allow && !allow(i, j))) continue; pairs++; hit(i, j, k); } }
  return pairs; }

/**
 * pass(threads, { seed, label }) -> { sheds, motifs, info }   ("weave" is already the word for writing an entry to the log: organs/weave-mark.mjs)
 *   threads: [{ id, features: [string] }]   (a feature string is only a key to group by; it enters nothing that is kept as identity)
 *   sheds:   [{ id, threads: [index], names: [the feature strings that lift this same shed] }]
 *   motifs:  [{ id, sheds: [shed index], members: [thread index carrying every shed], score, act: { seg, con, syn } }]   act: how many sheds, the knot's score, how many knots were joined
 */
export function pass(threads, { seed, label = "" } = {}) { if (!seed) throw new TypeError("typed gap: the null is dealt: a seed is needed"); const N = threads.length, byF = new Map(); threads.forEach((u, i) => { for (const f of new Set(u.features)) { let l = byF.get(f); if (!l) byF.set(f, (l = [])); l.push(i); } });
  const byShed = new Map(); let once = 0; for (const [f, l] of byF) { if (l.length < 2) { once++; continue; } const id = idOf(`${seed}|SEG|${l.map((i) => threads[i].id).sort().join(",")}`); let c = byShed.get(id); if (!c) byShed.set(id, (c = { id, threads: l, names: [] })); c.names.push(f); }
  const sheds = [...byShed.values()].sort((x, y) => (x.id < y.id ? -1 : 1)); for (const c of sheds) c.names.sort(); const ids = sheds.map((c) => c.id), info = { threads: N, sheds: sheds.length, featuresOnce: once, threshold: null, knots: 0, formed: 0 };
  if (sheds.length < 2 || N < 4) return { sheds, motifs: [], info };
  // the dealt null: every shed dealt to random threads, the same number of them; the largest score found there is the line
  const r = dealer(`${seed}|deal|${label}`), deal = sheds.map((c) => dealt(r, c.threads.length, N)); let T = 0; info.dealtPairs = coincide(deal, N, (i, j, k) => { const s = over(N, deal[i].length, deal[j].length, k); if (s > T) T = s; });
  const lists = sheds.map((c) => c.threads), all = []; info.pairsTried = coincide(lists, N, (i, j, k) => { all.push([i, j, over(N, lists[i].length, lists[j].length, k)]); });
  // the line: the largest dealt score, or the log of the number of pairs tried when that is larger (below it one dealt pair is expected to pass by chance; a deal with no pair at all sets no line)
  info.dealtTop = +T.toFixed(4); T = Math.max(T, Math.log(Math.max(2, info.pairsTried))); const K = all.filter((x) => x[2] > T);
  // a shed lifted by two or more features is itself a coincidence of features, the fullest there can be: all of the one inside all of the other
  const maxShed = Math.floor(BOUND * N); sheds.forEach((c, i) => { if (c.names.length < 2 || c.threads.length > maxShed) return; const s = over(N, c.threads.length, c.threads.length, c.threads.length); if (s > T) K.push([i, i, s]); });
  K.sort((x, y) => y[2] - x[2] || (ids[x[0]] + ids[x[1]] < ids[y[0]] + ids[y[1]] ? -1 : 1));
  // strongest first; kept when more of what it accounts for is new than old
  const sets = new Map(), setOf = (i) => sets.get(i) ?? sets.set(i, new Set(lists[i])).get(i), told = new Map(), toldOf = (i) => told.get(i) ?? told.set(i, new Set()).get(i), byMembers = new Map();
  for (const [i, j, score] of K) { const small = lists[i].length <= lists[j].length ? i : j, big = small === i ? j : i, B = setOf(big), members = i === j ? lists[i] : lists[small].filter((u) => B.has(u)); if (members.length < 2) continue;
    const ti = toldOf(i), tj = toldOf(j); let fresh = 0; for (const u of members) { if (!ti.has(u)) fresh++; if (!tj.has(u)) fresh++; } if (fresh <= 2 * members.length - fresh) continue;
    for (const u of members) { ti.add(u); tj.add(u); } const key = members.join(","), had = byMembers.get(key); if (had) { had.sheds.push(i, j); had.joined++; } else byMembers.set(key, { sheds: [i, j], members: members.slice(), score, joined: 1 }); }
  const motifs = [...byMembers.values()].map((n) => { const cs = [...new Set(n.sheds)].sort((x, y) => (ids[x] < ids[y] ? -1 : 1)); return { id: idOf(`${seed}|SYN|${cs.map((i) => ids[i]).join(",")}`), sheds: cs, members: n.members, score: n.score, act: { seg: cs.length, con: +n.score.toFixed(4), syn: n.joined } }; }).sort((x, y) => (x.id < y.id ? -1 : 1));
  info.threshold = +T.toFixed(4); info.knots = K.length; info.formed = motifs.length; return { sheds, motifs, info }; }

/** TENSION: how much of a motif a thread carries: the share of its sheds, each weighed by how telling it is. 1 = carries all (the exact rule) */
export function tension(weights, has) { let got = 0, all = 0; weights.forEach((w, i) => { all += w; if (has[i]) got += w; }); return all ? got / all : 0; }
/** how telling a shed is: minus the log of its share of the threads */
export const telling = (size, N) => -Math.log(size / N);

/** minus log of the chance of k or more when `e` are expected and each happens on its own (Poisson; for a sum of unlike chances this overstates the tail, so it is the careful side) */
export function atLeast(k, e) { if (k <= 0) return 0; if (!(e > 0)) return Infinity; const t = [], l = Math.log(e); let top = -Infinity; for (let i = k; ; i++) { const x = -e + i * l - lf(i); if (x > top) top = x; t.push(x); if (i > e && x < top - 40) break; } const v = -lse(t); return v > 0 ? v : 0; }
/** minus log of the chance of k or fewer when `e` are expected (expected, and absent) */
export function atMost(k, e) { if (!(e > 0)) return 0; const t = [], l = Math.log(e); for (let i = 0; i <= k; i++) t.push(-e + i * l - lf(i)); const v = -lse(t); return v > 0 ? v : 0; }

/**
 * knotsAmong(shown, place, { seed, label, kin }) -> { knots: [{ a, b, rel, k, e, score }], line, tops }
 * The knots between things that showed, read from where they showed.
 *   shown: [{ id, threads: [thread number] }]      place: { sentenceOf: [thread -> sentence], textOf: [sentence -> text], next: (sentence) -> the one after it in the same text, or -1 }
 *   with   b shows on another doing of the same sentence          next   b shows in the sentence after a's (same text)
 *   amid   b shows on another doing of the same text              void   a LOOSE END: b follows a less often than expected (expected, and absent)
 * WHAT IS EXPECTED is worked out for threads dealt to random places with the places kept as they are: a long sentence or a long text holds more of everything, and two
 * motifs that share threads coincide by construction, so both are in the expectation (e) and neither can make a knot. score = minus the log of the chance of k or more
 * (or fewer) given e. THE LINE of each relation is the larger of: the largest score found when every motif's threads are dealt to random threads (seeded), and the log of
 * the number of pairs tried (below it, one pair in the deal is expected to pass by chance). kin(i, j): their showings coincide by construction (they share what is under them): no knot.
 */
export function knotsAmong(shown, place, { seed, label = "", kin = () => false } = {}) { if (!seed) throw new TypeError("typed gap: the null is dealt: a seed is needed");
  const n = shown.length, TH = place.sentenceOf.length, N = place.textOf.length, NT = 1 + place.textOf.reduce((m, t) => Math.max(m, t), -1), texts = new Set(place.textOf).size, sizeS = new Int32Array(N), sizeT = new Int32Array(NT);
  for (let u = 0; u < TH; u++) { sizeS[place.sentenceOf[u]]++; sizeT[place.textOf[place.sentenceOf[u]]]++; }
  const ms = [...new Set(sizeS)].sort((x, y) => x - y), mi = new Map(ms.map((m, i) => [m, i])), nm = new Float64Array(ms.length), nmm = ms.map(() => new Float64Array(ms.length)); let follows = 0;
  for (let s = 0; s < N; s++) { nm[mi.get(sizeS[s])]++; const x = place.next(s); if (x >= 0) { nmm[mi.get(sizeS[s])][mi.get(sizeS[x])]++; follows++; } }
  const derive = (threads) => { const inS = new Map(), inT = new Map(); for (const u of threads) { const s = place.sentenceOf[u], t = place.textOf[s]; inS.set(s, inS.has(s) ? -1 : u); inT.set(t, inT.has(t) ? -1 : u); }
    const S = [...inS.keys()], back = []; for (const s of S) if (s > 0 && place.next(s - 1) === s) back.push(s - 1);
    return { U: threads, S, back, X: [...inT.keys()], alone: [...inS.values()].filter((v) => v !== -1), aloneT: [...inT.values()].filter((v) => v !== -1) }; };
  const run = (sets, real, line) => { const tops = { with: 0, next: 0, amid: 0, void: 0 }, tried = { with: 0, next: 0, amid: 0, void: 0 }, out = [], ok = (i, j) => !real || !kin(i, j);
    const live = sets.map((x) => x.S.length >= 2 && x.S.length <= BOUND * N), liveT = sets.map((x, i) => live[i] && x.X.length >= 2 && x.X.length <= BOUND * texts), al = sets.map((x) => x.U.length / TH);
    const none = sets.map((x, i) => ms.map((m) => Math.pow(1 - al[i], m))), row = sets.map((x, i) => (live[i] ? ms.map((_, b) => { let v = 0; for (let a = 0; a < ms.length; a++) v += nmm[a][b] * (1 - none[i][a]); return v; }) : null));
    const pairMap = (A, B, lA, lB) => { const M = new Map(); shared(A, B, lA, lB, (i, j, k) => { if (i < j) M.set(i * n + j, k); }); return M; };
    const G = pairMap(sets.map((x) => x.U), sets.map((x) => x.U), live, live), sameS = pairMap(sets.map((x) => x.alone), sets.map((x) => x.alone), live, live), sameT = pairMap(sets.map((x) => x.aloneT), sets.map((x) => x.aloneT), liveT, liveT);
    // the chance that a place of m threads holds one of a and another of b: 1 - none of a - none of b + none of either - only one thread, carrying both
    const both = (m, a, b, g, noA, noB) => { const rest = 1 - a - b + g; return 1 - noA - noB + Math.pow(rest, m) - m * g * Math.pow(rest, m - 1); };
    const keep = (rel, i, j, k, e, s) => { if (s > tops[rel]) tops[rel] = s; if (line && s > line[rel]) out.push({ a: i, b: j, rel, k, e: +e.toFixed(3), score: s }); };
    shared(sets.map((x) => x.S), sets.map((x) => x.S), live, live, (i, j, c) => { if (i >= j || !ok(i, j)) return; tried.with++; const k = c - (sameS.get(i * n + j) ?? 0); if (k < 2) return; const g = (G.get(i * n + j) ?? 0) / TH; let e = 0; for (let x = 0; x < ms.length; x++) if (ms[x] > 1) e += nm[x] * both(ms[x], al[i], al[j], g, none[i][x], none[j][x]); keep("with", i, j, k, e, atLeast(k, e)); });
    const X = new Map(), eNext = (i, j) => { let e = 0; for (let b = 0; b < ms.length; b++) e += row[i][b] * (1 - none[j][b]); return e; };
    shared(sets.map((x) => x.S), sets.map((x) => x.back), live, live, (i, j, k) => { if (i === j || !ok(i, j)) return; tried.next++; X.set(i * n + j, k); if (k < 2) return; const e = eNext(i, j); keep("next", i, j, k, e, atLeast(k, e)); });
    shared(sets.map((x) => x.X), sets.map((x) => x.X), liveT, liveT, (i, j, c) => { if (i >= j || !ok(i, j)) return; tried.amid++; const k = c - (sameT.get(i * n + j) ?? 0); if (k < 2) return; const g = (G.get(i * n + j) ?? 0) / TH; let e = 0; for (let t = 0; t < NT; t++) { const m = sizeT[t]; if (m > 1) e += both(m, al[i], al[j], g, Math.pow(1 - al[i], m), Math.pow(1 - al[j], m)); } keep("amid", i, j, k, e, atLeast(k, e)); });
    // loose ends: among pairs that could have been expected (5 or more), those that follow less often than expected
    const big = []; live.forEach((v, i) => { if (v) big.push(i); }); const byBack = big.slice().sort((x, y) => sets[y].back.length - sets[x].back.length || x - y);
    for (const i of big) for (const j of byBack) { if (sets[i].S.length * (sets[j].back.length + 1) / follows < 2) break; if (i === j || !ok(i, j)) continue; const e = eNext(i, j); if (e < 5) continue; tried.void++; const c = X.get(i * n + j) ?? 0; if (c >= e) continue; keep("void", i, j, c, e, atMost(c, e)); }
    return { tops, tried, out }; };
  const sets = shown.map((x) => derive(x.threads)), r = dealer(`${seed}|deal-knots|${label}`), nul = run(shown.map((x) => derive(dealt(r, x.threads.length, TH))), false, null), first = run(sets, true, null), line = {};
  for (const rel of ["with", "next", "amid", "void"]) line[rel] = +Math.max(nul.tops[rel], Math.log(Math.max(2, first.tried[rel]))).toFixed(4);
  const real = run(sets, true, line); real.out.sort((x, y) => (shown[x.a].id + x.rel + shown[x.b].id < shown[y.a].id + y.rel + shown[y.b].id ? -1 : 1));
  return { knots: real.out, line, dealt: nul.tops, tops: real.tops, tried: real.tried }; }
/** every ordered pair (i of A, j of B) of live sets sharing a position: calls hit(i, j, how many) */
function shared(A, B, liveA, liveB, hit) { const inv = new Map(); B.forEach((c, j) => { if (!liveB[j]) return; for (const u of c) { let l = inv.get(u); if (!l) inv.set(u, (l = [])); l.push(j); } });
  const cnt = new Uint32Array(B.length); for (let i = 0; i < A.length; i++) { if (!liveA[i]) continue; const touched = []; for (const u of A[i]) for (const j of inv.get(u) ?? []) if (cnt[j]++ === 0) touched.push(j); for (const j of touched) { const k = cnt[j]; cnt[j] = 0; hit(i, j, k); } } }
