// sealed.mjs: a stored file kept under a key of its own, so that deleting it for good is destroying that key.
//   The bytes are AES-256-GCM encrypted under a random 32-byte key made for this file alone; the key is kept apart from the log and from the
//   ciphertext (in the store's encrypted secret area, as "objkey:<hash>"); it is never derived from anything, so once it is destroyed nothing
//   can bring it back. The file's name is bound into the ciphertext, so a sealed file moved under another name does not open.
//   Layout: [1: version][12: nonce][ciphertext + tag]. Inside, the same [type length][type][bytes] the app has always stored.
export const VERSION = 1;
const te = new TextEncoder(), td = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;

export const newKey = () => globalThis.crypto.getRandomValues(new Uint8Array(32));
/** a key that has been destroyed reads back empty: there is nothing to open the file with */
export const destroyedKey = new Uint8Array(0);
export const isLive = (key) => !!key && key.length === 32;

export function pack(type, bytes) {
  const t = te.encode(String(type || '').slice(0, 255)), out = new Uint8Array(1 + t.length + bytes.length);
  out[0] = t.length; out.set(t, 1); out.set(bytes, 1 + t.length);
  return out;
}
export function unpack(packed) { const tl = packed[0]; return { type: td.decode(packed.subarray(1, 1 + tl)), bytes: packed.slice(1 + tl) }; }

const aes = (key, usage) => subtle().importKey('raw', key, 'AES-GCM', false, [usage]);
const aad = (name) => te.encode(`eodb-file:${name}`);

// WHAT WAS LOCKED HERE. The very bytes `seal` made, or that `open` has opened, are remembered by identity (a copy of them is not): a place that somebody else runs takes those and nothing else (bulk-places.mjs).
const locked = new WeakSet();
export const isSealed = (bytes) => locked.has(bytes);

/** encrypt packed bytes under `key` for the file called `name` */
export async function seal(packed, key, name) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aad(name) }, await aes(key, 'encrypt'), packed));
  const out = new Uint8Array(1 + 12 + ct.length); out[0] = VERSION; out.set(iv, 1); out.set(ct, 13);
  locked.add(out); return out;
}

let newer = 0;
/** how many times something sealed by a later version than this one was met: it does not open here, and it is not damaged */
export const newerSeen = () => newer;

/** the packed bytes, or null if the key is wrong or gone, the name is not the one it was sealed for, or the ciphertext was altered */
export async function open(sealed, key, name) {
  if (!isLive(key) || !sealed || sealed.length < 13 + 16) return null;
  if (sealed[0] !== VERSION) { if (sealed[0] > VERSION) newer++; return null; }
  try { const out = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: sealed.subarray(1, 13), additionalData: aad(name) }, await aes(key, 'decrypt'), sealed.subarray(13))); locked.add(sealed); return out; } catch { return null; }
}
