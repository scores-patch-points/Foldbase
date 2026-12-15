// forks.mjs: a document can have forks, and a fork can be merged back. A fork is a real document, a copy that keeps each paragraph's id, so it opens, edits,
// syncs and is searched like any other. What it was made from is one entry beside it. Pure: the answer is a function of the log and the two documents.
//
// Nine moves, one operator each:
//   INS  doc+ / blk+      the copy itself (the entries any new document writes)
//   CON  fork+            the bond:  { doc, of, base }   base = what the two shared when it was made; null = two documents joined, with no shared past
//   SEG  fork-part+       only a part was forked:  { doc, keys }
//   DEF  fork-name=       what the fork is for:  { doc, name }
//   SIG  fork-flag=       ready to merge:  { doc, ready }
//   NUL  fork-hold+       differences left as they are for now:  { doc, keys }
//   EVA  fork-judge+      looked at and declined, the target keeps its own:  { doc, dir, kept: [[key, value]] }   not offered that way again
//   SYN  fork-merge+      taken into the original:  { doc, took: [[key, value]] }
//   REC  fork-rebase+     the fork takes in the original's changes, so what it is measured against moves:  { doc, took: [[key, value]] }
//
// MERGING NEVER GUESSES. A place both sides changed is a clash: nothing is taken there until a side is chosen.
import { deadSet } from './history.mjs';

/** JSON with its keys in order, so two equal values read equal however they were built */
const stable = (v) => (v === undefined ? 'null' : JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((n) => [n, x[n]])) : x)));
export const same = (a, b) => stable(meant(a)) === stable(meant(b));

const WORDS_ONLY = ['paragraph', 'heading', 'bulletListItem', 'numberedListItem', 'checkListItem', 'quote'];
/** what the editor's block says beyond its words and kind: styled runs, links, a colour or alignment that was chosen. A plain line has none. */
export function looksOf(bn) {
  if (!bn || typeof bn !== 'object') return null;
  const out = {};
  if (!WORDS_ONLY.includes(bn.type)) out.type = bn.type;
  const props = Object.entries(bn.props || {}).filter(([k, v]) => k !== 'level' && k !== 'checked' && v !== 'default' && v !== 'left' && v !== false && v != null);
  if (props.length) out.props = Object.fromEntries(props);
  const runs = bn.content;
  if (Array.isArray(runs) ? runs.some((r) => r.type !== 'text' || Object.keys(r.styles || {}).length) : runs && typeof runs !== 'string') out.content = runs;
  if (bn.children && bn.children.length) out.children = bn.children;
  return Object.keys(out).length ? out : null;
}
/* A paragraph is stored one way when the app writes it and another once the editor has saved it. They are compared by what they mean, so opening a document
   and typing in one line does not make every other line read as changed. */
function meant(v) {
  if (!v || typeof v !== 'object' || !('t' in v) || !('x' in v)) return v;
  const html = v.h && v.h.split('<br>').join('\n') !== v.x ? v.h : null;
  return { t: v.t, x: v.x, done: !!v.done, looks: looksOf(v.bn) || html };
}
const or0 = (v) => (v === undefined ? null : v);

export const blockValue = (b) => ({ t: b.t || 'p', x: b.x || '', done: !!b.done, h: b.h || null, bn: b.bn || null });

/** what a document says now, flat: title, the order of its paragraphs, each paragraph, and for a sheet each tab and cell. `keys` narrows it to a part. */
export function snapshot(doc, keys = null) {
  const only = keys ? new Set(keys) : null, out = {};
  const put = (k, v) => { if (!only || only.has(k)) out[k] = v; };
  put('title', doc.title || '');
  const order = [];
  for (const b of doc.blocks || []) { if (only && !only.has(`b:${b.id}`)) continue; order.push(b.id); out[`b:${b.id}`] = blockValue(b); }
  put('order', order);
  if (only) out.order = order;
  const sh = doc.sheet;
  if (sh) {
    for (const [id, tab] of Object.entries(sh.tabs || {})) put(`tab:${id}`, tab);
    for (const [k, v] of Object.entries(sh.cells || {})) if (v) put(`c:${k}`, v);
  }
  return out;
}

const OPS = new Set(['fork+', 'fork-part+', 'fork-name=', 'fork-flag=', 'fork-hold+', 'fork-judge+', 'fork-merge+', 'fork-rebase+']);

/** fork document id -> { doc, of, base, part, name, ready, held, settled }, from the entries that are still standing */
export function forksOf(log) {
  const dead = deadSet(log), out = new Map();
  for (const e of log) {
    if (!OPS.has(e.op) || !e.body || dead.has(e.id)) continue;
    const b = e.body;
    if (e.op === 'fork+') { if (b.doc && b.of && b.doc !== b.of) out.set(b.doc, { doc: b.doc, of: b.of, base: b.base || null, part: null, name: '', ready: false, held: new Set(), settled: {}, declined: { merge: {}, update: {} }, entry: e.id }); continue; }
    const f = out.get(b.doc);
    if (!f) continue;
    if (e.op === 'fork-part+') f.part = Array.isArray(b.keys) ? b.keys : null;
    else if (e.op === 'fork-name=') f.name = String(b.name || '');
    else if (e.op === 'fork-flag=') f.ready = !!b.ready;
    else if (e.op === 'fork-hold+') for (const k of b.keys || []) f.held.add(k);
    else if (e.op === 'fork-judge+') for (const [k, v] of b.kept || []) { f.declined[b.dir === 'update' ? 'update' : 'merge'][k] = v; f.held.delete(k); }   // declined is not agreed
    else for (const [k, v] of b.took || []) { f.settled[k] = v; f.held.delete(k); }
  }
  return out;
}

/** what the two sides last agreed on: the base the fork was made with, moved by everything taken since */
export const baseOf = (rec) => ({ ...(rec.base || {}), ...rec.settled });

const kindOf = (key, base, from) => (key === 'title' ? 'title' : key.startsWith('c:') ? 'cell' : key.startsWith('tab:') ? 'sheet' : base === null ? 'added' : from === null ? 'removed' : 'changed');

/**
 * what the `from` side changed that `into` does not already say. dir 'merge': the fork's changes, into the original. dir 'update': the original's changes,
 * into the fork. Each: { key, kind, base, into, from, clash, held, ask }. `ask`: never chosen for the person.
 */
export function differences(rec, { original, fork }, dir = 'merge') {
  const linked = !rec.base;
  if (linked && dir !== 'merge') return [];
  const [intoDoc, fromDoc] = dir === 'merge' ? [original, fork] : [fork, original];
  const into = snapshot(intoDoc), from = snapshot(fromDoc), base = baseOf(rec), part = rec.part ? new Set(rec.part) : null;
  const out = [], no = (rec.declined && rec.declined[dir]) || {}, declined = (key, f) => key in no && same(no[key], f);
  // a title is asked, never assumed: a fork begins with a name of its own, so a new one is not a clash and not a change to take unprompted
  const add = (key, b, i, f) => out.push({ key, kind: kindOf(key, b, f), base: b, into: i, from: f, clash: key !== 'title' && !same(i, b), held: rec.held.has(key), ask: key === 'title' });
  for (const key of new Set([...Object.keys(base), ...Object.keys(from)])) {
    if (key === 'order' || (key === 'title' && dir !== 'merge')) continue;   // a fork keeps its own name
    const b = or0(base[key]), i = or0(into[key]), f = or0(from[key]);
    if (linked && !key.startsWith('b:')) continue;                          // two documents with no shared past: only what one says and the other does not
    if (part && !part.has(key) && !(dir === 'merge' && b === null)) continue;   // a part: its own places, and what was written new inside the fork
    if (same(f, b) || same(f, i) || declined(key, f)) continue;
    if (linked && Object.entries(into).some(([k, v]) => k.startsWith('b:') && same(v, f))) continue;   // that paragraph is already there
    add(key, b, i, f);
  }
  if (!linked && base.order && from.order && into.order) {
    const every = base.order.filter((id) => from.order.includes(id) && into.order.includes(id)), cut = (list) => list.filter((id) => every.includes(id));
    const ob = cut(base.order), of = cut(from.order), oi = cut(into.order);
    if (!same(of, ob) && !same(of, oi) && !declined('order', from.order)) out.push({ key: 'order', kind: 'moved', base: base.order, into: into.order, from: from.order, clash: !same(oi, ob), held: rec.held.has('order'), ask: false });
  }
  return out;
}

/**
 * the writes that bring the taken differences into a document: [[op, body]], in the order to append them. `remove` is not an entry: the page takes back the
 * paragraph's own entry. `into` and `from` are the documents as they are now.
 */
export function writesFor(taken, { into, from, linked = false }) {
  const doc = into.id, out = [], here = new Set((into.blocks || []).map((b) => b.id));
  const byKey = new Map(taken.map((d) => [d.key, d]));
  const theirs = from.blocks || [];
  // paragraphs that are new here go after the nearest one before them that is already here
  let last = (into.blocks || []).length ? into.blocks[into.blocks.length - 1].id : null;
  for (let i = 0; i < theirs.length; i++) {
    const b = theirs[i], d = byKey.get(`b:${b.id}`);
    if (!d || here.has(b.id) || d.from === null) continue;
    let after = null;
    if (linked) after = last; else for (let j = i - 1; j >= 0; j--) if (here.has(theirs[j].id)) { after = theirs[j].id; break; }
    const v = d.from;
    out.push(['blk+', { doc, id: b.id, after, t: v.t, x: v.x, h: v.h, ...(v.bn ? { bn: v.bn } : {}) }]);
    if (v.done) out.push(['blk=', { doc, id: b.id, done: true }]);
    here.add(b.id); last = b.id;
  }
  const cells = [], tabs = [];
  for (const d of taken) {
    if (d.key === 'title') out.push(['doc=', { id: doc, title: d.from }]);
    else if (d.key.startsWith('b:')) {
      const id = d.key.slice(2), had = (into.blocks || []).some((b) => b.id === id);
      if (d.from === null) { if (had) out.push(['remove', { id }]); }
      else if (had) out.push(['blk=', { doc, id, t: d.from.t, x: d.from.x, h: d.from.h, done: d.from.done, bn: d.from.bn }]);
    } else if (d.key.startsWith('c:')) { const [sid, r, c] = d.key.slice(2).split('|'); cells.push([sid, +r, +c, d.from]); }
    else if (d.key.startsWith('tab:') && d.from) tabs.push(d.from);
  }
  if (tabs.length) out.push(['shs=', { doc, tabs }]);
  if (cells.length) out.push(['shc=', { doc, cells }]);
  if (byKey.has('order')) {
    const gone = new Set(out.filter(([op]) => op === 'remove').map(([, b]) => b.id));
    const now = (into.blocks || []).map((b) => b.id).filter((id) => !gone.has(id)), want = byKey.get('order').from.filter((id) => now.includes(id));
    let prev = null;
    for (const id of want) {
      const wanted = now.filter((x) => want.includes(x)), k = wanted.indexOf(id);
      if ((k > 0 ? wanted[k - 1] : null) !== prev) {   // not yet after the one it should follow: move it there
        now.splice(now.indexOf(id), 1);
        const at = prev === null ? now.findIndex((x) => want.includes(x)) : now.indexOf(prev) + 1;
        out.push(['blkm=', { doc, id, after: at > 0 ? now[at - 1] : null }]);
        now.splice(at, 0, id);
      }
      prev = id;
    }
  }
  return out;
}

/** the paragraphs a section holds: from `start` to before the next heading at its level or above (a paragraph that is no heading runs to the end) */
export function sectionOf(doc, start) {
  const blocks = doc.blocks || [], i = blocks.findIndex((b) => b.id === start);
  if (i < 0) return [];
  const level = (b) => (b.t === 'h1' ? 1 : b.t === 'h2' ? 2 : b.t === 'h3' ? 3 : 0), mine = level(blocks[i]);
  let j = i + 1;
  while (j < blocks.length && !(mine && level(blocks[j]) && level(blocks[j]) <= mine)) j++;
  return blocks.slice(i, j).map((b) => b.id);
}
