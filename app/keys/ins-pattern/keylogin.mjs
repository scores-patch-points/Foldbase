// keylogin.mjs: sign in with a key, and no account anywhere.
//
// A person has a SECRET: 32 bytes that only they can make again. It is either what a passkey gives back (the WebAuthn "prf" extension answers the same bytes each time, on every
// device the passkey is synced to, only after the person proves it is them), or what a long random recovery key stands for. From the secret two things are made, by different
// one-way steps: WHERE the person's list of spaces is kept on a relay (a box whose address nobody can work out without the secret), and the LOCK on each entry of that list.
// The relay holds locked entries in a box it cannot find the owner of; nothing readable, no name, no email. A new device asks for the passkey (or is given the key), works out
// the box, fetches the list, and opens the space. A person with both a passkey and a recovery key has the entry kept under each, so either opens it, and losing one is not the end.
//
// What this does not do: it cannot be reset. Lose every passkey and every recovery key and the list cannot be opened, by anyone, including the relay. That is the point.
import * as R from '../ins-figure/recovery.mjs';
import { here, viaDoor } from '../../passkey-door.mjs';
const te = new TextEncoder();
const hex = (u) => [...new Uint8Array(u)].map((b) => b.toString(16).padStart(2, '0')).join('');
const digest = async (label, bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array([...te.encode(label), ...bytes])));
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const fail = (code, message) => Object.assign(new Error(message), { code });
const PRF_SALT = te.encode('foldbase-keylogin-prf/1');   // the same for everyone: what makes an answer one person's is the passkey, not this
export const NO_PRF = 'This passkey cannot open Foldbase on this device. Use your recovery key here, then add the passkey in Settings.';
const ROUNDS = 1000;   // a secret is 256 random bits, so a slow lock adds nothing: the fewest rounds the reader accepts

/** the secret a recovery key stands for, or null if the text is not a recovery key */
export async function secretFromKey(text) { const k = R.normalizeRecoveryKey(text); return k ? digest('foldbase-keylogin/key/1|', te.encode(k)) : null; }

/** what a secret opens: the box on a relay where its list is kept (`seedHex` is made a box by the relay's own rules), and the lock on each entry */
export async function accountOf(secret) {
  if (!(secret instanceof Uint8Array) || secret.length < 16) throw new Error('That is not a secret.');
  return { seedHex: hex(await digest('foldbase-keylogin/box/1|', secret)), lock: 'KL1:' + hex(await digest('foldbase-keylogin/lock/1|', secret)) };
}
/** the same secret, to sign in a device being added (pair-typed.mjs): a name for the passkey, and what is checked in place of a password. Neither tells the secret, the box or the lock */
export async function mergeOf(secret) { return { id: hex(await digest('foldbase-keylogin/merge-name/1|', secret)).slice(0, 32), password: hex(await digest('foldbase-keylogin/merge/1|', secret)) }; }
/** put a space on the list: one more locked object in the box (a carrier: list / get / putNew) */
export const saveSpace = (carrier, entry, lock) => R.saveEntry(carrier, entry, lock, { iterations: ROUNDS });
/** every space the secret opens: { entries: [{ link, label, role, saved }], locked } */
export const openSpaces = (carrier, lock) => R.openAll(carrier, lock);

// ---- passkeys ---------------------------------------------------------------------------------------------------------------------------------------------------------------
export const isAddress = (host) => String(host).includes(':') || String(host).split('.').every((p) => p !== '' && !Number.isNaN(Number(p)));   // a passkey belongs to a name, never to an address
/** can this browser make and use a passkey here? */
export const supported = (g = globalThis) => viaDoor(g) || !!(g.PublicKeyCredential && g.navigator?.credentials && g.isSecureContext && g.location && !isAddress(g.location.hostname));
const defaults = (o) => ({ ...here(), ...o });
const memory = new Map();
const fallbackStorage = { getItem: (k) => (memory.has(k) ? memory.get(k) : null), setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) };
const storeOf = (o) => o.storage || (typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : fallbackStorage);
const localAt = (id) => `foldbase-keylogin-local:${id}`;
const unhex = (s) => Uint8Array.from(String(s).match(/../g) || [], (x) => parseInt(x, 16));
const prfOf = (cred) => { const r = cred?.getClientExtensionResults?.()?.prf?.results?.first; return r ? new Uint8Array(r) : null; };
const blobOf = (cred) => { const b = cred?.getClientExtensionResults?.()?.largeBlob?.blob; return b ? new Uint8Array(b) : null; };
const secret32 = (b) => (b && b.length === 32 ? b : null);
const fromLocal = (id, storage) => { try { const h = storage.getItem(localAt(id)); return h && /^[0-9a-f]{64}$/.test(h) ? unhex(h) : null; } catch { return null; } };
const toLocal = (id, secret, storage) => { try { storage.setItem(localAt(id), hex(secret)); } catch { /* no storage: the passkey still works for this session */ } };

/** ask for a passkey this device (or its password manager) holds for Foldbase, and give back its secret. Throws NotAllowedError if none is chosen.
 *  A passkey that can make a key (PRF) or carry one (largeBlob) opens Foldbase on a new device too. Any other passkey opens it on the device it was set up on. */
export async function passkeyGet(options = {}) {
  const { credentials, rpId } = defaults(options), storage = storeOf(options);
  const got = await credentials.get({ publicKey: { challenge: random(32), rpId, userVerification: 'required', extensions: { prf: { eval: { first: PRF_SALT } }, largeBlob: { read: true } } } });
  const prf = prfOf(got); if (prf) return prf;
  const blob = secret32(blobOf(got)); if (blob) return blob;
  const local = fromLocal(hex(got.rawId), storage); if (local) return local;
  throw fail('NO_PRF', NO_PRF);
}
/** make a new passkey and give back its secret. It is a discoverable one, so a new device can offer it without being told which. */
export async function passkeyCreate({ label = 'Foldbase', ...options } = {}) {
  const { credentials, rpId } = defaults(options), storage = storeOf(options);
  const made = await credentials.create({ publicKey: {
    challenge: random(32), rp: { id: rpId, name: 'Foldbase' }, user: { id: random(16), name: label, displayName: label },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
    extensions: { prf: { eval: { first: PRF_SALT } }, largeBlob: { support: 'preferred' } } } });
  if (!made) throw fail('NO_PRF', NO_PRF);
  const id = hex(made.rawId), ext = made.getClientExtensionResults?.() || {};
  const prf = prfOf(made); if (prf) return prf;
  if (ext.prf?.enabled !== false) {
    // some passkeys give the secret only on a later sign-in: then the person is asked once more
    let got = null;
    try { got = await credentials.get({ publicKey: { challenge: random(32), rpId, allowCredentials: [{ type: 'public-key', id: made.rawId }], userVerification: 'required', extensions: { prf: { eval: { first: PRF_SALT } }, largeBlob: { read: true } } } }); }
    catch (e) { if (e && e.name === 'NotAllowedError') throw e; }
    const later = got && (prfOf(got) || secret32(blobOf(got))); if (later) return later;
  }
  if (ext.largeBlob?.supported === true) {
    const secret = random(32);
    let wrote = null;
    try { wrote = await credentials.get({ publicKey: { challenge: random(32), rpId, allowCredentials: [{ type: 'public-key', id: made.rawId }], userVerification: 'required', extensions: { largeBlob: { write: secret } } } }); }
    catch (e) { if (e && e.name === 'NotAllowedError') throw e; }
    if (wrote?.getClientExtensionResults?.()?.largeBlob?.written === true) return secret;
  }
  // any other passkey: this device keeps the secret, and the passkey's own check opens it
  const secret = random(32); toLocal(id, secret, storage); return secret;
}
