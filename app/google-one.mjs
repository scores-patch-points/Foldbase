// google-one.mjs: one Foldbase per Google account (the owner, 26 Dec 2026: "if we login to the same google account we see the same data").
// Which way in is the account's, whose a Foldbase on this device is, and how a device's own earlier Foldbases are brought into the account's one.
// Bringing in copies: each thing becomes new entries in the account's log, marked with where it came from (`origin`), so a second run adds nothing.
// Nothing is taken out of where it came from, and a thing deleted there is not brought.

/** the account's way in among the open ones: none, the only one, or the one with most in it (`sizes`, by place). The newest wins a tie: `open` comes newest first (google-login.mjs) */
export function accountWay(open, sizes = []) {
  if (!open || !open.length) return null;
  let best = 0; for (let i = 1; i < open.length; i++) if ((sizes[i] ?? -1) > (sizes[best] ?? -1)) best = i;
  return open[best];
}
/** the same, measuring only when there is a choice. `sizeOf(way)` is how many pieces its folder holds; one that cannot be read counts as nothing */
export async function chooseWay(open, sizeOf) {
  if (!open || open.length < 2) return accountWay(open);
  return accountWay(open, await Promise.all(open.map((w) => Promise.resolve().then(() => sizeOf(w)).catch(() => -1))));
}

/** 'own' or 'theirs': made here, or kept in this account's mailbox (`roots`), or let in by its maker as this person's own; anything else someone shared */
export function whose(S, roots = []) {
  if (S.role !== 'guest') return 'own';
  if (roots.includes(S.rootPub)) return 'own';
  if (S.ownWay) return 'own';
  try { if (S.members().some((m) => m.self && m.mine)) return 'own'; } catch (e) { /* no word on its devices */ }
  return 'theirs';
}

// what is gone: deleted for good (tomb+), or withdrawn, newest first so that withdrawing a withdrawal brings a thing back (as the page's fold reads it)
function deadOf(L) {
  const dead = new Set();
  for (const e of L) if (e.op === 'tomb+' && e.body) dead.add(e.body.of);
  for (let i = L.length - 1; i >= 0; i--) if (L[i].op === 'retract' && !dead.has(L[i].id)) dead.add(L[i].body.of);
  return dead;
}
const HASH = /^[0-9a-f]{64}$/;   // regex-ok: a file's hash
function hashesIn(v, out) {
  if (typeof v === 'string') { if (HASH.test(v)) out.add(v); } else if (Array.isArray(v)) for (const x of v) hashesIn(x, out); else if (v && typeof v === 'object') for (const k of Object.keys(v)) hashesIn(v[k], out);
  return out;
}
const randomId = (p) => p + 'x' + [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, '0')).join('');
const DOC_PART = new Set(['blk+', 'blk=', 'blkm=', 'voice+', 'voice-t=', 'shs=', 'shc=', 'cmt+', 'cmt=']);
const TABLE_PART = new Set(['fld+', 'fld=', 'row+', 'rows+', 'cell=', 'view+', 'view=']);

/** copy what S holds (notes, documents, spreadsheets, tables, files, feeds, projects) into T. `uid(prefix)` makes new ids (the page's own, so its counter stays right).
 *  Gives what was brought: { notes, docs, sheets, tables, files, feeds, entries, away }. `away`: files whose bytes are not on this device, listed but not copied. */
export async function bringIn(T, S, { uid = randomId } = {}) {
  const from = S.rootPub, L = S.view(), dead = deadOf(L), TL = T.view(), tDead = deadOf(TL);
  const had = new Map();   // origin -> the id it has in T
  for (const e of TL) if (e.body && typeof e.body.origin === 'string' && !tDead.has(e.id)) had.set(e.body.origin, e.body.id ?? e.id);
  const tW1 = TL.some((e) => e.op === 'ws+' && e.body && e.body.id === 'w1' && !tDead.has(e.id));
  const ws = new Map(), tb = new Map(), doc = new Map(), form = new Map(), feed = new Map(), project = new Map(), entry = new Map(), fresh = new Set(), deadBlk = new Set(), hashes = new Set();
  const n = { notes: 0, docs: 0, sheets: 0, tables: 0, files: 0, feeds: 0, entries: 0, away: 0 };
  const put = async (op, body) => { const e = T.holdsOwnerFields && T.holdsOwnerFields(op) ? await T.appendSealed(op, body) : T.append(op, body); n.entries++; hashesIn(body, hashes); return e; };
  const originOf = (b, id) => (typeof b.origin === 'string' && b.origin ? b.origin : `${from}:${id}`);   // brought here before from somewhere else: that first origin goes on
  const make = (map, p, oldId) => { const id = uid(p); map.set(oldId, id); fresh.add(id); return id; };
  const proj = (id) => (id == null ? id : project.get(id) ?? null);
  const wsOf = (id) => ws.get(id) ?? (tW1 ? 'w1' : null);
  for (const e of L) {
    const b = e.body; if (!b || e.op === 'retract' || e.op === 'tomb+') continue;
    if (dead.has(e.id) && e.op !== 'blk+') continue;
    switch (e.op) {
      case 'ws+': {
        if (ws.has(b.id)) break; const key = originOf(b, b.id);
        if (b.id === 'w1' && tW1 && !b.origin) { ws.set('w1', 'w1'); break; }   // every Foldbase starts with the one database: theirs goes into this one's
        if (had.has(key)) { ws.set(b.id, had.get(key)); break; }
        await put('ws+', { ...b, id: make(ws, 'w', b.id), origin: key }); break;
      }
      case 'ws=': { const id = ws.get(b.id); if (fresh.has(id)) await put('ws=', { ...b, id }); break; }
      case 'project+': {
        if (project.has(b.id)) break; const key = originOf(b, b.id);
        if (had.has(key)) { project.set(b.id, had.get(key)); break; }
        await put('project+', { ...b, id: make(project, 'p', b.id), origin: key }); break;
      }
      case 'tb+': {
        if (tb.has(b.id)) break; const key = originOf(b, b.id), w = ws.get(b.ws);
        if (had.has(key) || w == null) { tb.set(b.id, null); break; }   // already here, or its database is gone
        await put('tb+', { ...b, id: make(tb, 't', b.id), ws: w, ...('projectId' in b ? { projectId: proj(b.projectId) } : {}), origin: key }); n.tables++; break;
      }
      case 'tb=': { const id = tb.get(b.id); if (fresh.has(id)) await put('tb=', { ...b, id }); break; }
      case 'form+': case 'form=': {
        const t = tb.get(b.tb); if (!fresh.has(t)) break;
        const id = e.op === 'form+' ? (form.get(b.id) || make(form, 'fm', b.id)) : form.get(b.id); if (!id) break;
        await put(e.op, { ...b, id, tb: t }); break;
      }
      case 'doc+': {
        if (doc.has(b.id)) break; const key = originOf(b, b.id);
        if (had.has(key)) { doc.set(b.id, null); break; }
        await put('doc+', { ...b, id: make(doc, 'd', b.id), ws: wsOf(b.ws), ...('projectId' in b ? { projectId: proj(b.projectId) } : {}), origin: key });
        const k = b.kind || 'doc'; if (k === 'note') n.notes++; else if (k === 'sheet') n.sheets++; else n.docs++; break;
      }
      case 'doc=': { const id = doc.get(b.id); if (fresh.has(id)) await put('doc=', { ...b, id, ...('projectId' in b ? { projectId: proj(b.projectId) } : {}) }); break; }
      case 'file+': {
        const key = originOf(b, e.id); if (had.has(key) || entry.has(e.id)) break;
        const body = { ...b, ws: wsOf(b.ws), origin: key }; if ('prev' in b) { if (entry.has(b.prev)) body.prev = entry.get(b.prev); else delete body.prev; }
        const made = await put('file+', body); entry.set(e.id, made && made.id); if (!b.derived && !body.prev) n.files++; break;
      }
      case 'feed+': {
        if (feed.has(b.id)) break; const key = originOf(b, b.id);
        if (had.has(key)) { feed.set(b.id, null); break; }
        await put('feed+', { ...b, id: make(feed, 'f', b.id), origin: key }); n.feeds++; break;
      }
      case 'feed=': { const id = feed.get(b.id); if (fresh.has(id)) await put('feed=', { ...b, id }); break; }
      default:
        if (TABLE_PART.has(e.op)) {
          const t = tb.get(b.tb); if (!fresh.has(t)) break;
          await put(e.op, { ...b, tb: t, ...(e.op === 'fld+' && b.to && tb.get(b.to) ? { to: tb.get(b.to) } : {}) });
        } else if (DOC_PART.has(e.op)) {
          const d = doc.get(b.doc); if (!fresh.has(d)) break;
          if (e.op === 'blk+' && dead.has(e.id)) {   // a withdrawn block still holds its place for the ones after it: an empty one, withdrawn again here
            deadBlk.add(`${b.doc}|${b.id}`); const made = await put('blk+', { doc: d, id: b.id, after: b.after ?? null, t: 'p', x: '' });
            if (made && made.id) await put('retract', { of: made.id }); break;
          }
          if ((e.op === 'blk=' || e.op === 'blkm=') && deadBlk.has(`${b.doc}|${b.id}`)) break;
          await put(e.op, { ...b, doc: d });
        }
    }
  }
  for (const h of hashes) {
    if (T.blobs.has(h)) continue; const f = S.blobs.get(h);
    if (f) T.blobs.put(h, f.bytes, f.type || ''); else if (L.some((e) => e.op === 'file+' && e.body && e.body.hash === h && !dead.has(e.id))) n.away++;
  }
  return n;
}
/** add one bring-in's counts to another's */
export function addCounts(into, c) { for (const [k, v] of Object.entries(c)) into[k] = (into[k] || 0) + v; return into; }
/** what was brought, in one line; '' when nothing was. `left`: Foldbases that could not be opened (locked with a password not kept here) */
export function broughtLine(c, left = 0) {
  const one = (k, a, b) => (c[k] ? `${c[k]} ${c[k] === 1 ? a : b}` : ''), parts = [one('notes', 'note', 'notes'), one('docs', 'document', 'documents'), one('sheets', 'spreadsheet', 'spreadsheets'), one('tables', 'table', 'tables'), one('files', 'file', 'files'), one('feeds', 'feed', 'feeds')].filter(Boolean);
  const said = parts.length ? `Brought in ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}.` : '';
  const away = c.away ? ` ${c.away} ${c.away === 1 ? 'file is' : 'files are'} not on this device.` : '';
  const locked = left ? ` ${left} locked ${left === 1 ? 'one was' : 'ones were'} left out.` : '';
  return (said + away + locked).trim();
}
