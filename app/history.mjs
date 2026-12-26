// history.mjs: what the log says happened, for people. The recycle bin (what was deleted, and can still come back), the actions (what was done, in words,
// newest first) and undo. Nothing here changes the log; it reads it and says what to append.
//
// Undo is not a second mechanism. The fold reads the log from the end, and a retraction that has itself been retracted does not count. So undoing any
// action is appending a retraction of its entries: an undo of a deletion brings the item back, an undo of an edit brings the earlier value back, an undo of
// a creation removes it, and an undo of an undo does it all again. Every one of them is a new entry, signed and kept like any other.
// A tombstone ends that: an item with one is gone for good, so it is neither in the bin nor undoable.

/** the entries that no longer count: retracted (unless that retraction was itself retracted), or tombstoned */
export function deadSet(L) {
  const dead = new Set();
  for (const e of L) if (e.op === 'tomb+' && e.body) dead.add(e.body.of);
  for (let i = L.length - 1; i >= 0; i--) if (L[i].op === 'retract' && !dead.has(L[i].id)) dead.add(L[i].body.of);
  return dead;
}
export const tombstoned = (L) => new Set(L.filter((e) => e.op === 'tomb+' && e.body).map((e) => e.body.of));
/** retractions the app makes on its own account (a followed calendar withdrawing an event, a calendar taking its events with it): not a person's deletion */
const SYSTEM = new Set(['feed', 'cascade', 'infer']);
const bySystem = (e) => e.op === 'retract' && e.body && SYSTEM.has(e.body.why);

const KIND_OF_DOC = { note: 'note', sheet: 'spreadsheet', doc: 'document' };
/** the things a person makes and deletes: what they are called, and what to call them */
const ITEMS = {
  'doc+': (b) => ({ kind: KIND_OF_DOC[b.kind] || 'document', name: b.title }),
  'file+': (b) => ({ kind: 'file', name: b.name }),
  'media+': (b) => ({ kind: 'video', name: b.title }),
  'tb+': (b) => ({ kind: 'table', name: b.name }),
  'ws+': (b) => ({ kind: 'database', name: b.name }),
  'fld+': (b) => ({ kind: 'field', name: b.n }),
  'folder+': (b) => ({ kind: 'folder', name: b.name }),
  'feed+': (b) => ({ kind: 'feed', name: b.title }),
  'calsrc+': (b) => ({ kind: 'calendar', name: b.name }),
  'cal+': (b) => ({ kind: 'event', name: b.title }),
  'ct+': (b) => ({ kind: 'contact', name: b.name }),
  'auto+': (b) => ({ kind: 'automation', name: b.name }),
  'place+': (b) => ({ kind: 'place', name: b.name }),
  'browse+': (b) => ({ kind: b.k === 'bm' ? 'bookmark' : b.k === 'later' ? 'reading-list page' : 'page sent', name: b.title || b.url }),
  'chat+': (b) => ({ kind: 'conversation', name: b.title }),
  'branch+': (b) => ({ kind: 'branch', name: b.name }),
};
export const isItem = (e) => !!ITEMS[e.op];
export const itemOf = (e) => (e && ITEMS[e.op] ? { ...ITEMS[e.op](e.body || {}) } : null);
const named = (it) => (it ? `${it.kind}${it.name ? ` “${String(it.name).slice(0, 48)}”` : ''}` : 'an item');

/**
 * the bin: items that were deleted (retracted) and can still come back, newest deletion first.
 * isSuperseded(id): an older version of something that was replaced is not a deletion (the page knows which those are).
 */
export function bin(L, { isSuperseded = () => false } = {}) {
  const dead = deadSet(L), gone = tombstoned(L), by = new Map();
  for (const e of L) if (e.op === 'retract' && !dead.has(e.id) && !bySystem(e)) by.set(e.body.of, e);
  return L.filter((e) => isItem(e) && by.has(e.id) && !gone.has(e.id) && !isSuperseded(e.id))
    .map((e) => { const r = by.get(e.id); return { eid: e.id, retractId: r.id, op: e.op, ...itemOf(e), hash: e.body && e.body.hash, size: e.body && e.body.size, deletedAt: r.ts, deletedBy: r.writer }; })
    .sort((a, b) => b.deletedAt - a.deletedAt);
}

/** the entry to append to bring a deleted item back (it is itself an action, and can be undone) */
export const restore = (item) => ({ op: 'retract', body: { of: item.retractId, why: 'restore' } });

// what a person sees in the actions: only what they did, not the machinery under it
const QUIET = new Set(['login-grant+', 'login-call+', 'login-done+', 'sinv+', 'splice-key+', 'chatmsg+', 'read', 'voice-t=', 'pim-claim+', 'pim-done+', 'pim-cred+', 'pim-key+', 'pim-acct=', 'pim-helper=', 'pim-ok=', 'mail+', 'mail-out+', 'mail-st+', 'cal-out+', 'ct-out+', 'pgp+', 'pgp-me=', 'auto-run+', 'auto-node+', 'auto-claim+', 'auto-event+', 'infer+', 'infer-node=', 'infer-claim+', 'infer-done+', 'ice=', 'browse=', 'pos=', 'space=', 'url-in+', 'rule=']);
const EDITS = new Set(['blk+', 'blk=', 'blkm=']);
const WITHIN_MS = 90 * 1000;

function describe(e, byId) {
  const b = e.body || {};
  if (ITEMS[e.op]) return { verb: 'Created', what: named(itemOf(e)) };
  if (e.op === 'retract') {
    const t = byId.get(b.of);
    if (t && t.op === 'retract') { const inner = byId.get(t.body.of); return { verb: b.why === 'restore' ? 'Restored' : 'Undid', what: inner && ITEMS[inner.op] ? named(itemOf(inner)) : 'a deletion' }; }
    return { verb: 'Deleted', what: t && ITEMS[t.op] ? named(itemOf(t)) : t ? 'a change' : 'something' };
  }
  if (e.op === 'branch-merge+') { const nameOf = (id) => id === 'main' ? 'main' : (() => { for (const x of byId.values()) if (x.op === 'branch+' && x.body && x.body.id === id) return `“${String(x.body.name).slice(0, 48)}”`; return 'a branch'; })(); return { verb: 'Merged', what: `${nameOf(b.from)} into ${nameOf(b.into)}` }; }
  if (e.op === 'tomb+') return { verb: 'Deleted forever', what: b.kind ? `a ${b.kind}` : 'an item' };
  if (e.op === 'doc=') return { verb: b.kind === 'doc' ? 'Made into a document' : b.archived === true ? 'Archived' : b.archived === false ? 'Brought back' : b.title !== undefined ? 'Renamed' : 'Changed', what: named(itemOf(byId.get(e.of && e.of[0])) || { kind: 'note', name: b.title }) };
  if (e.op === 'tb=' || e.op === 'ws=') return { verb: 'Renamed', what: named({ kind: e.op === 'tb=' ? 'table' : 'database', name: b.name }) };
  if (e.op === 'fld=') return { verb: 'Changed', what: 'a field' };
  if (e.op === 'cell=') return { verb: 'Edited', what: 'a cell' };
  if (e.op === 'row+' || e.op === 'rows+') return { verb: 'Added', what: e.op === 'rows+' ? `${(b.rows || []).length} rows` : 'a row' };
  if (e.op === 'in=') return { verb: 'Moved', what: 'an item' };
  if (e.op === 'ficon=') return { verb: 'Changed', what: 'a folder icon' };
  if (e.op === 'feed=') return { verb: b.off ? 'Stopped following' : 'Changed', what: named({ kind: 'feed', name: b.title }) };
  if (e.op === 'folder=') return { verb: 'Renamed', what: named({ kind: 'folder', name: b.name }) };
  if (e.op === 'voice+') return { verb: 'Recorded', what: 'a voice note' };
  if (e.op === 'map') return { verb: b.status === 'confirmed' ? 'Confirmed' : 'Matched', what: 'a column' };
  if (EDITS.has(e.op)) return { verb: 'Edited', what: 'a note' };
  return { verb: 'Changed', what: e.op };
}

/**
 * the actions, newest first: { id, entries, ts, by, verb, what, state, undoable }. Edits to the same note by the same writer within 90 s are one action
 * (typing is many entries). state: 'done', 'undone' (something later retracted it) or 'forever' (tombstoned).
 */
export function actions(L, { limit = 200, only = null } = {}) {
  const dead = deadSet(L), gone = tombstoned(L), byId = new Map(L.map((e) => [e.id, e])), out = [];
  for (const e of L) {
    if (QUIET.has(e.op) || !e.body || bySystem(e)) continue;
    if (only && !only(e.op === 'retract' ? byId.get(e.body.of) || e : e)) continue;   // one item's own changes (and the undoing of them)
    const target = e.op === 'retract' ? byId.get(e.body.of) : null, editing = EDITS.has(e.op) || (target && EDITS.has(target.op)), last = out[out.length - 1], doc = editing ? (target ? target.body && target.body.doc : e.body.doc) : undefined;
    if (editing && last && last.edit && last.doc === doc && last.by === e.writer && e.ts - last.ts < WITHIN_MS) { last.entries.push(e.id); last.ts = e.ts; continue; }
    const d = editing ? { verb: 'Edited', what: 'a note' } : describe(e, byId);
    out.push({ id: e.id, entries: [e.id], ts: e.ts, by: e.writer, ...d, edit: !!editing, doc });
  }
  return out.reverse().slice(0, limit).map(({ edit, doc, ...a }) => {
    const all = a.entries, forever = all.some((id) => gone.has(id)), undone = all.every((id) => dead.has(id));
    const isTomb = all.some((id) => byId.get(id).op === 'tomb+');
    return { ...a, state: forever ? 'forever' : undone ? 'undone' : 'done', undoable: !forever && !isTomb && !undone };
  });
}

/** the entries to append to undo an action: a retraction of each of its entries that still counts. Undoing the undo is the same again. */
export function undo(action, L) {
  const dead = deadSet(L);
  return action.entries.filter((id) => !dead.has(id)).map((id) => ({ op: 'retract', body: { of: id, why: 'undo' } }));
}

/**
 * Delete forever: what to append for an item in the bin. The tombstone says what was deleted, not what it held. A voice note's recordings go with it
 * (each gets its own tombstone, so the engine destroys each key). A file or recording is destroyed for good; text is stored inline in the log until
 * bodies are kept apart from entries, so for anything made of text `textRemains` is true and the screen must say so.
 */
export function forever(item, L) {
  const target = L.find((e) => e.id === item.eid), own = (target && target.body) || {};
  const voices = target && target.op === 'doc+' ? L.filter((e) => e.op === 'voice+' && e.body && e.body.doc === own.id) : [];
  return {
    tombstones: [{ op: 'tomb+', body: { of: item.eid, kind: item.kind } }, ...voices.map((v) => ({ op: 'tomb+', body: { of: v.id, kind: 'voice note' } }))],
    holdsBytes: !!own.hash || voices.length > 0,
    textRemains: !!target && target.op !== 'file+' && target.op !== 'media+',
  };
}
