// ground.mjs: what a question can be answered from. The view is the FOLDED space (retracted and deleted-for-good things are already absent from it);
// nothing here reads the raw log. A passage is one paragraph of a note or document, one table, one file's text, one mail: it keeps its address so a
// reply can cite it.
const STOP = new Set(('the a an and or of to in for is are was were what whats how many much who whom where when which list show tell me my mine our your data there with from on do does did name about it its this that be been').split(' '));
export const norm = (s) => String(s == null ? '' : s).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, ' ');   // regex-ok: character class, not language
export const tokens = (s) => norm(s).split(' ').filter((w) => w.length > 1 && !STOP.has(w));
const stem = (w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w);

/** view: {docs:[{id,title,kind,paras:[string]}], tables:[{id,name,fields:[string],rows:[[string]]}], files:[{hash,name,text}], extra:[{addr,title,text}]} */
export function passages(view, { lines = 400 } = {}) {
  const out = [];
  for (const d of view.docs || []) {
    const paras = (d.paras || []).map((p) => String(p).trim()).filter(Boolean);
    out.push({ addr: 'doc:' + d.id, kind: d.kind === 'note' ? 'note' : 'doc', title: d.title || '', paras });
  }
  for (const t of view.tables || []) {
    const rows = (t.rows || []).slice(0, 200).map((r) => t.fields.map((f, i) => (r[i] == null || r[i] === '' ? '' : f + ' = ' + r[i])).filter(Boolean).join(' | ')).filter(Boolean);
    out.push({ addr: 'tb:' + t.id, kind: 'table', title: t.name, paras: rows, head: t.fields.join(', ') });
  }
  for (const f of view.files || []) if (f.text) out.push({ addr: 'file:' + f.hash, kind: 'file', title: f.name, paras: String(f.text).split('\n').map((x) => x.trim()).filter(Boolean).slice(0, lines) });
  for (const x of view.extra || []) out.push({ addr: x.addr, kind: x.kind || 'item', title: x.title || '', paras: [x.text].filter(Boolean), pin: !!x.pin });
  return out;
}

const overlap = (qs, text) => { const ts = new Set(tokens(text).map(stem)); let n = 0; for (const q of qs) if (ts.has(q)) n++; return n; };

// ---- the index: what makes a large space answerable ----
// Every passage is cut into chunks (a paragraph of a note or document stays one; a file's lines are gathered up to CHUNK characters, a long line is cut at that
// length), and each chunk is scored against the question with BM25: a word counts for more the fewer chunks hold it, and a long chunk does not win by length.
// No word list says what a question means; the only language knowledge is the short list of words too common to count, above. The index is built once
// from the folded view and kept; a page builds it again when the space changes, not for every question.
export const CHUNK = 700;
const MAX_LINES = 200000;   // a file's lines read into the index; a bound, not a sampling
const K1 = 1.2, B = 0.75, TITLE_WEIGHT = 2;

function chunked(p) {
  if (p.kind === 'table' || p.kind === 'note' || p.kind === 'doc' || p.pin) return p.paras.flatMap((x) => cut(x));
  const out = []; let cur = '';
  for (const line of p.paras) for (const piece of cut(line)) {
    if (cur && cur.length + piece.length + 1 > CHUNK) { out.push(cur); cur = piece; } else cur = cur ? cur + '\n' + piece : piece;
  }
  if (cur) out.push(cur);
  return out;
}
function cut(x) { const s = String(x); if (s.length <= CHUNK * 1.5) return [s]; const o = []; for (let i = 0; i < s.length; i += CHUNK) o.push(s.slice(i, i + CHUNK)); return o; }

function startIndex(view) {
  const passes = passages({ docs: view.docs, tables: view.tables, files: view.files }, { lines: MAX_LINES }).map((p) => ({ ...p, chunks: chunked(p) })).filter((p) => p.chunks.length || p.title);
  return { passes, post: new Map(), tpost: new Map(), meta: [], total: 0 };
}
function addPassage(x, p, pi, from = 0, to = Infinity) {
  p.chunks.slice(from, to).forEach((c, i) => {
    const ci = from + i;
    const tf = new Map(); let len = 0;
    for (const w of tokens(c)) { const t = stem(w); tf.set(t, (tf.get(t) || 0) + 1); len++; }
    const id = x.meta.length; x.meta.push({ pi, ci, len }); x.total += len;
    for (const [t, n] of tf) { let l = x.post.get(t); if (!l) x.post.set(t, (l = [])); l.push(id, n); }
  });
  if (from) return;   // the title is counted once
  const tt = new Map();
  for (const w of tokens(p.title)) { const t = stem(w); tt.set(t, (tt.get(t) || 0) + 1); }
  for (const [t, n] of tt) { let l = x.tpost.get(t); if (!l) x.tpost.set(t, (l = [])); l.push(pi, n); }
}
const finishIndex = (x) => ({ passes: x.passes, post: x.post, tpost: x.tpost, meta: x.meta, avg: x.meta.length ? x.total / x.meta.length : 1, size: x.meta.length });

/** view -> an index of its documents, notes, tables and files. extra items are not indexed: they are per question and few. */
export function makeIndex(view) {
  const x = startIndex(view);
  x.passes.forEach((p, pi) => addPassage(x, p, pi));
  return finishIndex(x);
}

/** the same index, built in slices so a page stays usable while a large space is read: it gives the thread back about every `slice` ms. */
export async function makeIndexAsync(view, { slice = 8, signal = null } = {}) {
  // every stage gives the thread back, cutting a space into passages and one large file's chunks included, so typing and scrolling never wait on the index
  let t = Date.now();
  const breathe = async () => { if (Date.now() - t > slice) { await new Promise((r) => setTimeout(r, 0)); t = Date.now(); } };
  const x = { passes: [], post: new Map(), tpost: new Map(), meta: [], total: 0 };
  const items = [...(view.docs || []).map((d) => ({ docs: [d] })), ...(view.tables || []).map((d) => ({ tables: [d] })), ...(view.files || []).map((d) => ({ files: [d] }))];
  for (const item of items) {
    if (signal && signal.aborted) return null;
    for (const p of startIndex(item).passes) x.passes.push(p);
    await breathe();
  }
  for (let pi = 0; pi < x.passes.length; pi++) {
    const p = x.passes[pi];
    for (let from = 0; from < Math.max(1, p.chunks.length); from += 100) {
      if (signal && signal.aborted) return null;
      addPassage(x, p, pi, from, from + 100);
      await breathe();
    }
  }
  return finishIndex(x);
}

const cache = new WeakMap();
export const indexOf = (view) => { let x = cache.get(view); if (!x) cache.set(view, (x = makeIndex(view))); return x; };
const idf = (n, N) => Math.log(1 + (N - n + 0.5) / (n + 0.5));

/** the passages that bear on the question, best first. opts.index is a kept index (otherwise one is built for the view and remembered with it). */
export function retrieve(q, view, { limit = 6, index = null } = {}) {
  const qs = [...new Set(tokens(q).map(stem))];
  if (!qs.length) return [];
  const ix = index || indexOf(view), N = ix.size || 1, best = new Map(), title = new Map();
  for (const t of qs) {
    const l = ix.post.get(t);
    if (l) { const w = idf(l.length / 2, N); for (let i = 0; i < l.length; i += 2) {
      const m = ix.meta[l[i]], tf = l[i + 1], s = w * (tf * (K1 + 1)) / (tf + K1 * (1 - B + B * m.len / ix.avg));
      const cur = best.get(m.pi); if (!cur) best.set(m.pi, { ci: m.ci, by: new Map([[l[i], s]]), s }); else { const k = l[i]; cur.by.set(k, (cur.by.get(k) || 0) + s); }
    } }
    const tl = ix.tpost.get(t);
    if (tl) { const w = idf(tl.length / 2, ix.passes.length || 1); for (let i = 0; i < tl.length; i += 2) title.set(tl[i], (title.get(tl[i]) || 0) + TITLE_WEIGHT * w); }
  }
  const out = [];
  const pis = new Set([...best.keys(), ...title.keys()]);
  for (const pi of pis) {
    const p = ix.passes[pi], b = best.get(pi);
    let bs = 0, bc = -1;
    if (b) for (const [id, s] of b.by) if (s > bs) { bs = s; bc = ix.meta[id].ci; }
    const t = title.get(pi) || 0, score = bs + t;
    if (score <= 0) continue;
    out.push({ addr: p.addr, kind: p.kind, title: p.title, paras: p.chunks, head: p.head, best: bc, score, qn: qs.length, indexed: true });
  }
  for (const p of passages({ extra: view.extra })) {
    const t = overlap(qs, p.title);
    let bh = 0, bi = -1;
    p.paras.forEach((x, i) => { const s = overlap(qs, x); if (s > bh) { bh = s; bi = i; } });
    if (p.pin) out.push({ ...p, titleHits: t, bodyHits: bh, best: Math.max(bi, 0), score: t * 2 + bh + 100000, qn: qs.length });
    else if (t * 2 + bh > 0) out.push({ ...p, titleHits: t, bodyHits: bh, best: bi, score: t * 2 + bh, qn: qs.length });
  }
  // the word counts are read only for the passages returned: reading them for every match made a large space slow
  return out.sort((a, b) => b.score - a.score).slice(0, limit).map((h) => {
    if (!h.indexed) return h;
    const { indexed, ...x } = h;
    return { ...x, titleHits: overlap(qs, x.title), bodyHits: x.best >= 0 ? overlap(qs, x.paras[x.best]) : 0 };
  });
}
