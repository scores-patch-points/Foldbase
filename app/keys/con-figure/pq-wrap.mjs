// pq-wrap.mjs: how one device's space key is sealed to another device. One place, two suites, one shape.
//
// WHAT A "BOX KEY" IS NOW. A device publishes a wrap key in a box-key entry (engine.mjs ensureBox), and the founder seals the space key to it on
// every key change (rekey) and on every one-time introduction (sealFor). That key agreement is the ONLY place a long-term secret is established:
// every object afterwards is AES-GCM under a key that was wrapped here. So it is the only place a quantum adversary can reach the whole archive
// from, and the only place this file changes.
//
//   legacy (v1)  a 65-byte uncompressed P-256 point, 130 hex characters. Ephemeral ECDH straight into AES-GCM. Kept for READING: anything already
//                wrapped this way still opens. The engine wraps this way ONLY to a device that published a P-256 box key before the hybrid was wired in
//                (engine.mjs): a device made since publishes a hybrid key, and every wrap to it is hybrid. (Until 2026-12-14 this file was built and tested and
//                the engine did not call it: every wrap was P-256 whatever this header said. QUANTUM.md.)
//   hybrid (xw1)  a 1216-byte X-Wing public key (X25519 + ML-KEM-768), written as "xw1." and hex. The wrap is "XW1" | kem ciphertext (1120) |
//                iv (12) | AES-GCM(space key, 48). The 32-byte X-Wing secret is the whole private key.
//
// WHY X-WING, AND NOT A COMBINER OF OUR OWN. X-Wing (draft-connolly-cfrg-xwing-kem) is a named construction with a security proof: it hashes
// ss_mlkem || ss_x25519 || ct_x25519 || pk_x25519 || label through SHA3-256, so it is a KEM if EITHER component is. Concatenating two shared
// secrets and calling it hybrid is not the same thing, and a combiner chosen here would be one more unreviewed construction in a codebase that
// already says its own constructions have no outside review. The implementation used is noble-post-quantum's own preset, vendored.
//
// WHAT THIS DOES NOT DO. It does not make an old wrap quantum-safe: a wrap recorded before this change can still be opened by a future quantum
// adversary, and rewrapping does not take that back (only never having published the bytes would). It does not protect signatures (Ed25519 and
// the entry chain are a separate, later move). It does not stop a leaked bearer link: that carries the space key in the clear by design.
//
// THE AAD IS THE POINT OF THE SECOND HALF. A wrap is { eph, iv, ct } in both uses, so without binding, a rekey wrap (which carries the space key)
// could be fed to openSealed (which returns whatever it opens) and the space key would be handed out as if it were a sealed message. Each wrap
// is therefore bound to what it is for: "eodb-seal/1|log|box" or "eodb-rekey/1|log|from". A wrap made for one context does not open in another.
import { ml_kem768_x25519 as XWING } from '../../vendor/pharos/vendor/noble-pq/hybrid.js';

export const SUITE = 'xw1';
export const HYBRID_PREFIX = 'xw1.';
export const KEM = { publicKey: 1216, cipherText: 1120, secret: 32 };
const LEGACY_POINT = 130;   // hex digits of an uncompressed P-256 point, as the old box-key entries hold it
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
const te = new TextEncoder();
const S = () => globalThis.crypto.subtle;
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16));
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

const isHex = (s, n) => typeof s === 'string' && s.length === n && /^[0-9a-f]+$/.test(s);   // regex-ok: hex key format
/** a wrapped payload of any length: the 16-byte GCM tag and whatever it protects (the engine seals a 32-byte space key, but also a link or a mail key through sealFor) */
const isHexAtLeast = (s, bytes) => typeof s === 'string' && s.length % 2 === 0 && s.length >= bytes * 2 && /^[0-9a-f]+$/.test(s);   // regex-ok: hex key format
/** a legacy box key: a P-256 point, as every existing box-key entry carries it */
export const isLegacyKey = (s) => isHex(s, LEGACY_POINT);
/** a hybrid box key: "xw1." and 1216 bytes of X-Wing public key */
export const isHybridKey = (s) => typeof s === 'string' && s.startsWith(HYBRID_PREFIX) && isHex(s.slice(HYBRID_PREFIX.length), KEM.publicKey * 2);
/** anything that can be sealed to: the old shape or the new one */
export const isWrapKey = (s) => isLegacyKey(s) || isHybridKey(s);
/** a wrap record made by this suite, told apart by the field the old records do not have */
export const isHybridWrap = (w) => !!w && w.s === SUITE;

/** a new device wrap key. secret is the whole private key (32 bytes: X-Wing expands it); store it beside the device seed. */
export function newBox() { const k = XWING.keygen(); return { pub: HYBRID_PREFIX + hex(k.publicKey), secret: k.secretKey }; }

/** the public key (as published) of a stored device secret: a device keeps the 32-byte secret and nothing else */
export function boxPublic(secret) { return HYBRID_PREFIX + hex(XWING.getPublicKey(secret)); }

/** the private half a device keeps, from what was stored: the new shape afresh, or the old P-256 key imported once */
export async function importBoxPrivate(stored) {
  if (stored instanceof Uint8Array && stored.length === KEM.secret) return stored;
  return S().importKey('pkcs8', stored, ECDH, false, ['deriveKey']);
}
/** the fields a rekey entry signs for one wrap. The suite is added only when it is there, so every entry signed before this change keeps the
 *  exact bytes it was signed over, and a new one cannot be relabelled into an old shape without the signature failing. */
export const rekeyFields = (w) => (isHybridWrap(w) ? [w.eph, w.iv, w.ct, w.s] : [w.eph, w.iv, w.ct]);

/** a legacy box key and its private half, for tests and for reading old wraps. Nothing writes this shape any more. */
export async function newLegacyBox() {
  const k = await S().generateKey(ECDH, true, ['deriveKey']);
  return { pub: hex(new Uint8Array(await S().exportKey('raw', k.publicKey))), privateKey: k.privateKey, pkcs8: new Uint8Array(await S().exportKey('pkcs8', k.privateKey)) };
}

/** the AES key a wrap uses: X-Wing's shared secret, bound by HKDF to what the wrap is for */
async function derived(shared, aad) {
  const base = await S().importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  // the context is hashed, not used raw: a box key is 2.4 KB, and WebCrypto caps HKDF info at 1024 bytes. A digest is fixed-size and says no more.
  const info = new Uint8Array(await S().digest('SHA-256', te.encode('eodb-kem-info/1|' + (aad || ''))));
  return S().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('eodb-kem-wrap/1'), info }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const aadBytes = (aad) => te.encode('eodb-kem-aad/1|' + (aad || ''));

/** seal keyHex (the space key, 32 bytes of hex) to a box key. Returns { s, eph, iv, ct }; eph is the KEM ciphertext, hex. */
export async function wrapKey(box, keyHex, { aad = '' } = {}) {
  if (!isHybridKey(box)) throw new Error('pq-wrap: not a hybrid box key');
  const { cipherText, sharedSecret } = XWING.encapsulate(unhex(box.slice(HYBRID_PREFIX.length)));
  const aes = await derived(sharedSecret, aad), iv = random(12);
  const ct = new Uint8Array(await S().encrypt({ name: 'AES-GCM', iv, additionalData: aadBytes(aad) }, aes, unhex(keyHex)));
  return { s: SUITE, eph: hex(cipherText), iv: hex(iv), ct: hex(ct) };
}

/** open a wrap made by wrapKey. privateKey is newBox().secret (a Uint8Array) or an old P-256 CryptoKey. null if it does not open. */
export async function unwrapKey(privateKey, w, { aad = '' } = {}) {
  if (!w || typeof w !== 'object') return null;
  try {
    if (isHybridWrap(w)) {
      if (!(privateKey instanceof Uint8Array) || privateKey.length !== KEM.secret) return null;
      if (!isHex(w.eph, KEM.cipherText * 2) || !isHex(w.iv, 24) || !isHexAtLeast(w.ct, 16)) return null;
      const shared = XWING.decapsulate(unhex(w.eph), privateKey);
      const aes = await derived(shared, aad);
      return hex(new Uint8Array(await S().decrypt({ name: 'AES-GCM', iv: unhex(w.iv), additionalData: aadBytes(aad) }, aes, unhex(w.ct))));
    }
    if (!privateKey || privateKey instanceof Uint8Array) return null;   // an old wrap needs the old key
    if (!isHex(w.eph, LEGACY_POINT) || !isHex(w.iv, 24) || !isHexAtLeast(w.ct, 16)) return null;
    const theirs = await S().importKey('raw', unhex(w.eph), ECDH, false, []);
    const aes = await S().deriveKey({ name: 'ECDH', public: theirs }, privateKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    return hex(new Uint8Array(await S().decrypt({ name: 'AES-GCM', iv: unhex(w.iv) }, aes, unhex(w.ct))));
  } catch (e) { return null; }
}

/** the old shape: for a device that published a P-256 box key before the hybrid was wired in (the engine's `wrapKey` picks by the key it is given), and for a test that a wrap recorded before still opens */
export async function legacyWrapKey(box, keyHex) {
  const theirs = await S().importKey('raw', unhex(box), ECDH, false, []);
  const mine = await S().generateKey(ECDH, true, ['deriveKey']);
  const aes = await S().deriveKey({ name: 'ECDH', public: theirs }, mine.privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const iv = random(12);
  return { eph: hex(new Uint8Array(await S().exportKey('raw', mine.publicKey))), iv: hex(iv), ct: hex(new Uint8Array(await S().encrypt({ name: 'AES-GCM', iv }, aes, unhex(keyHex)))) };
}
