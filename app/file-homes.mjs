// file-homes.mjs: where one file lives, and what each place really holds of it. The bytes are read as the place has them, before anything is opened, and then asked how much of the file can be read in them.
// Nothing here is a claim about how things are meant to be: `readable` looks for the file's own bytes in what came back.
//
//   fileHomes(engine's parts)(what) -> [{ id, kind, name, see }]      `what`: { hash } a file, or { id } a note, a document, a spreadsheet
//   `see()` -> { in, at, bytes, plain, whole } : what it is kept in, the name it has there, the bytes as they are there, the same part opened (null when it is not here to compare), and everything measured if that is more than is shown.
//             null when it is not there.  Throws what the place threw
//   `there()` -> whether the place lists it, asked before anything is fetched (files at a place only)
//   kinds: 'here' (this device) | 'place' (a server or an account) | 'large' (the person's own storage for large files) | 'device' (another device: it cannot be looked into from here, so `see` is null)
import * as N from './net.mjs';
import * as C from './vendor/pharos/carrier.mjs';
import * as core from './vendor/pharos/core.mjs';
const STRETCH = 16;   // bytes: long enough that one is not met by chance (one in 2^128)

const word = (b, i) => (b[i] | b[i + 1] << 8 | b[i + 2] << 16 | b[i + 3] << 24) >>> 0;
/** how many of the file's 16-byte stretches stand readable in `stored`, at any offset: { found, of }. `of` is 0 when the file is too short to ask */
export function readable(plain, stored) {
  const of = Math.floor(plain.length / STRETCH), at = new Map(), seen = new Uint8Array(of);
  for (let k = 0; k < of; k++) { const w = word(plain, k * STRETCH), l = at.get(w); if (l) l.push(k); else at.set(w, [k]); }
  const same = (k, i) => { for (let j = 0; j < STRETCH; j++) if (plain[k * STRETCH + j] !== stored[i + j]) return false; return true; };
  let found = 0;
  for (let i = 0; i + STRETCH <= stored.length && found < of; i++) {
    const l = at.get(word(stored, i)); if (!l) continue;
    // stretches that are alike are all found by the first match, and taken out, so a file that says one thing over and over costs no more
    const hit = l.filter((k) => same(k, i)); if (!hit.length) continue;
    for (const k of hit) if (!seen[k]) { seen[k] = 1; found++; } const left = l.filter((k) => !seen[k]); if (left.length) at.set(word(stored, i), left); else at.delete(word(stored, i));
  }
  return { found, of };
}

/** what to say of it, in a word: 'locked' | 'open' | 'unknown' (too short to ask, or there is nothing here to hold it against) */
export function standing(r) { return !r || !r.of ? 'unknown' : r.found ? 'open' : 'locked'; }

const two = (n) => n.toString(16).padStart(2, '0');
/** bytes as anyone looking at a disk sees them: the offset, the bytes, and the letters they would be */
export function dump(bytes, { from = 0, rows = 16, wide = 16 } = {}) {
  const out = [];
  for (let at = from; at < bytes.length && out.length < rows; at += wide) {
    const b = [...bytes.subarray(at, at + wide)];
    out.push({ at: at.toString(16).padStart(6, '0'), hex: b.map(two).join(' ').padEnd(wide * 3 - 1), text: b.map((x) => (x > 31 && x < 127 ? String.fromCharCode(x) : '·')).join('') });
  }
  return out;
}

const join = (parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const te = new TextEncoder();
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode(...u8.subarray(i, i + 8192)); return btoa(s); };
/** one saved record as its kind of disk writes it, and where. `store` is the name the store was opened under */
export const DISKS = {
  opfs: { bytes: (r) => join([r.iv, r.ct]), path: (store, id, seq) => `pharos-${store}/${id}/${seq}`, in: 'this browser’s private folder' },
  idb: { bytes: (r) => join([r.iv, r.ct]), path: (store, id, seq) => `${store} › chunks › ${id} › ${seq}`, in: 'this browser’s database' },
  vault: { bytes: (r) => join([r.iv, r.ct]), path: (store, id, seq) => `s/${store}/c/${id}/${seq}`, in: 'the locked store on this computer, which locks it once more' },
  fs: { bytes: (r) => te.encode(JSON.stringify(r, (_k, x) => (x instanceof Uint8Array ? { $b: b64(x) } : x))), path: (_s, id, seq) => `blobs/chunks/${id}/${seq}`, in: 'this computer’s disk' },
  memory: { bytes: (r) => join([r.iv, r.ct]), path: (_s, id, seq) => `${id}/${seq}`, in: 'this page’s memory: nothing is on a disk' },
};
const diskOf = (kind) => DISKS[kind] || { ...DISKS.idb, in: 'this device' };


const LOOK = 4 * 1024 * 1024;   // typed gap: how much of a history or a piece is measured. A hand-set size, so that a phone answers at once
const words = (v, out = []) => { if (typeof v === 'string') out.push(v); else if (v && typeof v === 'object') for (const x of Object.values(v)) words(x, out); return out; };

/**
 * `g`: what this needs of the engine, all of it read and none of it changed.
 *   handle, store, blobStore, blobs (pieced.mjs), placeOf(hash) -> the file's name in blobStore, routes(), keyHex(), blobName(hash), records, sealer(), big (the large-file lane), nodes(), keptAt(hash), selfNode, view(), names: { log, blobs } the databases the two stores are in
 */
export function fileHomes(g) {
  const onThisDisk = async (store, db, stream, { last = false } = {}) => {
    const d = await store.onDisk(stream); if (!d || !d.chunks.length) return null;
    const k = diskOf(d.kind), all = d.chunks.map((c) => k.bytes(c.record)), i = last ? all.length - 1 : 0; let from = all.length, n = 0; while (from > 0 && n < LOOK) n += all[--from].length;
    return { in: k.in, at: k.path(db, d.id, d.chunks[i].seq), bytes: all[i], whole: all.length > 1 ? join(all.slice(from)) : all[i] };
  };
  const keeps = async () => (await g.routes()).filter((r) => r.raw && typeof r.raw.get === 'function' && !r.direct && !r.live);
  const others = (at) => g.nodes().filter((n) => n.kind === 'device' && (!at || at.includes(n.id))).map((n) => ({ id: n.id, kind: 'device', name: n.name || n.device || '', node: n, see: null }));

  async function ofFile(hash) {
    const big = g.big(), info = big && big.info(hash), out = [];
    if (info) {
      const can = new Set(big.places().map((p) => p.id));
      for (const p of info.places.values()) { const here = p.id === g.selfNode; out.push({ id: p.id, kind: p.kind === 'device' && !here ? 'device' : here ? 'here' : 'large', name: p.label, see: can.has(p.id) ? async () => { const x = await big.look(hash, p.id); return x && { in: here ? DISKS.opfs.in : p.label, ...x }; } : null }); }
      return out;
    }
    const unit = g.blobs.units(hash)[0], plain = () => { const b = g.blobs.has(unit) && g.blobs.get(unit); return b ? b.bytes : null; };
    if (g.blobs.has(hash)) out.push({ id: g.selfNode, kind: 'here', see: async () => { const x = await onThisDisk(g.blobStore, g.names.blobs, g.placeOf(unit)); return x && { ...x, plain: plain() }; } });
    for (const r of await keeps()) out.push({ id: r.uri, kind: 'place', uri: r.uri, there: async () => new Set(await r.raw.list()).has(await g.blobName(unit)), see: async () => {
      let n = await g.blobName(unit), bytes = await r.raw.get(n); if (!bytes) return null;
      const fk = await g.records.forReading(N.manyCarrier([{ raw: r.raw, key: r.uri }]), await g.keyHex(), unit), cut = await N.piecesOf(fk.key, n, bytes, fk.ring);   // a long one is there as a list and its parts: the parts are the file
      if (cut.length) { n = cut[0]; bytes = await r.raw.get(n); if (!bytes) return null; }
      return { at: r.raw.nameAt ? await r.raw.nameAt(n) : n, bytes, plain: plain() };
    } });
    return [...out, ...others(g.keptAt(hash))];
  }

  /** a note, a document, a spreadsheet: it is no file, but entries in the history. The one that says most of it is the one looked for */
  async function ofEntries(id) {
    const e = g.view().filter((x) => x.body && Object.values(x.body).includes(id)).map((x) => ({ x, n: words(x.body).join('').length })).sort((a, b) => b.n - a.n)[0]?.x; if (!e) return [];
    const plain = te.encode(words(e.body).filter((w) => w.length >= STRETCH).join('')), has = (ents) => ents.some((y) => y.id === e.id);
    const file = g.store.list().find((f) => { try { return has(core.streamInfo(g.handle, f).ents); } catch (err) { return false; } }), out = [];
    if (file) out.push({ id: g.selfNode, kind: 'here', history: true, see: async () => { const x = await onThisDisk(g.store, g.names.log, file, { last: true }); return x && { ...x, plain }; } });
    for (const r of await keeps()) out.push({ id: r.uri, kind: 'place', uri: r.uri, history: true, see: async () => {
      const theirs = (await r.carrier.list()).map((n) => C.parseName(n)).filter((p) => p && p.writer === e.writer).sort((a, b) => b.seq - a.seq);
      for (const p of theirs) { const b = await r.carrier.get(p.name); if (!b || !has(C.segmentEntries(p.name, b).ents)) continue; const x = await N.segmentAt(r.raw, g.sealer(), p.name); return x && { ...x, plain }; }
      return null;
    } });
    return [...out, ...others(null)];
  }
  return ({ hash, id }) => (hash ? ofFile(hash) : ofEntries(id));
}

/** what was seen, measured: { found, of, standing } */
export function measure(x) { const r = x.plain ? readable(x.plain.subarray(0, LOOK), (x.whole || x.bytes).subarray(0, LOOK + 65536)) : null; return { ...(r || { found: 0, of: 0 }), standing: standing(r) }; }
