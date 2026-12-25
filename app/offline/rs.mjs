// rs.mjs: Reed-Solomon over GF(256) (the field QR codes use), for the sound route: `parity` extra bytes let up to parity/2 wrongly heard bytes be put right.
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const div = (a, b) => (a ? EXP[(LOG[a] + 255 - LOG[b]) % 255] : 0);
// polynomials below are lowest degree first
const evalAt = (p, x) => { let y = 0; for (let i = p.length - 1; i >= 0; i--) y = mul(y, x) ^ p[i]; return y; };

export function rsEncode(data, parity) {
  if (data.length + parity > 255) throw new Error('a codeword is at most 255 bytes');
  let g = [1];   // highest degree first here
  for (let i = 0; i < parity; i++) { const n = [...g, 0]; for (let j = 0; j < g.length; j++) n[j + 1] ^= mul(g[j], EXP[i]); g = n; }
  const rem = new Uint8Array(parity);
  for (const d of data) { const f = d ^ rem[0]; rem.copyWithin(0, 1); rem[parity - 1] = 0; if (f) for (let j = 0; j < parity; j++) rem[j] ^= mul(g[j + 1], f); }
  const out = new Uint8Array(data.length + parity); out.set(data); out.set(rem, data.length); return out;
}

/** the data bytes, put right, or null when there is too much wrong to say */
export function rsDecode(code, parity) {
  const n = code.length, c = Uint8Array.from(code);
  const syndromes = () => Array.from({ length: parity }, (_, i) => { let y = 0; for (let j = 0; j < n; j++) y = mul(y, EXP[i]) ^ c[j]; return y; });
  const S = syndromes();
  if (S.every((s) => !s)) return c.slice(0, n - parity);
  // Berlekamp-Massey
  let L = 0, m = 1, b = 1, C = [1], B = [1];
  for (let k = 0; k < parity; k++) {
    let d = S[k]; for (let i = 1; i <= L; i++) d ^= mul(C[i] || 0, S[k - i]);
    if (!d) { m++; continue; }
    const T = C.slice(), f = div(d, b);
    while (C.length < B.length + m) C.push(0);
    for (let i = 0; i < B.length; i++) C[i + m] ^= mul(f, B[i]);
    if (2 * L <= k) { L = k + 1 - L; B = T; b = d; m = 1; } else m++;
  }
  if (2 * L > parity) return null;
  const omega = new Array(parity).fill(0);
  for (let i = 0; i < parity; i++) for (let j = 0; j <= i && j < C.length; j++) omega[i] ^= mul(C[j], S[i - j]);
  let found = 0;
  for (let pos = 0; pos < n; pos++) {
    const power = n - 1 - pos, xi = EXP[(255 - power) % 255];
    if (evalAt(C, xi)) continue;
    let deriv = 0; for (let i = 1; i < C.length; i += 2) deriv ^= mul(C[i], EXP[(LOG[xi] * (i - 1)) % 255]);
    if (!deriv) return null;
    c[pos] ^= mul(EXP[power % 255], div(evalAt(omega, xi), deriv));
    found++;
  }
  if (found !== L || syndromes().some((s) => s)) return null;
  return c.slice(0, n - parity);
}
