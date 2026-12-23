// contested.mjs: THE REFEREE'S READING (EVA·Ground, "show a clash and let a person settle it"), in the page's own terms. Pure: the answer is a function of the entries and of the state the page's fold made of them.
//
// THE GAP. When two devices change the same place before either has seen the other's change, both entries are in the log. The page's fold applies them in log order, so the later one wins, and says nothing: the person
// whose change lost does not know it did, and the other does not know it was a coin toss. (Verified with two tabs. The engine has had conflicts() all along, and the page never calls it: only merging branches shows clashes.)
//
// WHAT THIS DOES. contested(log, state) lists the places the page SHOWS that have two or more different latest values: a paragraph's words, and a table cell. For each, every version with who wrote it and when,
// and which one the page is showing now. settle(place, choice) writes the person's choice as an ordinary edit (`{ op, body, of }`, to be appended like any other) that CITES every entry it settles. It is a later
// edit than all of them, so on every device that holds it the place has one latest value and is no longer listed; and nothing is erased: the other versions stay in the log, as every edit does.
//
// WHAT COUNTS AS A CLASH (the page's terms, not the engine's). The engine's conflicts() compares whole bodies at one address, and a paragraph's address is shared by every change to it: its text, its tick-box, its style.
// A tick set on one device while the words were changed on another is not a contradiction (the page keeps both), and a tick set after seeing both texts has not chosen between them. So this reads FIELD BY FIELD:
//   the words of a paragraph    the entries `blk=` that set `x` (with `h`, how it is marked up), at one document and paragraph
//   a table cell                the entries `cell=` at one table, row and column
// Among the live entries that set the field, the HEADS are those no other live entry comes after, by causal descent (what an entry saw, `seen`, and what it cites, `of`: the same walk core.mjs findConflicts does). Two or
// more heads with different content are a clash. Heads with the same content agree. An entry that saw the other is later, not a rival; one writer's edits are always in a line; a retracted or erased entry is not live
// (history.mjs deadSet, which is the page's own rule), and a retraction is not itself a version.
//
// WHICH ONE THE PAGE SHOWS comes from the page's state (`state`, what fold() returned) when it is given: the paragraph's words, the cell's value. That is the page's own answer, not a second guess at it, and it is also how
// a place the page does not show (its document or row was deleted, its paragraph's id is repeated) is left out. Without a state the fold's rule is applied to the log (the last live entry in log order wins).
//
// THE ONE THING THE CALLER MUST DO. Ancestry is walked through the WHOLE history, but the places come from the log the page shows. The log the page shows leaves out entries that sit on the path from one edit to a later one:
// the machinery's own (an acknowledgement, a signature, a device's name: an edit's `seen` names whatever was newest on its device, and that is often one of these) and, with branches, the other lines' entries. Walked
// through only the log the page shows, an edit that saw the other loses its path and looks like a clash (found by running two devices, then tests 14 here and 2 and 7 in contested-engine.test.mjs). So the reading
// takes `graph: ENGINE.raw()`, the engine's own list of every entry in causal order, and `reader({ raw })` (what the page uses) will not be made without it.
//
// READERS. The Pharos repo has askHeads and latestOf (lib/pharos.mjs), which find the heads at an address by reading a log backward and stopping on proof, and report `contested` when there are two. The portable
// core Foldbase vendors has neither (hyphae/PHAROS.md section 1b). Theirs would give the heads at an ADDRESS, which for a paragraph is the field-blind answer above; the walk here is the same one (heads among the live
// entries at one place, by descent), over the entries the engine already hands the page. When the vendored core has askHeads, `headsAmong` below is the one place to replace.
//
// NOT BUILT, and named (GAPS): combining two texts into one (a text merge, which needs a text CRDT or a three-way merge on a base this can find but does not yet use); clashes of a tick-box, a style, a title, a name, a
// move, a spreadsheet cell; two rows made with one id. elsewhere() lists what the engine reports at those places, so that nothing is silently dropped.
import { deadSet } from './history.mjs';

const sorted = (v) => { if (Array.isArray(v)) return v.map(sorted); if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v).sort()) o[k] = sorted(v[k]); return o; } return v; };
const canon = (v) => { const s = JSON.stringify(sorted(v)); return s === undefined ? 'undefined' : s; };
const isId = (v) => typeof v === 'string' && v.length > 0;
/** the 8-character id of the device a writer belongs to (writers are `device.tab`, and `guest.device.tab` for a device that came in by a link) */
export const deviceId = (writer) => { const p = String(writer).split('.'); return p[0] === 'guest' ? p[1] || '' : p[0]; };
const deviceKey = (writer) => String(writer).split('.').slice(0, String(writer).startsWith('guest.') ? 2 : 1).join('.');

/** the kinds of place presented. `take(body)` says whether an entry of this op sets the field and, if so, where and to what. */
const KINDS = {
  'blk=': {
    kind: 'block',
    take(b) {
      if (b.x == null || !isId(b.doc) || !isId(b.id)) return null;
      return { id: `block:${b.doc}:${b.id}`, where: { doc: b.doc, block: b.id }, key: canon([b.x, 'h' in b ? b.h : '-']), version: { text: b.x, ...('h' in b ? { h: b.h } : {}), ...('bn' in b ? { bn: b.bn } : {}) } };
    },
    /** the page's answer for this place: { label, same(version) }, or null when the page does not show it (or cannot say which of two paragraphs an edit belongs to) */
    shows(state, where, ix) {
      const d = ix.docs.get(where.doc); if (!d) return null;
      const bs = (d.blocks || []).filter((x) => x.id === where.block); if (bs.length !== 1) return null;
      const cur = bs[0];
      return { label: { doc: d.title == null ? '' : String(d.title) }, same: (v) => canon(cur.x) === canon(v.text) && (!('h' in v) || canon(cur.h == null ? null : cur.h) === canon(v.h)) };
    },
    settle(place, version, choice) {
      if (choice && typeof choice.text === 'string') return { doc: place.where.doc, id: place.where.block, x: choice.text, h: null };
      const v = version; return { doc: place.where.doc, id: place.where.block, x: v.text, h: 'h' in v ? v.h : null, ...('bn' in v ? { bn: v.bn } : {}) };
    },
  },
  'cell=': {
    kind: 'cell',
    take(b) {
      if (!isId(b.tb) || !isId(b.rid) || !isId(b.fid)) return null;
      return { id: `cell:${b.tb}:${b.rid}:${b.fid}`, where: { tb: b.tb, row: b.rid, field: b.fid }, key: canon(b.v === undefined ? null : b.v), version: { value: b.v === undefined ? null : b.v } };
    },
    shows(state, where, ix) {
      const t = ix.tables.get(where.tb); if (!t) return null;
      const f = (t.f || []).find((x) => x.id === where.field); if (!f) return null;
      const rows = t.r || [], at = rows.findIndex((x) => x.id === where.row); if (at < 0) return null;   // the page puts an edit on the first row of that id
      const r = rows[at], first = (t.f || [])[0], lead = first && first.id !== where.field && r.v ? r.v[first.id] : undefined;   // the row is named by its first column, unless that is the cell in question
      const row = lead == null || String(lead).trim() === '' ? `Row ${at + 1}` : String(lead).trim().slice(0, 40);
      return { label: { table: t.name == null ? '' : String(t.name), field: f.n == null ? '' : String(f.n), row }, same: (v) => canon(r.v ? (r.v[where.field] === undefined ? null : r.v[where.field]) : null) === canon(v.value) };
    },
    settle(place, version, choice) {
      const v = choice && 'value' in choice ? choice.value : version.value;
      return { tb: place.where.tb, rid: place.where.row, fid: place.where.field, v };
    },
  },
};
const placesOf = (state) => {
  const first = (list) => { const m = new Map(); for (const x of list || []) if (!m.has(x.id)) m.set(x.id, x); return m; };   // the page uses the first of a repeated id
  return { docs: first(state.docs), tables: first(state.tb) };
};

/**
 * WHO CAME AFTER WHOM, over the whole history (every entry in causal order, as ENGINE.raw() gives it). Walking back entry by entry from a later edit to an earlier one costs the entries between them, and
 * every edited place asks: measured, that was 17.8 s for 32,000 entries. What makes it cheap is that most entries cite the one just before them (one device writing on, having seen all that came before), so a
 * run of such entries is ONE step: if every entry from s to x cites the one before it, then x comes after all of them, and only the entries in the run that ALSO cite something else (a merge of another device's
 * work) lead anywhere new. The index keeps, for each position, where its run starts, and the few positions that cite something besides the one before. It only grows at the end: `extend` reads what is new, and
 * starts again if what it held is not the start of the list it is given.
 */
export function historyIndex() {
  const ix = { n: 0, last: null, pos: new Map(), start: [], ex: new Map(), exAt: [] };
  ix.extend = (entries) => {
    if (ix.n > entries.length || (ix.n > 0 && entries[ix.n - 1].id !== ix.last)) { ix.n = 0; ix.last = null; ix.pos = new Map(); ix.start = []; ix.ex = new Map(); ix.exAt = []; }
    for (let k = ix.n; k < entries.length; k++) {
      const e = entries[k], at = new Set();
      ix.pos.set(e.id, k);
      for (const id of e.seen || []) { const q = ix.pos.get(id); if (q !== undefined && q < k) at.add(q); }
      for (const id of e.of || []) { const q = ix.pos.get(id); if (q !== undefined && q < k) at.add(q); }
      const direct = k > 0 && at.has(k - 1);
      ix.start[k] = direct ? ix.start[k - 1] : k;
      const extra = direct ? [...at].filter((q) => q !== k - 1) : [...at];
      if (extra.length) { ix.ex.set(k, extra); ix.exAt.push(k); }
    }
    ix.n = entries.length; ix.last = entries.length ? entries[entries.length - 1].id : null;
    return ix;
  };
  /** is the entry at position p the one at q, or one it came after? (what it saw, and what it cites, all the way back) */
  ix.descends = (q, p) => {
    if (p > q) return false;
    if (p >= ix.start[q]) return true;                    // the commonest answer, and it costs nothing: p is in the run q continues (or is q)
    const todo = [q], top = new Map();
    while (todo.length) {
      const x = todo.pop();
      if (x < p) continue;
      const st = ix.start[x];
      if (p >= st && p <= x) return true;                 // inside the run that x continues: all of it comes before x
      const done = top.has(st) ? top.get(st) : st - 1;
      if (x <= done) continue;                            // this run has been followed up to here already
      top.set(st, x);
      let lo = 0, hi = ix.exAt.length;                    // the positions in (done, x] that cite something besides the one before
      while (lo < hi) { const m = (lo + hi) >> 1; if (ix.exAt[m] <= done) lo = m + 1; else hi = m; }
      for (; lo < ix.exAt.length && ix.exAt[lo] <= x; lo++) for (const q2 of ix.ex.get(ix.exAt[lo])) if (q2 >= p) todo.push(q2);
    }
    return false;
  };
  return ix;
}

/**
 * the heads among `setters` (entries of one place, in log order): those no other one comes after, by what each saw and cited, read through `ix`.
 * This is the one place to replace with the Pharos askHeads, once the vendored core has it.
 */
export function headsAmong(setters, ix) {
  const at = setters.map((e) => { const q = ix.pos.get(e.id); if (q === undefined) throw Object.assign(new Error('an entry of the log is not in the history it was given'), { code: 'NO_HISTORY' }); return q; });
  const heads = [setters.length - 1];
  for (let i = setters.length - 2; i >= 0; i--) {
    if (ix.descends(at[i + 1], at[i]) || heads.some((h) => ix.descends(at[h], at[i]))) continue;   // a later edit came after it: the next one first, which is nearly always the one
    heads.push(i);
  }
  return heads.reverse().map((i) => setters[i]);
}

/**
 * the contested places of a log: [{ id, kind, where, label, versions, shown, heads }], in a fixed order (by id).
 *   log      the entries the page shows (LOG), in causal order, each { id, writer, ts, op, body, seen, of }
 *   state    what the page's fold made of them (D). With it, only places the page shows are listed and `shown` is the page's own answer; without it, every place is listed and `shown` is the last in log order
 *   opts     { self: the writer of this tab (marks who wrote each version: 'here', 'window' for another window of this device, 'other'),
 *              graph: every entry of the history in causal order (ENGINE.raw()): who came after whom is read through it. Left out, the log itself is read, which is right only for a log that holds everything,
 *              index: a historyIndex() kept from the last call, so that only what is new is read }
 * a place: { id: 'block:doc:id' | 'cell:table:row:field', kind: 'block' | 'cell', where, label: { doc } | { table, field, row },
 *            versions: [{ text, h?, bn? } | { value }, plus entries: [{ id, writer, device, at, who }] ], shown: index into versions or null, heads: [entry ids] }
 */
export function contested(log, state = null, opts = {}) {
  const dead = deadSet(log), buckets = new Map();
  for (const e of log) {
    const k = KINDS[e.op]; if (!k || dead.has(e.id) || !e.body || typeof e.body !== 'object') continue;
    const t = k.take(e.body); if (!t) continue;
    const b = buckets.get(t.id) || buckets.set(t.id, { k, t, setters: [] }).get(t.id);
    b.setters.push({ e, key: t.key, version: t.version });
  }
  let hist = null;
  const index = () => hist || (hist = (opts.index || historyIndex()).extend(opts.graph || log));   // read when a place has two different texts to tell apart, and not before
  const ix = state ? placesOf(state) : null, out = [];
  for (const { k, t, setters } of buckets.values()) {
    if (new Set(setters.map((s) => s.key)).size < 2) continue;   // every live entry says the same: nothing to contest
    const byEntry = new Map(setters.map((s) => [s.e.id, s]));
    const heads = headsAmong(setters.map((s) => s.e), index()).map((e) => byEntry.get(e.id));
    if (new Set(heads.map((h) => h.key)).size < 2) continue;      // the latest entries agree
    let shows = null;
    if (state) { shows = k.shows(state, t.where, ix); if (!shows) continue; }
    const versions = [], byKey = new Map();
    for (const h of [...heads].sort((a, b) => (a.e.id < b.e.id ? -1 : 1))) {
      let v = byKey.get(h.key); if (!v) { v = { ...h.version, entries: [] }; byKey.set(h.key, v); versions.push(v); }
      v.entries.push({ id: h.e.id, writer: h.e.writer, device: deviceId(h.e.writer), at: h.e.ts, who: opts.self == null ? null : h.e.writer === opts.self ? 'here' : deviceKey(h.e.writer) === deviceKey(opts.self) ? 'window' : 'other' });
    }
    let shown = null;
    if (shows) { const i = versions.findIndex((v) => shows.same(v)); shown = i < 0 ? null : i; }
    else { const last = setters[setters.length - 1].e.id; shown = versions.findIndex((v) => v.entries.some((x) => x.id === last)); if (shown < 0) shown = null; }
    out.push({ id: t.id, kind: k.kind, where: t.where, label: shows ? shows.label : {}, versions, shown, heads: heads.map((h) => h.e.id).sort() });
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : 1));
}

/**
 * the edit that records a person's choice for a place: { op, body, of, place }. Append it like any edit (`ENGINE.append(op, body, of)`): `of` names every entry it settles, so it comes after them all, on every device.
 *   choice   { version: n }  the n-th version of place.versions, as it was written
 *            { text }        words of the person's own, for a paragraph
 *            { value }       a value of the person's own, for a cell
 */
export function settle(place, choice) {
  const bad = (why) => Object.assign(new Error(`that is not something to choose: ${why}`), { code: 'NO_CHOICE' });
  const k = Object.values(KINDS).find((x) => x.kind === (place && place.kind)); if (!k) throw bad('no such place');
  if (!choice || typeof choice !== 'object') throw bad('nothing was named');
  let version = null;
  if ('version' in choice) { const n = choice.version; if (!Number.isInteger(n) || n < 0 || n >= place.versions.length) throw bad('no such version'); version = place.versions[n]; }
  else if (place.kind === 'block' && typeof choice.text === 'string') { /* the person's own words */ }
  else if (place.kind === 'cell' && 'value' in choice) { /* the person's own value */ }
  else throw bad('a version, or words (for a paragraph) or a value (for a cell) of your own');
  const body = k.settle(place, version, choice), op = Object.keys(KINDS).find((x) => KINDS[x] === k);
  return { op, body, of: [...place.heads], place: place.id };
}

/**
 * what the page makes once: a reader that remembers its last answer while the log and the state are the same ones (the page asks several times between actions).
 *   reader({ raw: () => ENGINE.raw(), self: () => ENGINE.writer })  then  read(LOG, D)
 * `raw` is required: without the whole history the walk calls an edit that saw the other a clash (see above). It is asked for only when the log or the state is new.
 */
export function reader({ raw, self } = {}) {
  if (!raw) throw Object.assign(new Error('the whole history is needed to tell a later edit from a rival one: give raw (ENGINE.raw)'), { code: 'NO_HISTORY' });
  let last = null; const index = historyIndex();
  return (log, state) => {
    const n = log.length, tail = n ? log[n - 1].id : '', me = typeof self === 'function' ? self() : self;
    if (last && last.state === state && last.n === n && last.tail === tail && last.me === me) return last.out;
    const out = contested(log, state, { self: me, graph: typeof raw === 'function' ? raw() : raw, index }); last = { state, n, tail, me, out }; return out;
  };
}

// ---- what the engine reports that this does not present ----
const WHAT = [['doc:', 'a document\'s title or settings'], ['tb:', 'a table\'s name'], ['ws:', 'a database\'s name'], ['fld:', 'a column\'s name or settings'], ['folder:', 'a folder\'s name'], ['sheet:', 'a spreadsheet\'s cells or sheets'],
  ['in:', 'which folder an item is in'], ['pos:', 'where an item sits'], ['ficon:', 'a folder\'s picture'], ['form:', 'a form'], ['cmt:', 'a comment'], ['space:', 'the space\'s name'], ['auto', 'an automation'], ['row:', 'a row made twice'], ['blk:', 'where a paragraph sits, or a paragraph made twice']];
/**
 * the engine's conflicts (ENGINE.conflicts(): [{ addr, cell, a, b, by }]) that are NOT a paragraph's words or a table cell: each with `what`, in words. A paragraph's tick-box and style share the paragraph's address with its
 * words, so the engine reports them there; they are judged here by field and are not "elsewhere".
 */
export function elsewhere(conflicts) {
  const mine = (c) => c.cell === 'DEF·Figure' && (c.addr.startsWith('cell:') || (c.addr.startsWith('blk:') && !c.addr.endsWith(':at')));
  return (conflicts || []).filter((c) => c && typeof c.addr === 'string' && !mine(c)).map((c) => ({ ...c, what: (WHAT.find(([p]) => c.addr.startsWith(p)) || [0, 'something else'])[1] }));
}

/** what is not built, each with what it needs (the tests carry the same as todo tests that fail until it is) */
export const GAPS = [
  { what: 'Two texts combined into one that keeps what both devices wrote (a text merge)', needs: 'the text both sides started from (the walk that finds the heads can give it), a rule that gives the same result on every device (a three-way merge on that base, or a text CRDT with ids on characters), and for a CRDT a new kind of entry that records an edit as inserts and deletes instead of the whole new text' },
  { what: 'A tick-box, a block\'s style, a title, a name, a move or a spreadsheet cell changed on two devices at once is not presented', needs: 'a place kind for each in this table (what field it sets, how to say it in words, how to settle it); elsewhere() already names what the engine reports there. A spreadsheet cell has no address of its own yet (shc= puts a batch of cells in one entry)' },
  { what: 'The same row made on two devices with one id (an import done twice) is folded as one row by the page, and their starting values are not listed', needs: 'a decision on which values are the row\'s, and a place kind for the entries row+ and rows+' },
  { what: 'A paragraph whose id is repeated in one document is left out', needs: 'the page to say which of the two an edit belongs to (its fold puts the edit on the first, dead or alive); the ids the page makes are never repeated, so this only arises from another writer' },
  { what: 'Typing your own value for a table cell is not offered on the screen', needs: 'the column\'s type (a number, a date, a choice) to turn what is typed into a value of that type; settle() takes a value, but the screen offers only the versions' },
];
