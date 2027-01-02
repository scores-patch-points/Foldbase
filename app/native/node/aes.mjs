// AES-256 in counter mode, for a part that locks bytes as it goes along and cannot wait (a page's own cipher only answers later). Checked against Node's in test/elinor-sizes.test.mjs. Encrypting and decrypting are the same work in this mode
const S = new Uint8Array(256), T = new Uint32Array(256); { let p = 1, q = 1; do { p = p ^ ((p << 1) & 255) ^ (p & 128 ? 27 : 0); q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 255; if (q & 128) q ^= 9; const x = q ^ ((q << 1) | (q >> 7)) ^ ((q << 2) | (q >> 6)) ^ ((q << 3) | (q >> 5)) ^ ((q << 4) | (q >> 4)); S[p] = (x ^ 99) & 255; } while (p !== 1); S[0] = 99; for (let i = 0; i < 256; i++) { const s = S[i], d = ((s << 1) ^ (s & 128 ? 27 : 0)) & 255; T[i] = ((d << 24) | (s << 16) | (s << 8) | (d ^ s)) >>> 0; } }
const ror = (x, n) => (x >>> n) | (x << (32 - n)), sub = (w) => (S[w >>> 24] << 24) | (S[(w >>> 16) & 255] << 16) | (S[(w >>> 8) & 255] << 8) | S[w & 255];
export function counter(key, iv) {
  if (key.length !== 32 || iv.length !== 16) throw new Error('aes-256-ctr: a key of 32 bytes and a start of 16');
  const W = new Uint32Array(60), k = new DataView(key.buffer, key.byteOffset, 32), C = new Uint32Array(4), v = new DataView(iv.buffer, iv.byteOffset, 16), out = new Uint8Array(16); for (let i = 0; i < 8; i++) W[i] = k.getUint32(i * 4); for (let i = 0; i < 4; i++) C[i] = v.getUint32(i * 4);
  for (let i = 8, r = 1; i < 60; i++) { let t = W[i - 1]; if (i % 8 === 0) { t = sub((t << 8) | (t >>> 24)) ^ (r << 24); r = (r << 1) ^ (r & 128 ? 283 : 0); } else if (i % 8 === 4) t = sub(t); W[i] = W[i - 8] ^ t; }
  let at = 16; const block = () => {
    let a = C[0] ^ W[0], b = C[1] ^ W[1], c = C[2] ^ W[2], d = C[3] ^ W[3]; const R = (w, x, y, z, q) => T[w >>> 24] ^ ror(T[(x >>> 16) & 255], 8) ^ ror(T[(y >>> 8) & 255], 16) ^ ror(T[z & 255], 24) ^ q, L = (w, x, y, z, q) => ((S[w >>> 24] << 24) | (S[(x >>> 16) & 255] << 16) | (S[(y >>> 8) & 255] << 8) | S[z & 255]) ^ q;
    for (let i = 4; i < 56; i += 4) [a, b, c, d] = [R(a, b, c, d, W[i]), R(b, c, d, a, W[i + 1]), R(c, d, a, b, W[i + 2]), R(d, a, b, c, W[i + 3])];
    [L(a, b, c, d, W[56]), L(b, c, d, a, W[57]), L(c, d, a, b, W[58]), L(d, a, b, c, W[59])].forEach((x, i) => { out[i * 4] = x >>> 24; out[i * 4 + 1] = x >>> 16; out[i * 4 + 2] = x >>> 8; out[i * 4 + 3] = x; });
    for (let i = 3; i >= 0; i--) { C[i] = C[i] + 1; if (C[i] !== 0) break; } /* one more, carried over */ at = 0;
  };
  return (b) => { const o = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) { if (at === 16) block(); o[i] = b[i] ^ out[at++]; } return o; };
}
