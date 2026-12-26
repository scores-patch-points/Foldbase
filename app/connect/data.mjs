// data.mjs: what a program may do with a space: read it as databases, tables, notes and files, and add to it. Shared by the MCP server (mcp.mjs), the
// HTTP API (api.mjs) and the command line (cli.mjs). Every write is the entry the app itself would write, appended through the engine, so it is signed and
// kept like any other. Nothing here deletes or removes.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { materialize, parse, query as runSql, MATCH_BUDGET } from '../relational.mjs';
import { deadSet } from '../history.mjs';
import * as F from '../forms.mjs';
import { newInbox, inboxClient, serverOrigin, publisherFor, shareOwnerKeys } from '../inbox/client.mjs';
import { collectSpace } from '../collector.mjs';

/** something asked for that cannot be done: the words are for whoever asked. `status` is what an HTTP answer carries. */
export class Refused extends Error { constructor(message, status = 400) { super(message); this.name = 'Refused'; this.status = status; } }

// ids that cannot be taken for the page's own counted ones (index.html: uid)
const newId = (prefix) => `${prefix}_${randomBytes(8).toString('hex')}`;
const lower = (s) => String(s ?? '').normalize('NFC').toLocaleLowerCase();
const iso = (ts) => (Number.isFinite(ts) ? new Date(ts).toISOString().slice(0, 16) + 'Z' : null);
const listed = (names, max = 20) => names.slice(0, max).map((n) => `"${n}"`).join(', ') + (names.length > max ? `, and ${names.length - max} more` : '');
// typed gaps: hand-set sizes, so that one answer cannot fill an assistant's whole context
const CELL_MAX = 2000, PAGE_CHARS = 24000;
const cut = (v) => (typeof v === 'string' && v.length > CELL_MAX ? `${v.slice(0, CELL_MAX)}… [cut: ${v.length} characters]` : v);

function paged(all, offset = 0, limit = 50) {
  const out = []; let size = 0;
  for (let i = offset; i < all.length && out.length < limit; i++) { size += JSON.stringify(all[i]).length; if (out.length && size > PAGE_CHARS) break; out.push(all[i]); }
  const next = offset + out.length;
  return { items: out, total: all.length, ...(next < all.length ? { next_offset: next } : {}) };
}
const chars = (text, offset = 0, max = 6000) => ({ text: text.slice(offset, offset + max), characters: text.length, ...(offset + max < text.length ? { next_offset: offset + max } : {}) });

/* ================= the space as it stands (the page's own fold, for what a program reads) ================= */
function foldDocs(entries, dead) {
  const docs = new Map();
  for (const e of entries) {
    if (e.op === 'retract' || (dead.has(e.id) && e.op !== 'blk+')) continue;   // a deleted block keeps its place, so what follows it stays put
    const b = e.body, d = b && docs.get(b.doc);
    const touch = (x) => { x.updated = Math.max(x.updated, e.ts || 0); };
    if (e.op === 'doc+') docs.set(b.id, { id: b.id, ws: b.ws, title: String(b.title ?? ''), kind: b.kind || 'doc', blocks: [], voice: [], tabs: {}, cells: {}, updated: e.ts || 0 });
    else if (e.op === 'doc=') { const x = docs.get(b.id); if (x) { if (b.title != null) x.title = String(b.title); if (b.kind === 'doc' && x.kind === 'note') x.kind = 'doc'; if ('archived' in b) x.archived = b.archived; touch(x); } }
    else if (!d) continue;
    else if (e.op === 'blk+') { const block = { id: b.id, t: b.t || 'p', x: String(b.x ?? ''), done: false, dead: dead.has(e.id) }, i = b.after ? d.blocks.findIndex((y) => y.id === b.after) : -1; if (b.after && i < 0) d.blocks.push(block); else d.blocks.splice(i + 1, 0, block); touch(d); }
    else if (e.op === 'blk=') { const k = d.blocks.find((y) => y.id === b.id); if (k) { if (b.x != null) k.x = String(b.x); if (b.t) k.t = b.t; if (b.done != null) k.done = b.done; touch(d); } }
    else if (e.op === 'blkm=') { const i = d.blocks.findIndex((y) => y.id === b.id); if (i >= 0) { const [moved] = d.blocks.splice(i, 1), j = b.after ? d.blocks.findIndex((y) => y.id === b.after) : -1; if (b.after && j < 0) d.blocks.push(moved); else d.blocks.splice(j + 1, 0, moved); } }
    else if (e.op === 'voice+') d.voice.push({ hash: b.hash, text: '' });
    else if (e.op === 'voice-t=') { const v = d.voice.find((y) => y.hash === b.hash); if (v) v.text = String(b.text ?? ''); }
    else if (e.op === 'shs=') { for (const t of b.tabs || []) if (t && t.id) d.tabs[t.id] = { ...(d.tabs[t.id] || {}), ...t }; touch(d); }
    else if (e.op === 'shc=') { for (const [sheet, r, c, v] of b.cells || []) d.cells[`${sheet}|${+r}|${+c}`] = v; touch(d); }
  }
  for (const d of docs.values()) d.blocks = d.blocks.filter((x) => !x.dead);
  return [...docs.values()];
}

export function model(space) {
  const entries = space.view(), dead = deadSet(entries);
  const databases = new Map(), gone = new Set();
  let spaceName = '';
  for (const e of entries) {
    if (e.op === 'ws+') { if (dead.has(e.id)) gone.add(e.body.id); else databases.set(e.body.id, { id: e.body.id, name: String(e.body.name ?? '') }); }
    else if (e.op === 'ws=' && !dead.has(e.id) && e.body.name) { const w = databases.get(e.body.id); if (w) w.name = String(e.body.name); }
    else if (e.op === 'space=' && !dead.has(e.id)) spaceName = String(e.body.name ?? '');
  }
  for (const id of databases.keys()) gone.delete(id);
  const made = {}, once = (key, make) => (made[key] ??= make());
  const live = (op) => entries.filter((e) => e.op === op && !dead.has(e.id));
  return {
    entries, dead, databases: [...databases.values()], name: spaceName,
    databaseName: (id) => databases.get(id)?.name ?? id,
    // a database that was deleted takes its tables out of view, as on screen
    get tables() { return once('tables', () => materialize(entries).tables.filter((t) => !gone.has(t.ws))); },
    get docs() { return once('docs', () => foldDocs(entries, dead)); },
    get files() { return once('files', () => live('file+').filter((e) => typeof e.body.hash === 'string').map((e) => ({ id: e.body.hash.slice(0, 12), hash: e.body.hash, name: String(e.body.name ?? ''), size: e.body.size, type: String(e.body.type ?? ''), ws: e.body.ws, added: iso(e.ts) }))); },
    /** hash of a file -> hash of the text the app read out of it */
    get textOf() { return once('textOf', () => new Map(live('read').filter((e) => e.body.textHash).map((e) => [e.body.hash, e.body.textHash]))); },
    get forms() {
      return once('forms', () => {
        const parseJson = (s) => { try { return JSON.parse(s); } catch { return null; } }, forms = new Map();
        for (const e of entries) { if (e.op === 'retract' || dead.has(e.id)) continue; if (e.op === 'form+') forms.set(e.body.id, { id: e.body.id, tb: e.body.tb, conf: parseJson(e.body.json) }); else if (e.op === 'form=' && forms.has(e.body.id)) forms.get(e.body.id).conf = parseJson(e.body.json); }
        return [...forms.values()].filter((f) => f.conf && f.conf.def);
      });
    },
  };
}

function findTable(m, ref, database) {
  const names = () => listed(m.tables.map((t) => t.name));
  let found = m.tables.filter((t) => t.id === ref || t.name === ref);
  if (!found.length) found = m.tables.filter((t) => lower(t.name) === lower(ref));
  if (database) found = found.filter((t) => t.ws === database || lower(m.databaseName(t.ws)) === lower(database));
  if (!found.length) throw new Refused(m.tables.length ? `there is no table "${ref}"${database ? ` in "${database}"` : ''}. Tables: ${names()}` : `there is no table "${ref}": this space has no tables yet`, 404);
  if (found.length > 1) throw new Refused(`more than one table is called "${ref}". Say which by id: ${found.map((t) => `${t.id} (in "${m.databaseName(t.ws)}")`).join(', ')}`);
  return found[0];
}
const findField = (t, ref) => t.columns.find((c) => c.name === ref) || t.columns.find((c) => c.id === ref) || t.columns.find((c) => lower(c.name) === lower(ref));
function findOne(all, ref, what, label) {
  let found = all.filter((x) => x.id === ref || x.hash === ref);
  if (!found.length) found = all.filter((x) => label(x) === ref);
  if (!found.length) found = all.filter((x) => lower(label(x)) === lower(ref));
  if (!found.length) throw new Refused(`there is no ${what} "${ref}"`, 404);
  if (found.length > 1 && new Set(found.map((x) => x.id)).size > 1) throw new Refused(`more than one ${what} is called "${ref}". Say which by id: ${found.map((x) => x.id).join(', ')}`);
  return found[0];
}

const tableInfo = (t) => ({ name: t.name, id: t.id, rows: t.rows.length, fields: t.columns.map((c) => ({ name: c.name, type: c.type })) });
export function overview(space) {
  const m = model(space), ids = new Set(m.databases.map((d) => d.id));
  const databases = m.databases.map((d) => ({ name: d.name, id: d.id, tables: m.tables.filter((t) => t.ws === d.id).map(tableInfo) }));
  for (const ws of new Set(m.tables.filter((t) => !ids.has(t.ws)).map((t) => t.ws))) databases.push({ name: ws, id: ws, tables: m.tables.filter((t) => t.ws === ws).map(tableInfo) });
  const kind = (k) => m.docs.filter((d) => d.kind === k).length;
  return { name: m.name || space.logName || '', databases, notes: kind('note'), documents: kind('doc'), spreadsheets: kind('sheet'), files: m.files.length, forms: m.forms.length };
}

/* ================= reading ================= */
const ID_COLUMN = '_id';
/** the tables with each row's id as a column, so that what a query returns can be changed */
const withIds = (tables) => ({ tables: tables.map((t) => (t.columns.some((c) => c.name === ID_COLUMN) ? t : { ...t, columns: [{ id: ID_COLUMN, name: ID_COLUMN, type: 'text' }, ...t.columns], rows: t.rows.map((r) => ({ id: r.id, v: { ...r.v, [ID_COLUMN]: r.id } })) })) });
const compare = (a, b) => { const x = Number(a), y = Number(b); if (a !== '' && b !== '' && a != null && b != null && Number.isFinite(x) && Number.isFinite(y)) return x - y; return String(a ?? '').localeCompare(String(b ?? '')); };

export function query(space, { sql, table, database, limit = 50, offset = 0 } = {}) {
  if (!sql === !table) throw new Refused('give either `table` or `sql`');
  const m = model(space);
  let columns, rows, name;
  if (table) {
    const t = findTable(m, table, database);
    name = t.name; columns = [ID_COLUMN, ...t.columns.map((c) => c.name)];
    rows = t.rows.map((r) => [r.id, ...t.columns.map((c) => r.v[c.id] ?? null)]);
  } else {
    if (sql.length > 4000) throw new Refused('that query is too long');
    let q; try { q = parse(sql); } catch (e) { throw new Refused(`could not run that query: ${e.message}. Only SELECT is understood`); }
    if ((q.limit !== null && !Number.isInteger(q.limit)) || !Number.isInteger(q.offset)) throw new Refused('LIMIT and OFFSET take a whole number');
    let out; try { out = runSql(withIds(m.tables), q, { budget: MATCH_BUDGET }); } catch (e) { throw new Refused(`could not run that query: ${e.message}`); }
    columns = out.columns;
    let found = out.rows;
    // runSql leaves ORDER BY, LIMIT and OFFSET aside for grouped results
    if (q.groupBy || q.select.some((s) => s.aggregate)) {
      if (q.orderBy.length) { const missing = q.orderBy.find((o) => !columns.includes(o.col)); if (missing) throw new Refused(`with GROUP BY, ORDER BY takes a selected column or alias, not "${missing.col}"`); found = [...found].sort((a, b) => { for (const o of q.orderBy) { const d = compare(a[o.col], b[o.col]) * (o.dir === 'DESC' ? -1 : 1); if (d) return d; } return 0; }); }
      if (q.limit != null || q.offset) found = found.slice(q.offset || 0, q.limit != null ? (q.offset || 0) + q.limit : undefined);
    }
    rows = found.map((r) => columns.map((c) => r[c] ?? null));
  }
  const page = paged(rows.map((r) => r.map(cut)), offset, limit);
  return { ...(name ? { table: name } : {}), columns, rows: page.items, total: page.total, ...(page.next_offset ? { next_offset: page.next_offset } : {}) };
}

// looked up by what is in the data or the request, so they have nothing but their own words (not what every object has, such as "constructor")
const words = (o) => Object.assign(Object.create(null), o);
const KIND_WORD = words({ note: 'note', doc: 'document', sheet: 'spreadsheet' });
const BLOCK_MARK = words({ h1: '# ', h2: '## ', li: '- ', ol: '1. ', quote: '> ' });
function docText(d) {
  const lines = d.blocks.map((b) => (b.t === 'todo' ? `- [${b.done ? 'x' : ' '}] ${b.x}` : (BLOCK_MARK[b.t] || '') + b.x));
  for (const v of d.voice) if (v.text) lines.push(`[voice note, transcribed] ${v.text}`);
  if (d.kind === 'sheet') {
    const at = new Map();   // tab -> row -> column -> value
    for (const [key, cell] of Object.entries(d.cells)) {
      const [tab, r, c] = key.split('|'), v = cell && typeof cell === 'object' ? cell.v ?? cell.f : cell;
      if (v === null || v === undefined || v === '') continue;
      const rows = at.get(tab) || at.set(tab, new Map()).get(tab); (rows.get(+r) || rows.set(+r, new Map()).get(+r)).set(+c, v);
    }
    for (const [tab, rows] of at) {
      lines.push(`## ${d.tabs[tab]?.name || tab}`);
      for (const r of [...rows.keys()].sort((a, b) => a - b)) { const cols = rows.get(r), out = []; for (let c = 0; c <= Math.max(...cols.keys()); c++) out.push(String(cols.get(c) ?? '')); lines.push(`row ${r + 1}\t${out.join('\t')}`); }
    }
  }
  return lines.join('\n');
}
export function listDocuments(space, { kind, limit = 50, offset = 0 } = {}) {
  const m = model(space);
  const all = m.docs.filter((d) => !kind || KIND_WORD[d.kind] === kind).sort((a, b) => b.updated - a.updated)
    .map((d) => ({ id: d.id, title: d.title, kind: KIND_WORD[d.kind] || d.kind, database: m.databaseName(d.ws), changed: iso(d.updated), ...(d.archived ? { archived: true } : {}), preview: docText(d).slice(0, 100) }));
  const page = paged(all, offset, limit);
  return { documents: page.items, total: page.total, ...(page.next_offset ? { next_offset: page.next_offset } : {}) };
}
export function readDocument(space, { document, offset = 0, max_chars = 6000 }) {
  const m = model(space), d = findOne(m.docs, document, 'note or document', (x) => x.title);
  return { id: d.id, title: d.title, kind: KIND_WORD[d.kind] || d.kind, changed: iso(d.updated), ...chars(docText(d), offset, max_chars) };
}

const TEXT_ENDINGS = ['.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.jsonl', '.ndjson', '.xml', '.html', '.htm', '.yaml', '.yml', '.toml', '.ini', '.log', '.srt', '.vtt', '.ics', '.vcf', '.eml', '.js', '.mjs', '.ts', '.py', '.rb', '.go', '.rs', '.java', '.c', '.h', '.cpp', '.sh', '.sql', '.css'];
const TEXT_TYPES = new Set(['application/json', 'application/xml', 'application/x-ndjson', 'application/sql', 'application/yaml']);
const looksTextual = (name, type) => type.startsWith('text/') || TEXT_TYPES.has(type) || TEXT_ENDINGS.some((e) => name.toLowerCase().endsWith(e));
// a device fetches a file's contents only when asked (unless it was opened to hold everything), so what is here decides what can be told
// the text of a PDF is kept apart from the PDF, and either may be here without the other
function textHere(space, m, f) {
  const read = m.textOf.get(f.hash);
  if (read && space.blobs.has(read)) return true;
  return space.blobs.has(f.hash) && (!read || looksTextual(f.name, f.type));
}
const mayHaveText = (m, f) => m.textOf.has(f.hash) || looksTextual(f.name, f.type);
function fileText(space, m, f) {
  const decode = (bytes) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return null; } };
  const read = m.textOf.get(f.hash), extracted = read && space.blobs.get(read);
  if (extracted) return decode(extracted.bytes);
  const blob = space.blobs.get(f.hash);
  return blob && looksTextual(f.name, f.type || blob.type || '') ? decode(blob.bytes) : null;
}
export function listFiles(space, { limit = 50, offset = 0 } = {}) {
  const m = model(space);
  const all = [...m.files].reverse().map((f) => ({ id: f.id, name: f.name, size: f.size, type: f.type, database: m.databaseName(f.ws), added: f.added, text: textHere(space, m, f) ? fileText(space, m, f) !== null : mayHaveText(m, f), ...(space.blobs.has(f.hash) ? {} : { on_this_computer: false }) }));
  const page = paged(all, offset, limit);
  return { files: page.items, total: page.total, ...(page.next_offset ? { next_offset: page.next_offset } : {}) };
}
const findFile = (m, ref) => findOne(m.files, ref, 'file', (x) => x.name);
/** the content hash shred takes, from the id the commands show, an exact name or the hash. A full hash no longer listed (a second shred) is
 *  taken while the log still names it; anything else that matches nothing is refused, never reported as done. */
export function fileHash(space, ref) {
  const m = model(space);
  if (/^[0-9a-f]{64}$/.test(ref) &&   // regex-ok: a content hash
      !m.files.some((f) => f.hash === ref)) {
    const a = space.shredAudit(ref);
    if (a.refs.length || a.tombstones.length || a.local?.held) return ref;
  }
  const f = findFile(m, ref);
  if (f.id !== ref && f.hash !== ref && f.name !== ref) throw new Refused(`there is no file named exactly "${ref}" (did you mean "${f.name}"?). Shredding cannot be undone, so give the exact name or the id`, 404);   // never a near match for a delete that cannot be undone
  return f.hash;
}
/** the file's bytes, fetched first if this computer does not hold them */
export async function fileBytes(space, ref) {
  const m = model(space), f = findFile(m, ref);
  if (!space.blobs.has(f.hash)) await space.fetchFile(f.hash).catch(() => false);
  const blob = space.blobs.get(f.hash);
  if (!blob) throw new Refused(`"${f.name}" is not on this computer and could not be fetched: the device that added it has to be able to send it`, 404);
  return { name: f.name, type: f.type || blob.type || 'application/octet-stream', bytes: blob.bytes };
}
export async function readFile(space, { file, offset = 0, max_chars = 6000 }) {
  const f = findFile(model(space), file);
  if (!space.blobs.has(f.hash)) await space.fetchFile(f.hash).catch(() => false);
  const m = model(space), read = m.textOf.get(f.hash);
  if (read && !space.blobs.has(read)) await space.fetchFile(read).catch(() => false);
  const text = fileText(space, m, f);
  if (text === null && read && !space.blobs.has(read)) throw new Refused(`the text read out of "${f.name}" is not on this computer and could not be fetched yet`, 404);
  if (text === null) throw new Refused(space.blobs.has(f.hash) ? `"${f.name}" (${f.type || 'unknown type'}) has no text to read here. For a PDF or Word file, open it in the Foldbase app once and let it read it` : `"${f.name}" is not on this computer yet`, 404);
  return { id: f.id, name: f.name, type: f.type, ...chars(text, offset, max_chars) };
}

export function search(space, { text, limit = 20, offset = 0 }) {
  const terms = lower(text).split('\n').join(' ').split('\t').join(' ').split(' ').filter(Boolean);
  if (!terms.length) throw new Refused('say what to look for');
  const has = (hay) => terms.every((t) => hay.includes(t));
  const snippet = (s) => { const at = Math.max(0, lower(s).indexOf(terms[0]) - 60); return (at ? '…' : '') + s.slice(at, at + 160).split('\n').join(' ') + (s.length > at + 160 ? '…' : ''); };
  const m = model(space), hits = [];
  let unread = 0;
  for (const t of m.tables) for (const r of t.rows) {
    const cells = t.columns.map((c) => [c.name, String(r.v[c.id] ?? '')]).filter(([, v]) => v !== '');
    if (!has(lower(cells.map(([, v]) => v).join(' · ')))) continue;
    const whole = cells.map(([n, v]) => `${n}: ${v}`).join(' · '), first = cells.find(([, v]) => lower(v).includes(terms[0])) || cells[0];
    hits.push({ type: 'row', table: t.name, row_id: r.id, snippet: whole.length <= 160 ? whole : snippet(`${first[0]}: ${first[1]}`) });
  }
  for (const d of m.docs) { const body = `${d.title}\n${docText(d)}`; if (has(lower(body))) hits.push({ type: KIND_WORD[d.kind] || d.kind, document: d.id, title: d.title, snippet: snippet(body) }); }
  for (const f of m.files) {
    if (!textHere(space, m, f) && mayHaveText(m, f)) unread++;
    const content = f.size > 2e6 && !m.textOf.has(f.hash) ? null : fileText(space, m, f), body = `${f.name}\n${content ?? ''}`;
    if (has(lower(body))) hits.push({ type: 'file', file: f.id, name: f.name, snippet: snippet(body) });
  }
  const page = paged(hits, offset, limit);
  return { found: page.items, total: page.total, ...(page.next_offset ? { next_offset: page.next_offset } : {}), ...(unread ? { files_searched_by_name_only: unread, note: 'Some files have not been fetched to this computer, so only their names were searched. read_file fetches one.' } : {}) };
}

/* ================= writing: only ever adding and setting ================= */
function cleanName(name, what) {
  const n = [...String(name ?? '')].filter((c) => c.charCodeAt(0) >= 32).join('').trim();
  if (!n) throw new Refused(`give the ${what} a name`);
  if (n.length > 120) throw new Refused(`that ${what} name is too long (120 characters at most)`);
  return n;
}
/** the database to put something in: the one named, else the first. One is made when none fits, only after everything else has been checked. */
function databaseFor(space, m, ref) {
  const found = ref ? m.databases.find((d) => d.id === ref || lower(d.name) === lower(ref)) : m.databases[0];
  if (found) return { ...found, create: () => {} };
  const name = ref ? cleanName(ref, 'database') : 'My database', id = !ref && !m.entries.some((e) => e.op === 'ws+' && e.body.id === 'w1') ? 'w1' : newId('w');
  return { id, name, isNew: true, create: () => space.append('ws+', { id, name }) };
}

const NUMBERS = new Set(['number', 'currency', 'percent', 'rating', 'duration']);
const COMPUTED = new Set(['formula', 'auto', 'created', 'modified', 'lookup', 'rollup', 'uuid']);
const digits = (s) => s.length > 0 && [...s].every((c) => c >= '0' && c <= '9');
const isDay = (s) => s.length >= 10 && s[4] === '-' && s[7] === '-' && digits(s.slice(0, 4)) && digits(s.slice(5, 7)) && digits(s.slice(8, 10));
function coerce(field, value, where) {
  const bad = (why) => new Refused(`${where}: "${field.name}" ${why}`);
  if (value === null || value === undefined || value === '') return '';
  if (COMPUTED.has(field.type)) throw bad('is calculated by the app and cannot be set');
  if (NUMBERS.has(field.type)) {
    const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value.split(',').join('')) : NaN;
    if (!Number.isFinite(n)) throw bad(`is a number field: got ${JSON.stringify(value)}`);
    return n;
  }
  if (field.type === 'checkbox') { if (value === true || value === 'true') return true; if (value === false || value === 'false') return false; throw bad('is a checkbox: use true or false'); }
  if ((field.type === 'date' || field.type === 'datetime') && !(typeof value === 'string' && isDay(value))) throw bad(`is a date: write it as ${field.type === 'date' ? 'YYYY-MM-DD' : 'YYYY-MM-DD HH:MM'}`);
  if (Array.isArray(value) && value.every((x) => typeof x === 'string' || typeof x === 'number')) return value.join(', ');
  if (typeof value === 'object') throw bad('takes one value, not a structure');
  const s = String(value);
  if (s.length > 200000) throw bad('is too long');
  return s;
}
function rowValues(t, given, where) {
  if (!given || typeof given !== 'object' || Array.isArray(given)) throw new Refused(`${where}: give an object of field names and values`);
  const v = {};
  for (const [name, value] of Object.entries(given)) {
    if (name === ID_COLUMN) continue;
    const field = findField(t, name);
    if (!field) throw new Refused(`${where}: "${t.name}" has no field "${name}". Its fields: ${listed(t.columns.map((c) => c.name))}`);
    v[field.id] = coerce(field, value, where);
  }
  return v;
}

const TYPE_WORDS = words({ text: 'text', string: 'text', longtext: 'longtext', long_text: 'longtext', number: 'number', integer: 'number', currency: 'currency', percent: 'percent', rating: 'rating', checkbox: 'checkbox', boolean: 'checkbox', single: 'single', select: 'single', multi: 'multi', date: 'date', datetime: 'datetime', duration: 'duration', email: 'email', phone: 'phone', url: 'url', geo: 'geo', attach: 'attach', formula: 'formula', link: 'link' });
export const FIELD_TYPES = [...new Set(Object.values(TYPE_WORDS))];
function fieldSpecs(m, fields, taken) {
  const seen = new Set(taken.map(lower));
  return fields.map((f, i) => {
    const name = cleanName(typeof f === 'string' ? f : f?.name, 'field'), type = TYPE_WORDS[lower((typeof f === 'string' ? '' : f.type) || 'text')];
    if (name === ID_COLUMN) throw new Refused(`"${ID_COLUMN}" is kept for row ids: choose another field name`);
    if (!type) throw new Refused(`field ${i + 1} ("${name}"): unknown type "${f.type}". Types: ${FIELD_TYPES.join(', ')}`);
    if (seen.has(lower(name))) throw new Refused(`there would be two fields called "${name}"`);
    seen.add(lower(name));
    if (type === 'formula') { if (!f.formula) throw new Refused(`"${name}": a formula field needs \`formula\`, like {Price}*{Quantity}`); return { n: name, t: type, x: String(f.formula).slice(0, 2000) }; }
    if (type === 'link') { if (!f.link_to) throw new Refused(`"${name}": a link field needs \`link_to\`, the table it points to`); return { n: name, t: type, to: findTable(m, f.link_to).id }; }
    return { n: name, t: type };
  });
}
export function createTable(space, { name, fields = [], database }) {
  const m = model(space), title = cleanName(name, 'table');
  const specs = fieldSpecs(m, fields.length ? fields : [{ name: 'Name' }], []);
  const db = databaseFor(space, m, database);
  if (m.tables.some((t) => t.ws === db.id && lower(t.name) === lower(title))) throw new Refused(`"${db.name}" already has a table called "${title}": add rows or fields to it instead`, 409);
  db.create();
  const id = newId('t');
  space.append('tb+', { id, ws: db.id, name: title, std: null });
  for (const f of specs) space.append('fld+', { tb: id, id: newId('f'), ...f });
  return { table: title, id, database: db.name, ...(db.isNew ? { database_created: true } : {}), fields: specs.map((f) => ({ name: f.n, type: f.t })) };
}
export function addFields(space, { table, database, fields }) {
  const m = model(space), t = findTable(m, table, database), specs = fieldSpecs(m, fields, t.columns.map((c) => c.name));
  for (const f of specs) space.append('fld+', { tb: t.id, id: newId('f'), ...f });
  return { table: t.name, added: specs.map((f) => ({ name: f.n, type: f.t })) };
}
export function addRows(space, { table, database, rows }) {
  const t = findTable(model(space), table, database);
  const ready = rows.map((r, i) => rowValues(t, r, `row ${i + 1}`));   // all checked before any is written
  const ids = ready.map((v) => { const id = newId('r'); space.append('row+', { tb: t.id, id, v }); return id; });
  return { table: t.name, added: ids.length, row_ids: ids };
}
export function updateRow(space, { table, database, row_id, values }) {
  const t = findTable(model(space), table, database), row = t.rows.find((r) => r.id === row_id);
  if (!row) throw new Refused(`"${t.name}" has no row "${row_id}". Row ids are the _id column of a query`, 404);
  const v = rowValues(t, values, 'values'), changed = Object.entries(v).filter(([fid, x]) => (row.v[fid] ?? '') !== x);
  for (const [fid, x] of changed) space.append('cell=', { tb: t.id, rid: row.id, fid, v: x });
  return { table: t.name, row_id: row.id, changed: changed.map(([fid]) => t.columns.find((c) => c.id === fid).name) };
}

const escapeHtml = (s) => s.split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;').split('"').join('&quot;');
/** a line's leading mark, as people type them in a note: [kind, rest, done] */
function marked(line) {
  for (const [mark, t, done] of [['### ', 'h2'], ['## ', 'h2'], ['# ', 'h1'], ['- [ ] ', 'todo'], ['- [x] ', 'todo', true], ['- [X] ', 'todo', true], ['- ', 'li'], ['* ', 'li'], ['> ', 'quote']]) if (line.startsWith(mark)) return { t, x: line.slice(mark.length), done };
  const dot = line.indexOf('. ');
  return dot > 0 && dot <= 3 && digits(line.slice(0, dot)) ? { t: 'ol', x: line.slice(dot + 2) } : null;
}
function blocksOf(content) {
  const out = []; let para = [];
  const block = (t, x, done) => ({ t, x, done: !!done, h: x.includes('\n') ? escapeHtml(x).split('\n').join('<br>') : null });
  const flush = () => { if (para.length) out.push(block('p', para.join('\n'))); para = []; };
  for (const raw of content.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (!line.trim()) { flush(); continue; }
    const m = marked(line.trimStart());
    if (m) { flush(); out.push(block(m.t, m.x, m.done)); } else para.push(line);
  }
  flush();
  return out;
}
export function writeDocument(space, { document, title, content = '', kind, database }) {
  if (content.length > 200000) throw new Refused('that is too much text for one write (200,000 characters at most)');
  const m = model(space), blocks = blocksOf(content);
  if (blocks.length > 1000) throw new Refused('that is too many paragraphs for one write (1,000 at most)');
  const put = (doc, after) => { for (const b of blocks) { const id = newId('b'); space.append('blk+', { doc, id, after, t: b.t, x: b.x, h: b.h }); if (b.done) space.append('blk=', { doc, id, done: true }); after = id; } };
  if (document) {
    const d = findOne(m.docs, document, 'note or document', (x) => x.title);
    if (d.kind === 'sheet') throw new Refused('spreadsheets cannot be written here');
    if (!blocks.length) throw new Refused('give the `content` to add');
    if (title || kind) throw new Refused('adding to an existing one takes only `content`: its title and kind stay as they are');
    put(d.id, d.blocks.at(-1)?.id ?? null);
    return { id: d.id, title: d.title, added_paragraphs: blocks.length };
  }
  const name = cleanName(title || (blocks[0]?.x || '').split('\n')[0].slice(0, 48), 'note');
  const db = databaseFor(space, m, database); db.create();
  const id = newId('d');
  space.append('doc+', { id, ws: db.id, title: name, kind: kind === 'document' ? 'doc' : 'note', projectId: null });
  if (blocks.length) put(id, null); else space.append('blk+', { doc: id, id: newId('b'), after: null, t: 'p', x: '' });
  return { id, title: name, kind: kind === 'document' ? 'document' : 'note', database: db.name };
}

const TYPE_BY_ENDING = words({ '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv', '.tsv': 'text/tab-separated-values', '.json': 'application/json', '.html': 'text/html', '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.zip': 'application/zip', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
export async function addFile(space, { name, bytes, type, database }) {
  const clean = cleanName([...String(name ?? '')].map((c) => (c === '/' || c === '\\' ? '_' : c)).join(''), 'file');
  if (!bytes.length) throw new Refused('the file is empty');
  const m = model(space), hash = space.sha(bytes), mime = type || TYPE_BY_ENDING[path.extname(clean).toLowerCase()] || '';
  const there = m.files.find((f) => f.hash === hash);
  if (there) return { id: there.id, name: there.name, size: there.size, already_there: true };
  const db = databaseFor(space, m, database); db.create();
  space.blobs.put(hash, bytes, mime);
  space.append('file+', { ws: db.id, hash, name: clean, size: bytes.length, type: mime, at: 'Today' });
  await space.blobs.settled();
  return { id: hash.slice(0, 12), name: clean, size: bytes.length, type: mime, database: db.name };
}

/* ================= forms: published on an inbox server that takes answers while every device sleeps ================= */
const here = path.dirname(fileURLToPath(import.meta.url));
const library = () => { const [core, ui, css, kem] = ['survey.core.min.js', 'survey-js-ui.min.js', 'survey-core.min.css', 'kem.min.js'].map((n) => fs.readFileSync(path.join(here, '..', 'vendor', 'forms', n), 'utf8')); return { core, ui, css, kem }; };
const tableForForm = (t) => ({ id: t.id, ws: t.ws, name: t.name, f: t.columns.map((c) => ({ id: c.id, n: c.name, t: c.type })), r: t.rows });
const accountFor = (space, formId, conf) => { const all = space.inboxAccounts().use; return all.find((a) => a.server === conf.server && a.addresses?.[formId]) || all.find((a) => a.addresses?.[formId]) || null; };
export async function listForms(space) {
  const m = model(space), out = [];
  for (const form of F.foldForms(space.view(), space.owner()).values()) {
    const t = m.tables.find((x) => x.id === form.tb), account = accountFor(space, form.id, form.conf);
    const item = { form: form.id, table: t ? t.name : null, title: typeof form.conf.def.title === 'string' ? form.conf.def.title : '', questions: F.questions(form.conf.def).map((q) => (typeof q.title === 'string' && q.title) || q.name), published: !!form.conf.server };
    if (form.conf.server) item.web_address = `${form.conf.server}/f/${form.id}`;
    if (account) { try { item.answers_waiting = (await inboxClient(account).items()).filter((x) => x.address === form.id).length; } catch (e) { item.server_problem = String(e.message || e); } }
    out.push(item);
  }
  return { forms: out };
}
/** `inbox`: { server, token } from the person's own settings, never from a request: where strangers' answers are sent is theirs to say */
export async function publishForm(space, { table, database, title, fields }, inbox = {}) {
  const who = space.owner();
  if (!who.here) throw new Refused('a public form is published from the device that made this space, or one marked there as yours', 403);
  const m = model(space), t = findTable(m, table, database), shaped = tableForForm(t);
  // what goes out is built on the owner's own definition of the form, never on what somebody else wrote over it
  const had = F.formFor(space.view(), t.id, who);
  const conf = had && had.owned ? JSON.parse(had.json) : F.defaultForm(shaped);
  if (!Array.isArray(conf.def.pages)) { conf.def.pages = [{ name: 'page1', elements: conf.def.elements || [] }]; delete conf.def.elements; }
  if (fields) {
    const asked = fields.map((n) => { const f = findField(t, n); if (!f) throw new Refused(`"${t.name}" has no field "${n}". Its fields: ${listed(t.columns.map((c) => c.name))}`); const sf = shaped.f.find((x) => x.id === f.id); if (!F.askable(sf)) throw new Refused(`a form cannot ask for "${f.name}"`); return F.questionFor(sf, shaped.r); });
    conf.def.pages = [{ name: 'page1', elements: asked }]; conf.map = {};
  }
  if (title) conf.def.title = cleanName(title, 'form');
  if (!F.questions(conf.def).length) throw new Refused(`"${t.name}" has no field a stranger can answer: add one first`);

  // the server first: nothing is written to the space unless the form can be received somewhere. A page is put up with the owner's key for the inbox, so it goes through one this device holds that key for.
  await shareOwnerKeys(space);
  const wanted = inbox.server ? serverOrigin(inbox.server) : null;
  const accounts = space.inboxAccounts().use.filter((a) => a.alwaysOn !== false && (!wanted || a.server === wanted));
  let at = await publisherFor(space, { address: had && had.id, server: conf.server, accounts }), registered = false;
  if (!at && wanted) {
    if (!inbox.token) throw new Refused(`${wanted} needs its operator token to open an inbox: set FOLDBASE_INBOX_TOKEN`);
    const account = await newInbox({ server: wanted, operatorToken: inbox.token, seal: (text) => space.sealForOwners(text) }); registered = true;
    await space.appendSealed('inbox+', { id: account.id, json: JSON.stringify({ ...account, alwaysOn: true, registered: new Date().toISOString() }) });
    at = { account, ownerKey: account.ownerKey };
  }
  if (!at) throw new Refused(accounts.length ? 'this device cannot publish through this space’s server. Connect the server again under "My cloud" in the app, or open Foldbase on the device that connected it and then try again here' : 'a public form needs a server that receives answers while your devices sleep, and this space has none. Connect one under "My cloud" in the app, or set FOLDBASE_INBOX_SERVER and FOLDBASE_INBOX_TOKEN (app/inbox/server.mjs is one you can run)', 409);
  const account = at.account, client = inboxClient(account, undefined, { ownerKey: at.ownerKey });
  try { await client.items(); } catch (e) { throw new Refused(`the inbox server at ${account.server} is not answering: ${e.message}`, 502); }
  // an address stays with the inbox that opened it, so a form that was published through another one gets a new link
  let id = had ? had.id : F.randomHex(16), fresh = !had;
  try { await client.on(id); } catch (e) { if (e.status !== 409) throw e; id = F.randomHex(16); fresh = true; await client.on(id); }

  const { add, map } = F.missingFields(shaped, conf, () => newId('f'));
  for (const f of add) space.append('fld+', { tb: t.id, ...f });
  conf.map = map; conf.key ||= await F.newInboxKey(); conf.via = 'inbox'; conf.server = account.server;
  await space.appendSealed(fresh ? 'form+' : 'form=', { id, tb: t.id, json: JSON.stringify(conf) });
  account.addresses[id] = { label: t.name };
  await space.appendSealed('inbox=', { id: account.id, json: JSON.stringify(account) });
  await space.settle();   // kept before anything is served
  await client.page(id, F.buildPage({ id, conf, pub: conf.key.pub, submit: `/in/${id}`, lib: library() }));
  return { form: id, table: t.name, web_address: client.pageUrl(id), questions: F.questions(conf.def).map((q) => (typeof q.title === 'string' && q.title) || q.name), ...(registered ? { note: `A new inbox was opened on ${account.server} for this space.` } : {}) };
}
export async function collectAnswers(space) {
  const r = await collectSpace(space);
  return { added: r.added, unreadable: r.unreadable, ...(r.errors.length ? { errors: r.errors } : {}) };
}

/* ================= links to open the space elsewhere ================= */
/** where the web app that goes with this space is: said by the person, else the address of its relay (the hosted app and serve.mjs serve both) */
export function appAddress(space, appUrl) {
  if (appUrl) return appUrl.endsWith('/') ? appUrl : `${appUrl}/`;
  const relay = space.routeList().map((r) => r.uri).find((u) => u.startsWith('relay:'));
  if (!relay) return null;
  try { const u = new URL(relay.slice('relay:'.length)); return u.origin + (u.pathname.endsWith('/') ? u.pathname : `${u.pathname}/`); } catch { return null; }
}
