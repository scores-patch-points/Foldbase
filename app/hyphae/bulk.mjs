// bulk.mjs: BULK OBJECTS. An entry in the log is small. Some entries also hold bytes OUTSIDE the log (a photo, a recording, the words of a mail), kept apart by hash and placed on the places that can hold them.
// This answers, from the kind table alone, the questions the engine asks about them: which hash does an entry name, which part is sealed under a key of its own, which hashes does a whole log reference,
// where is each hash to be kept, and what do the tombstones point at. It never names an app's kind: each kind's descriptor says it, in an optional `bulk` field,
//   bulk: {
//     named(body)       the hash of the bytes this entry holds, or null
//     keyed(body)       the hash of content sealed under a key of its OWN, which is the part that can be erased for good, or null
//     scan              true: every 64-hex string anywhere in the body is a hash this entry references
//     own(body)         the hash of something that is placed by its own entry (and not with another's): the placement of the bytes of a file
//     apart(body)       true: the bytes this entry speaks of are not among the space's files (the app keeps them some other way), so no hash in it is one to fetch, hold or repair
//     placedWith(body)  { hash, from }: these bytes are stored where `from` is stored (a text read out of a file)
//   }
// What is Hyphae's, and so named here: `retract` (nothing is edited: an entry is withdrawn by a later one), `keep=` (which places a hash is stored on; no entry, or a withdrawn one, means all), and `tomb+`
// (erase for good: what a tombstone points at). Any entry may also carry `blobs: [hash...]`, the hashes of bytes it holds, whatever its kind: that is not a kind's business.
// Typed gap: the engine's app-facing file features (naming a file in a list of problems, holdings, opening a remote file, sharing one) still read `file+`, `voice+` and `media+` by name: they are the app's
// and move out with the rest of the app's features (hyphae/SEAM.md).
const HASH = /^[0-9a-f]{64}$/;   // regex-ok: a hash

/** the recipes an entry carries (pieced.mjs), [hash, [[piece, length]]]; anyone who can write here wrote it, so what could not be one is left out */
export function partsIn(body) {
  const p = body && body.parts; if (!p || typeof p !== 'object' || Array.isArray(p)) return [];
  return Object.entries(p).filter(([h, l]) => HASH.test(h) && Array.isArray(l) && l.length > 1 && l.length <= 8192 && l.every((x) => Array.isArray(x) && HASH.test(x[0]) && Number.isSafeInteger(x[1]) && x[1] > 0 && x[1] <= 4 * 1024 * 1024));
}
/** the hashes of bytes an entry holds, by the fields that say so in any kind */
export function holdsOf(body) {
  if (!body) return [];
  return [body.hash, body.textHash, body.part && body.part.h, ...(Array.isArray(body.blobs) ? body.blobs : [])].filter((x) => typeof x === 'string' && HASH.test(x));
}
/** file hash -> every piece any entry gives it */
export function piecesOf(view) {
  const out = new Map();
  for (const e of view) for (const [h, l] of partsIn(e.body)) { const s = out.get(h) || out.set(h, new Set()).get(h); for (const [p] of l) s.add(p); }
  return out;
}

/** the helpers for one table of kinds */
export function bulkOf(table) {
  const hook = (op) => { const d = table.descriptor(op); return (d && d.bulk) || null; };
  /** the hash of the bytes an entry holds, as its kind says */
  const named = (e) => { if (!e.body) return null; const h = hook(e.op); return h && h.named ? h.named(e.body) : null; };
  /** the hash of the part sealed under a key of its own, as its kind says */
  const keyed = (e) => { if (!e.body) return null; const h = hook(e.op); return h && h.keyed ? h.keyed(e.body) : null; };
  /** the hashes any entry names in `blobs` */
  const sealed = (e) => (e.body && Array.isArray(e.body.blobs) ? e.body.blobs.filter((x) => typeof x === 'string' && HASH.test(x)) : []);
  /** every hash a log references: all of them in a kind that says `scan`, else the keyed part and the sealed list */
  const referenced = (view) => {
    const out = new Set();
    const walk = (v) => { if (typeof v === 'string') { if (HASH.test(v)) out.add(v); } else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object' && !(v instanceof Uint8Array)) Object.values(v).forEach(walk); };
    for (const e of view) {
      const h = hook(e.op); if (h && h.apart && e.body && h.apart(e.body)) continue;
      if (h && h.scan) walk(e.body);
      else { const k = keyed(e); if (k) out.add(k); for (const x of sealed(e)) out.add(x); for (const [, l] of partsIn(e.body)) for (const [x] of l) out.add(x); }
    }
    return out;
  };
  /** hash -> the nodes it is stored on, or null for all. A hash placed with another's is stored where that one is, and anywhere at all when any of them is kept nowhere in particular. */
  const placements = (view) => {
    const gone = new Set(view.filter((e) => e.op === 'retract').map((e) => e.body.of)), kept = new Map(), own = new Set(), placedWith = new Map();
    for (const e of view) {
      if (e.op === 'keep=' && !gone.has(e.id)) kept.set(e.body.hash, Array.isArray(e.body.nodes) ? e.body.nodes : null);
      else {
        const h = hook(e.op);
        if (h && h.own) own.add(h.own(e.body));
        else if (h && h.placedWith) { const p = h.placedWith(e.body); if (p) (placedWith.get(p.hash) || placedWith.set(p.hash, new Set()).get(p.hash)).add(p.from); }
      }
    }
    const stored = (hash) => {
      if (kept.has(hash)) return kept.get(hash);
      if (own.has(hash) || !placedWith.has(hash)) return null;
      const all = new Set(); for (const from of placedWith.get(hash)) { const nodes = kept.get(from); if (!nodes) return null; for (const n of nodes) all.add(n); }
      return [...all];
    };
    // a piece (pieced.mjs) is stored where the files it is part of are, and everywhere when any of them is
    const wholes = new Map(); for (const [whole, pieces] of piecesOf(view)) for (const p of pieces) (wholes.get(p) || wholes.set(p, []).get(p)).push(whole);
    return (hash) => {
      if (!wholes.has(hash) || kept.has(hash)) return stored(hash);
      const all = new Set(); for (const w of wholes.get(hash)) { const nodes = stored(w); if (!nodes) return null; for (const n of nodes) all.add(n); }
      return [...all];
    };
  };
  /** the entry ids that tombstones in this log point at */
  const tombTargets = (view) => new Set(view.filter((e) => e.op === 'tomb+' && e.body).map((e) => e.body.of));
  return { named, keyed, sealed, referenced, placements, tombTargets };
}
