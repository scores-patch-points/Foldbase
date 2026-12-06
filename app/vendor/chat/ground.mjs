// ground.mjs: what a question can be answered from. The view is the FOLDED space (retracted and deleted-for-good things are already absent from it);
// nothing here reads the raw log. A passage is one paragraph of a note or document, one table, one file's text, one mail: it keeps its address so a
// reply can cite it.
const STOP = new Set(('the a an and or of to in for is are was were what whats how many much who whom where when which list show tell me my mine our your data there with from on do does did name about it its this that be been').split(' '));
export const norm = (s) => String(s == null ? '' : s).toLowerCase().normalize('NFKD').split('').map((c) => (/[\p{L}\p{N}]/u.test(c) ? c : ' ')).join('');   // regex-ok: character class, not language
export const tokens = (s) => norm(s).split(' ').filter((w) => w.length > 1 && !STOP.has(w));
const stem = (w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w);

/** view: {docs:[{id,title,kind,paras:[string]}], tables:[{id,name,fields:[string],rows:[[string]]}], files:[{hash,name,text}], extra:[{addr,title,text}]} */
export function passages(view) {
  const out = [];
  for (const d of view.docs || []) {
    const paras = (d.paras || []).map((p) => String(p).trim()).filter(Boolean);
    out.push({ addr: 'doc:' + d.id, kind: d.kind === 'note' ? 'note' : 'doc', title: d.title || '', paras });
  }
  for (const t of view.tables || []) {
    const rows = (t.rows || []).slice(0, 200).map((r) => t.fields.map((f, i) => (r[i] == null || r[i] === '' ? '' : f + ' = ' + r[i])).filter(Boolean).join(' | ')).filter(Boolean);
    out.push({ addr: 'tb:' + t.id, kind: 'table', title: t.name, paras: rows, head: t.fields.join(', ') });
  }
  for (const f of view.files || []) if (f.text) out.push({ addr: 'file:' + f.hash, kind: 'file', title: f.name, paras: String(f.text).split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 400) });
  for (const x of view.extra || []) out.push({ addr: x.addr, kind: x.kind || 'item', title: x.title || '', paras: [x.text].filter(Boolean), pin: !!x.pin });
  return out;
}

const overlap = (qs, text) => { const ts = new Set(tokens(text).map(stem)); let n = 0; for (const q of qs) if (ts.has(q)) n++; return n; };

/** the passages that bear on the question, best first. A passage scores on its title and on each paragraph; the score is how many of the question's content words it holds. */
export function retrieve(q, view, { limit = 6 } = {}) {
  const qs = [...new Set(tokens(q).map(stem))];
  if (!qs.length) return [];
  const out = [];
  for (const p of passages(view)) {
    const t = overlap(qs, p.title);
    let best = 0, bi = -1;
    p.paras.forEach((x, i) => { const s = overlap(qs, x); if (s > best) { best = s; bi = i; } });
    const score = t * 2 + best;
    if (p.pin) { out.push({ ...p, titleHits: t, bodyHits: best, best: Math.max(bi, 0), score: score + 100, qn: qs.length }); continue; }
    if (score > 0) out.push({ ...p, titleHits: t, bodyHits: best, best: bi, score, qn: qs.length });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}
