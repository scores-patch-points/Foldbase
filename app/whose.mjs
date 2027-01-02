// whose.mjs: A ROW BELONGS TO WHOEVER WROTE IT. What one person wrote is never changed by another, in any table, whatever program the other runs: every device works this out for itself from the log,
// so there is nothing to ask and nobody to refuse.
//
//   a cell set by the row's own writer        counts
//   a cell set by anybody else                is a SUGGESTION beside the row: the entry reads as `cell?`, which nothing that folds a table takes up. The writer uses it or dismisses it (`met`); who made it takes it back
//   a row withdrawn by the Foldbase's owner   is gone from everybody's tables but its writer's own, where it stays and says it is hidden
//   a withdrawal of somebody's own edit or own deletion, by another   does nothing: a deleted row is not brought back over its writer's head
//
// A person here is `m` (whoever made the Foldbase), a guest's device (`guest.<id>`), or `?…` for an entry nobody has vouched for yet, whose name proves nothing.
// Pure: it is given the view and who wrote what, and says which entries read otherwise. engine.mjs applies it in view(), so every reader of tables gets the same answer.
// What it does not cover (said in WHOSE-ROWS.md): the table itself, its fields, documents, files.
import { deviceName } from './owner-delete.mjs';

const ROWS = new Set(['row+', 'rows+']), ABOUT = new Set(['row+', 'rows+', 'cell=']);
export const SUGGESTED = 'cell?', NO_EFFECT = { retract: 'retract?', 'tomb+': 'tomb?', 'cell=': 'cell~', 'row+': 'row~' };
const rowKey = (tb, rid) => `${tb}\n${rid}`, cellKey = (b) => `${b.tb}\n${b.rid}\n${b.fid}`;
const canon = (v) => JSON.stringify(v === undefined || v === '' ? null : v);
export const sameValue = (a, b) => canon(a) === canon(b);
const isBody = (b) => !!b && typeof b === 'object' && !Array.isArray(b);
const rowsOf = (e) => (e.op === 'row+' ? [e.body] : Array.isArray(e.body.rows) ? e.body.rows.filter(isBody) : []);

/**
 * `V`: the view, in causal order. `person(e)`: who wrote an entry, as far as this device can know. `device(e)`: which device did. `me`, `myDevice`: this one.
 * `others`: there is somebody else to read it, though they have written nothing. null when one person wrote all of it and there is nobody else: nothing reads otherwise. Else { change: entry id -> { op, own, body? }, suggestions, hidden, owed, ownerOf, isField, valueOf }
 */
export function whose(V, { person, device = person, me, myDevice = me, others = false }) {
  const who = new Map(), by = new Map(); let first, several = false;
  for (const e of V) {
    if (!isBody(e.body) || !(ABOUT.has(e.op) || e.op === 'retract' || e.op === 'tomb+')) continue;
    const p = person(e); who.set(e.id, p); by.set(e.id, e);
    if (first === undefined) first = p; else if (p !== first) several = true;
  }
  if (!several && !others) return null;

  const claims = new Map(), fields = new Set(), change = new Map();   // claims: row -> [{ person, e, r }] in order
  for (const e of V) {
    if (e.op === 'fld+' && isBody(e.body)) fields.add(`${e.body.tb}\n${e.body.id}`);
    if (by.has(e.id) && ROWS.has(e.op)) for (const r of rowsOf(e)) { const k = rowKey(e.body.tb, r.id), l = claims.get(k); const c = { person: who.get(e.id), e, r }; if (l) l.push(c); else claims.set(k, [c]); }
  }
  const isField = (tb, fid) => fields.has(`${tb}\n${fid}`);   // a note a program keeps beside a row (airtable-id) is in no column, and is not the row's
  const claimed = (b, p) => (claims.get(rowKey(b.tb, b.rid)) || []).some((c) => c.person === p);

  // which withdrawals count
  const end = (e) => { let t = e; for (let i = 0; t && t.op === 'retract' && i < 64; i++) t = by.get(t.body.of); return t; };   // what a chain of withdrawals is about in the end
  const notCounted = (e) => {
    const t = by.get(e.body.of); if (!t || who.get(t.id) === who.get(e.id)) return false;
    const owner = who.get(t.id);
    if (ROWS.has(t.op)) return owner === me ? 'hides' : false;
    if (t.op === 'cell=') return isField(t.body.tb, t.body.fid) && claimed(t.body, owner);
    if (t.op !== 'retract') return false;
    const r = end(t); return !!r && who.get(r.id) === owner && (ROWS.has(r.op) || (r.op === 'cell=' && claimed(r.body, owner)));
  };
  const hides = [];
  for (const e of by.values()) if (e.op === 'retract' || e.op === 'tomb+') { const no = notCounted(e); if (no) { change.set(e.id, { op: NO_EFFECT[e.op], own: 'not-theirs' }); if (no === 'hides') hides.push(e); } }
  const dead = new Set(), all = [...by.values()];
  for (const e of all) if (e.op === 'tomb+' && !change.has(e.id)) dead.add(e.body.of);
  for (let i = all.length - 1; i >= 0; i--) { const e = all[i]; if (e.op === 'retract' && !dead.has(e.id) && !change.has(e.id)) dead.add(e.body.of); }
  const hidden = new Set(hides.filter((e) => !dead.has(e.id)).map((e) => e.body.of));

  // whose each row is: the first who wrote it and has not taken it out. One id written by two people is two rows, and each one's edits go to their own
  const holder = new Map();
  const ownerOf = (tb, rid) => {
    const k = rowKey(tb, rid); if (holder.has(k)) return holder.get(k);
    const l = claims.get(k) || [], live = l.filter((c) => !dead.has(c.e.id));
    const c = (String(rid).startsWith('rsub_') && live.find((x) => !x.person.startsWith('guest.') && !x.person.startsWith('?'))) || live.find((x) => !x.person.startsWith('?')) || live[0] || l[0] || null;   // a form's answer is the Foldbase's own, whoever else uses its id
    holder.set(k, c); return c;
  };
  const twins = new Map();   // the other rows of an id: entry id -> Map(row id -> values)
  for (const [, l] of claims) { if (l.length < 2) continue;
    const own = ownerOf(l[0].e.body.tb, l[0].r.id);
    for (const c of l) if (c.person !== own.person) {
      if (String(c.r.id).startsWith('rsub_') && !own.person.startsWith('guest.') && c.e.op === 'row+') { change.set(c.e.id, { op: NO_EFFECT['row+'], own: 'twin' }); continue; }
      (twins.get(c.e.id) || twins.set(c.e.id, new Map()).get(c.e.id)).set(c.r.id, { v: { ...c.r.v }, n: 0 });
    } }

  // the cells, in order
  const values = new Map(), open = new Map(), last = new Map(), met = new Set();
  const start = (b) => { const o = ownerOf(b.tb, b.rid); return o && o.r.v ? o.r.v[b.fid] : undefined; };
  for (const e of all) {
    if (e.op !== 'cell=' || !isField(e.body.tb, e.body.fid)) continue;
    const b = e.body, own = ownerOf(b.tb, b.rid); if (!own) continue;
    const p = who.get(e.id), k = cellKey(b);
    if (p === own.person) {
      if (dead.has(e.id)) continue;
      values.set(k, b.v); last.set(k, e);
      if (Array.isArray(b.met)) for (const id of b.met) met.add(id);
    } else if (claimed(b, p)) {
      const c = claims.get(rowKey(b.tb, b.rid)).filter((x) => x.person === p), w = c.length && twins.get(c[0].e.id)?.get(b.rid);
      change.set(e.id, { op: NO_EFFECT['cell='], own: 'twin' });
      if (w && !dead.has(e.id)) { w.v[b.fid] = b.v; w.n++; }
    } else {
      change.set(e.id, { op: SUGGESTED, own: 'suggested' });
      const m = open.get(k) || open.set(k, new Map()).get(k); m.delete(p); if (!dead.has(e.id)) m.set(p, e);   // each person has one suggestion for a cell, their latest: taking that back brings no earlier one up
    }
  }
  for (const [id, rows] of twins) { const e = by.get(id), put = (r) => (rows.has(r.id) ? { ...r, v: rows.get(r.id).v } : r), n = [...rows.values()].reduce((s, r) => s + r.n, 0);
    if (n) change.set(id, { op: e.op, own: `twin:${n}`, body: e.op === 'row+' ? put(e.body) : { ...e.body, rows: e.body.rows.map((r) => (isBody(r) ? put(r) : r)) } }); }

  const suggestions = [], valueOf = (b) => { const k = cellKey(b); return values.has(k) ? values.get(k) : start(b); };
  for (const m of open.values()) for (const [p, e] of m) {
    const own = ownerOf(e.body.tb, e.body.rid), was = valueOf(e.body);
    if (p.startsWith('?') || met.has(e.id) || dead.has(own.e.id) || sameValue(was, e.body.v)) continue;
    suggestions.push({ id: e.id, tb: e.body.tb, rid: e.body.rid, fid: e.body.fid, v: e.body.v, was, writer: e.writer, ts: e.ts, mine: p === me, forMe: own.person === me });
  }

  /* What this device owes the others about a person's OWN devices. The log never says which devices are one person's, so to anybody else an edit from the phone to a row from the laptop is a suggestion like any other. The laptop says it over in
     its own name, and a withdrawal the same way; then everybody reads the same. */
  const owed = [], mineToo = (e) => who.get(e.id) === me && device(e) !== myDevice;
  for (const [k, e] of last) { const own = ownerOf(e.body.tb, e.body.rid); if (mineToo(e) && !dead.has(own.e.id) && device(own.e) === myDevice) owed.push({ op: 'cell=', body: { tb: e.body.tb, rid: e.body.rid, fid: e.body.fid, v: values.get(k), met: [e.id] } }); }
  const said = new Set(all.filter((e) => e.op === 'retract' && device(e) === myDevice).map((e) => e.body.of));
  for (const e of all) {
    if (e.op === 'retract' && !dead.has(e.id) && mineToo(e)) {
      const t = by.get(e.body.of), r = t && end(t);
      if (t && !said.has(t.id) && device(t) === myDevice && r && device(r) === myDevice && (t.op === 'cell=' || t.op === 'retract')) { said.add(t.id); owed.push({ op: 'retract', body: { of: t.id, why: 'undo' } }); }
    } else if (e.op === 'cell=' && device(e) === myDevice && !dead.has(e.id) && !said.has(e.id) && Array.isArray(e.body.met) && e.body.met.length === 1) {
      const t = by.get(e.body.met[0]); if (t && mineToo(t) && dead.has(t.id)) { said.add(e.id); owed.push({ op: 'retract', body: { of: e.id, why: 'undo' } }); }   // what it said over was taken back
    }
  }
  return { change, suggestions, hidden, owed, isField, ownerOf: (tb, rid) => ownerOf(tb, rid)?.person || null, valueOf };
}

/** the view as it reads: the same entries in the same places, those in `w.change` under their other name */
export const asRead = (V, w) => (w && w.change.size ? V.map((e) => { const c = w.change.get(e.id); return c ? { ...e, ...c } : e; }) : V);

const AT_ONCE = 200;   // typed gap: a device says over no more than this many in one pass; the rest go with the next
/**
 * the same, kept for one open Foldbase and asked by the engine. `o`: { writer, view(): the line as written, stamp(): changes when the log does, vouched(): who has been vouched for (a new object when it is worked out again),
 * known(e): somebody has signed for it under its own name, marked(): the names of the devices the owner marked as theirs, others(): is there anybody else, append(op, body), clashes(), opOf(kind) }
 */
export function rowsByWriter(o) {
  const myDevice = deviceName(o.writer), personOf = (by, marked) => { const d = deviceName(by); return !d.startsWith('guest.') || marked.has(d) ? 'm' : d; };
  let kept = { at: null, ok: null, w: null, me: null };
  const now = (v) => {
    const at = o.stamp(), ok = o.vouched(); if (kept.at === at && kept.ok === ok) return kept.w;
    const marked = o.marked(), names = new Map(), me = personOf(o.writer, marked);
    const person = (e) => { if (!o.known(e)) return `?${deviceName(e.writer)}`; let p = names.get(e.writer); if (p === undefined) names.set(e.writer, p = personOf(e.writer, marked)); return p; };
    kept = { at, ok, me, marked, w: whose(v || o.view(), { person, device: (e) => deviceName(e.writer), me, myDevice, others: o.others() }) }; return kept.w;
  };
  const suggestions = () => now()?.suggestions || [];
  return {
    asRead: (V) => asRead(V, now(V)),
    /** { mine, several, device }: whose a row is. `several`: more than one person writes here; `device`: its writer's, as people() names it, '' for the maker. null: no such row */
    rowOwner(tb, rid) { const w = now(); if (!w) return { mine: true, several: false, device: '' }; const p = w.ownerOf(tb, rid); return p ? { mine: p === kept.me, several: true, device: p === 'm' ? '' : p.replace('guest.', '').replace('?', '') } : null; },
    /** is this (an entry of the log) a row, or several, that somebody else wrote */
    rowsOfAnother(e) { return !!now() && !!e && ROWS.has(o.opOf(e.kind)) && personOf(e.by, kept.marked) !== kept.me; },
    /** what others suggest for cells, and what this person suggests for others': [{ id, tb, rid, fid, v, was, writer, ts, mine, forMe }] */
    suggestions,
    /** the rows (by the entry that added them) of this person's own that the Foldbase's owner hides from everybody else */
    hiddenByOwner: () => now()?.hidden || new Set(),
    /** use a suggestion for one's own row, or not (`use` false): either way it is answered. One's own suggestion is taken back */
    answer(id, use) {
      const s = suggestions().find((x) => x.id === id); if (!s) return null;
      if (s.mine) return o.append('retract', { of: id, why: 'taken back' });
      if (!s.forMe) throw Object.assign(new Error('only whoever wrote the row can use a suggestion'), { code: 'NOT_YOURS' });
      return o.append('cell=', { tb: s.tb, rid: s.rid, fid: s.fid, v: (use ? s.v : s.was) ?? null, met: [id] });
    },
    /** a cell of somebody else's row set to what this person already suggests, or to what it holds: nothing new is written (a program that puts the same value on every pass would fill the log), and a suggestion gone back on is taken back */
    alreadySaid(op, b) {
      if (op !== 'cell=' || !b) return null; const w = now(); if (!w || !w.isField(b.tb, b.fid)) return null;
      const own = w.ownerOf(b.tb, b.rid); if (!own || own === kept.me) return null;
      const mine = w.suggestions.find((s) => s.mine && s.tb === b.tb && s.rid === b.rid && s.fid === b.fid);
      if (mine && sameValue(mine.v, b.v)) return o.view().find((e) => e.id === mine.id) || null;
      if (!sameValue(w.valueOf(b), b.v)) return null;
      return mine ? o.append('retract', { of: mine.id, why: 'taken back' }) : { id: null, op, body: b, writer: o.writer };
    },
    /** what this device says over in its own name, so that others read what the person's own devices wrote as one. A cell two of those devices changed at once waits: which of the two stands is the person's to say (contested.mjs). How many it wrote */
    sayOver() {
      const w = now(); if (!w || !w.owed.length || !o.others()) return 0;
      const mine = (by) => personOf(by, kept.marked) === kept.me, clash = new Set(o.clashes().filter((c) => (Array.isArray(c.by) ? c.by : [c.by]).every((x) => mine(x))).map((c) => c.addr));
      const go = w.owed.filter((x) => x.op !== 'cell=' || !clash.has(`cell:${x.body.tb}:${x.body.rid}:${x.body.fid}`)).slice(0, AT_ONCE);
      for (const x of go) o.append(x.op, x.body); return go.length;
    },
  };
}
