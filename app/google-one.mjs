// google-one.mjs: one Foldbase per Google account (the owner, 26 Dec 2026: "if we login to the same google account we see the same data").
// Which way in is the account's, whose a Foldbase on this device is, and how a device's own earlier Foldbases are brought into the account's one.
// Bringing in copies: each thing becomes new entries in the account's log, marked with where it came from (`origin` on a thing, `src` on every entry), so a run
// that stopped part way goes on where it stopped and a second run adds nothing. Nothing is taken out of where it came from, and a thing deleted there is not brought.
import { bigOf } from './bulk-lane.mjs';
import { HYPHAE_KINDS } from './hyphae/kinds.mjs';

/** the account's way in: the same one on every device, whenever it asks and whatever is in them. The one whose Foldbase key (`rootOf`) sorts first.
 *  Two devices that each kept a new one at the same moment both come to the same one (google-ui.js googleSettle). */
export function accountWay(ways, rootOf = (w) => w.link) {
  if (!ways || !ways.length) return null;
  return [...ways].sort((a, b) => String(rootOf(a)).localeCompare(String(rootOf(b))) || String(a.name || '').localeCompare(String(b.name || '')))[0];
}

/** the Google account a Foldbase on this device is kept in, '' for none: its own sign-in, or what this device wrote down when it was kept or opened (`known`, by its key) */
export const accountOf = (S, known = {}) => { try { const g = S.google && S.google(); if (g && g.address) return g.address; } catch (e) { /* none */ } return (known && known[S.rootPub]) || ''; };
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/** 'own', 'ask', 'theirs' or 'elsewhere'. Kept in this account's mailbox (`roots`): own. Kept in another Google account (`account`, `known`): elsewhere, never mixed in.
 *  Made here: own. Joined, and its maker says it is this person's own or this device's: ask. That word is written by the other side, who may be anyone who sent a
 *  link, so the person is asked by name before anything of it is brought. Anything else someone shared: theirs. */
export function whose(S, roots = [], { account = '', known = {} } = {}) {
  if (roots.includes(S.rootPub)) return 'own';
  const at = accountOf(S, known); if (at && account && !same(at, account)) return 'elsewhere';
  if (S.role !== 'guest') return 'own';
  if (S.ownWay) return 'ask';
  try { if (S.members().some((m) => m.self && m.mine)) return 'ask'; } catch (e) { /* no word on its devices */ }
  return 'theirs';
}

// what is gone: deleted for good (tomb+), or withdrawn, newest first so that withdrawing a withdrawal brings a thing back (as the page's fold reads it)
export function deadOf(L) {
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

const running = new WeakMap();   // one bring-in into a Foldbase at a time in this page: a second waits for the first, then finds what it brought

/** copy what S holds (notes, documents, spreadsheets, tables, files, feeds, projects) into T. `uid(prefix)` makes new ids (the page's own, so its counter stays right).
 *  Every entry written carries `src`, the entry it was copied from: a run that stopped part way (a tab closed, a full disk) goes on where it stopped, bytes included.
 *  Gives what was brought: { notes, docs, sheets, tables, files, feeds, entries, away, big }. `away`: files whose bytes are not on this device. `big`: large files, which stay where they are. */
export function bringIn(T, S, o = {}) {
  const run = (running.get(T) || Promise.resolve()).then(() => bringOnce(T, S, o));
  running.set(T, run.catch(() => {}));
  return run;
}
async function bringOnce(T, S, { uid = randomId } = {}) {
  const from = S.rootPub, mark = `${from}:`, L = S.view(), dead = deadOf(L), TL = T.view(), tDead = deadOf(TL);
  const had = new Map(), done = new Map();   // origin -> { id in T, gone, ours: copied from this same S }; src -> the entry in T
  for (const e of TL) {
    const b = e.body; if (!b) continue;
    if (typeof b.src === 'string') done.set(b.src, e);
    if (typeof b.origin === 'string' && !had.has(b.origin)) had.set(b.origin, { id: b.id ?? e.id, gone: tDead.has(e.id), ours: typeof b.src === 'string' && b.src.startsWith(mark) });
  }
  const tW1 = TL.some((e) => e.op === 'ws+' && e.body && e.body.id === 'w1' && !tDead.has(e.id));
  const ws = new Map(), tb = new Map(), doc = new Map(), form = new Map(), feed = new Map(), project = new Map(), entry = new Map(), live = new Set(), deadBlk = new Set(), hashes = new Set();
  const n = { notes: 0, docs: 0, sheets: 0, tables: 0, files: 0, feeds: 0, entries: 0, away: 0, big: 0 };
  /** write one entry copied from `e`, unless an earlier run did */
  const put = async (op, body, e) => {
    hashesIn(body, hashes); const src = mark + e.id, was = done.get(src); if (was) return was;
    const full = { ...body, src }, made = T.holdsOwnerFields && T.holdsOwnerFields(op) ? await T.appendSealed(op, full) : T.append(op, full);
    n.entries++; if (made) done.set(src, made); return made;
  };
  const originOf = (b, id) => (typeof b.origin === 'string' && b.origin ? b.origin : `${from}:${id}`);   // brought here before from somewhere else: that first origin goes on
  /** the id a thing has in T: { id, fresh } when it is to be written or finished, null when it is there whole already, or was deleted there */
  const thing = (map, p, b, key) => {
    const h = had.get(key);
    if (h) { map.set(b.id, h.gone ? null : h.id); if (h.gone || !h.ours) return null; live.add(h.id); return { id: h.id, fresh: false }; }   // brought from somewhere else, it is whole: only one copied from here is finished
    const id = uid(p); map.set(b.id, id); live.add(id); return { id, fresh: true };
  };
  const proj = (id) => (id == null ? id : project.get(id) ?? null);
  const wsOf = (id) => ws.get(id) ?? (tW1 ? 'w1' : null);
  for (const e of L) {
    const b = e.body; if (!b || e.op === 'retract' || e.op === 'tomb+') continue;
    if (dead.has(e.id) && e.op !== 'blk+') continue;
    switch (e.op) {
      case 'ws+': {
        if (ws.has(b.id)) break;
        if (b.id === 'w1' && tW1 && !b.origin) { ws.set('w1', 'w1'); break; }   // every Foldbase starts with the one database: theirs goes into this one's
        const key = originOf(b, b.id), t = thing(ws, 'w', b, key); if (t && t.fresh) await put('ws+', { ...b, id: t.id, origin: key }, e); break;
      }
      case 'ws=': { const id = ws.get(b.id); if (live.has(id)) await put('ws=', { ...b, id }, e); break; }
      case 'project+': {
        if (project.has(b.id)) break; const key = originOf(b, b.id), t = thing(project, 'p', b, key);
        if (t && t.fresh) await put('project+', { ...b, id: t.id, origin: key }, e); break;
      }
      case 'tb+': {
        if (tb.has(b.id)) break; const key = originOf(b, b.id), w = b.ws === undefined ? wsOf(b.ws) : ws.get(b.ws);   // one that names no database (a thing given over a link, connect-copy.mjs) goes in this one's
        if (w == null) { tb.set(b.id, null); break; }   // its database is gone
        const t = thing(tb, 't', b, key);
        if (t && t.fresh) { await put('tb+', { ...b, id: t.id, ws: w, ...('projectId' in b ? { projectId: proj(b.projectId) } : {}), origin: key }, e); n.tables++; } break;
      }
      case 'tb=': { const id = tb.get(b.id); if (live.has(id)) await put('tb=', { ...b, id }, e); break; }
      case 'form+': case 'form=': {
        const t = tb.get(b.tb); if (!live.has(t)) break;
        if (e.op === 'form+' && !form.has(b.id)) { const was = done.get(mark + e.id); form.set(b.id, was ? was.body.id : uid('fm')); }
        const id = form.get(b.id); if (id) await put(e.op, { ...b, id, tb: t }, e); break;
      }
      case 'doc+': {
        if (doc.has(b.id)) break; const key = originOf(b, b.id), t = thing(doc, 'd', b, key); if (!t || !t.fresh) break;
        await put('doc+', { ...b, id: t.id, ws: wsOf(b.ws), ...('projectId' in b ? { projectId: proj(b.projectId) } : {}), origin: key }, e);
        const k = b.kind || 'doc'; if (k === 'note') n.notes++; else if (k === 'sheet') n.sheets++; else n.docs++; break;
      }
      case 'doc=': { const id = doc.get(b.id); if (live.has(id)) await put('doc=', { ...b, id, ...('projectId' in b ? { projectId: proj(b.projectId) } : {}) }, e); break; }
      case 'file+': {
        if (entry.has(e.id)) break;
        if (bigOf(b)) { entry.set(e.id, null); if (!b.derived && !b.prev) n.big++; break; }   // a large file's pieces are kept in the person's own storage under a key of its own: it stays where it is
        const key = originOf(b, e.id), h = had.get(key);
        if (h) { entry.set(e.id, h.id); if (!h.gone) hashesIn(b, hashes); break; }   // there already: only its bytes may still be missing
        const body = { ...b, ws: wsOf(b.ws), origin: key }; if ('prev' in b) { if (entry.get(b.prev)) body.prev = entry.get(b.prev); else delete body.prev; }
        const made = await put('file+', body, e); entry.set(e.id, made && made.id); if (!b.derived && !body.prev) n.files++; break;
      }
      case 'feed+': {
        if (feed.has(b.id)) break; const key = originOf(b, b.id), t = thing(feed, 'f', b, key);
        if (t && t.fresh) { await put('feed+', { ...b, id: t.id, origin: key }, e); n.feeds++; } break;
      }
      case 'feed=': { const id = feed.get(b.id); if (live.has(id)) await put('feed=', { ...b, id }, e); break; }
      case 'dm-pair+': case 'dm-pair=': case 'dm-in+': case 'dm-out+': case 'dm-done+': case 'ct+': case 'ct-out+':
        if (S.owner && S.owner().wrote(e)) await put(e.op, { ...b }, e); break;   // talks and contacts: the person's own word only, never what the other end of a link put there
      default:
        if (TABLE_PART.has(e.op)) {
          const t = tb.get(b.tb); if (!live.has(t)) break;
          await put(e.op, { ...b, tb: t, ...(e.op === 'fld+' && b.to && tb.get(b.to) ? { to: tb.get(b.to) } : {}) }, e);
        } else if (DOC_PART.has(e.op)) {
          const d = doc.get(b.doc); if (!live.has(d)) break;
          if (e.op === 'blk+' && dead.has(e.id)) {   // a withdrawn block still holds its place for the ones after it: an empty one, withdrawn again here
            deadBlk.add(`${b.doc}|${b.id}`); const made = await put('blk+', { doc: d, id: b.id, after: b.after ?? null, t: 'p', x: '' }, e);
            if (made && made.id && !tDead.has(made.id)) { T.append('retract', { of: made.id }); n.entries++; } break;   // a withdrawal carries nothing more: whether it is done is read from T
          }
          if ((e.op === 'blk=' || e.op === 'blkm=') && deadBlk.has(`${b.doc}|${b.id}`)) break;
          await put(e.op, { ...b, doc: d }, e);
        }
    }
  }
  for (const h of hashes) {
    if (T.blobs.has(h)) continue; const f = S.blobs.get(h);
    if (f) await T.blobs.put(h, f.bytes, f.type || ''); else if (L.some((e) => e.op === 'file+' && e.body && e.body.hash === h && !dead.has(e.id))) n.away++;
  }
  return n;
}
const BROUGHT = new Set(['ws+', 'ws=', 'project+', 'tb+', 'tb=', 'form+', 'form=', 'doc+', 'doc=', 'file+', 'feed+', 'feed=', 'dm-pair+', 'dm-pair=', 'dm-in+', 'dm-out+', 'dm-done+', 'ct+', 'ct-out+', 'retract', ...DOC_PART, ...TABLE_PART]), NOTHING = new Set(HYPHAE_KINDS.map((k) => k.op));
/** is there anything in S that bringIn does not take along? Then the old one is kept */
export function leavesBehind(S) { const L = S.view(), dead = deadOf(L), mine = S.owner ? S.owner() : null; return L.some((e) => !dead.has(e.id) && ((!BROUGHT.has(e.op) && !NOTHING.has(e.op)) || (e.op.startsWith('dm-') && !(mine && mine.wrote(e))) || (e.op === 'dm-invite+') || (e.op === 'file+' && e.body && bigOf(e.body)))); }
/** add one bring-in's counts to another's */
export function addCounts(into, c) { for (const [k, v] of Object.entries(c)) into[k] = (into[k] || 0) + v; return into; }
/** what was brought, in one line; '' when nothing was. `left`: { locked, later }: Foldbases locked with a password not kept here, and ones that could not be read now (tried again next time) */
export function broughtLine(c, left = 0) {
  const { locked = 0, later = 0 } = typeof left === 'number' ? { locked: left } : left || {};
  const one = (k, a, b) => (c[k] ? `${c[k]} ${c[k] === 1 ? a : b}` : ''), parts = [one('notes', 'note', 'notes'), one('docs', 'document', 'documents'), one('sheets', 'spreadsheet', 'spreadsheets'), one('tables', 'table', 'tables'), one('files', 'file', 'files'), one('feeds', 'feed', 'feeds')].filter(Boolean);
  const said = parts.length ? `Brought in ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}.` : '';
  const away = c.away ? ` ${c.away} ${c.away === 1 ? 'file is' : 'files are'} not on this device.` : '';
  const big = c.big ? ` ${c.big} large ${c.big === 1 ? 'file stays' : 'files stay'} in the old one.` : '';
  const shut = locked ? ` ${locked} locked ${locked === 1 ? 'one was' : 'ones were'} left out.` : '';
  const next = later ? ` ${later} more ${later === 1 ? 'comes' : 'come'} in next time.` : '';
  return (said + away + big + shut + next).trim();
}
