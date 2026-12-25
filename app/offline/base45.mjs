// base45.mjs: RFC 9285. Its letters are exactly a QR code's "alphanumeric" set, so bytes cost about 3% over raw and every QR reader, native or not, gives back the same text.
const A = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
export function encode(b) {
  let s = '';
  for (let i = 0; i < b.length; i += 2) {
    if (i + 1 < b.length) { let n = b[i] * 256 + b[i + 1]; const c = n % 45; n = (n - c) / 45; s += A[c] + A[n % 45] + A[Math.floor(n / 45)]; }
    else s += A[b[i] % 45] + A[Math.floor(b[i] / 45)];
  }
  return s;
}
export function decode(s) {
  const out = [];
  for (let i = 0; i < s.length; i += 3) {
    const v = [...s.slice(i, i + 3)].map((c) => A.indexOf(c));
    if (v.length < 2 || v.some((x) => x < 0)) return null;
    const n = v[0] + 45 * v[1] + (v.length === 3 ? 2025 * v[2] : 0);
    if (v.length === 3) { if (n > 0xffff) return null; out.push(n >> 8, n & 255); } else { if (n > 255) return null; out.push(n); }
  }
  return Uint8Array.from(out);
}
