// kdf.mjs: the one place in app/keys/ that writes out HKDF-SHA-256, HMAC-SHA-256 and byte concatenation over WebCrypto. A module that needs one imports it; it does not write its own.
// `info` is BYTES here (a caller that wants a text label encodes it, and says its own namespace). Pinned by the published vectors in test/kdf.test.mjs (RFC 5869 case 1, RFC 4231 case 1),
// so a move of another module onto this one is checked against something other than itself.
// Not built: the other modules that still carry their own copy (PRIVATE-RATCHET.md, "DRY"); each moves in its own commit with its own known-answer test.
/** concatenate byte arrays */
export const concat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
/** HKDF-SHA-256: `bits` of output (default 256) from `ikm`, `salt` and `info` (all bytes) */
export async function hkdf(ikm, salt, info, bits = 256) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, bits));
}
/** HMAC-SHA-256 of `data` under `key` (bytes) */
export async function hmac(key, data) {
  return new Uint8Array(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), data));
}
