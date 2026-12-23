// airtable-sync.mjs: a person's own copy of an Airtable base, kept up offline and written back. Portable (browser and Node).
//
// WHO SEES WHAT. Airtable decides. Each person connects their own token; their copy holds only what Airtable gave that token, in a space of their own,
// and their changes are sent with their token only, so Airtable enforces and records their permission. Nothing is passed on through one person's token.
// Between two people, only unsent changes to records and fields BOTH hold are swapped (packet / applyPacket); the receiver never sends them.
//
// WHAT IS WHOSE, in the log. An entry with `from: 'airtable'` says what Airtable said. One with `peer` was brought from a colleague's phone: shown, never
// sent. Anything else is this person's own change. A value is sent only if, read again just before, Airtable still says what the change was made from;
// otherwise both are kept and the person is asked. Sending the same change twice finds it already there and does nothing (a new record: see `adopt`).
import { materialize } from './relational.mjs';
import { deadSet } from './history.mjs';
import { headsAmong, historyIndex } from './contested.mjs';
import { ingest, cellValue, names } from './ingest.mjs';

export const LOG_TABLE = 'Foldbase change log';   // written by airtable-log.mjs; never read in as data, never logged about
export const ID_FIELD = 'Foldbase ID';            // optional: a text field of this name makes sending a new record safe to repeat
const COMPUTED = new Set(['formula', 'rollup', 'multipleLookupValues', 'count', 'autoNumber', 'createdTime', 'createdBy', 'lastModifiedTime', 'lastModifiedBy', 'button', 'aiText', 'externalSyncSource']);
const WRITABLE = new Set(['singleLineText', 'multilineText', 'richText', 'email', 'url', 'phoneNumber', 'number', 'currency', 'percent', 'rating', 'duration', 'checkbox', 'singleSelect', 'multipleSelects', 'date', 'dateTime', 'multipleRecordLinks', 'singleCollaborator', 'multipleCollaborators', 'barcode']);
const NUMERIC = new Set(['number', 'currency', 'percent', 'rating', 'duration']);
export const canEdit = (level) => level === 'edit' || level === 'create';
export const canSee = (level) => ['read', 'comment', 'edit', 'create'].includes(level);
export const wsOf = (base) => `src-airtable-${base}`;
const tbOf = (base, id) => `${wsOf(base)}-${id}`;
const metaOf = (base) => `airtable-meta-${base}`;
const PEER = 'airtable-peer:';

/** two values that read the same here. Empty, absent and unticked are one thing, as they are in Airtable */
export function norm(type, v) {
  if (v === null || v === undefined || v === '' || v === false) return '';
  if (NUMERIC.has(type) && Number.isFinite(Number(v))) return String(Number(v));
  if (type === 'dateTime' && Number.isFinite(Date.parse(v))) return String(Date.parse(v));
  return String(v);
}

// ---- what a cell's words are to Airtable ----------------------------------------------------------------------------------------
/** names in one cell, "a, b", read against the names that exist (a name may itself hold a comma). null if some part is not one of them */
function parts(text, known) {
  const longest = [...known].sort((a, b) => b.length - a.length), out = [];
  let rest = String(text);
  while (rest) {
    const hit = longest.find((k) => rest === k || rest.startsWith(`${k}, `));
    if (hit === undefined) return null;
    out.push(hit); rest = rest.slice(hit.length + 2);
  }
  return out;
}
const person = (s) => { const m = /<([^<>\s]+@[^<>\s]+)>\s*$/.exec(s) || /^([^\s<>,]+@[^\s<>,]+)$/.exec(s.trim()); return m ? { email: m[1] } : null; };   // regex-ok: an email address
/** the value to write for a cell, as { value }, or { skip: why } when it cannot be said to Airtable without guessing. `linked(tableId)` -> Map name -> [record ids] */
export function toRemote(f, v, linked) {
  if (COMPUTED.has(f.type)) return { skip: 'Airtable works this out itself' };
  if (f.type === 'multipleAttachments') return { skip: 'attachments are not sent' };
  if (!WRITABLE.has(f.type)) return { skip: `a ${f.type} field cannot be written from here` };
  if (f.type === 'checkbox') return { value: !!v && v !== 'false' };
  const empty = v === null || v === undefined || v === '', list = f.type === 'multipleSelects' || f.type === 'multipleRecordLinks' || f.type === 'multipleCollaborators';
  if (empty) return { value: list ? [] : null };
  if (NUMERIC.has(f.type)) return Number.isFinite(Number(v)) ? { value: Number(v) } : { skip: `"${v}" is not a number` };
  const choices = ((f.options && f.options.choices) || []).map((c) => c.name);
  if (f.type === 'singleSelect') return choices.includes(String(v)) ? { value: String(v) } : { skip: `"${v}" is not one of the choices` };
  if (f.type === 'multipleSelects') { const p = parts(v, choices); return p ? { value: p } : { skip: `"${v}" has something that is not one of the choices` }; }
  if (f.type === 'multipleRecordLinks') {
    const by = linked(f.options && f.options.linkedTableId), p = by && parts(v, by.keys());
    if (!p) return { skip: `"${v}" names a record that is not in the linked table` };
    if (p.some((n) => by.get(n).length > 1)) return { skip: `"${v}" names more than one record` };
    return { value: p.map((n) => by.get(n)[0]) };
  }
  if (f.type === 'singleCollaborator') { const p = person(String(v)); return p ? { value: p } : { skip: `"${v}" does not give an email address` }; }
  if (f.type === 'multipleCollaborators') { const p = String(v).split(', ').map(person); return p.every(Boolean) ? { value: p } : { skip: `"${v}" does not give email addresses` }; }
  if (f.type === 'barcode') return { value: { text: String(v) } };
  return { value: String(v) };
}

// ---- reading the log --------------------------------------------------------------------------------------------------------------
/** the base's tables as last seen: { tableId: { name, primary, fields } }. Kept in the log so that it is known offline */
export function schemaOf(space, base) {
  const out = {};
  for (const e of space.view()) if (e.op === 'cell=' && e.body.tb === metaOf(base) && e.body.fid === 'schema') { if (e.body.v) out[e.body.rid] = e.body.v; else delete out[e.body.rid]; }
  return out;
}
function keepSchema(space, base, sets) {
  const had = schemaOf(space, base);
  for (const d of sets) { const v = { name: d.name, primary: d.primary, fields: d.fields }; if (JSON.stringify(had[d.id]) !== JSON.stringify(v)) space.append('cell=', { tb: metaOf(base), rid: d.id, fid: 'schema', v, from: 'airtable' }); }
}

/** everything the log says about each row of the base: what Airtable said, what this person changed, what colleagues brought */
function read(space, base) {
  const view = space.view(), dead = deadSet(view), schema = schemaOf(space, base), tables = new Map();
  const byTb = new Map(Object.keys(schema).map((id) => [tbOf(base, id), id]));
  const table = (tb) => tables.get(tb) || tables.set(tb, new Map()).get(tb);
  const retracts = new Map();
  for (const e of view) if (e.op === 'retract' && !dead.has(e.id)) retracts.set(e.body.of, e);
  const row = (tb, rid) => table(tb).get(rid) || table(tb).set(rid, { rid, made: null, remoteId: null, gone: null, cells: new Map(), peers: new Map(), sending: null }).get(rid);
  const cell = (r, fid) => r.cells.get(fid) || r.cells.set(fid, []).get(fid);
  for (const e of view) {
    const b = e.body;
    if (!b || !byTb.has(b.tb)) continue;
    if (e.op === 'row+') {
      const r = row(b.tb, b.id);
      if (r.made) continue;   // the first is the row, as the page reads it
      r.made = e; r.gone = retracts.get(e.id) || null;
      if (b.from) r.remoteId ||= b.id;
      for (const f of schema[byTb.get(b.tb)].fields) if (!b.peer) cell(r, f.id).push({ e, v: b.v[f.id] ?? null, theirs: !!b.from });
    } else if (e.op === 'cell=' && !dead.has(e.id)) {
      const r = row(b.tb, b.rid);
      if (b.fid === 'airtable-id') r.remoteId = b.v;
      else if (b.fid === 'airtable-sending') r.sending = b.v;
      else if (String(b.fid).startsWith(PEER)) { if (b.v) r.peers.set(b.fid, b.v); else r.peers.delete(b.fid); }
      else if (!b.peer) cell(r, b.fid).push({ e, v: b.v ?? null, theirs: !!b.from });
    }
  }
  return { view, schema, tables };
}

/** of one cell's entries: what this person has changed and not yet seen in Airtable (`mine`, each with the value it was changed from), and what Airtable last said (`said`) */
function pendingOf(type, setters, ix) {
  if (!setters.length) return { mine: [], said: null, heads: [] };
  const heads = setters.length === 1 ? setters : (() => { const ids = new Set(headsAmong(setters.map((s) => s.e), ix()).map((e) => e.id)); return setters.filter((s) => ids.has(s.e.id)); })();
  const theirs = setters.filter((s) => s.theirs), said = theirs.length ? theirs[theirs.length - 1].v : null, mine = [];
  for (const h of heads) {
    if (h.theirs) continue;
    let was = null;
    for (let i = theirs.length - 1; i >= 0; i--) { const at = ix(); if (at.descends(at.pos.get(h.e.id), at.pos.get(theirs[i].e.id))) { was = theirs[i].v; break; } }
    if (norm(type, h.v) !== norm(type, was)) mine.push({ value: h.v, was, at: h.e.ts, id: h.e.id });
  }
  return { mine, said, heads: heads.map((h) => h.e.id) };
}
const indexOf = (space) => { let ix = null; return () => (ix ||= historyIndex().extend(space.raw())); };
const peersOf = (r, fid) => [...r.peers.entries()].filter(([k]) => k.startsWith(PEER) && k.endsWith(`:${fid}`)).map(([k, v]) => ({ key: k, user: k.slice(PEER.length, -(fid.length + 1)), ...v }));

/** what has been changed here and not yet sent, without asking Airtable: [{ kind: 'field'|'new'|'delete', ... }] */
export function unsent(space, base) {
  const { schema, tables } = read(space, base), ix = indexOf(space), out = [];
  for (const [tid, t] of Object.entries(schema)) for (const r of (tables.get(tbOf(base, tid)) || new Map()).values()) {
    if (!r.made) continue;
    const at = { table: tid, tableName: t.name, row: r.rid, record: r.remoteId };
    if (r.made.body.peer) continue;
    if (r.gone) { if (r.remoteId && r.gone.body.why !== 'airtable') out.push({ kind: 'delete', ...at, at: r.gone.ts, id: r.gone.id }); continue; }
    if (!r.remoteId) {
      const values = {};
      for (const f of t.fields) { const p = pendingOf(f.type, r.cells.get(f.id) || [], ix); const v = p.mine.length ? p.mine[p.mine.length - 1].value : null; if (norm(f.type, v)) values[f.id] = v; }
      if (Object.keys(values).length) out.push({ kind: 'new', ...at, values, at: r.made.ts, id: r.made.id });
      continue;
    }
    for (const f of t.fields) {
      const p = pendingOf(f.type, r.cells.get(f.id) || [], ix);
      for (const m of p.mine) out.push({ kind: 'field', ...at, field: f.id, fieldName: f.name, ...m });
    }
  }
  return out;
}

// ---- bringing a base in ---------------------------------------------------------------------------------------------------------
const data = (sets) => sets.filter((d) => d.name !== LOG_TABLE);   // even one a person made with that name

/** who the token is and what it may do, or a refusal in plain words */
export async function checkAccess(client) {
  let access;
  try { access = await client.access(); } catch (e) { if (e.status !== 401) throw e; throw Object.assign(new Error('Airtable refused the token (removed, expired or changed)'), { code: 'NO_ACCESS', access: { level: 'none' } }); }
  if (!canSee(access.level)) throw Object.assign(new Error(access.level === 'none' ? 'Airtable does not give this token that base' : `this token’s access to the base (${access.level}) does not include its tables`), { code: 'NO_ACCESS', access });
  return access;
}
/**
 * access lost: the copy's tables are taken off the screen (and put back if access returns). Unsent changes stay. What was read before is still in this
 * device's log, and in whatever was copied from it: it cannot be taken back.
 */
export function lock(space, base, locked) {
  const view = space.view(), dead = deadSet(view), ids = new Set(view.filter((e) => e.op === 'tb+' && String(e.body.id).startsWith(`${wsOf(base)}-`)).map((e) => e.id));
  if (locked) { for (const id of ids) if (!dead.has(id)) space.append('retract', { of: id, why: 'airtable' }); }
  else for (const e of view) if (e.op === 'retract' && !dead.has(e.id) && e.body.why === 'airtable' && ids.has(e.body.of)) space.append('retract', { of: e.id, why: 'airtable' });
}

export async function bringIn(space, client, { log } = {}) {
  const access = await checkAccess(client), sets = data(await client.datasets());
  keepSchema(space, client.id, sets);
  const report = await ingest(space, { ...client, name: access.baseName || client.name, download: client.download }, { perRow: true, sets, log });
  return { access, report };
}

// ---- what would happen --------------------------------------------------------------------------------------------------------------
const linkIndex = (sets) => { const named = names(sets); return (tid) => { const d = sets.find((x) => x.id === tid); if (!d) return null; const by = new Map(); for (const r of d.records) { const n = named.get(r.id); if (!by.has(n)) by.set(n, []); by.get(n).push(r.id); } return by; }; };
const sig = (x) => JSON.stringify(x);

/**
 * Read Airtable again and say what would happen. Writes nothing.
 * -> { access, send: [], conflicts: [], skipped: [], waiting: [] (colleagues' changes, theirs to send), pull: [] (functions), sets, total (records in the base) }
 */
export async function plan(space, client) {
  const base = client.id, access = await checkAccess(client), all = await client.datasets(), sets = data(all);
  const { tables } = read(space, base), ix = indexOf(space), named = names(sets), linked = linkIndex(sets);
  const out = { access, send: [], conflicts: [], skipped: [], waiting: [], pull: [], arrived: [], sets, all };
  const writes = canEdit(access.level);
  const refuse = (at, why) => out.skipped.push({ ...at, why });
  for (const d of sets) {
    const tb = tbOf(base, d.id), rows = tables.get(tb) || new Map(), remote = new Map(d.records.map((r) => [r.id, r]));
    const idField = d.fields.find((f) => f.name === ID_FIELD && f.type === 'singleLineText');
    const here = (f, r) => { if (f.type === 'multipleAttachments') return undefined; return cellValue(f, r.values[f.id], named) ?? null; };
    const claimed = new Set([...rows.values()].map((r) => r.remoteId).filter(Boolean));
    const put = (rid, fid, v, of) => space.append('cell=', { tb, rid, fid, v, from: 'airtable' }, of);
    const valuesOf = (r) => { const v = {}; for (const f of d.fields) { const x = here(f, r); if (x !== undefined && x !== null) v[f.id] = x; } return v; };
    const nameOf = (rid, r) => { const x = r ? named.get(r.id) : null; return x || rid; };

    // new here: a row this person (or a colleague) made that Airtable may or may not have
    const adopt = (r, values) => {
      const unclaimed = d.records.filter((x) => !claimed.has(x.id));
      if (idField) return d.records.find((x) => x.values[idField.id] === r.rid) || null;
      // without an id field: only after a send of this row was begun (or a colleague, whose row this is, has had time to send it), and only a record that reads the same
      if (!r.sending && !r.made.body.peer) return null;
      return unclaimed.find((x) => Date.parse(x.createdTime || 0) >= r.made.ts - 300_000 && d.fields.every((f) => !WRITABLE.has(f.type) || f.name === ID_FIELD || norm(f.type, here(f, x)) === norm(f.type, values[f.id]))) || null;
    };
    for (const r of rows.values()) {
      if (!r.made || r.gone || r.remoteId) continue;
      const theirs = !!r.made.body.peer, values = {};
      if (theirs) Object.assign(values, r.made.body.v);
      else for (const f of d.fields) { const p = pendingOf(f.type, r.cells.get(f.id) || [], ix); if (p.mine.length && norm(f.type, p.mine[p.mine.length - 1].value)) values[f.id] = p.mine[p.mine.length - 1].value; }
      if (!Object.keys(values).length) continue;
      const found = adopt(r, values);
      const at = { table: d.id, tableName: d.name, row: r.rid, name: String(values[d.primary] ?? r.rid) };
      if (found) {
        claimed.add(found.id); r.remoteId = found.id;
        if (!theirs) out.arrived.push(r.made.id);
        out.pull.push(() => { put(r.rid, 'airtable-id', found.id); for (const f of d.fields) { const x = here(f, found); if (x !== undefined) put(r.rid, f.id, x); } });
        continue;
      }
      if (theirs) { out.waiting.push({ kind: 'new', ...at, who: r.made.body.who }); continue; }
      const fields = {}, sent = {};
      for (const [fid, v] of Object.entries(values)) {
        const f = d.fields.find((x) => x.id === fid), to = f ? toRemote(f, v, linked) : { skip: 'this column is not in Airtable' };
        if (to.skip) refuse({ ...at, field: fid, fieldName: f ? f.name : fid }, to.skip); else { fields[fid] = to.value; sent[fid] = v; }
      }
      if (idField) fields[idField.id] = r.rid;
      if (!Object.keys(fields).length) continue;
      if (!writes) { refuse(at, `your access is “${access.level}”: this new record is kept here and not sent`); continue; }
      out.send.push({ kind: 'create', ...at, fields, values: sent, idField: idField ? idField.id : null, at: r.made.ts, id: r.made.id, sig: sig(['create', d.id, r.rid, sent]) });
    }

    // in both
    for (const r of rows.values()) {
      if (!r.made || !r.remoteId) continue;
      const theirs = remote.get(r.remoteId), at = { table: d.id, tableName: d.name, row: r.rid, record: r.remoteId, name: nameOf(r.rid, theirs) };
      const pend = d.fields.map((f) => ({ f, ...pendingOf(f.type, r.cells.get(f.id) || [], ix) }));
      const changed = pend.filter((p) => p.mine.length);
      if (r.gone) {
        if (r.gone.body.why === 'airtable') continue;
        if (!theirs) { out.arrived.push(r.gone.id); continue; }
        const moved = pend.filter((p) => WRITABLE.has(p.f.type) && norm(p.f.type, here(p.f, theirs)) !== norm(p.f.type, p.said));
        const what = { kind: 'delete', ...at, at: r.gone.ts, id: r.gone.id };
        if (!writes) refuse(at, `your access is “${access.level}”: the deletion is kept here and not sent`);
        else if (moved.length) out.conflicts.push({ ...at, key: `${d.id}/${r.rid}`, type: 'deleted-here', changed: moved.map((p) => ({ field: p.f.name, airtable: here(p.f, theirs), was: p.said })), what, gone: r.gone.id,
          choices: ['airtable', 'mine'], sig: sig(['dh', r.rid, moved.map((p) => here(p.f, theirs))]) });
        else out.send.push({ ...what, sig: sig(['delete', d.id, r.rid]) });
        continue;
      }
      if (!theirs) {
        if (changed.length) out.conflicts.push({ ...at, key: `${d.id}/${r.rid}`, type: 'deleted-there', changed: changed.map((p) => ({ field: p.f.name, mine: p.mine[0].value })), made: r.made.id, choices: ['airtable', 'mine'], sig: sig(['dt', r.rid]) });
        else out.pull.push(() => space.append('retract', { of: r.made.id, why: 'airtable' }));
        continue;
      }
      for (const { f, mine, said, heads } of pend) {
        const now = here(f, theirs);
        if (now === undefined) continue;   // attachments: read in once, not compared
        const peers = peersOf(r, f.id), pending = peers.filter((p) => norm(f.type, p.value) !== norm(f.type, now));
        const there = { ...at, field: f.id, fieldName: f.name };
        const clearPeers = () => { for (const p of peers) put(r.rid, p.key, null); };
        const distinct = [...new Map(mine.map((m) => [norm(f.type, m.value), m])).values()];
        if (!distinct.length) {
          for (const p of pending) out.waiting.push({ kind: 'field', ...there, who: p.who, value: p.value });
          if (norm(f.type, now) !== norm(f.type, said)) out.pull.push(() => { put(r.rid, f.id, now, heads); clearPeers(); });
          continue;
        }
        if (distinct.length === 1 && norm(f.type, distinct[0].value) === norm(f.type, now)) { out.pull.push(() => { put(r.rid, f.id, now, heads); clearPeers(); }); out.arrived.push(...mine.map((m) => m.id)); continue; }
        const to = toRemote(f, distinct[0].value, linked);
        if (COMPUTED.has(f.type) || f.type === 'multipleAttachments' || (distinct.length === 1 && to.skip)) { refuse(there, `${to.skip}: your value stays here only`); continue; }
        if (!writes) { refuse(there, `your access is “${access.level}”: kept here and not sent`); continue; }
        const agrees = distinct.length === 1 && mine.every((m) => norm(f.type, m.was) === norm(f.type, now)) && pending.every((p) => norm(f.type, p.value) === norm(f.type, distinct[0].value));
        if (agrees) { out.send.push({ kind: 'update', ...there, value: to.value, from: now, to: distinct[0].value, heads, at: distinct[0].at, id: distinct[0].id, clear: peers.map((p) => p.key), sig: sig(['update', d.id, r.rid, f.id, distinct[0].value]) }); continue; }
        out.conflicts.push({ ...there, key: `${d.id}/${r.rid}/${f.id}`, type: 'field', airtable: now, was: distinct[0].was, mine: distinct.map((m) => m.value), theirs: pending.map((p) => ({ user: p.user, who: p.who, value: p.value })),
          heads, clear: peers.map((p) => p.key), at: distinct[0].at, id: distinct[0].id,
          choices: ['airtable', ...distinct.map((_, i) => `mine:${i}`), ...pending.map((p) => `theirs:${p.user}`)], sig: sig(['field', r.rid, f.id, now, distinct.map((m) => m.value), pending.map((p) => p.value)]) });
      }
    }

    // only there
    for (const x of d.records) if (!claimed.has(x.id) && !rows.has(x.id)) out.pull.push(() => space.append('row+', { tb, id: x.id, v: valuesOf(x), from: 'airtable' }));
  }
  return out;
}

// ---- doing it -----------------------------------------------------------------------------------------------------------------------
const chunk = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, (i + 1) * n));

/** settle one disagreement in the log, as the person chose. Sending, where their value was kept, follows on the next plan */
function settle(space, base, c, choice) {
  const tb = tbOf(base, c.table), put = (fid, v, of, extra = { from: 'airtable' }) => space.append('cell=', { tb, rid: c.row, fid, v, ...extra }, of);
  if (c.type === 'deleted-here') { if (choice !== 'airtable') return c.what; space.append('retract', { of: c.gone, why: 'airtable' }); return null; }
  if (c.type === 'deleted-there') {
    if (choice === 'airtable') space.append('retract', { of: c.made, why: 'airtable' });
    else put('airtable-id', null, undefined, {});   // it is a new record again
    return null;
  }
  const said = put(c.field, c.airtable, c.heads);   // "I have seen that Airtable says this"
  for (const k of c.clear) put(k, null);
  if (choice.startsWith('mine:')) put(c.field, c.mine[Number(choice.slice(5))], said && said.id ? [said.id] : undefined, { settled: 'kept mine over Airtable' });
  else if (choice.startsWith('theirs:')) { const t = c.theirs.find((x) => `theirs:${x.user}` === choice); put(c.field, t.value, undefined, { peer: t.user }); put(`${PEER}${t.user}:${c.field}`, { value: t.value, was: c.airtable, who: t.who }, undefined, { peer: t.user }); }
  return null;
}

/**
 * Do what was previewed. Airtable is read again first; only what is still as it was shown is done, the rest comes back in `changed` to be looked at.
 * choices: { conflictKey: 'airtable' | 'mine' | 'mine:0' | 'theirs:usr…' }. `before(send)` is told of each write before it is made, `after(send, record)` once it has.
 */
export async function apply(space, client, preview, { choices = {}, before = () => {}, after = () => {}, arrived = () => {}, refused = () => {}, decided = () => {} } = {}) {
  const base = client.id, report = { sent: [], refused: [], changed: [], settled: [], conflicts: [], skipped: [], waiting: [], interrupted: null };
  let now = await plan(space, client);
  const shown = new Map((preview.conflicts || []).map((c) => [c.key, c.sig]));
  const forced = [];
  for (const c of now.conflicts) {
    const choice = choices[c.key];
    if (!choice || shown.get(c.key) !== c.sig || !(c.choices.includes(choice))) continue;
    const del = settle(space, base, c, choice); report.settled.push({ key: c.key, choice });
    if (c.type === 'field' && !choice.startsWith('mine')) decided(c, choice === 'airtable' ? 'kept Airtable’s value' : 'left to a colleague');
    if (del) forced.push({ ...del, sig: JSON.stringify(['delete', c.table, c.row]), settled: 'deleted although Airtable had changed it' });
  }
  if (report.settled.length) now = await plan(space, client);
  for (const f of now.pull) f();
  keepSchema(space, base, now.sets);
  arrived(now.arrived);

  const agreed = new Set((preview.send || []).map((s) => s.sig));
  // a value the person has just chosen to keep was not in the preview as a send: the choice was the agreement
  const chosen = new Set(Object.entries(choices).filter(([, v]) => v.startsWith('mine')).map(([k]) => k));
  const send = [...now.send.filter((s) => agreed.has(s.sig) || chosen.has(`${s.table}/${s.row}/${s.field}`)).map((s) => (chosen.has(`${s.table}/${s.row}/${s.field}`) ? { ...s, settled: 'kept my value over the other' } : s)), ...forced.filter((x) => !now.send.some((s) => s.sig === x.sig))];
  report.changed = now.send.filter((s) => !send.includes(s));
  report.conflicts = now.conflicts.filter((c) => !forced.some((f) => f.row === c.row)); report.skipped = now.skipped; report.waiting = now.waiting;

  const done = (s, record) => {
    const tb = tbOf(base, s.table), d = now.sets.find((x) => x.id === s.table), named = names(now.sets);
    const put = (fid, v, of) => space.append('cell=', { tb, rid: s.row, fid, v, from: 'airtable' }, of);
    if (s.kind === 'create') { put('airtable-id', record.id); }
    if (record && record.fields) for (const f of d.fields) if (s.kind === 'create' || f.id === s.field) put(f.id, cellValue(f, record.fields[f.id], named) ?? null, s.heads);
    for (const k of s.clear || []) put(k, null);
    report.sent.push(s); after(s, record);
  };
  /** one request of up to 10; if Airtable refuses it, one at a time, so that one bad value does not hold back the rest */
  async function request(items, run, take) {
    try { take(items, await run(items)); }
    catch (e) {
      if (!e.status || e.status === 429 || e.status >= 500 || e.status === 401) throw e;
      if (items.length === 1) { report.refused.push(...items[0].from.map((s) => ({ ...s, why: e.message }))); items[0].from.forEach(refused); return; }
      for (const one of items) await request([one], run, take);
    }
  }
  try {
    for (const d of now.sets) {
      const mine = send.filter((s) => s.table === d.id);
      const byRecord = new Map();
      for (const s of mine.filter((x) => x.kind === 'update')) { const g = byRecord.get(s.record) || byRecord.set(s.record, { id: s.record, fields: {}, from: [] }).get(s.record); g.fields[s.field] = s.value; g.from.push(s); }
      for (const items of chunk([...byRecord.values()], 10)) { for (const i of items) for (const s of i.from) before(s); await request(items, (list) => client.update(d.id, list.map(({ id, fields }) => ({ id, fields }))), (list, got) => list.forEach((i) => { const r = got.find((x) => x.id === i.id); for (const s of i.from) done(s, r); })); }
      const creates = mine.filter((x) => x.kind === 'create').map((s) => ({ fields: s.fields, from: [s] }));
      for (const items of chunk(creates, 10)) {
        const idField = items[0].from[0].idField;
        for (const i of items) { const s = i.from[0]; space.append('cell=', { tb: tbOf(base, d.id), rid: s.row, fid: 'airtable-sending', v: Date.now() }); before(s); }
        await request(items, (list) => (idField ? client.upsert(d.id, list.map(({ fields }) => ({ fields })), idField) : client.create(d.id, list.map(({ fields }) => ({ fields })))),
          (list, got) => list.forEach((i, n) => done(i.from[0], idField ? got.find((r) => r.fields[idField] === i.from[0].row) : got[n])));
      }
      for (const items of chunk(mine.filter((x) => x.kind === 'delete').map((s) => ({ id: s.record, from: [s] })), 10)) {
        for (const i of items) before(i.from[0]);
        await request(items, (list) => client.remove(d.id, list.map((i) => i.id)), (list) => list.forEach((i) => { report.sent.push(i.from[0]); after(i.from[0], null); }));
      }
    }
  } catch (e) { report.interrupted = e.message; }
  return report;
}

// ---- between two people, with no internet ----------------------------------------------------------------------------------------
/** what this device holds, said to a colleague's so that nothing is sent that theirs was not given by Airtable */
export function holding(space, base) {
  const { schema, tables } = read(space, base), out = {};
  for (const [tid, t] of Object.entries(schema)) out[tid] = { fields: t.fields.map((f) => f.id), records: [...(tables.get(tbOf(base, tid)) || new Map()).values()].filter((r) => r.made && !r.gone && r.remoteId).map((r) => r.remoteId) };
  return out;
}
/**
 * this person's unsent changes that the other may be shown: only in tables and fields theirs holds, only records theirs holds (an Airtable id is not to be
 * guessed, so holding it is having been given it), and a link only where every record named is one they hold
 */
export function packet(space, base, theirs, from) {
  const { schema, tables } = read(space, base), out = [], held = [];
  const linkOk = (f, v) => {
    if (f.type !== 'multipleRecordLinks' || !v) return true;
    const tid = f.options && f.options.linkedTableId, t = schema[tid], known = new Set((theirs[tid] || {}).records);
    if (!t) return false;
    const by = new Map([...(tables.get(tbOf(base, tid)) || new Map()).values()].filter((r) => r.made && r.remoteId).map((r) => { const s = r.cells.get(t.primary) || []; return [String(s.length ? s[s.length - 1].v : r.remoteId), r.remoteId]; }));
    const p = parts(v, by.keys());
    return !!p && p.every((n) => known.has(by.get(n)));
  };
  for (const c of unsent(space, base)) {
    const t = schema[c.table], know = theirs[c.table];
    if (!know) { held.push(c); continue; }
    const fields = new Set(know.fields), records = new Set(know.records), field = (fid) => t.fields.find((f) => f.id === fid);
    if (c.kind === 'new') {
      const values = Object.fromEntries(Object.entries(c.values).filter(([fid, v]) => fields.has(fid) && linkOk(field(fid), v)));
      if (Object.keys(values).length) out.push({ kind: 'new', table: c.table, row: c.row, values, at: c.at });
    } else if (!records.has(c.record)) held.push(c);
    else if (c.kind === 'delete') out.push({ kind: 'delete', table: c.table, record: c.record, at: c.at });
    else if (fields.has(c.field) && linkOk(field(c.field), c.value) && linkOk(field(c.field), c.was)) out.push({ kind: 'field', table: c.table, record: c.record, field: c.field, value: c.value, was: c.was, at: c.at });
    else held.push(c);
  }
  return { base, from, changes: out, held: held.length };
}
/** take a colleague's changes: shown here and kept beside this person's own, never sent from here. -> { taken, differ: [], ignored } */
export function applyPacket(space, base, pack) {
  if (!pack || pack.base !== base || !pack.from || !/^[A-Za-z0-9]{3,40}$/.test(pack.from.user || '') || !Array.isArray(pack.changes) || pack.changes.length > 5000) throw new Error('that is not a set of changes for this base');   // regex-ok: a user id
  const { schema, tables } = read(space, base), ix = indexOf(space), peer = pack.from.user, who = String(pack.from.name || peer).slice(0, 80);
  const report = { taken: 0, differ: [], ignored: 0, who };
  const simple = (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v);
  for (const c of pack.changes) {
    const t = schema[c.table], tb = tbOf(base, c.table), rows = tables.get(tb) || new Map();
    if (!t) { report.ignored++; continue; }
    const put = (rid, fid, v) => space.append('cell=', { tb, rid, fid, v, peer });
    if (c.kind === 'new') {
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(c.row) || !c.values || !Object.entries(c.values).every(([k, v]) => t.fields.some((f) => f.id === k) && simple(v))) { report.ignored++; continue; }   // regex-ok: a row id
      const had = rows.get(c.row);
      if (!had || !had.made) space.append('row+', { tb, id: c.row, v: c.values, peer, who });
      else if (had.made.body.peer) for (const [fid, v] of Object.entries(c.values)) put(c.row, fid, v);
      report.taken++; continue;
    }
    const r = [...rows.values()].find((x) => x.made && x.remoteId === c.record);
    if (!r) { report.ignored++; continue; }
    if (c.kind === 'delete') { put(r.rid, `${PEER}${peer}:*`, { deleted: true, who }); report.taken++; continue; }
    const f = t.fields.find((x) => x.id === c.field);
    if (c.kind !== 'field' || !f || !simple(c.value) || !simple(c.was)) { report.ignored++; continue; }
    const p = pendingOf(f.type, r.cells.get(f.id) || [], ix);
    put(r.rid, `${PEER}${peer}:${f.id}`, { value: c.value, was: c.was, who });
    if (!p.mine.length) put(r.rid, f.id, c.value);
    else if (p.mine.some((m) => norm(f.type, m.value) !== norm(f.type, c.value))) report.differ.push({ table: t.name, record: c.record, field: f.name, mine: p.mine[0].value, theirs: c.value });
    report.taken++;
  }
  return report;
}
