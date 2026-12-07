// passkey.mjs: open a password-protected space with a passkey (fingerprint, face, screen lock or security key) instead of typing the password.
// A passkey that supports the WebAuthn "prf" extension gives back the same 32 secret bytes each time, only after the person proves it is them. The
// space's password is kept on this device LOCKED under a key made from those bytes: without the passkey the record opens nothing. The password still
// works, and nothing here changes how the space itself is encrypted. A passkey belongs to the web address it was made on.
const te = new TextEncoder(), td = new TextDecoder();
const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const fail = (code, message) => Object.assign(new Error(message), { code });
const NO_PRF = 'This passkey or browser cannot make an encryption key, so it cannot open your space. Keep using your password.';
const at = (space) => `eodb-passkey:${space}`;

const defaults = (o) => ({ storage: globalThis.localStorage, credentials: globalThis.navigator?.credentials, rpId: globalThis.location?.hostname, ...o });
export const supported = () => !!(globalThis.PublicKeyCredential && globalThis.navigator?.credentials && globalThis.isSecureContext);

/** what is kept for a space: { v, rpId, salt, keys: [{ id, label, made, iv, ct }] }, or null */
export function record(space, storage = globalThis.localStorage) {
  try { const r = JSON.parse(storage.getItem(at(space)) || 'null'); return r && r.v === 1 && Array.isArray(r.keys) && r.keys.length ? r : null; } catch { return null; }
}
export function remove(space, id, storage = globalThis.localStorage) {
  const r = record(space, storage);
  if (!r) return;
  r.keys = id ? r.keys.filter((k) => k.id !== id) : [];
  if (r.keys.length) storage.setItem(at(space), JSON.stringify(r)); else storage.removeItem(at(space));
}

async function lockingKey(prf, salt, use) {
  const material = await crypto.subtle.importKey('raw', prf, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode('foldbase-passkey/1') }, material, { name: 'AES-GCM', length: 256 }, false, [use]);
}
const bound = (space, id) => te.encode(`${space}\u0000${id}`);

async function ask(credentials, rpId, ids, salt) {
  const got = await credentials.get({ publicKey: { challenge: random(32), rpId, allowCredentials: ids.map((id) => ({ type: 'public-key', id: unb64(id) })), userVerification: 'required', extensions: { prf: { eval: { first: salt } } } } });
  const prf = got?.getClientExtensionResults?.()?.prf?.results?.first;
  if (!prf) throw fail('NO_PRF', NO_PRF);
  return { id: b64(got.rawId), prf: new Uint8Array(prf) };
}

/** make a passkey for this space and lock the password under it. The caller has already checked that the password is the right one. */
export async function add({ space, password, label = 'Passkey', ...options }) {
  const { storage, credentials, rpId } = defaults(options);
  const had = record(space, storage), salt = had ? unb64(had.salt) : random(32);
  const made = await credentials.create({ publicKey: {
    challenge: random(32), rp: { id: rpId, name: 'Foldbase' }, user: { id: random(16), name: `Foldbase: ${space}`, displayName: `Foldbase: ${space}` },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
    excludeCredentials: (had?.keys || []).map((k) => ({ type: 'public-key', id: unb64(k.id) })),
    extensions: { prf: { eval: { first: salt } } },
  } });
  const prfAtMake = made?.getClientExtensionResults?.()?.prf;
  if (!made || prfAtMake?.enabled === false) throw fail('NO_PRF', NO_PRF);
  const id = b64(made.rawId);
  // some passkeys give the key only on a later sign-in: then the person is asked once more
  const prf = prfAtMake?.results?.first ? new Uint8Array(prfAtMake.results.first) : (await ask(credentials, rpId, [id], salt)).prf;
  const iv = random(12), ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bound(space, id) }, await lockingKey(prf, salt, 'encrypt'), te.encode(password));
  const now = record(space, storage);
  storage.setItem(at(space), JSON.stringify({ v: 1, rpId, salt: b64(salt), keys: [...(now?.keys || []), { id, label: String(label).slice(0, 60), made: new Date().toISOString(), iv: b64(iv), ct: b64(ct) }] }));
  return id;
}

/** ask for the passkey and give back the space's password */
export async function open({ space, ...options }) {
  const { storage, credentials } = defaults(options);
  const r = record(space, storage);
  if (!r) throw fail('NO_PASSKEY', 'No passkey is set up for this space on this device.');
  const salt = unb64(r.salt), { id, prf } = await ask(credentials, r.rpId, r.keys.map((k) => k.id), salt);
  const k = r.keys.find((x) => x.id === id);
  if (!k) throw fail('NO_PASSKEY', 'That passkey does not belong to this space.');
  try { return td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(k.iv), additionalData: bound(space, id) }, await lockingKey(prf, salt, 'decrypt'), unb64(k.ct))); }
  catch { throw fail('WRONG_PASSKEY', 'That passkey could not open this space. Use your password.'); }
}
