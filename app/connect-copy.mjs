// connect-copy.mjs: the chosen things, copied from a Foldbase into a link (connect.mjs), and kept in step. The link is a Foldbase of its own that only its two ends read; what is copied carries nothing that says where it came from.
//
// EVERY ID IS MADE NEW FOR THAT LINK: a thing's id, its blocks', rows' and fields', and the note of which entry it was copied from, each an HMAC under a key only this person's side of this link holds. The same id gives the same
// answer each time (so a later run adds only what is new, whichever of the person's devices runs it), and another link gives another. An id written inside a text or a JSON string is changed too. What is not changed is the content:
// the same words, or the same file, given to two people are the same.
// Left out: comments, voice notes, forms and which project or database a thing is in, since those name people and other things.
import { deadOf } from './google-one.mjs';
import { bigOf } from './bulk-lane.mjs';

const te = new TextEncoder(), IDS = new Set(['id', 'doc', 'tb', 'rid', 'fid', 'after', 'prev', 'to', 'view']), DROP = new Set(['ws', 'projectId', 'origin', 'src', 'by', 'who', 'author', 'owner', 'device', 'writer']);
const OF_DOC = new Set(['doc=', 'blk+', 'blk=', 'blkm=', 'shs=', 'shc=']), OF_TABLE = new Set(['tb=', 'fld+', 'fld=', 'row+', 'rows+', 'cell=']);
const WORD = /[0-9A-Za-z_-]{6,}/g;   // regex-ok: our own ids, wherever they stand in a value
const HEX = /^[0-9a-f]{64}$/;   // regex-ok: a file's hash
export const same = (a, b) => ['doc', 'tb', 'file'].every((k) => (a[k] || '') === (b[k] || ''));

/** the things a person can give: [{ doc | tb | file, title }], newest name first */
export function givable(S) {
  const L = S.view(), dead = deadOf(L), out = new Map();
  for (const e of L) {
    const b = e.body; if (dead.has(e.id) || !b || e.ok === false) continue;
    if (e.op === 'doc+') out.set(`doc:${b.id}`, { doc: b.id, kind: b.kind || 'doc', title: b.title || 'Untitled' });
    if (e.op === 'tb+') out.set(`tb:${b.id}`, { tb: b.id, kind: 'table', title: b.name || 'Table' });
    if (e.op === 'file+' && !b.derived && !bigOf(b)) out.set(`file:${e.id}`, { file: e.id, kind: 'file', title: b.name || 'File' });
    if (e.op === 'doc=' && b.title !== undefined && out.has(`doc:${b.id}`)) out.get(`doc:${b.id}`).title = b.title || 'Untitled';
    if (e.op === 'tb=' && b.name && out.has(`tb:${b.id}`)) out.get(`tb:${b.id}`).title = b.name;
  }
  return [...out.values()];
}
export const chosen = (items) => { const docs = new Set(items.map((x) => x.doc).filter(Boolean)), tbs = new Set(items.map((x) => x.tb).filter(Boolean)), files = new Set(items.map((x) => x.file).filter(Boolean));
  return (e) => { const b = e.body || {}; return (e.op === 'doc+' && docs.has(b.id)) || (e.op === 'doc=' && docs.has(b.id)) || (OF_DOC.has(e.op) && docs.has(b.doc)) || (e.op === 'tb+' && tbs.has(b.id)) || (e.op === 'tb=' && tbs.has(b.id)) || (OF_TABLE.has(e.op) && tbs.has(b.tb)) || (e.op === 'file+' && files.has(e.id)); }; };

/** an id as this side of this link says it */
async function namer(key) {
  const mac = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), names = new Map();
  return async (id) => { if (!names.has(id)) names.set(id, 'x' + [...new Uint8Array(await crypto.subtle.sign('HMAC', mac, te.encode(id)))].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('')); return names.get(id); };
}
const MADE = { 'doc+': 'doc', 'tb+': 'tb', 'file+': 'file' };
export const isMade = (e) => !!e.body && Object.hasOwn(MADE, e.op);
/** what `item` is called in the link once copied there: the same at both ends, so a message can point at it */
export async function srcOf(S, item, key) {
  const e = S.view().find((x) => isMade(x) && (x.op === 'file+' ? x.id === item.file : x.body.id === item[MADE[x.op]]));
  return e ? (await namer(key))(`entry:${e.id}`) : null;
}

/** `key`: 32 bytes only this side of this link holds. Gives what was written: { wrote, withdrew, away }
 *  `stay`: the copy goes on by itself (folders.mjs): what is gone from S since is NOT taken back. `ws`: the database the copies are put in */
export async function copyInto(T, S, items, key, { stay = false, ws = null } = {}) {
  const L = S.view(), dead = deadOf(L), pick = chosen(items), say = await namer(key);
  const known = new Set([S.rootPub, S.devicePub, S.devicePub.slice(0, 8)]);
  const gather = (v) => { if (Array.isArray(v)) v.forEach(gather); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (IDS.has(k) && typeof x === 'string' && x && !HEX.test(x)) known.add(x); else gather(x); } };
  for (const e of L) { known.add(e.id); gather(e.body); if (e.writer) { known.add(e.writer); for (const p of e.writer.split('.')) if (p.length === 8) known.add(p); } }
  const word = async (t) => { let out = '', at = 0; for (const m of t.matchAll(WORD)) if (known.has(m[0])) { out += t.slice(at, m.index) + await say(m[0]); at = m.index + m[0].length; } return out + t.slice(at); };
  const anew = async (v, k = '') => {
    if (typeof v === 'string') return IDS.has(k) && known.has(v) ? say(v) : word(v);
    if (Array.isArray(v)) return Promise.all(v.map((x) => anew(x)));
    if (v && typeof v === 'object') { const out = {}; for (const [n, x] of Object.entries(v)) if (!DROP.has(n)) out[known.has(n) ? await say(n) : n] = await anew(x, n); return out; }
    return v;
  };
  const TL = T.view(), tDead = deadOf(TL), done = new Map(); for (const e of TL) if (e.body && typeof e.body.src === 'string' && !tDead.has(e.id)) done.set(e.body.src, e);
  const want = new Set(), n = { wrote: 0, withdrew: 0, away: 0 }, me = new Set(T.authorsHere ? T.authorsHere() : [T.devicePub]);
  for (const e of L) {
    if (!pick(e) || !e.body) continue; const gone = dead.has(e.id); if (gone && e.op !== 'blk+') continue;
    const src = await say(`entry:${e.id}`); want.add(src); if (gone) want.add(`${src}-`);
    const at = gone ? `${src}-` : src; if (done.has(at)) continue;
    const body = gone ? { doc: await say(e.body.doc), id: await say(e.body.id), after: e.body.after ? await say(e.body.after) : null, t: 'p', x: '' } : await anew(e.body);   // a block taken out still holds the place for the ones after it
    T.append(e.op, { ...body, ...(ws && isMade(e) ? { ws } : {}), src: at }); n.wrote++;
    if (gone) want.delete(src);
    else if (e.op === 'file+') { const f = S.blobs.get(e.body.hash); if (f) await T.blobs.put(e.body.hash, f.bytes, f.type || ''); else n.away++; }
  }
  if (!stay) for (const [src, e] of done) if (!want.has(src) && T.authors(e).some((k) => me.has(k))) { T.append('retract', { of: e.id }); n.withdrew++; }   // no longer given, or deleted since
  if (n.wrote || n.withdrew) await T.settle();
  return n;
}
/** the link as what the other end gave, for reading and for keeping a copy (google-one.mjs bringIn) */
export const fromOther = (T) => { const mine = (e) => T.authors(e).includes(T.devicePub); return { rootPub: T.rootPub, blobs: T.blobs, google: null, view: () => T.view().filter((e) => !mine(e) && e.ok !== false) }; };
