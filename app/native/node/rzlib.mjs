import { call } from './sys.mjs';
const f = (format) => (d) => call({ op: 'inflate', format, data: new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() });
export const gunzipSync = f('gzip'), inflateSync = f('deflate'), inflateRawSync = f('deflate-raw'), brotliDecompressSync = f('brotli');
const no = () => { throw new Error('compressing is not here yet'); };
export const gzipSync = no, deflateSync = no, brotliCompressSync = no, constants = {};
export default { gunzipSync, inflateSync, inflateRawSync, brotliDecompressSync, gzipSync, deflateSync, brotliCompressSync, constants };
