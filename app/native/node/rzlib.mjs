import { call } from './sys.mjs';
const f = (format) => (d) => call({ op: 'inflate', format, data: new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() });
export const gunzipSync = f('gzip'), inflateSync = f('deflate'), inflateRawSync = f('deflate-raw'), brotliDecompressSync = f('brotli');
const p = (f) => (d) => call({ op: 'press', format: f, data: typeof d === 'string' ? new TextEncoder().encode(d) : new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() });
export const gzipSync = p('gzip'), deflateSync = p('deflate'), deflateRawSync = p('deflate-raw'), brotliCompressSync = () => { throw new Error('a browser does not press with brotli'); }, constants = {};
export default { gunzipSync, inflateSync, inflateRawSync, brotliDecompressSync, gzipSync, deflateSync, deflateRawSync, brotliCompressSync, constants };
