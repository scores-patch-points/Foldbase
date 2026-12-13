// vault.mjs: paranoid mode. A key split into n shares so that any k open it and fewer than k learn nothing —
// information-theoretically, not "nobody has broken it yet": with k-1 shares every secret is still equally possible.
// Shamir over GF(2^8), one sharing per byte, x = node index (1..n).
//
// The tiers this makes honest: everyday spaces open exactly as today (k = 1 IS the identity: the one share is the
// key, single-device offline opens keep working, nothing changes). A VAULT space splits its key k-of-n across the
// person's own nodes; opening vault items needs k nodes present, and a thief with fewer learns nothing even with the
// whole public ciphertext in hand. Shares live on their node only (device secrets, sealed to its box key for travel),
// never in any log: public shares would hand k to anyone who collects them, which is the whole thing this avoids.
// Pure math: no storage, no network, no engine. Distribution and opening are the caller's (see the e2e test).
export class VaultError extends Error { constructor(code, message) { super(message); this.name = 'VaultError'; this.code = code; } }
const fail = (code, message) => { throw new VaultError(code, message); };

const gmul = (a, b) => { let p = 0; a &= 0xff; b &= 0xff; while (b) { if (b & 1) p ^= a; const hi = a & 0x80; a = (a << 1) & 0xff; if (hi) a ^= 0x1b; b >>= 1; } return p; };
const gpow = (a, e) => { let p = 1; a &= 0xff; while (e) { if (e & 1) p = gmul(p, a); a = gmul(a, a); e >>= 1; } return p; };
const ginv = (a) => { if (!a) fail('BAD_SHARE', 'no inverse of zero'); return gpow(a, 254); };
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

const isShare = (s) => !!s && typeof s === 'object' && Number.isInteger(s.k) && s.k >= 1 && s.k <= 255
  && Number.isInteger(s.x) && s.x >= 1 && s.x <= 255 && s.y instanceof Uint8Array && s.y.length >= 1;

/** split a secret into n shares, any k of which open it. rand fills the blinding coefficients (inject for determinism). k = 1 is the identity: each share IS the secret, and nothing about everyday opens changes. */
export function split(secret, n, k, rand = (b) => globalThis.crypto.getRandomValues(b)) {
  if (!(secret instanceof Uint8Array) || !secret.length) fail('BAD_SPLIT', 'split bytes, not nothing');
  if (!Number.isInteger(n) || n < 1 || n > 255 || !Number.isInteger(k) || k < 1 || k > n) fail('BAD_SPLIT', 'need 1 <= k <= n <= 255');
  const coeff = [secret];
  for (let d = 1; d < k; d++) coeff.push(rand(new Uint8Array(secret.length)));
  const out = [];
  for (let x = 1; x <= n; x++) {
    const y = new Uint8Array(secret.length);
    for (let i = 0; i < secret.length; i++) { let acc = 0, xp = 1; for (const c of coeff) { acc ^= gmul(c[i], xp); xp = gmul(xp, x); } y[i] = acc; }
    out.push({ v: 1, k, x, y });
  }
  return out;
}

/** Lagrange at zero over the points: the constant term is the secret. */
const lagrange = (pts, len) => {
  const s = new Uint8Array(len);
  for (let i = 0; i < pts.length; i++) {
    let num = 1, den = 1;
    for (let j = 0; j < pts.length; j++) { if (i === j) continue; num = gmul(num, pts[j].x); den = gmul(den, pts[j].x ^ pts[i].x); }
    const li = gmul(num, ginv(den));
    for (let b = 0; b < len; b++) s[b] ^= gmul(pts[i].y[b], li);
  }
  return s;
};

/** open with shares. Fewer than k: NEED_MORE (nothing is returned, nothing is learned). More than k that disagree: TAMPERED (checked, since overdetermined shares must agree). Exactly k always returns *a* secret — k points define some polynomial, so tampering at exactly k is undetectable here and fails downstream at authenticated decryption instead. */
export function combine(shares) {
  if (!Array.isArray(shares) || !shares.length) fail('NEED_SHARES', 'no shares');
  if (!shares.every(isShare)) fail('BAD_SHARE', 'a share is { k, x (1..255), y (bytes) }');
  const k = shares[0].k;
  if (!shares.every((s) => s.k === k)) fail('BAD_SHARE', 'shares of one splitting agree on k');
  const xs = new Set(shares.map((s) => s.x)); if (xs.size !== shares.length) fail('BAD_SHARE', 'one share per node');
  const len = shares[0].y.length; if (!shares.every((s) => s.y.length === len)) fail('BAD_SHARE', 'shares of one splitting are the same length');
  if (shares.length < k) fail('NEED_MORE', `need ${k}, holding ${shares.length}`);
  const s0 = lagrange(shares.slice(0, k).map((s) => ({ x: s.x, y: s.y })), len);
  for (const extra of shares.slice(k)) {
    const check = lagrange([...shares.slice(1, k).map((s) => ({ x: s.x, y: s.y })), { x: extra.x, y: extra.y }], len);
    if (!same(check, s0)) fail('TAMPERED', 'shares disagree: at least one is not of this splitting');
  }
  return s0;
}
