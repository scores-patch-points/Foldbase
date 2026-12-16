// envelope.mjs: how every sealed object is sealed. A fresh random content key for each object, and that key WRAPPED under the network's current epoch key. Pure: bytes in, bytes out, no routes.
//
//   object = tag (8) | wrap iv (12) | wrapped content key (32+16) | iv (12) | ciphertext+tag
//
// NOTHING IN FRONT SAYS WHAT IT IS OR UNDER WHICH KEY. The tag is the first 8 bytes of SHA-256(tag key | wrap iv). The tag key is made from the epoch key (`tagKeyOf`) and the wrap iv is new for every object, so to a
// reader with no key the whole object is random bytes: no marker, no epoch id, nothing that sorts objects by key or joins two places. A member computes the tag for each key it holds (a hash each) and unwraps only
// under one that fits, so an object under a key it does not hold costs it no decryption. The tag decides nothing but which key to try: the wrap authenticates it, the kind and the name. A key given without its
// tag key is simply tried.
// A key is handed over as { key, tag }: the AES-GCM CryptoKey and its 32-byte tag key. `ring` is a list of those.
// BEFORE THIS (15 Dec 2026) an object began "FBE2" and then its epoch's 16-byte id, both in the clear. What was written that way is still opened (a handle may carry that `epoch`, to pick its key); nothing is written so.
//
// WHY, in the order that matters:
//   1. What a key change costs. The bulk bytes are sealed under the content key and never again. A new epoch needs only each object's wrap made again under
//      the new epoch key (`rewrap`), not its megabytes sealed again. Before this a key change meant sealing the whole history again and sending it.
//   2. What a leak costs. A content key opens one object. No key is used for many objects, so there is no limit on how many random IVs a key may see, and the epoch key touches only 48-byte wraps.
//   3. What can be shared. One object's content key can be handed to someone (`exportKey`): that is a share of one object, and nothing else opens with it.
// WHAT IT DOES NOT DO, said so it is not assumed: it does not take back what a person already holds. Someone who had the old epoch key AND copied the object (or its wrap) can still open it, and
// rewrapping does not change that: only a removed person never having the bytes does. It is not forward secrecy; a durable log has to stay readable, so no key is deleted after use (Signal's
// ratchet forgets keys, which is right for messages that are not kept and wrong for this). It is not a group key tree (MLS's TreeKEM): the founder orders epochs and wraps the new key to each device, which
// is a few dozen bytes a device, fine for hundreds of devices, and the reason no total ordering of commits is needed. It does not hide how long an object is (veil.mjs does that) or when it came.
//
// The payload's authentication binds it to its KIND and NAME only (not the key), so that a wrap can be replaced without touching the payload; the wrap's binds it to kind, name AND its own tag.
import { sha256 } from '../../vendor/pharos/core.mjs';
const te = new TextEncoder();
export const TAG_LEN = 8;   // typed gap: an object under another key passes for this one's once in 2^64, and then fails to unwrap
export const EPOCH_LEN = 16, WRAP_LEN = 32 + 16, HEAD = TAG_LEN + 12 + WRAP_LEN + 12, RECORD = TAG_LEN + 12 + WRAP_LEN;   // 80 and 68
export const OVERHEAD = HEAD + 16;   // what an object costs over its payload
export const ZERO_EPOCH = new Uint8Array(EPOCH_LEN);
const S = () => globalThis.crypto.subtle;
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const dataAad = (aad, name) => te.encode(`${aad}|${name}`);   // the same words as before envelopes, and without the key
const wrapAad = (aad, name, tag) => te.encode(`eodb-wrap/3|${aad}|${name}|${hex(tag)}`);
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const contentKey = (raw, uses) => S().importKey('raw', raw, { name: 'AES-GCM' }, false, uses);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** the key that marks objects for a holder of the epoch key `keyHex`: 32 bytes, one way from it, and not the epoch's id */
export const tagKeyOf = (keyHex) => sha256(te.encode(`eodb-tagkey/1|${keyHex}`));
function tagFor(tagKey, wiv) {
  const m = new Uint8Array(tagKey.length + wiv.length); m.set(tagKey); m.set(wiv, tagKey.length);
  return sha256(m).subarray(0, TAG_LEN);
}
/** whether an object (or a rewrap record) is marked for the holder of this tag key. No decryption. */
export function fits(bytes, tagKey) {
  if (!tagKey || bytes.length < TAG_LEN + 12) return false;
  const t = tagFor(tagKey, bytes.subarray(TAG_LEN, TAG_LEN + 12));
  for (let i = 0; i < TAG_LEN; i++) if (t[i] !== bytes[i]) return false;
  return true;
}
const handles = ({ key = null, tag = null, epoch = null, ring = null }) => [...(ring || []), ...(key ? [{ key, tag, epoch }] : [])];

async function decrypt(key, iv, additionalData, bytes) {
  try { return new Uint8Array(await S().decrypt({ name: 'AES-GCM', iv, additionalData }, key, bytes)); } catch (e) { return null; }
}
async function wrapUnder({ key, tag = null }, cek, aad, name) {
  const wiv = random(12), mark = tag ? tagFor(tag, wiv) : random(TAG_LEN), out = new Uint8Array(RECORD);
  out.set(mark); out.set(wiv, TAG_LEN);
  out.set(new Uint8Array(await S().encrypt({ name: 'AES-GCM', iv: wiv, additionalData: wrapAad(aad, name, mark) }, key, cek)), TAG_LEN + 12);
  return out;
}
/** the content key out of the first RECORD bytes of `bytes` (an object's front, or a rewrap record), under the first key of `keys` that it is for */
async function unwrap(bytes, keys, aad, name) {
  if (bytes.length < RECORD) return null;
  for (const h of keys) {
    if (h.tag && !fits(bytes, h.tag)) continue;
    const cek = await decrypt(h.key, bytes.subarray(TAG_LEN, TAG_LEN + 12), wrapAad(aad, name, bytes.subarray(0, TAG_LEN)), bytes.subarray(TAG_LEN + 12, RECORD));
    if (cek) return cek;
  }
  return null;
}

// ---- what was written before 15 Dec 2026: "FBE2" | epoch id (16) | wrap iv (12) | wrap (48) | iv (12) | ciphertext; a rewrap record "FBK2" | epoch id | wrap iv | wrap. Read, never written.
const V2 = Uint8Array.of(0x46, 0x42, 0x45, 0x32), V2_RECORD = Uint8Array.of(0x46, 0x42, 0x4b, 0x32), V2_HEAD = 92, V2_REC = 80;
const has = (b, m) => b.length >= m.length && m.every((x, i) => b[i] === x);
const isV2 = (b) => b.length >= V2_HEAD + 16 && has(b, V2);
async function unwrapV2(bytes, keys, aad, name) {
  const epoch = bytes.subarray(4, 4 + EPOCH_LEN), bound = te.encode(`eodb-wrap/2|${aad}|${name}|${hex(epoch)}`);
  for (const h of keys) {
    if (h.epoch && !same(h.epoch, epoch)) continue;
    const cek = await decrypt(h.key, bytes.subarray(20, 32), bound, bytes.subarray(32, V2_REC)); if (cek) return cek;
  }
  return null;
}

const payloadAt = async (bytes, cek, aad, name, at) => (bytes.length < at + 12 + 16 ? null : decrypt(await contentKey(cek, ['decrypt']), bytes.subarray(at, at + 12), dataAad(aad, name), bytes.subarray(at + 12)));
/** the payload, wherever it begins: after a header of this form, or after one of the older */
const payload = async (bytes, cek, aad, name) => (await payloadAt(bytes, cek, aad, name, RECORD)) || (isV2(bytes) ? payloadAt(bytes, cek, aad, name, V2_REC) : null);
/** an object's own content key, by whichever form its front is in */
async function contentKeyOf(bytes, keys, aad, name) {
  if (bytes.length < HEAD + 16) return null;
  return (await unwrap(bytes, keys, aad, name)) || (isV2(bytes) ? unwrapV2(bytes, keys, aad, name) : null);
}

/** seal: `key` is the epoch key (a CryptoKey) and `tag` its tag key. Returns the object. */
export async function seal(bytes, { key, tag = null, aad, name }) {
  const cek = random(32), iv = random(12);
  const ct = new Uint8Array(await S().encrypt({ name: 'AES-GCM', iv, additionalData: dataAad(aad, name) }, await contentKey(cek, ['encrypt']), bytes));
  const front = await wrapUnder({ key, tag }, cek, aad, name), out = new Uint8Array(HEAD + ct.length);
  out.set(front); out.set(iv, RECORD); out.set(ct, HEAD);
  return out;
}

/** open: with `key` (and its `tag`), or with whichever of the `ring` the object is for. null if it cannot be opened (no such key, changed, or moved to another name). */
export async function open(bytes, { key = null, tag = null, epoch = null, ring = null, aad, name }) {
  const cek = await contentKeyOf(bytes, handles({ key, tag, epoch, ring }), aad, name);
  return cek ? payload(bytes, cek, aad, name) : null;
}

/** the wrap made again under another epoch key (`to`: { key, tag }): a record of 68 bytes, which, with the object, opens it for someone who holds only the new key. The object is not touched. */
export async function rewrap(bytes, { key = null, tag = null, epoch = null, ring = null, to, aad, name }) {
  const cek = await contentKeyOf(bytes, handles({ key, tag, epoch, ring }), aad, name);
  return cek ? wrapUnder(to, cek, aad, name) : null;
}
/** open an object with a rewrap record and the key the record is for */
export async function openWith(bytes, record, { key = null, tag = null, epoch = null, ring = null, aad, name }) {
  const keys = handles({ key, tag, epoch, ring });
  const cek = record.length === RECORD ? await unwrap(record, keys, aad, name) : record.length === V2_REC && has(record, V2_RECORD) ? await unwrapV2(record, keys, aad, name) : null;
  return cek ? payload(bytes, cek, aad, name) : null;
}

/** one object's content key, to hand to someone: it opens this object and nothing else */
export async function exportKey(bytes, { key = null, tag = null, epoch = null, ring = null, aad, name }) {
  return contentKeyOf(bytes, handles({ key, tag, epoch, ring }), aad, name);
}
export async function openWithKey(bytes, cek, { aad, name }) { return cek && cek.length === 32 ? payload(bytes, cek, aad, name) : null; }
export { same };
