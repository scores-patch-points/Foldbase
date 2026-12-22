// private-ratchet.mjs: the private layer of PRIVATE-RATCHET.md (Foldbase root): a per-device hash ratchet that ERASES, for what only this device experienced.
//
//   S_0     = HKDF(root, salt = entropy, "…/state0")           root: this device's own secret D (a passkey PRF output or a hardware-held key); entropy: local, 16+ bytes
//   S_n+1   = HMAC(S_n, "…/step" || obs_n), then S_n is zeroed and the stored copy replaced
//   message = HKDF(S_n, "…/msg")       scope(name) = HKDF(S_n, "…/scope/" + name)       perturb = HKDF(root, "…/perturb")
//
// The perturbation key comes from the root alone, never from S_n and never from a scope key, so handing a scope to another device does not let it reproduce this device's perturbation.
// What is stored is the state SEALED under a key made from the root (AES-256-GCM): the store alone opens nothing, and a step replaces it, so the store never holds an earlier state.
//
// What this does not do (PRIVATE-RATCHET.md says the rest): zeroing a JS array and replacing a stored value is not a guarantee that the platform's storage forgot the old bytes (flash wear
// levelling, swap, backups); whoever copies the CURRENT state reads everything not yet stepped past; nothing here merges two devices; the root is only as hidden as the platform keeps it.
// Symmetric only (HKDF, HMAC-SHA-256, AES-256-GCM): a recorded copy is not opened by a quantum computer (QUANTUM.md).
const te = new TextEncoder();
const NS = 'foldbase-private-ratchet/1';
const fail = (code, message) => Object.assign(new Error(message), { code });
import { concat as cat, hkdf as kdf, hmac } from '../kdf.mjs';
const hkdf = (ikm, salt, info, bits) => kdf(ikm, salt, te.encode(`${NS}/${info}`), bits);   // this module's own namespace on the shared helper
const NO_SALT = new Uint8Array(0);

async function sealState(root, n, state) {
  const key = await crypto.subtle.importKey('raw', await hkdf(root, NO_SALT, 'store'), 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = cat(new Uint8Array([n >>> 24, n >>> 16, n >>> 8, n]), state);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(`${NS}/state`) }, key, plain));
  plain.fill(0);
  return cat(iv, ct);
}
async function openState(root, blob) {
  const key = await crypto.subtle.importKey('raw', await hkdf(root, NO_SALT, 'store'), 'AES-GCM', false, ['decrypt']);
  let plain;
  try { plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: blob.slice(0, 12), additionalData: te.encode(`${NS}/state`) }, key, blob.slice(12))); }
  catch { throw fail('WRONG_ROOT', 'The stored ratchet state does not open with this root. It belongs to another device, or the root changed; it cannot be opened any other way.'); }
  const n = ((plain[0] << 24) | (plain[1] << 16) | (plain[2] << 8) | plain[3]) >>> 0;
  return { n, state: plain.slice(4) };
}

/** one device's private ratchet. `root` and (for a first start) `entropy` are this device's own; `store` is { get, set, delete, entries }.
 *  `anchor` ({ read() -> number|null, write(n) }, optional) is a step counter kept where a copy of the store does not reach (a hardware monotonic counter, a witness): a stored state older than it is
 *  refused as ROLLED_BACK, which a store alone cannot see. The store is saved first and the anchor moved after, so a crash between the two leaves the anchor behind and the next start catches it up. */
export async function makeRatchet({ root, entropy, store, anchor = null } = {}) {
  if (!(root instanceof Uint8Array)) throw fail('NO_ROOT', 'A private ratchet needs this device\'s own root secret (what its passkey gives back, or a hardware-held key). It is never taken from another device.');
  if (root.length < 32) throw fail('SHORT_ROOT', 'The root secret must be at least 32 bytes.');
  if (!store || typeof store.get !== 'function' || typeof store.set !== 'function') throw fail('NO_STORE', 'A private ratchet needs a store to keep its sealed state in: { get, set, delete, entries }.');
  const rootCopy = root.slice();
  const kept = store.get('state');
  let n, S;
  if (kept) {
    ({ n, state: S } = await openState(rootCopy, kept));
    if (anchor) { const a = await anchor.read(); if (a != null && n < a) throw fail('ROLLED_BACK', `The stored ratchet state is at step ${n} but this device has recorded step ${a} elsewhere: the store was put back from an older copy. Its newer steps cannot be recovered; start a new ratchet or restore the newer copy.`); if (a == null || a < n) await anchor.write(n); }
  }
  else {
    if (!(entropy instanceof Uint8Array)) throw fail('NO_ENTROPY', 'A first start needs local entropy of 16 or more bytes (crypto.getRandomValues on this device). It is not defaulted, so two devices can never start from the same state by accident.');
    if (entropy.length < 16) throw fail('SHORT_ENTROPY', 'Local entropy must be at least 16 bytes.');
    n = 0; S = await hkdf(rootCopy, entropy, 'state0');
    store.set('state', await sealState(rootCopy, n, S));
    if (anchor) await anchor.write(0);
  }
  return {
    messageKey: () => hkdf(S, NO_SALT, 'msg'),
    scopeKey: (name) => hkdf(S, NO_SALT, `scope/${String(name)}`),
    perturbKey: () => hkdf(rootCopy, NO_SALT, 'perturb'),
    async step(obs = new Uint8Array(0)) {
      const next = await hmac(S, cat(te.encode(`${NS}/step`), obs));
      const sealed = await sealState(rootCopy, n + 1, next);
      store.set('state', sealed);          // the stored copy is replaced before the old one is dropped from memory
      S.fill(0); S = next; n += 1;
      if (anchor) await anchor.write(n);   // after the store and the memory: a failure here leaves the anchor behind, which the next start catches up
    },
  };
}
