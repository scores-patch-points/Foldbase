// passkey.mjs: open a password-protected space with a passkey (fingerprint, face, screen lock or security key) instead of typing the password.
// A passkey that supports the WebAuthn "prf" extension gives back the same 32 secret bytes each time, only after the person proves it is them. The
// space's password is kept on this device LOCKED under a key made from those bytes: without the passkey the record opens nothing. A passkey without
// prf that can carry a blob keeps the same kind of secret in the authenticator; any other passkey keeps it on this device and is still asked (and
// checked by the device) before it opens. The password still works, and nothing here changes how the space itself is encrypted. A passkey belongs to
// the web address it was made on.
import { here, viaDoor } from '../../passkey-door.mjs';
const te = new TextEncoder(), td = new TextDecoder();
const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const fail = (code, message) => Object.assign(new Error(message), { code });
const NO_PRF = 'The app that keeps this passkey cannot lock Foldbase with it. Keep using your password.';
const at = (space) => `eodb-passkey:${space}`;
const devAt = (space, id) => `eodb-passkey-device:${space}:${id}`;
const modeOf = (k) => (k && k.mode) || 'prf';

const defaults = (o) => ({ storage: globalThis.localStorage, ...here(), ...o });
export const supported = () => viaDoor() || !!(globalThis.PublicKeyCredential && globalThis.navigator?.credentials && globalThis.isSecureContext);

/** what is kept for a space: { v, rpId, salt, keys: [{ id, label, made, iv, ct }] }, or null */
export function record(space, storage = globalThis.localStorage) {
  try { const r = JSON.parse(storage.getItem(at(space)) || 'null'); return r && r.v === 1 && Array.isArray(r.keys) && r.keys.length ? r : null; } catch { return null; }
}
export function remove(space, id, storage = globalThis.localStorage) {
  const r = record(space, storage);
  if (!r) return;
  const drop = id ? r.keys.filter((k) => k.id === id) : r.keys;
  for (const k of drop) { try { storage.removeItem(devAt(space, k.id)); } catch { /* nothing kept there */ } }
  r.keys = id ? r.keys.filter((k) => k.id !== id) : [];
  delete r.proven;   // which passkey proved it is not kept: the next one to open it proves it again
  if (r.keys.length) storage.setItem(at(space), JSON.stringify(r)); else storage.removeItem(at(space));
}

async function lockingKey(prf, salt, use) {
  const material = await crypto.subtle.importKey('raw', prf, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode('foldbase-passkey/1') }, material, { name: 'AES-GCM', length: 256 }, false, [use]);
}
const bound = (space, id) => te.encode(`${space}\u0000${id}`);

async function ask(credentials, rpId, ids, salt, { blob = false } = {}) {
  const extensions = { prf: { eval: { first: salt } } };
  if (blob) extensions.largeBlob = { read: true };
  const got = await credentials.get({ publicKey: { challenge: random(32), rpId, allowCredentials: ids.map((id) => ({ type: 'public-key', id: unb64(id) })), userVerification: 'required', extensions } });
  const prf = got?.getClientExtensionResults?.()?.prf?.results?.first;
  const gotBlob = got?.getClientExtensionResults?.()?.largeBlob?.blob;
  return { id: b64(got.rawId), prf: prf ? new Uint8Array(prf) : null, blob: gotBlob ? new Uint8Array(gotBlob) : null };
}
async function writeBlob(credentials, rpId, id, secret) {
  const got = await credentials.get({ publicKey: { challenge: random(32), rpId, allowCredentials: [{ type: 'public-key', id: unb64(id) }], userVerification: 'required', extensions: { largeBlob: { write: secret } } } });
  return got?.getClientExtensionResults?.()?.largeBlob?.written === true;
}
const deviceKey = (storage, space, id) => { try { const v = storage.getItem(devAt(space, id)); return v ? unb64(v) : null; } catch { return null; } };

/** make a passkey for this space and lock the password under it. The caller has already checked that the password is the right one. `only`: the space has no password the
 *  person chose, its key is the recovery key they were handed, so the screens ask for that and not for a password. */
export async function add({ space, password, label = 'Passkey', only = false, ...options }) {
  const { storage, credentials, rpId } = defaults(options);
  const had = record(space, storage), salt = had ? unb64(had.salt) : random(32);
  const made = await credentials.create({ publicKey: {
    challenge: random(32), rp: { id: rpId, name: 'Foldbase' }, user: { id: random(16), name: `Foldbase: ${space}`, displayName: `Foldbase: ${space}` },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
    excludeCredentials: (had?.keys || []).map((k) => ({ type: 'public-key', id: unb64(k.id) })),
    extensions: { prf: { eval: { first: salt } }, largeBlob: { support: 'preferred' } },
  } });
  if (!made) throw fail('NO_PRF', NO_PRF);
  const id = b64(made.rawId), ext = made.getClientExtensionResults?.() || {}, prfAtMake = ext.prf;
  let mode = '', key = null;
  if (prfAtMake?.results?.first) { mode = 'prf'; key = new Uint8Array(prfAtMake.results.first); }
  else if (prfAtMake?.enabled !== false) {
    // some passkeys give the key only on a later sign-in: then the person is asked once more
    const got = await ask(credentials, rpId, [id], salt);
    if (got.prf) { mode = 'prf'; key = got.prf; }
    else if (got.blob && got.blob.length === 32) { mode = 'blob'; key = got.blob; }
  }
  if (!key && ext.largeBlob?.supported === true) {
    const secret = random(32);
    let wrote = false;
    try { wrote = await writeBlob(credentials, rpId, id, secret); } catch (e) { if (e && e.name === 'NotAllowedError') throw e; }
    if (wrote) { mode = 'blob'; key = secret; }
  }
  if (!key) {
    if (only) throw fail('NO_PRF', NO_PRF);   // a space sealed only under a passkey must not keep its key on this device
    mode = 'device'; key = random(32);
    storage.setItem(devAt(space, id), b64(key));
  }
  const iv = random(12), ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bound(space, id) }, await lockingKey(key, salt, 'encrypt'), te.encode(password));
  const now = record(space, storage);
  storage.setItem(at(space), JSON.stringify({ v: 1, rpId, salt: b64(salt), ...(only || now?.only ? { only: true } : {}), ...(now?.proven ? { proven: true } : {}), keys: [...(now?.keys || []), { id, ...(mode !== 'prf' ? { mode } : {}), label: String(label).slice(0, 60), made: new Date().toISOString(), iv: b64(iv), ct: b64(ct) }] }));
  return id;
}

/** ask for the passkey and give back the space's password */
export async function open({ space, ...options }) {
  const { storage, credentials } = defaults(options);
  const r = record(space, storage);
  if (!r) throw fail('NO_PASSKEY', 'No passkey is set up for this space on this device.');
  const salt = unb64(r.salt), { id, prf, blob } = await ask(credentials, r.rpId, r.keys.map((k) => k.id), salt, { blob: r.keys.some((k) => modeOf(k) === 'blob') });
  const k = r.keys.find((x) => x.id === id);
  if (!k) throw fail('NO_PASSKEY', 'That passkey does not belong to this space.');
  const mode = modeOf(k);
  const key = mode === 'prf' ? prf : mode === 'blob' ? (blob && blob.length === 32 ? blob : null) : deviceKey(storage, space, id);
  if (!key) throw fail('NO_PRF', mode === 'device' ? 'This passkey only unlocks this Foldbase on the device it was set up on. Use your password.' : NO_PRF);
  let password;
  try { password = td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(k.iv), additionalData: bound(space, id) }, await lockingKey(key, salt, 'decrypt'), unb64(k.ct))); }
  catch { throw fail('WRONG_PASSKEY', 'That passkey could not open this space. Use your password.'); }
  const now = record(space, storage); if (now && !now.proven && mode !== 'device') storage.setItem(at(space), JSON.stringify({ ...now, proven: true }));
  return password;
}

/** has a passkey opened this space here? From then on the device keeps no copy of the password (stay.mjs): a copy would open the space without the passkey. */
export const locks = (space, storage = globalThis.localStorage) => !!record(space, storage)?.proven;

/** ask for the passkey just made and check that it gives the password back, BEFORE anything is sealed under it or a kept copy is thrown away. A passkey that cannot is removed. */
export async function prove({ space, password, id, ...options }) {
  const { storage } = defaults(options);
  try { if (await open({ space, ...options }) !== password) throw fail('WRONG_PASSKEY', 'That passkey did not give the key back.'); }
  catch (e) { if (id) remove(space, id, storage); throw e; }
}

// ---- a passkey for an account's list of spaces -------------------------------------------------------------------------------------------------------------------------
// The record above lives on one device. For an ACCOUNT (the one that keeps a person's spaces on their devices) it is also put in the account itself, so that on a new device the
// passkey (which a phone or a password manager syncs) can open the list without the passphrase. What is kept is only what a passkey can open: the passphrase, locked
// under a key that only the authenticator can make. Whoever holds the account holds that, and can do nothing with it.
const KEPT = 'passkey-';
/** the record, to be kept in an account: a device-only key opens nothing on another device, so it is left out */
export const exportRecord = (space, storage = globalThis.localStorage) => {
  const r = record(space, storage); if (!r) return null;
  const keys = r.keys.filter((k) => modeOf(k) !== 'device');
  return keys.length ? { ...r, keys } : null;
};
/** take in a record that came from an account: its keys are added to what this device has. A record made with another salt cannot be joined to this one, so it is left out (returns how many keys were added). */
export function importRecord(space, incoming, storage = globalThis.localStorage) {
  if (!incoming || incoming.v !== 1 || !Array.isArray(incoming.keys) || typeof incoming.salt !== 'string' || typeof incoming.rpId !== 'string') return 0;
  const have = record(space, storage);
  if (have && (have.salt !== incoming.salt || have.rpId !== incoming.rpId)) return 0;
  const keys = [...(have?.keys || [])]; let added = 0;
  for (const k of incoming.keys) if (k && typeof k.id === 'string' && typeof k.iv === 'string' && typeof k.ct === 'string' && modeOf(k) !== 'device' && !keys.some((x) => x.id === k.id)) { keys.push({ id: k.id, ...(modeOf(k) !== 'prf' ? { mode: modeOf(k) } : {}), label: String(k.label || 'Passkey').slice(0, 60), made: String(k.made || ''), iv: k.iv, ct: k.ct }); added++; }
  if (added) storage.setItem(at(space), JSON.stringify({ v: 1, rpId: incoming.rpId, salt: incoming.salt, ...(have?.only || incoming.only ? { only: true } : {}), ...(have?.proven ? { proven: true } : {}), keys }));
  return added;
}
/** put this device's record on the account (a carrier: list / get / putNew), as one more object */
export async function saveToAccount(carrier, space, storage = globalThis.localStorage) {
  const r = exportRecord(space, storage); if (!r) throw fail('NO_PASSKEY', 'No passkey that works on another device is set up here yet.');
  const name = `${KEPT}${[...random(8)].map((x) => x.toString(16).padStart(2, '0')).join('')}.fbp`;
  await carrier.putNew(name, te.encode(JSON.stringify(r))); return name;
}
/** read every passkey record the account holds into this device; returns how many passkeys were new here */
export async function loadFromAccount(carrier, space, storage = globalThis.localStorage) {
  let added = 0;
  for (const n of (await carrier.list()).filter((x) => x.startsWith(KEPT) && x.endsWith('.fbp'))) {
    try { const b = await carrier.get(n); if (b) added += importRecord(space, JSON.parse(td.decode(b)), storage); } catch (e) { /* a damaged one is left out */ }
  }
  return added;
}
