// the parts inflate synchronously; the browser's decompression is not. A second worker (inflate-worker.mjs) does it while this one waits on shared memory: the page must be cross-origin isolated.
function inflate(format, data) {
  const { port, flag } = globalThis.__inflate;
  Atomics.store(flag, 0, 0);
  const copy = new Uint8Array(data);
  for (let size = Math.max(1 << 20, copy.length * 16); ; ) {
    const out = new SharedArrayBuffer(size);
    Atomics.store(flag, 0, 0);
    port.postMessage({ format, data: copy, out, flag: flag.buffer });
    if (Atomics.wait(flag, 0, 0, 60000) === 'timed-out') throw new Error('inflate did not answer');
    const n = flag[1];
    if (flag[0] === 2) throw new Error(`not ${format} data`);
    if (n <= size) return Buffer.from(new Uint8Array(out, 0, n).slice().buffer);
    size = n;
  }
}
export const gunzipSync = (d) => inflate('gzip', d), inflateSync = (d) => inflate('deflate', d), inflateRawSync = (d) => inflate('deflate-raw', d), brotliDecompressSync = (d) => inflate('brotli', d);
const no = () => { throw new Error('compressing is not in this worker'); };
export const gzipSync = no, deflateSync = no, brotliCompressSync = no, constants = {};
export default { gunzipSync, inflateSync, inflateRawSync, brotliDecompressSync, gzipSync, deflateSync, brotliCompressSync, constants };
