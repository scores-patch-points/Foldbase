// extract.mjs: the mechanical reply. It says what the space says, in the space's own whole sentences, and says what it could not find.
// Nothing here knows a language: layout decides where a line or sentence ends, word counts come from the index, and every threshold is read from the space's own data
// (its line widths, its sentence lengths, how completely questions made from its own sentences are covered), never set by hand.
import { tokens } from './ground.mjs';

/**
 * The numbers this module uses that the data does not give. Each is DECLARED here, not measured; everything else (line width, line-width tolerance, sentence-length prior,
 * the abstention floor, how many questions it takes to settle that floor) is read from the space.
 */
export const PARAMS = {
  floorPercentile: 0.05,   // declared: a question is held to the lowest 5% of the coverage that questions made from the space's own sentences reach
  floorBatch: 30,          // declared: questions are made in rounds of this many; the floor is settled when a round no longer moves it by more than one question's worth
  floorMaxRounds: 12,      // declared: a bound so a space that never settles still stops
  window: 2,               // declared: chunks either side of the best one that are searched for answering sentences
  sameText: 0.8,           // declared: two passages sharing this much of their three-word runs are copies of one text
  blocks: 4,               // declared: how many files' quotes a reply shows; the rest are named
  floorCeiling: 0.65,      // declared: questions made from the space's own words are covered completely more often than a person's are, so the measured floor is never held higher than this
};

const stem = (w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w);
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

// a line that opens "Key: value" (a short first word, a colon, a space); several in a row are a header block (mail headers, front matter, a form's fields)
const KEYVAL = /^[^\s:]{1,30}:\s+\S/;   // regex-ok: line shape, not language

/**
 * hard-wrapped text -> paragraphs [{ text, header }]. Lines that run to the text's common line width were wrapped by layout and join the next line; a shorter line ends
 * the paragraph. "Common width" is the width most long lines stop at, and "to" means within the spread of those lines (their median absolute deviation).
 * header: the paragraph is a run of two or more Key: value lines.
 */
export function paragraphs(text) {
  const lines = String(text).split('\n').map((l) => l.replace(/\s+$/, ''));
  const lens = lines.map((l) => l.trim().length).filter((n) => n > 0), med = median(lens);
  const count = new Map(); for (const n of lens) if (n >= med) count.set(n, (count.get(n) || 0) + 1);
  let full = 0, best = 0; for (const [n, c] of count) if (c > best || (c === best && n > full)) { best = c; full = n; }
  const near = lens.filter((n) => n >= med), tol = median(near.map((n) => Math.abs(n - full)));
  // a header block is two or more Key: value lines in a row (marked before lines are joined, because each such line is short and would otherwise stand alone)
  const kvLine = lines.map((l) => KEYVAL.test(l.trim())), inRun = lines.map(() => false);
  for (let i = 0; i < lines.length;) { if (!kvLine[i]) { i++; continue; } let j = i; while (j < lines.length && kvLine[j]) j++; if (j - i >= 2) for (let k = i; k < j; k++) inRun[k] = true; i = j; }
  const out = []; let cur = '', allHeader = true;
  const flush = () => { if (cur) out.push({ text: cur, header: allHeader }); cur = ''; allHeader = true; };
  lines.forEach((l, i) => {
    const t = l.trim();
    if (!t) { flush(); return; }
    cur = cur ? cur + ' ' + t : t; if (!inRun[i]) allHeader = false;
    if (t.length < full - tol) flush();
  });
  flush();
  return out;
}
export const reflow = (text) => paragraphs(text).map((p) => p.text);

// a sentence ends at . ! ? followed by a space and a capital or digit, unless the dot is a number's own ("8. This")
const SPLIT = /(?<=[^\d\s][.!?])["”)]?\s+(?=["“(]?[A-Z0-9])/;   // regex-ok: layout, not language
export const sentences = (para) => para.split(SPLIT).map((s) => s.trim()).filter(Boolean);

const idfOf = (ix) => { const N = ix.size || 1; return (t) => { const n = (ix.post.get(t) || []).length / 2; return Math.log(1 + (N - n + 0.5) / (n + 0.5)); }; };

/** the sentences that answer: from the best passages, each adding a question word the others lack, in reading order. */
export function extract(q, hits, ix, { floor = 0 } = {}) {
  const qs = [...new Set(tokens(q).map(stem))], idf = idfOf(ix), w = new Map(qs.map((t) => [t, idf(t)])), total = [...w.values()].reduce((a, b) => a + b, 0) || 1;
  const gather = (list, { headers = true } = {}) => {
  const cand = [];
  for (const h of list) {
    const lo = Math.max(0, h.best - PARAMS.window), chunks = h.paras.slice(lo, h.best + PARAMS.window + 1), all = [];   // the best chunk and the two either side: what answers sits near where the words are densest
    chunks.forEach((c, ci) => paragraphs(c).forEach((p, pi) => sentences(p.text).forEach((s, si) => { const n = tokens(s).length; if (n >= 2) all.push({ s, n, header: p.header, ci: lo + ci, pos: ci * 10000 + pi * 100 + si }); })));
    const med = median(all.map((x) => x.n)) || 1;
    for (const x of all) {
      if (x.header && !headers) continue;
      const ts = new Set(tokens(x.s).map(stem)), got = []; let sc = 0;
      for (const [t, wt] of w) if (ts.has(t)) { sc += wt; got.push(t); }
      cand.push({ ...x, sc: sc / (1 + Math.abs(Math.log(x.n / med))), got, addr: h.addr, hit: h });   // a sentence of the passage's usual length over a fragment or a run-on
    }
  }
  return cand; };
  const choose = (cand) => {
  cand.sort((a, b) => b.sc - a.sc);
  const pick = [], seen = new Set();
  for (const c of cand) {
    if (pick.length >= qs.length || c.sc <= 0) break;
    if (!c.got.some((t) => !seen.has(t))) continue;   // adds no question word the others lack
    pick.push(c); c.got.forEach((t) => seen.add(t));
  }
  pick.sort((a, b) => (a.addr === b.addr ? a.pos - b.pos : 0));
  return { pick, seen, covered: [...seen].reduce((a, t) => a + w.get(t), 0) / total };
  };
  // the first passage answers if it can; the others are read only when it leaves too much of the question unanswered
  const withName = (r) => { const nm = new Set(tokens((hits[0] || {}).title || '').map(stem)); return [...new Set([...r.seen, ...qs.filter((t) => nm.has(t))])].reduce((a, t) => a + w.get(t), 0) / total; };
  // sentences of the body first; a block of Key: value lines answers only when the body does not
  let r = choose(gather(hits.slice(0, 1), { headers: false }));
  if (withName(r) < floor) r = choose(gather(hits.slice(0, 1)));
  if (withName(r) < floor) { const wide = choose(gather(hits.slice(0, qs.length || 1))); if (wide.covered > r.covered) r = wide; }
  // a question that names the document gets the document's opening, not a single line of it
  const top = hits[0];
  if (top && top.titleHits > 0 && r.pick.length && r.pick.every((x) => x.addr === top.addr && x.ci === 0)) {
    const first = sentences(reflow(top.paras[0]).join(' ')).filter((x) => tokens(x).length >= 2), want = median(top.paras.map((c) => c.length));
    let len = 0; const lead = []; for (const s of first) { if (len >= want) break; lead.push({ s, n: tokens(s).length, ci: 0, pos: lead.length, addr: top.addr, hit: top }); len += s.length; }
    if (lead.length > r.pick.length) r = { ...r, pick: lead };
  }
  // a word of the question that is in the name of the source it came from is answered by that name ("the habeas petition template")
  const named = new Set(); for (const x of r.pick) for (const t of tokens(x.hit.title).map(stem)) named.add(t);
  const seen = new Set([...r.seen, ...qs.filter((t) => named.has(t))]);
  return { sentences: r.pick, coverage: [...seen].reduce((a, t) => a + w.get(t), 0) / total, missing: qs.filter((t) => !seen.has(t)) };
}

/**
 * how completely a question the space can answer is covered: questions are made from the space's own sentences (five of their words, drawn at random with a seeded
 * generator), answered, and the coverage they reach is recorded. The reply is held to the low end of that (PARAMS.floorPercentile). Questions are made in rounds until a
 * round moves that floor by no more than one question's worth, so the number of questions is the space's, not a number chosen here.
 */
function* questionCoverages(ix, retrieve, view, seed) {
  let s = seed; const rnd = () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
  for (let tries = 0; tries < 100000 && ix.passes.length; tries++) {
    const p = ix.passes[Math.floor(rnd() * ix.passes.length)]; if (!p.chunks.length) continue;
    const ss = reflow(p.chunks[Math.floor(rnd() * p.chunks.length)]).flatMap(sentences).filter((x) => tokens(x).length >= 6);
    if (!ss.length) continue;
    const ws = [...new Set(tokens(ss[Math.floor(rnd() * ss.length)]).map(stem))];
    for (let i = ws.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [ws[i], ws[j]] = [ws[j], ws[i]]; }
    ws.length = Math.min(ws.length, 5); if (ws.length < 4) continue;
    const q = ws.join(' ');
    yield extract(q, retrieve(q, view, { index: ix }), ix).coverage;
  }
}
const floorOf = (v) => { const s = [...v].sort((a, b) => a - b); return s.length ? Math.min(PARAMS.floorCeiling, s[Math.floor(s.length * PARAMS.floorPercentile)]) : 0; };
function settle(gen, onRound) {
  const v = []; let prev = null;
  for (let round = 0; round < PARAMS.floorMaxRounds; round++) {
    for (let i = 0; i < PARAMS.floorBatch; i++) { const n = gen.next(); if (n.done) return floorOf(v); v.push(n.value); }
    const f = floorOf(v); if (prev !== null && Math.abs(f - prev) <= 1 / v.length) return f; prev = f;
  }
  return floorOf(v);
}
export function calibrate(ix, retrieve, view, { seed = 1 } = {}) { return settle(questionCoverages(ix, retrieve, view, seed)); }

/** the same, giving the thread back between questions, for a page that must stay usable while a large space is read */
export async function calibrateAsync(ix, retrieve, view, { seed = 1, signal = null } = {}) {
  const gen = questionCoverages(ix, retrieve, view, seed), v = []; let prev = null;
  for (let round = 0; round < PARAMS.floorMaxRounds; round++) {
    for (let i = 0; i < PARAMS.floorBatch; i++) {
      if (signal && signal.aborted) return null;
      if (i % 3 === 0) await new Promise((r) => setTimeout(r, 0));
      const n = gen.next(); if (n.done) return floorOf(v); v.push(n.value);
    }
    const f = floorOf(v); if (prev !== null && Math.abs(f - prev) <= 1 / v.length) return f; prev = f;
  }
  return floorOf(v);
}

// ---- several files ----
const runs = (h) => { const w = tokens(h.paras[Math.max(0, h.best)] || ''); const o = new Set(); for (let i = 0; i + 2 < w.length; i++) o.add(w[i] + ' ' + w[i + 1] + ' ' + w[i + 2]); return o; };
const alike = (a, b) => { if (!a.size || !b.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return n / (a.size + b.size - n); };

/** copies of one text count once: the first keeps its place and remembers the names of the others */
export function distinct(hits) {
  const out = [];
  for (const h of hits) {
    const r = runs(h), twin = out.find((o) => alike(o.runs, r) >= PARAMS.sameText);
    if (twin) { twin.copies.push(h.title); continue; }
    out.push({ hit: h, runs: r, copies: [] });
  }
  return out.map((o) => ({ ...o.hit, copies: o.copies }));
}

/**
 * the files that each answer on their own: every distinct passage is read by itself, and it is quoted if it covers as much of the question as the best one does, or
 * as much as a question this space can answer needs (whichever is less). Quotes from one file are never mixed with another's.
 */
export function perSource(q, hits, ix, { floor = 0 } = {}) {
  const read = distinct(hits).map((h) => ({ hit: h, r: extract(q, [h], ix) })).filter((x) => x.r.sentences.length);
  if (!read.length) return [];
  const best = Math.max(...read.map((x) => x.r.coverage)), need = Math.min(floor || best, best);
  return read.filter((x) => x.r.coverage >= need - 1e-9)
    .map((x) => ({ addr: x.hit.addr, title: x.hit.title, kind: x.hit.kind, copies: x.hit.copies, coverage: x.r.coverage, missing: x.r.missing, sentences: x.r.sentences }));
}

// ---- is there anything to answer? ----
/** the rarity of the space's typical word: the middle value over every place a word occurs. A word no rarer than this does not pick anything out. */
export function typicalIdf(ix) {
  if (ix.typical == null) {
    const idf = idfOf(ix), all = [];
    let total = 0;
    for (const [t, l] of ix.post) { all.push([idf(t), l.length / 2]); total += l.length / 2; }
    all.sort((a, b) => a[0] - b[0]);
    let n = 0; ix.typical = 0;
    for (const [v, c] of all) { n += c; if (n * 2 >= total) { ix.typical = v; break; } }
  }
  return ix.typical;
}
/**
 * an input is something to answer unless it is only something to look up: a single typed word that names nothing, or words none of which picks anything out
 * (each rarer than the space's typical word, or as rare, picks something out). A title holding one of the words always makes it a question.
 */
export function asksSomething(q, hits, ix) {
  const qs = [...new Set(tokens(q).map(stem))];
  if (!qs.length) return false;
  if (hits.slice(0, 3).some((h) => tokens(h.title).map(stem).some((t) => qs.includes(t)))) return true;
  if (String(q).trim().split(/\s+/).length < 2) return false;   // regex-ok: counting the words typed
  const idf = idfOf(ix), typical = typicalIdf(ix);
  return qs.some((t) => idf(t) >= typical);
}
