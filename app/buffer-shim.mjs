// buffer-shim.mjs: the slice of Node's Buffer that mime.mjs needs, for pages with no Node (the web app, the PWA, the desktop window).
// Import it once, before mime.mjs: `import './buffer-shim.mjs'`. Where Node's Buffer exists it is left alone.
// Covered: from(string, 'utf8' | 'latin1' | 'base64' | 'hex'), from(bytes), toString of the same, length and
// iteration (it is a Uint8Array). Anything else throws, loudly, instead of half working.
const te = new TextEncoder(), td8 = new TextDecoder('utf-8'), td1 = new TextDecoder('latin1');

const b64clean = (s) => String(s).replace(/[^A-Za-z0-9+/=]/g, '');
function b64ToBytes(s) {
  const bin = atob(b64clean(s));
  const out = new ShimBuffer(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
const hexOf = (bytes) => { let s = ''; for (const x of bytes) s += x.toString(16).padStart(2, '0'); return s; };
function hexToBytes(s) {
  const t = String(s).replace(/[^0-9a-fA-F]/g, '');
  if (t.length % 2) throw new Error('not hex');
  const out = new ShimBuffer(t.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(t.slice(2 * i, 2 * i + 2), 16);
  return out;
}

class ShimBuffer extends Uint8Array {
  static from(v, enc) {
    if (typeof v === 'string') {
      const e = (enc || 'utf8').toLowerCase();
      if (e === 'utf8' || e === 'utf-8') return new ShimBuffer(te.encode(v));
      if (e === 'latin1' || e === 'binary') { const o = new ShimBuffer(v.length); for (let i = 0; i < v.length; i++) o[i] = v.charCodeAt(i) & 255; return o; }
      if (e === 'base64') return b64ToBytes(v);
      if (e === 'hex') return hexToBytes(v);
      throw new Error(`Buffer encoding not supported here: ${enc}`);
    }
    return new ShimBuffer(v);
  }
  toString(enc) {
    const e = (enc || 'utf8').toLowerCase();
    if (e === 'utf8' || e === 'utf-8') return td8.decode(this);
    if (e === 'latin1' || e === 'binary') return td1.decode(this);
    if (e === 'base64') return bytesToB64(this);
    if (e === 'hex') return hexOf(this);
    throw new Error(`Buffer encoding not supported here: ${enc}`);
  }
}

if (typeof globalThis.Buffer === 'undefined') globalThis.Buffer = ShimBuffer;
export default ShimBuffer;
