// only what the parts use: sha-256 (sync, so not WebCrypto's), random ids, one cipher (aes.mjs)
import { counter } from './aes.mjs';
const K = new Uint32Array(64), H0 = new Uint32Array(8);
for (let n = 2, i = 0; i < 64; n++) { let p = true; for (let d = 2; d * d <= n; d++) if (n % d === 0) { p = false; break; } if (!p) continue; if (i < 8) H0[i] = (Math.sqrt(n) % 1) * 2 ** 32; K[i++] = (Math.cbrt(n) % 1) * 2 ** 32; }
function sha256(data) {
  const n = data.length, len = ((n + 72) >> 6) << 6, m = new Uint8Array(len), v = new DataView(m.buffer), H = H0.slice(), W = new Uint32Array(64);
  m.set(data); m[n] = 0x80; v.setUint32(len - 8, Math.floor(n / 2 ** 29)); v.setUint32(len - 4, (n * 8) >>> 0);
  const r = (x, k) => (x >>> k) | (x << (32 - k));
  for (let o = 0; o < len; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = v.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) W[i] = (r(W[i - 2], 17) ^ r(W[i - 2], 19) ^ (W[i - 2] >>> 10)) + W[i - 7] + (r(W[i - 15], 7) ^ r(W[i - 15], 18) ^ (W[i - 15] >>> 3)) + W[i - 16];
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) { const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0, t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0; h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0; }
    [a, b, c, d, e, f, g, h].forEach((x, i) => { H[i] += x; });
  }
  const out = Buffer.alloc(32); H.forEach((x, i) => new DataView(out.buffer, out.byteOffset).setUint32(i * 4, x)); return out;
}
export function createHash(alg) { if (alg !== 'sha256') throw new Error(`no ${alg} here`); const parts = []; const h = { update(d, e) { parts.push(typeof d === 'string' ? Buffer.from(d, e ?? 'utf8') : d); return h; }, digest(e) { const o = sha256(parts.length === 1 ? parts[0] : Buffer.concat(parts)); return e ? o.toString(e) : o; } }; return h; }
export const randomUUID = () => crypto.randomUUID(), randomBytes = (n) => crypto.getRandomValues(Buffer.alloc(n));
export const timingSafeEqual = (a, b) => { if (a.length !== b.length) throw new RangeError('not the same length'); let x = 0; for (let i = 0; i < a.length; i++) x |= a[i] ^ b[i]; return x === 0; }, randomInt = (a, b) => { const lo = b === undefined ? 0 : a, n = (b ?? a) - lo; return lo + Math.floor(crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32 * n); };
const cipher = (kind, key, iv) => { if (kind !== 'aes-256-ctr') throw new Error(`no ${kind} here`); const go = counter(typeof key === 'string' ? Buffer.from(key) : key, typeof iv === 'string' ? Buffer.from(iv) : iv); return { update: (d, e) => Buffer.from(go(typeof d === 'string' ? Buffer.from(d, e) : d)), final: () => Buffer.alloc(0), setAutoPadding() {} }; };
export const createCipheriv = cipher, createDecipheriv = cipher;
export default { createHash, randomUUID, randomBytes, timingSafeEqual, randomInt, createCipheriv, createDecipheriv };
