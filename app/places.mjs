// places.mjs: the things in a space that can be copied out, the places they can go, and a record of what went where.
//
// Two different kinds of "sync", kept apart on purpose:
//   the space itself   every device of the space holds everything, sealed on the way (engine.mjs, routes). Nothing here changes that.
//   copies sent out    chosen things, written to a place that can READ them (a folder, a web address). That is this file.
//
// A place is a log entry (name, kind, address) with no secret in it: a password or a folder permission stays on the device that has it. The record
// of what was sent is not a second store: it is read back from the run history, where each `send` step wrote it.
import { materialize } from './relational.mjs';
import { deadSet } from './history.mjs';
import { csv } from './project.mjs';

const te = new TextEncoder();
const live = (space) => { const all = space.view(), dead = deadSet(all); return all.filter((e) => !dead.has(e.id)); };

export const WHAT = ['uploaded files', 'notes', 'documents', 'tables', 'everything'];
export const TYPES = ['any type', 'images', 'video', 'audio', 'PDFs', 'text and data'];
const isType = (type, name, want) => {
  if (!want || want === 'any type') return true;
  const t = String(type || ''), ext = String(name).toLowerCase().split('.').pop();
  if (want === 'images') return t.startsWith('image/');
  if (want === 'video') return t.startsWith('video/');
  if (want === 'audio') return t.startsWith('audio/');
  if (want === 'PDFs') return t === 'application/pdf' || ext === 'pdf';
  return t.startsWith('text/') || t.includes('json') || ['csv', 'tsv', 'txt', 'md', 'json', 'jsonl'].includes(ext);
};

/** notes and documents as they stand: title and paragraphs */
function docs(entries) {
  const m = new Map();
  for (const e of entries) {
    const b = e.body || {};
    if (e.op === 'doc+') m.set(b.id, { id: b.id, title: b.title || 'Untitled', kind: b.kind || 'doc', blocks: [] });
    const d = m.get(e.op === 'doc=' ? b.id : b.doc);
    if (!d) continue;
    if (e.op === 'doc=' && b.title != null) d.title = b.title;
    if (e.op === 'blk+') { const nb = { id: b.id, t: b.t || 'p', x: b.x || '', done: false }, i = b.after ? d.blocks.findIndex((x) => x.id === b.after) : -1; if (b.after && i < 0) d.blocks.push(nb); else d.blocks.splice(i + 1, 0, nb); }
    if (e.op === 'blk=') { const k = d.blocks.find((x) => x.id === b.id); if (k) { if (b.x != null) k.x = b.x; if (b.t) k.t = b.t; if (b.done != null) k.done = b.done; } }
  }
  return [...m.values()];
}
const MARK = { h1: '# ', h2: '## ', h3: '### ', li: '- ', ol: '1. ', quote: '> ' };
const markdown = (d) => `# ${d.title}\n\n${d.blocks.map((b) => (b.t === 'todo' ? (b.done ? '- [x] ' : '- [ ] ') : MARK[b.t] || '') + b.x).join('\n\n')}\n`;

/** every thing that can be copied out. `key` names the thing for good; its bytes may change. */
export function items(space, { what = 'everything', type, name } = {}) {
  const all = live(space), out = [], wants = (k) => !what || what === 'everything' || what === k;
  if (wants('uploaded files')) {
    const seen = new Set();
    for (const e of all) if (e.op === 'file+' && e.body.hash && !seen.has(e.body.hash)) { seen.add(e.body.hash); out.push({ key: `file:${e.body.hash}`, group: 'uploaded files', name: e.body.name || e.body.hash.slice(0, 8), type: e.body.type || '', size: e.body.size || 0 }); }
  }
  for (const d of docs(all)) {
    const group = d.kind === 'note' ? 'notes' : 'documents';
    if (d.kind !== 'sheet' && wants(group)) out.push({ key: `doc:${d.id}`, group, name: `${d.title}.md`, type: 'text/markdown' });
  }
  if (wants('tables')) for (const t of materialize(space.view()).tables) out.push({ key: `table:${t.id}`, group: 'tables', name: `${t.name}.csv`, type: 'text/csv' });
  const needle = String(name || '').trim().toLowerCase();
  return out.filter((i) => isType(i.type, i.name, type) && (!needle || i.name.toLowerCase().includes(needle)));
}

/** the bytes of a thing as it is now */
export function bytesOf(space, item) {
  const [kind, id] = [item.key.slice(0, item.key.indexOf(':')), item.key.slice(item.key.indexOf(':') + 1)];
  if (kind === 'file') { const b = space.blobs.get(id); if (!b) throw new Error(`"${item.name}" is not on this device yet`); return b.bytes; }
  if (kind === 'doc') { const d = docs(live(space)).find((x) => x.id === id); if (!d) throw new Error(`"${item.name}" is gone`); return te.encode(markdown(d)); }
  const t = materialize(space.view()).tables.find((x) => x.id === id);
  if (!t) throw new Error(`"${item.name}" is gone`);
  return te.encode(csv(t));
}

/* ---- places ---- */
export const places = (space) => live(space).filter((e) => e.op === 'place+').map((e) => ({ ...e.body, id: e.id }));
/** an address a copy may be written to: https, or this computer itself */
export function placeAddress(text) {
  let u; try { u = new URL(String(text || '').trim()); } catch { throw new Error('That is not a web address.'); }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))) throw new Error('Use an https address.');
  if (u.username || u.password) throw new Error('Put the password in its own box, not in the address.');
  return u.href.endsWith('/') ? u.href : `${u.href}/`;
}

const safeName = (name) => [...String(name)].map((c) => ('/\\:*?"<>|'.includes(c) || c.charCodeAt(0) < 32 ? '-' : c)).join('').slice(0, 180) || 'untitled';
const marked = (name, tag) => { const i = name.lastIndexOf('.'); return i > 0 ? `${name.slice(0, i)} (${tag})${name.slice(i)}` : `${name} (${tag})`; };
const tagOf = (key) => key.slice(-6);
async function exists(dir, name) { try { await dir.getFileHandle(name); return true; } catch { return false; } }

/** write one thing to one place under `name` */
async function write(place, name, bytes, type, ctx) {
  if (place.kind === 'folder') {
    const dir = ctx.folder && await ctx.folder(place.id);
    if (!dir) throw new Error(`this device has not been given the folder for "${place.name}"`);
    const file = await dir.getFileHandle(name, { create: true }), w = await file.createWritable();
    await w.write(bytes); await w.close();
    return;
  }
  const secret = ctx.placeSecret ? await ctx.placeSecret(place.id) : null;
  const headers = { 'content-type': type || 'application/octet-stream', ...(secret ? { authorization: secret.includes(':') ? 'Basic ' + btoa(secret) : secret } : {}) };
  let r;
  try { r = await (ctx.fetch || fetch)(placeAddress(place.url) + encodeURIComponent(name), { method: 'PUT', headers, body: bytes, redirect: 'error' }); }
  catch (e) { throw new Error(`"${place.name}" could not be reached (a web page may not be allowed to write there)`); }
  if (!r.ok) throw new Error(`"${place.name}" refused it: ${r.status}`);
}

/** every copy the run history says was written: newest last */
export function ledger(space) {
  const out = [];
  for (const e of space.view()) if (e.op === 'auto-node+' && e.body.type === 'send' && e.body.output) for (const s of e.body.output.sent || []) out.push({ ...s, at: e.ts });
  return out;
}

/** send things to a place. What is already there unchanged is not sent again; a file in a folder that this did not write is never overwritten. */
export async function send(space, placeId, list, ctx = {}) {
  const place = places(space).find((p) => p.id === placeId);
  if (!place) throw new Error(placeId ? 'that place is not there any more' : 'choose a place');
  const before = ledger(space).filter((s) => s.place === placeId);
  const sent = [], failed = [];
  let unchanged = 0;
  const used = new Map(before.map((s) => [s.as, s.key]));
  for (const item of list) {
    try {
      const bytes = bytesOf(space, item), digest = space.sha(bytes), last = before.filter((s) => s.key === item.key).pop();
      if (last && last.digest === digest) { unchanged++; continue; }
      let as = last ? last.as : safeName(item.name);
      if (!last && ((used.has(as) && used.get(as) !== item.key) || (place.kind === 'folder' && ctx.folder && await exists(await ctx.folder(place.id), as)))) as = marked(as, tagOf(item.key));
      await write(place, as, bytes, item.type, ctx);
      used.set(as, item.key);
      sent.push({ place: placeId, key: item.key, name: item.name, as, digest });
    } catch (e) { failed.push({ name: item.name, why: String(e && e.message || e) }); }
  }
  if (failed.length && !sent.length && !unchanged) throw new Error(failed[0].why);
  return { sent, unchanged, failed };
}

/** what goes where: each place with its rules and what it has been given, and each thing with the places that have a copy.
 *  `rules` are the switched-on automations, given as { name, when, graph }. */
export function whereMap(space, rules = []) {
  const all = places(space), things = items(space), log = ledger(space);
  const latest = new Map();
  for (const s of log) latest.set(`${s.place}\u0000${s.key}`, s);
  const now = new Map();
  const digestNow = (item) => { if (!now.has(item.key)) { try { now.set(item.key, space.sha(bytesOf(space, item))); } catch { now.set(item.key, null); } } return now.get(item.key); };
  const copies = [...latest.values()].map((s) => {
    const item = things.find((t) => t.key === s.key);
    return { ...s, state: !item ? 'deleted here, copy remains' : digestNow(item) && digestNow(item) !== s.digest ? 'changed since' : 'up to date' };
  });
  const sends = [];
  for (const r of rules) {
    const nodes = r.graph.nodes || [], edges = r.graph.edges || [];
    for (const n of nodes) if (n.type === 'send') {
      const e = edges.find((x) => x.to === n.id && x.toPort === 'files'), from = e && nodes.find((x) => x.id === e.from), f = (from && from.fields) || {};
      const what = !from ? 'nothing yet' : from.type === 'newfile' ? 'each new file' : from.type === 'files'
        ? [f.what || 'uploaded files', f.type && f.type !== 'any type' ? f.type : '', f.name ? `named “${f.name}”` : ''].filter(Boolean).join(', ') : 'what an earlier step makes';
      sends.push({ place: n.fields && n.fields.place, rule: r.name, when: r.when, what });
    }
  }
  return {
    places: all.map((p) => ({ ...p, rules: sends.filter((s) => s.place === p.id), copies: copies.filter((c) => c.place === p.id) })),
    things: things.map((t) => ({ ...t, copies: copies.filter((c) => c.key === t.key) })),
    gone: copies.filter((c) => !things.some((t) => t.key === c.key)),
  };
}
