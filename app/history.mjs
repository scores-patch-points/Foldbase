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
  'ct-out+': (b) => ({ kind: 'contact', name: b.name }),
  'auto+': (b) => ({ kind: 'automation', name: b.name }),
  'place+': (b) => ({ kind: 'place', name: b.name }),
  'browse+': (b) => ({ kind: b.k === 'bm' ? 'bookmark' : b.k === 'later' ? 'reading-list page' : 'page sent', name: b.title || b.url }),
  'chat+': (b) => ({ kind: 'conversation', name: b.title }),
  'row+': () => ({ kind: 'row', name: '' }),
  'mail+': (b) => ({ kind: 'email', name: b.subj }),
  'dm-in+': (b) => ({ kind: 'message', name: b.x }),
  'dm-out+': (b) => ({ kind: 'message', name: b.x }),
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
  // a row or a message is in the bin only when a person pressed Delete on it (typing and syncing withdraw them too)
  const asked = (e) => !['ct-out+', 'row+', 'mail+', 'dm-in+', 'dm-out+'].includes(e.op) || by.get(e.id).body.why === 'delete';
  return L.filter((e) => isItem(e) && by.has(e.id) && asked(e) && !gone.has(e.id) && !isSuperseded(e.id))
    .map((e) => { const r = by.get(e.id); return { eid: e.id, retractId: r.id, op: e.op, ...itemOf(e), hash: e.body && e.body.hash, size: e.body && e.body.size, deletedAt: r.ts, deletedBy: r.writer }; })
    .sort((a, b) => b.deletedAt - a.deletedAt);
}

/** the entry to append to bring a deleted item back (it is itself an action, and can be undone) */
export const restore = (item) => ({ op: 'retract', body: { of: item.retractId, why: 'restore' } });

// what a person sees in the actions: only what they did, not the machinery under it
const QUIET = new Set(['retract?', 'tomb?', 'cell~', 'row~', 'at=', 'app=', 'vfile-check+', 'dev=', 'hide+', 'dm-in+', 'dm-out+', 'dm-done+', 'login-grant+', 'login-call+', 'login-done+', 'sinv+', 'splice-key+', 'chatmsg+', 'read', 'voice-t=', 'pim-claim+', 'pim-done+', 'pim-cred+', 'pim-key+', 'pim-acct=', 'pim-helper=', 'pim-ok=', 'mail+', 'mail-out+', 'mail-st+', 'cal-out+', 'ct-out+', 'pgp+', 'pgp-me=', 'auto-run+', 'auto-node+', 'auto-claim+', 'auto-event+', 'infer+', 'infer-node=', 'infer-claim+', 'infer-done+', 'ice=', 'browse=', 'pos=', 'space=', 'url-in+', 'rule=']);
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
  if (e.op === 'cell?') return { verb: 'Suggested', what: 'a cell' };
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
  const earlier = target && target.op === 'file+' ? earlierOnly(L, target) : [];
  return {
    tombstones: [{ op: 'tomb+', body: { of: item.eid, kind: item.kind } }, ...voices.map((v) => ({ op: 'tomb+', body: { of: v.id, kind: 'voice note' } })), ...earlier.map((id) => ({ op: 'tomb+', body: { of: id, kind: item.kind } }))],
    holdsBytes: !!own.hash || voices.length > 0,
    textRemains: !!target && target.op !== 'file+' && target.op !== 'media+',
  };
}

/** the versions a file grew from that no other file grew from: they go when it goes for good */
function earlierOnly(L, file) {
  const files = new Map(L.filter((e) => e.op === 'file+' && e.body).map((e) => [e.id, e.body])), old = new Set([...files.values()].map((b) => b.prev));
  const gone = new Set(L.filter((e) => e.op === 'tomb+' && e.body).map((e) => e.body.of)), chain = (id) => { const out = []; for (let p = files.get(id)?.prev; p && files.has(p) && !out.includes(p); p = files.get(p).prev) out.push(p); return out; };
  const kept = new Set(); for (const id of files.keys()) if (id !== file.id && !old.has(id) && !gone.has(id)) for (const p of chain(id)) kept.add(p);
  return chain(file.id).filter((p) => !kept.has(p) && !gone.has(p));
}

// ---- versions: every pause a save wrote is a version of a note or document, and the list is shown in levels ----
const DOC_OPS = new Set(['doc+', 'doc=', 'blk+', 'blk=', 'blkm=']);
// typed gap: hand-set, under typed.js TYPED_MS (600 ms), so that the entries one save writes together are one version and two pauses never are
export const SAVE_GAP_MS = 500;
export const HOUR_MS = 3600 * 1000, DAY_MS = 24 * HOUR_MS;

/** a note's or document's versions, oldest first: { seq, ts, by, entries }. One version is what one writer wrote at once (the entries of one save, under SAVE_GAP_MS apart,
 *  or the entries of one restore, which carry the same `one` mark however slowly they were written). `seq` is the last entry's, so the version is the fold up to it.
 *  A retraction of one of its entries (a restore, an undo) counts as a change too. Read from the log alone.
 *  A writer's clock can be wrong. `ts` is therefore never earlier than the version before it in the log, so a device with a slow clock does not push its newest save down
 *  among old ones; and a clock that steps back never joins two saves (a gap below zero is not a short one). */
export function versions(L, doc) {
  const mine = new Set(), out = [];
  L.forEach((e, i) => {
    const b = e.body || {};
    const hit = (DOC_OPS.has(e.op) && (b.doc === doc || (e.op.startsWith('doc') && b.id === doc))) || (e.op === 'retract' && mine.has(b.of));
    if (!hit) return; mine.add(e.id);
    const seq = e.seq ?? i + 1, last = out[out.length - 1], raw = Number(e.ts) || 0, gap = last ? raw - last.raw : -1;
    if (last && last.by === e.writer && ((b.one && b.one === last.one) || (!b.one && !last.one && gap >= 0 && gap < SAVE_GAP_MS))) { last.entries.push(e.id); last.raw = raw; last.ts = Math.max(last.ts, raw); last.seq = seq; return; }
    out.push({ seq, ts: Math.max(last ? last.ts : -Infinity, raw), raw, by: e.writer, entries: [e.id], ...(b.one ? { one: b.one } : {}) });
  });
  return out.map(({ raw, one, ...v }) => v);
}

/** the versions in levels, newest first in each: every one of the last hour; the last of each hour for the day before that; the last of each day before that.
 *  `within`: for each version shown for an hour or a day, the others of that hour or day (newest first), so none is out of reach.
 *  A time ahead of `now` (a clock running fast) counts as now. `now` is passed in, so the same log and the same moment always give the same list.
 *  `offset`: the local time's distance from UTC in ms, so days end at local midnight */
export function levels(vs, now, { offset = 0 } = {}) {
  const hour = [], day = [], earlier = [], within = new Map(), hours = new Map(), days = new Map();
  for (const v of [...vs].reverse()) {
    const ts = Math.min(v.ts, now), age = now - ts;
    if (age < HOUR_MS) { hour.push(v); continue; }
    const [seen, list, k] = age < DAY_MS ? [hours, day, Math.floor((ts + offset) / HOUR_MS)] : [days, earlier, Math.floor((ts + offset) / DAY_MS)];
    const top = seen.get(k); if (!top) { seen.set(k, v); list.push(v); within.set(v.seq, []); } else within.get(top.seq).push(v);
  }
  return { hour, day, earlier, within };
}

// ---- the past of files and folders: read from the log alone. Nothing here removes: going back adds a version ----
const goneForGood = (L) => new Set(L.filter((e) => e.op === 'tomb+' && e.body).map((e) => e.body.of));

/** a file's versions, oldest first, in the shape `levels` takes: the entry `eid` and those it grew from. One deleted for good is not offered */
export function fileVersions(L, eid) {
  const by = new Map(L.filter((e) => e.op === 'file+' && e.body).map((e) => [e.id, e])), gone = goneForGood(L), out = [], seen = new Set();
  let ts = Infinity;
  for (let e = by.get(eid); e && !seen.has(e.id); e = by.get(e.body.prev)) {
    seen.add(e.id); ts = Math.min(ts, Number(e.ts) || 0);
    if (!gone.has(e.id)) out.push({ seq: e.seq, ts, by: e.writer, eid: e.id, hash: e.body.hash, name: e.body.name, size: e.body.size, type: e.body.type || '' });
  }
  return out.reverse();
}

/** Files as they were once the entry at `seq` was in (null: now): { folders: id -> { name, parent, eid }, files: [{ eid, body, folder }] } */
export function filesAt(L, seq = null) {
  const end = seq === null ? L.length : L.findIndex((e, i) => (e.seq ?? i + 1) === seq) + 1, part = L.slice(0, end), dead = deadSet(part), gone = goneForGood(L);
  const folders = new Map(), place = new Map(), files = [];
  for (const e of part) {
    const b = e.body; if (!b || dead.has(e.id)) continue;
    if (e.op === 'folder+' && b.sec === 'files') folders.set(b.id, { name: String(b.name || 'Folder'), parent: b.parent || '', eid: e.id });
    else if (e.op === 'folder=' && folders.has(b.id)) folders.get(b.id).name = String(b.name || '');
    else if (e.op === 'in=' && b.sec === 'files' && b.ref) place.set(b.ref, b.folder || '');
    else if (e.op === 'file+' && !gone.has(e.id)) files.push({ eid: e.id, body: b });
  }
  for (const f of files) f.folder = folders.has(place.get(f.body.hash)) ? place.get(f.body.hash) : '';
  return { folders, files };
}

/** whether `id` is the folder `top` or lies in it ('' : all of Files) */
const inside = (folders, id, top) => { if (!top) return true; for (let f = id, n = 0; f && n < 64; f = folders.get(f)?.parent, n++) if (f === top) return true; return false; };
export function folderAt(L, folder, seq = null) {
  const s = filesAt(L, seq);
  return { folders: new Map([...s.folders].filter(([id]) => inside(s.folders, id, folder))), files: s.files.filter((f) => inside(s.folders, f.folder, folder)) };
}

/** the times a folder's contents changed, oldest first, in the shape `levels` takes */
export function folderVersions(L, folder = '') {
  const all = new Map(), refs = new Set(), mine = new Set(), out = [];
  for (const e of L) if (e.op === 'folder+' && e.body?.sec === 'files') all.set(e.body.id, { parent: e.body.parent || '' });
  for (const e of L) if (e.op === 'in=' && e.body?.sec === 'files' && inside(all, e.body.folder || '', folder) && (e.body.folder || !folder)) refs.add(e.body.ref);
  L.forEach((e, i) => {
    const b = e.body || {};
    const hit = (e.op === 'file+' && (!folder || refs.has(b.hash))) || (e.op === 'in=' && b.sec === 'files' && (!folder || refs.has(b.ref)))
      || ((e.op === 'folder+' || e.op === 'folder=') && all.has(b.id) && inside(all, b.id, folder)) || (e.op === 'retract' && mine.has(b.of));
    if (!hit) return; mine.add(e.id);
    const seq = e.seq ?? i + 1, last = out[out.length - 1], raw = Number(e.ts) || 0, gap = last ? raw - last.raw : -1;
    if (last && last.by === e.writer && gap >= 0 && gap < SAVE_GAP_MS) { last.entries.push(e.id); last.raw = raw; last.ts = Math.max(last.ts, raw); last.seq = seq; return; }
    out.push({ seq, ts: Math.max(last ? last.ts : -Infinity, raw), raw, by: e.writer, entries: [e.id] });
  });
  return out.map(({ raw, ...v }) => v);
}

/** what to append to bring a folder back to how it was at `seq`: [{ op, body }]. What was made since stays. A file changed since gets a new version that is the old one;
 *  a file or folder deleted since is added again; one moved is put back. No bytes are needed: an entry names them by hash. `newId` is not needed: folders come back under their own ids */
export function folderRestore(L, folder, seq) {
  const then = folderAt(L, folder, seq), now = filesAt(L), out = [];
  const depth = (id) => { let n = 0; for (let f = id; f && n < 64; f = then.folders.get(f)?.parent) n++; return n; };
  for (const [id, f] of [...then.folders].sort((a, b) => depth(a[0]) - depth(b[0]))) {
    const n = now.folders.get(id);
    if (!n) out.push({ op: 'folder+', body: { id, sec: 'files', name: f.name, parent: f.parent || null } });
    else if (n.name !== f.name) out.push({ op: 'folder=', body: { id, name: f.name } });
  }
  const prev = new Map(L.filter((e) => e.op === 'file+' && e.body).map((e) => [e.id, e.body.prev]));
  const grew = (id, from) => { const seen = new Set(); for (let x = id; x && !seen.has(x); x = prev.get(x)) { if (x === from) return true; seen.add(x); } return false; };
  const placed = new Map(now.files.map((f) => [f.body.hash, f.folder]));
  for (const t of then.files) {
    const lives = now.files.filter((f) => grew(f.eid, t.eid)), same = lives.find((f) => f.body.hash === t.body.hash && f.body.name === t.body.name);
    if (!same) {
      const cur = lives[0], { parts, prev: _, ...body } = t.body;
      out.push({ op: 'file+', body: { ...body, prev: cur ? cur.eid : t.eid } });
      if (cur) out.push({ op: 'retract', body: { of: cur.eid } });
    }
    if (!same || (placed.get(t.body.hash) ?? same.folder) !== t.folder) out.push({ op: 'in=', body: { ref: t.body.hash, sec: 'files', folder: t.folder || null } });
  }
  return out;
}

/** two versions' paragraphs side by side: [{ was, now }] in order, one of them null where a paragraph was taken out or put in. Compared whole, by their text */
export function compareBlocks(was, now) {
  const a = was.map((b) => b.x || ''), c = now.map((b) => b.x || ''), n = a.length, m = c.length;
  const t = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = a[i] === c[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const out = []; let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === c[j]) { out.push({ was: a[i], now: c[j] }); i++; j++; }
    else if (j < m && (i === n || t[i][j + 1] >= t[i + 1][j])) out.push({ was: null, now: c[j++] });
    else out.push({ was: a[i++], now: null });
  }
  return out;
}
