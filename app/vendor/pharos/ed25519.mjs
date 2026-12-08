// ed25519: Ed25519 (RFC 8032) and SHA-512 for browsers and any runtime without a native one. Synchronous and portable. The arithmetic is
// @noble/curves (vendored, never edited by hand, in lib/vendor: see THIRD-PARTY.md); this file only fixes which keys and signatures count.
//
// WHICH SIGNATURES COUNT. Node replicas verify with OpenSSL (identity-node.mjs) and browser replicas with this file. Both must give the
// same answer on every input, or two copies of one log count different entries. So, in both:
//   - encodings are canonical and S < L (noble's zip215: false; its default, true, is more permissive);
//   - a public key of small order is refused (strictPublicKey): one fixed signature can "sign" any message under it;
//   - the equation is the cofactorless one, SB = R + kA, as OpenSSL checks it. noble checks the cofactored one, which a key's own holder
//     can satisfy with a signature that Node refuses, so the equation is checked again here;
//   - keys and signatures written in hex are exactly their bytes (isHex).
//
// TIMING. noble keeps the sequence of point operations for a secret scalar independent of the secret, but JavaScript BigInt arithmetic is
// not constant-time. Where a hostile process can time your signing, use the platform's native implementation instead.
import { ed25519 } from './vendor/noble-curves/ed25519.js';
import { bytesToNumberLE } from './vendor/noble-curves/utils.js';
import { sha512 } from './vendor/noble-hashes/sha2.js';
import { concatBytes } from './vendor/noble-hashes/utils.js';

export { sha512 };
const { Point } = ed25519;
const isBytes = (x, n) => x instanceof Uint8Array && (n === undefined || x.length === n);

/** true if `s` is a string of exactly `bytes` bytes in hex */
export const isHex = (s, bytes) => typeof s === 'string' && s.length === bytes * 2 && /^[0-9a-f]*$/i.test(s);

/** internal, exported for tests: decode a 32-byte point (null if not canonical or not on the curve) */
export function _decode(bytes) { try { return Point.fromBytes(bytes, false); } catch (e) { return null; } }

/** true for a canonically encoded public key that is not of small order; never throws */
export function strictPublicKey(pub) {
  const A = isBytes(pub, 32) ? _decode(pub) : null;
  return !!A && !A.isSmallOrder();
}

/** the 32-byte public key for a 32-byte seed */
export const publicKey = (seed) => ed25519.getPublicKey(seed);
/** a 64-byte signature (R || S) of `msg` by the key with this 32-byte seed; deterministic */
export const sign = (seed, msg) => ed25519.sign(msg, seed);

/** true only for a signature that counts (see above); never throws */
export function verify(pub, msg, sig) {
  try {
    if (!isBytes(pub, 32) || !isBytes(msg) || !isBytes(sig, 64)) return false;
    if (!ed25519.verify(sig, msg, pub, { zip215: false })) return false;
    // cofactorless: SB - kA, encoded, must be exactly the R bytes given
    const R = sig.subarray(0, 32), k = Point.Fn.create(bytesToNumberLE(sha512(concatBytes(R, pub, msg))));
    const got = Point.BASE.multiplyUnsafe(bytesToNumberLE(sig.subarray(32))).subtract(Point.fromBytes(pub, false).multiplyUnsafe(k)).toBytes();
    return got.every((b, i) => b === R[i]);
  } catch (e) { return false; }
}
