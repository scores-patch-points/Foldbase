// stay.mjs: a device that has unlocked a space opens it again without asking.
// The password is kept in the space's own key store (so removing the space removes it), locked under a key that cannot be exported. That does NOT
// keep it from someone reading the files: on 2026-12-14 (exploratory, one run) the raw bytes of such a key were read from Chromium's IndexedDB
// files, so a copy of the profile gives the password. Nor from someone who can use this browser. Any of the lock switches forgets it,
// and so does a passkey once it has opened the space here (passkey.mjs `locks`): from then on no copy is kept.
const te = new TextEncoder(), td = new TextDecoder();
const bound = (space) => te.encode(`foldbase-stay/1:${space}`);

export async function keep(backend, space, password) {
  if (backend.sealed) return backend.putMeta('stay', { password });   // in the Mac's vault, which is what guards it
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  await backend.putMeta('stay', { key, iv, ct: await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bound(space) }, key, te.encode(password)) });
}
/** the password kept for this space, or null */
export async function take(backend, space) {
  try {
    const r = await backend.getMeta('stay'); if (r && backend.sealed) return r.password ?? null;
    return r ? td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: r.iv, additionalData: bound(space) }, r.key, r.ct)) : null;
  } catch { return null; }
}
export const forget = (backend) => backend.putMeta('stay', null);
