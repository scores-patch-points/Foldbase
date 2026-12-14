// stay.mjs: a device that has unlocked a space opens it again without asking.
// The password is kept in the space's own key store (so removing the space removes it), locked under a key that cannot be exported. That keeps it
// from someone reading the files, NOT from someone who can use this browser: any of the lock switches forgets it.
const te = new TextEncoder(), td = new TextDecoder();
const bound = (space) => te.encode(`foldbase-stay/1:${space}`);

export async function keep(backend, space, password) {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  await backend.putMeta('stay', { key, iv, ct: await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bound(space) }, key, te.encode(password)) });
}
/** the password kept for this space, or null */
export async function take(backend, space) {
  try {
    const r = await backend.getMeta('stay');
    return r ? td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: r.iv, additionalData: bound(space) }, r.key, r.ct)) : null;
  } catch { return null; }
}
export const forget = (backend) => backend.putMeta('stay', null);
