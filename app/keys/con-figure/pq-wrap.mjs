// pq-wrap.mjs: how one device's space key is sealed to another device. One place, ONE suite.
//
// WHAT A "BOX KEY" IS. A device publishes a wrap key in a box-key entry (engine.mjs ensureBox), and the founder seals the space key to it on
// every key change (rekey) and on every one-time introduction (sealFor). That key agreement is the ONLY place a long-term secret is established:
// every object afterwards is AES-GCM under a key that was wrapped here. So it is the only place a quantum adversary can reach the whole archive
// from, and the only place this file changes.
//
//   hybrid (xw1)  a 1216-byte X-Wing public key (X25519 + ML-KEM-768), written as "xw1." and hex. The wrap is "XW1" | kem ciphertext (1120) |
//                iv (12) | AES-GCM(space key, 48). The 32-byte X-Wing secret is the whole private key.
//   Until 2026-12-22 this file also read and wrote a P-256 suite (an ephemeral key agreement straight into AES-GCM) for a device that had published a P-256 box key before the hybrid was wired in. The Fold has not launched, so no such
//   device exists to keep: that suite is deleted, not kept for reading, and a P-256 point is no longer a device key (PQ-FOLD-2026-12-22.md, F3; test/no-classical-kex.test.mjs holds it).
//
// WHY X-WING, AND NOT A COMBINER OF OUR OWN. X-Wing (draft-connolly-cfrg-xwing-kem) is a named construction with a security proof: it hashes
// ss_mlkem || ss_x25519 || ct_x25519 || pk_x25519 || label through SHA3-256, so it is a KEM if EITHER component is. Concatenating two shared
// secrets and calling it hybrid is not the same thing, and a combiner chosen here would be one more unreviewed construction in a codebase that
// already says its own constructions have no outside review. The implementation used is noble-post-quantum's own preset, vendored.
//
// WHAT THIS DOES NOT DO. It does not protect signatures (Ed25519 and the entry chain are the "forgery" class: F2 pins history, a post-quantum cosignature is built and not wired). It does not stop a leaked
// bearer link: that carries the space key in the clear by design.
//
// THE AAD IS THE POINT OF THE SECOND HALF. A wrap is { s, eph, iv, ct } in both uses, so without binding, a rekey wrap (which carries the space key)
// could be fed to openSealed (which returns whatever it opens) and the space key would be handed out as if it were a sealed message. Each wrap
// is therefore bound to what it is for: "eodb-seal/1|log|box" or "eodb-rekey/1|log|from". A wrap made for one context does not open in another.
import { ml_kem768_x25519 as XWING } from '../../vendor/pharos/vendor/noble-pq/hybrid.js';

export const SUITE = 'xw1';
export const HYBRID_PREFIX = 'xw1.';
export const KEM = { publicKey: 1216, cipherText: 1120, secret: 32 };
const te = new TextEncoder();
const S = () => globalThis.crypto.subtle;
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16));
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

const isHex = (s, n) => typeof s === 'string' && s.length === n && /^[0-9a-f]+$/.test(s);   // regex-ok: hex key format
/** a wrapped payload of any length: the 16-byte GCM tag and whatever it protects (the engine seals a 32-byte space key, but also a link or a mail key through sealFor) */
const isHexAtLeast = (s, bytes) => typeof s === 'string' && s.length % 2 === 0 && s.length >= bytes * 2 && /^[0-9a-f]+$/.test(s);   // regex-ok: hex key format
/** a hybrid box key: "xw1." and 1216 bytes of X-Wing public key */
export const isHybridKey = (s) => typeof s === 'string' && s.startsWith(HYBRID_PREFIX) && isHex(s.slice(HYBRID_PREFIX.length), KEM.publicKey * 2);
/** anything that can be sealed to: a hybrid key, and nothing else */
export const isWrapKey = isHybridKey;
const taken = new Map();   // a box key -> whether a wrap can be made to it
/** can a wrap be made to this key? The shape does not say: a key of the right length that is no point of the scheme throws when it is used. Tried once for each key. */
export function takesWrap(box) {
  if (!isHybridKey(box)) return false;
  if (!taken.has(box)) { let ok = false; try { XWING.encapsulate(unhex(box.slice(HYBRID_PREFIX.length))); ok = true; } catch (e) { /* not a key */ } if (taken.size >= 5000) taken.clear(); taken.set(box, ok); }
  return taken.get(box);
}
/** a wrap record made by this suite: it says so */
export const isHybridWrap = (w) => !!w && w.s === SUITE;

/** a new device wrap key. secret is the whole private key (32 bytes: X-Wing expands it); store it beside the device seed. */
export function newBox() { const k = XWING.keygen(); return { pub: HYBRID_PREFIX + hex(k.publicKey), secret: k.secretKey }; }

/** the public key (as published) of a stored device secret: a device keeps the 32-byte secret and nothing else */
export function boxPublic(secret) { return HYBRID_PREFIX + hex(XWING.getPublicKey(secret)); }

/** the fields a rekey entry signs for one wrap. The suite is part of what is signed, so a wrap cannot be relabelled without the signature failing, and a wrap that does not name its suite cannot be signed over at all. */
export const rekeyFields = (w) => { if (!isHybridWrap(w)) throw new Error('pq-wrap: a wrap must name its suite (hybrid xw1); no other suite is read or written'); return [w.eph, w.iv, w.ct, w.s]; };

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

/** open a wrap made by wrapKey. privateKey is newBox().secret (a Uint8Array). null if it does not open, and null for any wrap that is not hybrid. */
export async function unwrapKey(privateKey, w, { aad = '' } = {}) {
  if (!w || typeof w !== 'object') return null;
  try {
    if (!isHybridWrap(w)) return null;
    if (!(privateKey instanceof Uint8Array) || privateKey.length !== KEM.secret) return null;
    if (!isHex(w.eph, KEM.cipherText * 2) || !isHex(w.iv, 24) || !isHexAtLeast(w.ct, 16)) return null;
    const shared = XWING.decapsulate(unhex(w.eph), privateKey);
    const aes = await derived(shared, aad);
    return hex(new Uint8Array(await S().decrypt({ name: 'AES-GCM', iv: unhex(w.iv), additionalData: aadBytes(aad) }, aes, unhex(w.ct))));
  } catch (e) { return null; }
}
