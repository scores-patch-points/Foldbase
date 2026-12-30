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
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const digest = async (label, bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array([...te.encode(label), ...bytes])));
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const fail = (code, message) => Object.assign(new Error(message), { code });
const PRF_SALT = te.encode('foldbase-keylogin-prf/1');   // the same for everyone: what makes an answer one person's is the passkey, not this
export const NO_PRF = 'The app that keeps this passkey cannot open Foldbase with it. Use a recovery key.';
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
const prfOf = (cred) => { const r = cred?.getClientExtensionResults?.()?.prf?.results?.first; return r ? new Uint8Array(r) : null; };

/** ask for a passkey this device (or its password manager) holds for Foldbase, and give back its secret. Throws NotAllowedError if none is chosen. */
export async function passkeyGet(options = {}) {
  const { credentials, rpId } = defaults(options);
  const got = await credentials.get({ publicKey: { challenge: random(32), rpId, userVerification: 'required', extensions: { prf: { eval: { first: PRF_SALT } } } } });
  const prf = prfOf(got); if (!prf) throw fail('NO_PRF', NO_PRF);
  return prf;
}
/** make a new passkey and give back its secret. It is a discoverable one, so a new device can offer it without being told which. */
export async function passkeyCreate({ label = 'Foldbase', ...options } = {}) {
  const { credentials, rpId } = defaults(options);
  const made = await credentials.create({ publicKey: {
    challenge: random(32), rp: { id: rpId, name: 'Foldbase' }, user: { id: random(16), name: label, displayName: label },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
    extensions: { prf: { eval: { first: PRF_SALT } } } } });
  const enabled = made?.getClientExtensionResults?.()?.prf?.enabled;
  if (!made || enabled === false) throw fail('NO_PRF', NO_PRF);
  return prfOf(made) || (await passkeyGet(options));   // some passkeys give the secret only on a later sign-in: the person is asked once more
}
