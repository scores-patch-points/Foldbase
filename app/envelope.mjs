// envelope.mjs: how every sealed object is sealed. A fresh random content key for each object, and that key WRAPPED under the network's current epoch key. Pure: bytes in, bytes out, no routes.
//
//   object = "FBE2" | epoch id (16) | wrap iv (12) | wrapped content key (32+16) | iv (12) | ciphertext+tag
//
// WHY, in the order that matters:
//   1. What a key change costs. The bulk bytes are sealed under the content key and never again. A new epoch (someone left, a device was removed) needs only each object's 80-byte wrap made again under
//      the new epoch key (`rewrap`), not its megabytes sealed again. Before this a key change meant sealing the whole history again and sending it.
//   2. What a leak costs. A content key opens one object. No key is used for many objects, so there is no limit on how many random IVs a key may see, and the epoch key touches only 48-byte wraps.
//   3. What can be shared. One object's content key can be handed to someone (`exportKey`): that is a share of one object, and nothing else opens with it.
// WHAT IT DOES NOT DO, said so it is not assumed: it does not take back what a person already holds. Someone who had the old epoch key AND copied the object (or its wrap) can still open it, and
// rewrapping does not change that: only a removed person never having the bytes does. It is not forward secrecy; a durable log has to stay readable, so no key is deleted after use (Signal's
// ratchet forgets keys, which is right for messages that are not kept and wrong for this). It is not a group key tree (MLS's TreeKEM): the founder orders epochs and wraps the new key to each device, which
// is a few dozen bytes a device, fine for hundreds of devices, and the reason no total ordering of commits is needed.
//
// The payload's authentication binds it to its KIND and NAME only (not the epoch), so that a wrap can be replaced without touching the payload; the wrap's binds it to kind, name AND epoch.
const te = new TextEncoder();
const MAGIC = Uint8Array.of(0x46, 0x42, 0x45, 0x32), MAGIC_KEY = Uint8Array.of(0x46, 0x42, 0x4b, 0x32);   // "FBE2" an object, "FBK2" a rewrap record
export const EPOCH_LEN = 16, WRAP_LEN = 32 + 16, HEAD = 4 + EPOCH_LEN + 12 + WRAP_LEN + 12, RECORD = 4 + EPOCH_LEN + 12 + WRAP_LEN;   // 92 and 80
export const OVERHEAD = HEAD + 16;   // what an object costs over its payload
export const ZERO_EPOCH = new Uint8Array(EPOCH_LEN);
const S = () => globalThis.crypto.subtle;
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const dataAad = (aad, name) => te.encode(`${aad}|${name}`);   // the same words as before envelopes, and without the epoch
const wrapAad = (aad, name, epoch) => te.encode(`eodb-wrap/2|${aad}|${name}|${hex(epoch)}`);
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const has = (b, m) => b.length >= m.length && m.every((x, i) => b[i] === x);
const contentKey = (raw, uses) => S().importKey('raw', raw, { name: 'AES-GCM' }, false, uses);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** an object is sealed this way (not the older way: a bare IV and ciphertext under the network key) */
export const isEnvelope = (bytes) => bytes.length >= HEAD + 16 && has(bytes, MAGIC);
/** which epoch an object's wrap is under, as hex */
export const epochOf = (bytes) => hex(bytes.subarray(4, 4 + EPOCH_LEN));

/** seal: `key` is the epoch key (a CryptoKey), `epoch` its 16-byte id. Returns the object. */
export async function seal(bytes, { key, epoch = ZERO_EPOCH, aad, name }) {
  const cek = random(32), iv = random(12), wiv = random(12);
  const ct = new Uint8Array(await S().encrypt({ name: 'AES-GCM', iv, additionalData: dataAad(aad, name) }, await contentKey(cek, ['encrypt']), bytes));
  const wrapped = new Uint8Array(await S().encrypt({ name: 'AES-GCM', iv: wiv, additionalData: wrapAad(aad, name, epoch) }, key, cek));
  const out = new Uint8Array(HEAD + ct.length); let o = 0;
  for (const part of [MAGIC, epoch, wiv, wrapped, iv, ct]) { out.set(part, o); o += part.length; }
  return out;
}
async function unwrap(wiv, wrapped, epoch, key, aad, name) {
  try { return new Uint8Array(await S().decrypt({ name: 'AES-GCM', iv: wiv, additionalData: wrapAad(aad, name, epoch) }, key, wrapped)); } catch (e) { return null; }
}
const payload = async (bytes, cek, aad, name, at) => {
  try { return new Uint8Array(await S().decrypt({ name: 'AES-GCM', iv: bytes.subarray(at, at + 12), additionalData: dataAad(aad, name) }, await contentKey(cek, ['decrypt']), bytes.subarray(at + 12))); } catch (e) { return null; }
};

/** open: with `key`, or with whichever key `ring(epochHex)` gives for the object's epoch. null if it cannot be opened (wrong key, changed, or moved to another name). */
export async function open(bytes, { key = null, ring = null, aad, name }) {
  if (!isEnvelope(bytes)) return null;
  const epoch = bytes.subarray(4, 4 + EPOCH_LEN), k = (ring && ring(hex(epoch))) || key; if (!k) return null;
  const cek = await unwrap(bytes.subarray(20, 32), bytes.subarray(32, 32 + WRAP_LEN), epoch, k, aad, name); if (!cek) return null;
  return payload(bytes, cek, aad, name, 32 + WRAP_LEN);
}

/** the wrap made again under another epoch key: a record of 80 bytes, which, with the object, opens it for someone who holds only the new key. The object is not touched. */
export async function rewrap(bytes, { from, ring = null, to, toEpoch, aad, name }) {
  if (!isEnvelope(bytes)) return null;
  const epoch = bytes.subarray(4, 4 + EPOCH_LEN), k = (ring && ring(hex(epoch))) || from; if (!k) return null;
  const cek = await unwrap(bytes.subarray(20, 32), bytes.subarray(32, 32 + WRAP_LEN), epoch, k, aad, name); if (!cek) return null;
  const wiv = random(12), wrapped = new Uint8Array(await S().encrypt({ name: 'AES-GCM', iv: wiv, additionalData: wrapAad(aad, name, toEpoch) }, to, cek));
  const out = new Uint8Array(RECORD); let o = 0; for (const part of [MAGIC_KEY, toEpoch, wiv, wrapped]) { out.set(part, o); o += part.length; }
  return out;
}
export const isRecord = (r) => r.length === RECORD && has(r, MAGIC_KEY);
export const recordEpoch = (r) => hex(r.subarray(4, 4 + EPOCH_LEN));
/** open an object with a rewrap record and the key of the record's epoch */
export async function openWith(bytes, record, { key, aad, name }) {
  if (!isEnvelope(bytes) || !isRecord(record)) return null;
  const cek = await unwrap(record.subarray(20, 32), record.subarray(32, 32 + WRAP_LEN), record.subarray(4, 4 + EPOCH_LEN), key, aad, name); if (!cek) return null;
  return payload(bytes, cek, aad, name, 32 + WRAP_LEN);
}

/** one object's content key, to hand to someone: it opens this object and nothing else */
export async function exportKey(bytes, { key = null, ring = null, aad, name }) {
  if (!isEnvelope(bytes)) return null;
  const epoch = bytes.subarray(4, 4 + EPOCH_LEN), k = (ring && ring(hex(epoch))) || key; if (!k) return null;
  return unwrap(bytes.subarray(20, 32), bytes.subarray(32, 32 + WRAP_LEN), epoch, k, aad, name);
}
export async function openWithKey(bytes, cek, { aad, name }) { return isEnvelope(bytes) && cek && cek.length === 32 ? payload(bytes, cek, aad, name, 32 + WRAP_LEN) : null; }
export { same };
