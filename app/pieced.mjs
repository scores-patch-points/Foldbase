// pieced.mjs: a file kept as pieces, each piece once. The file's own hash stays its name everywhere; only how its bytes are held changes.
//   where a file is cut   where its content says (a rolling hash), so bytes put in or taken out move no other cut. The table that rolling hash uses is made from the
//                         space's key: who holds the sealed pieces, and not the key, cannot cut a file they know and match the sizes.
//   what a piece is       a blob like any other, under the hash of its bytes: sealed, sent and fetched one by one, so a piece a file shares with another is kept and sent once.
//   the recipe            `parts: { <file hash>: [[<piece hash>, length], ...] }` on every entry that holds the file. Read from the log; also kept here from the moment a file is put.
//   a file kept whole     (small, or from before this) stays as it was.
// Deleting for good: engine.mjs sweepTombstones counts an entry as holding the pieces of its file, so a piece goes only when no entry without a tombstone holds it.
import { sha256 } from './vendor/pharos/vendor/noble-hashes/sha2.js';
import { partsIn, holdsOf } from './hyphae/bulk.mjs';

export const PIECE_MIN = 128 * 1024, PIECE_MAX = 1024 * 1024, CUT_OVER = 2 * PIECE_MIN;   // typed gaps: hand-set sizes, about 384 KB a piece
export const PIECE_TYPE = 'application/x-foldbase-piece';
const MASK = ((1 << 18) - 1) << 14;
const te = new TextEncoder(), td = new TextDecoder();
const HEX = /^[0-9a-f]{64}$/;   // regex-ok: a hash
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const hashOf = (b) => hex(sha256(b));

export function gearFor(secret) {
  const out = new Int32Array(256);
  for (let i = 0; i < 32; i++) { const d = sha256(te.encode(`foldbase-cut/1|${secret}|${i}`)), v = new DataView(d.buffer, d.byteOffset); for (let j = 0; j < 8; j++) out[i * 8 + j] = v.getInt32(j * 4); }
  return out;
}
/** the lengths of the pieces of these bytes */
export function cut(bytes, gear) {
  const out = [];
  for (let at = 0; at < bytes.length;) {
    const end = Math.min(bytes.length, at + PIECE_MAX); let i = at + PIECE_MIN, h = 0, stop = end;
    for (; i < end; i++) { h = ((h << 1) + gear[bytes[i]]) | 0; if (!(h & MASK)) { stop = i + 1; break; } }
    out.push(stop - at); at = stop;
  }
  return out;
}

/**
 * The blob store with pieces. `raw`: the store of blobs as they are kept ({ has, get, put, erase, all, settled, isPlain, forget }). `view()`: the log. `gear()`: the cut table now.
 * `skip(type)`: types that are never cut. `saved`: recipes kept on this device before, hash -> { type, parts }. `keep(hash, rec)`: keep one.
 */
export function piecedBlobs(raw, { view, gear, erased, skip = () => false, saved = new Map(), keep = () => {} }) {
  const local = new Map(saved), cache = new Map(); let cached = 0;
  let n = 0, last = null, recipes = new Map(), named = new Set(), types = new Map();
  const read = () => {
    let v; try { v = view(); } catch (e) { return; }   // not open yet: nothing to read
    if (n && (v.length < n || v[n - 1] !== last)) n = 0;
    if (!n) { recipes = new Map(); named = new Set(); types = new Map(); }
    for (let i = n; i < v.length; i++) {
      const e = v[i], b = e.body; if (!b) continue;
      for (const h of holdsOf(b)) named.add(h);
      for (const [hash, parts] of partsIn(b)) { const l = recipes.get(hash) || recipes.set(hash, []).get(hash); if (!l.some((p) => same(p, parts))) l.push(parts); if (b.hash === hash && !types.has(hash)) types.set(hash, String(b.type || b.mime || '')); }
    }
    n = v.length; last = v[n - 1] || null;
  };
  const same = (a, b) => a.length === b.length && a.every((x, i) => x[0] === b[i][0] && x[1] === b[i][1]);
  const recipesOf = (hash) => { read(); const l = recipes.get(hash) || [], mine = local.get(hash); return mine && !l.some((p) => same(p, mine.parts)) ? [mine.parts, ...l] : l; };
  const fits = (parts) => parts.every(([p, len]) => { const b = raw.get(p); return b && b.bytes.length === len; });
  const complete = (hash) => (erased.has(hash) ? null : recipesOf(hash).find(fits) || null);
  const forgetCache = (hash) => { const c = cache.get(hash); if (c) { cached -= c.bytes.length; cache.delete(hash); } };
  const assemble = (hash, parts) => {
    const hit = cache.get(hash); if (hit) return hit;
    const out = new Uint8Array(parts.reduce((s, p) => s + p[1], 0)); let at = 0;
    for (const [p, len] of parts) { out.set(raw.get(p).bytes, at); at += len; }
    if (local.get(hash)?.parts !== parts && hashOf(out) !== hash) return undefined;   // a recipe somebody else wrote is checked: it must make this file
    const made = { bytes: out, type: local.get(hash)?.type ?? types.get(hash) ?? '' };
    cache.set(hash, made); cached += out.length;
    for (const [h, v] of cache) { if (cached <= 64 * 1024 * 1024 || h === hash) break; cached -= v.bytes.length; cache.delete(h); }   // typed gap: how much put-together is held
    return made;
  };
  const has = (hash) => raw.has(hash) || !!complete(hash);
  const api = {
    ...raw,
    has,
    get: (hash) => { const b = raw.get(hash); if (b) return b; const parts = complete(hash); return parts ? assemble(hash, parts) : undefined; },
    put(hash, bytes, type = '', { again = false } = {}) {
      if (has(hash) || (erased.has(hash) && !again)) return false;
      if (bytes.length <= CUT_OVER || type === PIECE_TYPE || skip(type)) return raw.put(hash, bytes, type, { again });
      read();
      // the recipe the log already tells is followed; a file the log names with no recipe (from before pieces) stays whole, or other devices could not find it
      let parts = recipesOf(hash).find((l) => { let at = 0; return l.every(([p, len]) => (at += len) <= bytes.length && hashOf(bytes.subarray(at - len, at)) === p) && at === bytes.length; });
      if (!parts) {
        if (named.has(hash)) return raw.put(hash, bytes, type, { again });
        let at = 0; parts = cut(bytes, gear()).map((len) => [hashOf(bytes.subarray(at, (at += len))), len]);
      }
      if (parts.length < 2) return raw.put(hash, bytes, type, { again });
      erased.delete(hash);
      let at = 0; for (const [p, len] of parts) { if (!raw.has(p)) raw.put(p, bytes.slice(at, at + len), PIECE_TYPE, { again }); at += len; }
      const rec = { type, parts }; local.set(hash, rec); keep(hash, rec);
      return true;
    },
    async erase(hash) {
      forgetCache(hash);
      if (raw.has(hash) || !recipesOf(hash).length) return raw.erase(hash);
      erased.add(hash); local.delete(hash);   // its pieces are entries' to hold: the sweep takes those no kept entry holds
      return { shredded: true, plainOnDisk: false };
    },
    /** drop this device's memory of a file's bytes (engine evictLocal) */
    forget(hash) {
      forgetCache(hash); if (raw.has(hash)) return raw.forget(hash);
      const mine = complete(hash); if (!mine) return;
      const others = new Set(); read(); for (const [h, l] of [...recipes, ...[...local].map(([h, r]) => [h, [r.parts]])]) if (h !== hash && l.some(fits)) for (const parts of l) for (const [p] of parts) others.add(p);
      for (const [p] of mine) if (!others.has(p)) raw.forget(p);
    },
    /** every way this file is made of pieces, [] when it is not (or is kept whole here) */
    recipes: (hash) => (raw.has(hash) ? [] : recipesOf(hash)),
    /** the pieces a file is here as, or the file itself */
    units(hash) { if (raw.has(hash)) return [hash]; const parts = complete(hash) || recipesOf(hash)[0]; return parts ? [...new Set(parts.map((p) => p[0]))] : [hash]; },
    /** the recipes an entry about to be written must carry: for each file it holds that is here as pieces */
    partsFor(body) {
      let out = null;
      for (const h of holdsOf(body)) { const l = local.get(h); const parts = l ? l.parts : recipesOf(h)[0]; if (parts && !raw.has(h)) (out ||= {})[h] = parts; }
      return out;
    },
    /** pieces of files put here that no entry names yet: the sweep leaves them */
    pending() { read(); const out = []; for (const [h, r] of local) if (!named.has(h)) for (const [p] of r.parts) out.push(p); return out; },
  };
  return api;
}
export const packRecipe = (rec) => te.encode(JSON.stringify(rec));
export const unpackRecipe = (bytes) => { try { const r = JSON.parse(td.decode(bytes)); return r && Array.isArray(r.parts) && r.parts.every((p) => HEX.test(p[0]) && p[1] > 0) ? { type: String(r.type || ''), parts: r.parts } : null; } catch (e) { return null; } };
