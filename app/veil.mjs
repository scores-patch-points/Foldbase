// veil.mjs: every object a shelf holds is one of a few sizes. Wrap any carrier (list / get / putNew, and del where it has one) and what goes onto the shelf is padded out to the
// ladder of commons-cover.mjs (BUCKETS): 1 KiB, 16 KiB, 256 KiB, 1 MiB. Whoever holds the shelf, or counts its bytes, sees one of four sizes and not how long the words were.
//
// WHERE IT SITS. ABOVE the seal, not below it. The real length is written into the payload BEFORE the carrier seals it (net.mjs: segmentCarrier), so it is inside the encrypted bytes
// and the shelf cannot read it; under the seal the length would sit in the clear next to the padding. Sealing adds a fixed cost (`overhead`: the envelope's, envelope.mjs OVERHEAD,
// 108 bytes), so the payload is padded to the bucket LESS that cost, and what lands on the shelf is exactly a bucket. Wrapping a bare shelf (nothing seals it) is `overhead: 0`, and
// then the length is in the clear and only the size on the wire is hidden: the veil is for a carrier that seals.
//
//   payload = "FBV1" | kind (1) | real length (u32 be) | the object | zeros       kind 0: the object itself;  kind 1: a list of the pieces of one too large for the top bucket
//
// TOO LARGE. An object that will not fit in the top bucket is cut into pieces of exactly the top bucket, each its own object under a name that is a hash of (route, name, content,
// index), and what is put at the object's own name, LAST, is a list of them (so what is there is there whole, as in net.mjs putObject). Every piece is padded to the top bucket, the
// last too: a size is never the length of what it holds. The list of pieces is itself padded, to the smallest bucket that holds it.
// READING. An object that is not in this form (written before the veil, or by a device that does not use it) is returned as it is: the form is checked whole (marker, a length that
// fits, zeros after it) and it cannot be mistaken for a pharos segment, which begins "PHR1". A veil with `pad: false` writes nothing padded but still reads what one wrote, so that a
// device with the veil off reads the devices that have it on, and the folded state is the same either way: the veil changes what is on the shelf, never what is meant by it.
// What it cannot do: a device on code from before this file reads a padded object as it is, with its marker, and does not take it for a segment (it fails its checksum and is passed over).
//
// WHAT IT DOES NOT HIDE, said so it is not assumed: that something was put, and when; how many objects; that an object is large (more than one bucket, from the count of pieces);
// and, where a route refuses a size on the ladder (a relay with a smaller limit), the pieces net.mjs then cuts (PIECE_SIZES) are not on the ladder. Typed gaps: the ladder (commons-cover
// BUCKETS) and the overhead are typed, not measured against what any route accepts. A byte count the ladder costs is in veil.test.mjs, not promised here.
import { BUCKETS, bucketFor, padTo } from './commons-cover.mjs';
import { sha256 } from './vendor/pharos/core.mjs';
import { OVERHEAD } from './keys/ins-figure/envelope.mjs';

/** what sealing one object adds (the envelope's, derived there from its layout): pass it as `overhead` when the carrier below seals with envelopes */
export const SEALED_OVERHEAD = OVERHEAD;
export const HEAD = 9;   // marker 4, kind 1, length 4
const MAGIC = Uint8Array.of(0x46, 0x42, 0x56, 0x31);   // "FBV1"
const WHOLE = 0, LIST = 1;
const PIECE = 'veil/', PIECE_END = '.vp';   // a piece's name: the carrier below seals it like any name that is not a file's
const te = new TextEncoder(), td = new TextDecoder();
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const isPiece = (n) => typeof n === 'string' && n.startsWith(PIECE) && n.endsWith(PIECE_END);

/** the most an object may carry in one bucket of this size, when sealing costs `overhead` */
export const roomIn = (bucket, overhead = 0) => bucket - overhead - HEAD;

/** the bytes to put: `HEAD`, the object, zeros, so that with `overhead` more it is a whole bucket (`bucket` forced, or the smallest that holds it). null if it fits no bucket. */
function frame(kind, payload, { overhead = 0, buckets = BUCKETS, bucket = null } = {}) {
  const need = HEAD + payload.length, to = bucket ?? bucketFor(need + overhead, buckets);
  if (to === null || to - overhead < need) return null;
  const body = new Uint8Array(need);
  body.set(MAGIC); body[4] = kind; new DataView(body.buffer).setUint32(5, payload.length, false); body.set(payload, HEAD);
  return padTo(body, to - overhead);
}

/** { kind, payload } if these bytes are a framed object (the whole form, checked), else null: what was put before the veil, or by one that does not use it */
export function unframe(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < HEAD || !MAGIC.every((x, i) => bytes[i] === x)) return null;
  const kind = bytes[4]; if (kind !== WHOLE && kind !== LIST) return null;
  const len = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(5, false); if (len > bytes.length - HEAD) return null;
  for (let i = HEAD + len; i < bytes.length; i++) if (bytes[i] !== 0) return null;   // what follows the object is padding, and padding is zeros
  return { kind, payload: bytes.subarray(HEAD, HEAD + len) };
}

// the list of a large object's pieces: put by whoever holds the key, so it is read as it was meant to be and no further
function readList(payload) {
  let m; try { m = JSON.parse(td.decode(payload)); } catch (e) { return null; }
  if (!m || m.v !== 1 || !Number.isSafeInteger(m.size) || m.size < 0 || !Array.isArray(m.pieces) || !m.pieces.length || !m.pieces.every(isPiece) || new Set(m.pieces).size !== m.pieces.length) return null;
  return m;
}

/** `inner` as a carrier whose objects are all ladder-sized. `overhead` is what the carrier below adds to every object it seals (SEALED_OVERHEAD for segmentCarrier, 0 for a bare shelf);
 *  `salt` is the route's own identity, so that the pieces of one object are named differently on every route; `buckets` is the ladder; `pad: false` reads as ever and writes as it was given. */
export function veil(inner, { overhead = 0, salt = '', buckets = BUCKETS, pad = true } = {}) {
  if (!inner || typeof inner.list !== 'function' || typeof inner.get !== 'function' || typeof inner.putNew !== 'function') throw new Error('veil: wraps a carrier that lists, gets and puts');
  const top = Math.max(...buckets), chunk = roomIn(top, overhead), opts = { overhead, buckets };
  if (!(chunk > 0)) throw new Error('veil: the largest bucket cannot hold the cost of sealing');
  const pieceName = (name, whole, i) => `${PIECE}${hex(sha256(te.encode(`eodb-veil-piece/1|${salt}|${name}|${whole}|${i}`)))}${PIECE_END}`;
  async function readOne(name) {   // the object at a name, framed or not; null if it is not there
    const bytes = await inner.get(name); if (!bytes) return null;
    return { bytes, framed: unframe(bytes) };
  }
  const out = {
    inner,
    // pieces are the veil's own business: what is listed is what was put
    async list() { return (await inner.list()).filter((n) => !isPiece(n)); },
    async get(name) {
      const one = await readOne(name); if (!one) return null;
      if (!one.framed) return one.bytes;   // before the veil: as it was
      if (one.framed.kind === WHOLE) return one.framed.payload.slice();
      const m = readList(one.framed.payload); if (!m || m.size > m.pieces.length * chunk) return null;
      const parts = []; let at = 0;
      for (const p of m.pieces) {
        const piece = await readOne(p), f = piece && piece.framed;
        if (!f || f.kind !== WHOLE || at + f.payload.length > m.size) return null;   // a piece missing or damaged: not readable yet, as any other, and asked for again
        parts.push(f.payload); at += f.payload.length;
      }
      if (at !== m.size) return null;
      const whole = new Uint8Array(m.size); at = 0; for (const p of parts) { whole.set(p, at); at += p.length; }
      return whole;
    },
    async putNew(name, bytes) {
      if (!pad) return inner.putNew(name, bytes);
      const one = frame(WHOLE, bytes, opts); if (one) return inner.putNew(name, one);
      const of = hex(sha256(bytes)), pieces = [];
      for (let at = 0, i = 0; at < bytes.length; at += chunk, i++) {
        const p = pieceName(name, of, i); pieces.push(p);
        try { await inner.putNew(p, frame(WHOLE, bytes.subarray(at, at + chunk), { ...opts, bucket: top })); }
        catch (e) { if (!(e && e.status === 409)) throw e; }   // a piece's name says what is in it: one already there is the same piece, put by an earlier try
      }
      const list = frame(LIST, te.encode(JSON.stringify({ v: 1, size: bytes.length, pieces })), opts);
      if (!list) throw new Error(`veil: ${name} is in ${pieces.length} pieces, more than a list of them can hold on this ladder`);
      return inner.putNew(name, list);   // last: until it is there the object does not exist; a name that is taken is refused here, as by any carrier
    },
    ...(inner.verify === false ? { verify: false } : {}),
    version: (name) => (inner.version ? inner.version(name) : undefined),
    ...(inner.account ? { account: () => inner.account() } : {}),
  };
  if (typeof inner.del === 'function') out.del = async (name) => {
    const one = await readOne(name).catch(() => null);
    if (one && one.framed && one.framed.kind === LIST) { const m = readList(one.framed.payload); if (m) for (const p of m.pieces) await inner.del(p); }
    return inner.del(name);
  };
  return out;
}
