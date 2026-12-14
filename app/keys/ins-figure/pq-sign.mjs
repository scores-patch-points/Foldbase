// pq-sign.mjs: a SECOND signature on a signed batch, by a post-quantum key (ML-DSA-65, FIPS 204), so that a batch counts as signed only when BOTH the Ed25519 signature the engine already makes
// AND this one check. Pure and browser-safe (no node: import, no top-level await); the primitive is the vendored @noble/post-quantum (vendor/pharos/vendor/noble-pq/ml-dsa.js).
//
// CELL. Making the signature is INS·Figure (it makes one more signature on one batch: the same cell as `sign-entry`, vendor/pharos/identity.mjs signNew). Checking it is EVA·Figure (the same cell as `verify-entry`). Binding the key
// to a device is CON·Figure. This file holds all three, and says so in keys/map-data.mjs (ALSO).
//
// WHAT IT CLOSES, AND WHAT IT DOES NOT (typed gaps; none is tuned)
//   - Ed25519 falls to a quantum computer, but only for a forger who HAS the computer at the time of the forgery: a recording of the log gives such a forger nothing (the entries are AES-256-GCM, symmetric). So the forgery
//     class is "needs the machine at attack time", and a second signature closes it only for the entries signed after the verifier has PINNED the post-quantum key.
//   - THE BINDING IS ONLY AS STRONG AS WHAT SIGNS IT. The first time a verifier sees a device's post-quantum key, that key rides in an entry the device signed with Ed25519: whoever can forge Ed25519 could have put their own
//     key there. So the first sight is trust-on-first-use, and the guarantee is exactly: an attacker who gets the machine AFTER the verifier pinned the key cannot swap it. `pinned()` is that rule: a later binding is taken
//     only when the key already pinned has signed it (a chain); a binding that is not so signed is refused, never taken in place of the pinned one; two bindings that both chain from the same key are a FORK, which is
//     refused until the owner picks one (a person decides which device is theirs; no default).
//   - NOT WIRED. This file is the primitive and its rules, with tests (test/pq-sign.test.mjs). The engine does not yet make or ask for the second signature: that needs (1) the 32-byte seed kept with the device's other
//     secrets (store.putSecret), (2) a kind for the binding and for the cosignature in hyphae/kinds.mjs and the gate that lets them in, (3) the owner's choice of what a batch with no second signature means (accepted as
//     today, or refused), which is a policy and is not set here, and (4) whether devices on the old build tolerate an entry kind they do not know (not examined). Until then the forgery class is OPEN in QUANTUM.md.
//   - SIZE. A signature is 3309 bytes, a public key 1952. One signature per batch would be that much more per batch; the numbers are measured in test/pq-sign.test.mjs.
//   - NOT AUDITED. No one outside this repo has reviewed it. The primitive is a pinned copy of a library whose own audit is its own statement, not this file's.
import { ml_dsa65 as DSA } from '../../vendor/pharos/vendor/noble-pq/ml-dsa.js';

export const ALG = 'ml-dsa-65';
export const SEED_BYTES = 32;
export const PK_BYTES = 1952;
export const SIG_BYTES = 3309;
const te = new TextEncoder();
const CTX = te.encode('foldbase/pq-sign/1');   // the context ML-DSA binds into every signature: a signature made for another purpose does not verify here

export class PqSignError extends Error { constructor(code, message) { super(message); this.name = 'PqSignError'; this.code = code; } }
const fail = (code, message) => { throw new PqSignError(code, message); };

const HEX = '0123456789abcdef';
export const toHex = (u) => { let s = ''; for (const b of u) s += HEX[b >> 4] + HEX[b & 15]; return s; };
export const fromHex = (s) => {
  if (typeof s !== 'string' || s.length % 2) fail('SHAPE', 'not hex');
  const u = new Uint8Array(s.length / 2);
  for (let i = 0; i < u.length; i++) { const hi = HEX.indexOf(s[2 * i]), lo = HEX.indexOf(s[2 * i + 1]); if (hi < 0 || lo < 0) fail('SHAPE', 'not hex'); u[i] = hi << 4 | lo; }
  return u;
};

/** a key pair from a 32-byte seed (kept with the device's other secrets; the secret key is derived from it each time, so the seed is all that is stored) */
export function keypair(seed) {
  if (!(seed instanceof Uint8Array) || seed.length !== SEED_BYTES) fail('SEED', `the seed is ${SEED_BYTES} bytes`);
  const { publicKey, secretKey } = DSA.keygen(seed.slice());
  return { pk: publicKey, sk: secretKey };
}

/** what the second signature covers: the batch's own preimage AND the Ed25519 signature on it, so that this signature cannot be lifted onto another Ed25519 signature or another batch */
export const message = (preimage, edSigHex) => te.encode(`pharos-pqsig/1\n${edSigHex}\n${preimage}`);

/** the second signature on one signed batch: `preimage` is the text the Ed25519 signature was made over, `edSigHex` that signature. Returns hex. */
export function cosign(sk, preimage, edSigHex) {
  if (!(sk instanceof Uint8Array)) fail('KEY', 'no secret key');
  return toHex(DSA.sign(message(String(preimage), String(edSigHex)), sk, { context: CTX }));
}

/** does this post-quantum signature check, alone (the engine's Ed25519 check is separate) */
export function pqVerify(pk, preimage, edSigHex, pqSigHex) {
  try { return DSA.verify(fromHex(pqSigHex), message(String(preimage), String(edSigHex)), pk, { context: CTX }); } catch (e) { return false; }
}

/**
 * the hybrid rule: BOTH must check. `edVerify(pub, bytes, sigHex)` is the engine's own Ed25519 check (injected: this file does not carry a second one). Neither alone is enough, and neither failing is reported as
 * which one failed, so a caller cannot tell an attacker which half to forge.
 */
export function hybridVerify({ edVerify, edPub, pqPk, preimage, edSig, pqSig }) {
  let ed = false; try { ed = !!edVerify(edPub, te.encode(preimage), edSig); } catch (e) { ed = false; }
  const pq = pqVerify(pqPk, preimage, edSig, pqSig);
  return ed && pq;
}

// ---- the binding: which post-quantum key speaks for which device ---------------------------------------------------------------------------------------------------------------------------------------------

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** the body of the entry that says "this device's post-quantum key is pk". `prev` is the hex of the key it replaces (none for the first), and `pqSig` is that OLD key's signature on this body (none for the first). */
export function bindingBody({ dev, pk, prev = '', rotatedBy = '' }) {
  if (!(pk instanceof Uint8Array) || pk.length !== PK_BYTES) fail('KEY', `a public key is ${PK_BYTES} bytes`);
  if (typeof dev !== 'string' || !dev) fail('SHAPE', 'a binding names its device');
  return { v: 1, alg: ALG, dev, pk: toHex(pk), prev, rotatedBy };
}
const bindingMessage = (b) => te.encode(`pharos-pqbind/1\n${b.alg}\n${b.dev}\n${b.pk}\n${b.prev}`);

/** the old key signs the binding that replaces it: returns the body with `rotatedBy` filled in */
export function rotate(oldSk, body) {
  if (!body.prev) fail('SHAPE', 'a rotation names the key it replaces');
  return { ...body, rotatedBy: toHex(DSA.sign(bindingMessage(body), oldSk, { context: CTX })) };
}

/**
 * what a verifier takes as a device's post-quantum key, from the bindings it has seen for that device (the order is the verifier's own record of what it saw first; nothing in an entry can reorder it).
 *   - the first well-formed binding with no `prev` is pinned (trust on first use: see the header). A later "first" binding for the same device is refused, never taken in place of it;
 *   - from the pinned key, a binding is followed only if it names the key held as `prev` AND that key signed it;
 *   - a binding that is on no such chain is `refused`, with the reason, and replaces nothing;
 *   - two different keys that both chain from the same key are a FORK: `fork` lists them, `pk` stays the key before the fork, and the owner chooses (pass `choose`, the hex of the one to take).
 * Returns { pk: Uint8Array|null, hex, refused: [{ index, why }], fork: [hex...] }.
 */
export function pinned(dev, bindings, { choose = '' } = {}) {
  const refused = [], used = new Set();
  const wf = [];   // [index, binding, key bytes] of each well-formed binding for this device
  bindings.forEach((b, index) => {
    if (!b || b.v !== 1 || b.alg !== ALG || b.dev !== dev || typeof b.pk !== 'string' || b.pk.length !== PK_BYTES * 2 || typeof b.prev !== 'string') { refused.push({ index, why: 'shape' }); return; }
    try { wf.push([index, b, fromHex(b.pk)]); } catch (e) { refused.push({ index, why: 'shape' }); }
  });
  const first = wf.find(([, b]) => b.prev === '');
  if (!first) { for (const [index] of wf) refused.push({ index, why: 'names a key that was never pinned' }); return { pk: null, hex: '', refused: refused.sort((a, b) => a.index - b.index), fork: [] }; }
  used.add(first[0]);
  let cur = first[2], curHex = first[1].pk, fork = [];
  const seen = new Set([curHex]), declined = new Set();
  for (;;) {
    const next = new Map();   // key hex -> [index, bytes] of each different key that follows the one held and was signed by it
    for (const [index, b, pk] of wf) {
      if (used.has(index) || b.prev !== curHex || b.pk === curHex || seen.has(b.pk)) continue;
      let ok = false; try { ok = DSA.verify(fromHex(b.rotatedBy), bindingMessage(b), cur, { context: CTX }); } catch (e) { ok = false; }
      if (ok && !next.has(b.pk)) next.set(b.pk, [index, pk]);
    }
    if (!next.size) break;
    if (next.size > 1 && !next.has(choose)) { fork = [...next.keys()]; break; }
    const take = next.size > 1 ? choose : [...next.keys()][0];
    for (const k of next.keys()) if (k !== take) declined.add(k);
    const [index, pk] = next.get(take);
    for (const [i, b] of wf) if (b.prev === curHex && b.pk === take) used.add(i);
    used.add(index); cur = pk; curHex = take; seen.add(take);
  }
  const held = new Set([...seen]);
  for (const [index, b] of wf) {
    if (used.has(index)) continue;
    if (fork.includes(b.pk) && b.prev === curHex) continue;   // one of the two sides of the fork: not refused, waiting for the owner
    if (b.prev === '') refused.push({ index, why: 'a second first binding: the first one is pinned' });
    else if (declined.has(b.pk)) refused.push({ index, why: 'the owner chose the other side of a fork' });
    else if (held.has(b.prev)) refused.push({ index, why: b.pk === curHex || seen.has(b.pk) ? 'a key already held' : 'not signed by the key it replaces' });
    else refused.push({ index, why: 'does not follow the pinned key' });
  }
  return { pk: cur, hex: curHex, refused: refused.sort((a, b) => a.index - b.index), fork };
}
