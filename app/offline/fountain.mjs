// fountain.mjs: a sealed payload cut into frames that can be caught in any order. The first K frames are the K blocks; every later one is the XOR of a
// pseudo-random half of them, so any K-and-a-few distinct frames rebuild the whole, and a sender with no way to hear back just goes on sending.
// It is an erasure code, not protection against anyone: the CRC catches a misread frame, and only the seal (pack.mjs) says the content is genuine.
const HEAD = 16, TAIL = 4, MAGIC = 0xf8, VERSION = 2;
export const OVERHEAD = HEAD + TAIL;
export const MAX_PAYLOAD = 2 * 1024 * 1024;   // typed gap: what a screen or a speaker can carry in a sitting
const MAX_BLOCKS = 8192;

const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

/** which blocks frame `index` is the XOR of, as a bit mask of K bits */
export function maskOf(id, index, K) {
  const m = new Uint32Array(Math.ceil(K / 32));
  if (index < K) { m[index >>> 5] = (1 << (index & 31)) >>> 0; return m; }
  // mulberry32. It has to be non-linear: under xorshift every mask lay in one 32-wide space, so past 32 blocks the later frames could not make up for lost ones.
  let s = (Math.imul(id ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(index + 1, 0xc2b2ae35)) >>> 0;
  for (let w = 0; w < m.length; w++) { s = (s + 0x6d2b79f5) >>> 0; let z = Math.imul(s ^ (s >>> 15), s | 1); z ^= z + Math.imul(z ^ (z >>> 7), z | 61); m[w] = (z ^ (z >>> 14)) >>> 0; }
  if (K & 31) m[m.length - 1] &= (2 ** (K & 31)) - 1;
  if (m.every((w) => !w)) m[0] = 1;
  return m;
}
const bit = (m, i) => (m[i >>> 5] >>> (i & 31)) & 1;
const xor = (a, b) => { for (let i = 0; i < a.length; i++) a[i] ^= b[i]; };

/** frames of `payload`: frame(i) for any i >= 0. `id` marks them as one transfer (32 bits). */
export function encoder(payload, { block = 500, id } = {}) {
  if (!payload.length || payload.length > MAX_PAYLOAD) throw new Error(`this way of sending takes 1 byte to ${MAX_PAYLOAD} bytes`);
  const K = Math.ceil(payload.length / block);
  if (K > MAX_BLOCKS || block > 0xffff) throw new Error('too large for this block size');
  const tid = id ?? crc32(payload);
  const blocks = Array.from({ length: K }, (_, i) => { const b = new Uint8Array(block); b.set(payload.subarray(i * block, (i + 1) * block)); return b; });
  return {
    K, id: tid,
    frame(index) {
      const m = maskOf(tid, index, K), out = new Uint8Array(HEAD + block + TAIL), v = new DataView(out.buffer);
      out[0] = MAGIC; out[1] = VERSION; v.setUint32(2, tid); v.setUint32(6, payload.length); v.setUint16(10, block); v.setUint32(12, index);
      const data = out.subarray(HEAD, HEAD + block);
      for (let i = 0; i < K; i++) if (bit(m, i)) xor(data, blocks[i]);
      v.setUint32(HEAD + block, crc32(out.subarray(0, HEAD + block)));
      return out;
    },
  };
}

/** takes frames in any order (Gaussian elimination as they arrive). add() is false for anything that is not a good frame of this transfer. */
export function decoder() {
  let id = null, len = 0, block = 0, K = 0, rank = 0, pivots = null, done = null;
  const seen = new Set();
  return {
    get progress() { return { have: rank, need: K, frames: seen.size, block, bytes: len, id }; },
    get done() { return !!done; },
    result: () => done,
    add(f) {
      if (!f || f.length < OVERHEAD + 1 || f[0] !== MAGIC || f[1] !== VERSION) return false;
      const v = new DataView(f.buffer, f.byteOffset, f.byteLength), t = v.getUint32(2), n = v.getUint32(6), b = v.getUint16(10), index = v.getUint32(12);
      if (!b || f.length !== HEAD + b + TAIL || v.getUint32(HEAD + b) !== crc32(f.subarray(0, HEAD + b))) return false;
      if (!n || n > MAX_PAYLOAD || Math.ceil(n / b) > MAX_BLOCKS) return false;
      if (id === null) { id = t; len = n; block = b; K = Math.ceil(n / b); pivots = new Array(K).fill(null); }
      else if (t !== id || n !== len || b !== block) return false;
      if (done || seen.has(index)) return true;
      seen.add(index);
      const m = maskOf(id, index, K), data = f.slice(HEAD, HEAD + b);
      for (let i = 0; i < K; i++) {
        if (!bit(m, i)) continue;
        if (!pivots[i]) { pivots[i] = { m, data }; rank++; break; }
        xor(m, pivots[i].m); xor(data, pivots[i].data);
      }
      if (rank === K) {
        const out = new Uint8Array(K * block);
        for (let i = K - 1; i >= 0; i--) { const p = pivots[i]; for (let j = i + 1; j < K; j++) if (bit(p.m, j)) xor(p.data, pivots[j].data); out.set(p.data, i * block); }
        done = out.slice(0, len);
      }
      return true;
    },
  };
}
