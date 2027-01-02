import { call } from './sys.mjs';
const f = (format) => (d) => call({ op: 'inflate', format, data: new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() });
export const gunzipSync = f('gzip'), inflateSync = f('deflate'), inflateRawSync = f('deflate-raw'), brotliDecompressSync = f('brotli');
const p = (f) => (d) => call({ op: 'press', format: f, data: typeof d === 'string' ? new TextEncoder().encode(d) : new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() });
export const gzipSync = p('gzip'), deflateSync = p('deflate'), deflateRawSync = p('deflate-raw'), brotliCompressSync = (x) => stored(typeof x === 'string' ? Buffer.from(x) : x), constants = {};
export default { gunzipSync, inflateSync, inflateRawSync, brotliDecompressSync, gzipSync, deflateSync, deflateRawSync, brotliCompressSync, constants };
/** A browser cannot press with brotli. The format lets a block stand as it is, so what is written is brotli any reader opens, as long as what it holds: blocks of up to 65,536 bytes, each with its length, and an empty last one */
export function stored(x) {
  const n = Math.ceil(x.length / 65536), out = Buffer.alloc(x.length + 3 * n + 1); let at = 0;
  for (let i = 0; i < n; i++) { const b = x.subarray(i * 65536, (i + 1) * 65536), head = ((b.length - 1) << 3 | 1 << 19) * (i ? 1 : 2); out[at++] = head & 255; out[at++] = head >> 8 & 255; out[at++] = head >> 16 & 255; out.set(b, at); at += b.length; }
  out[at] = n ? 3 : 6; return out;   // the first bit of the whole says how far back a reader may have to look: the least there is
}
