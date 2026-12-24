// pack.mjs: a note or a file, sealed for a carrier that anyone in the room can see or hear. The seal is the app's own envelope (net.mjs sealBytes: AES-256-GCM
// under a 256-bit key), so what is photographed or recorded says nothing without the key, and anything altered does not open.
import { importKey, sealBytes, openBytes, newSpaceKey } from '../net.mjs';
import { sha256 } from '../vendor/pharos/core.mjs';

const AAD = 'eodb-offline/1', NAME = 'transfer';
export const newKey = newSpaceKey;
export const isKey = (k) => typeof k === 'string' && /^[0-9a-f]{64}$/.test(k);   // regex-ok: key format
export const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
/** what two people compare: the first 64 bits of the content's SHA-256 */
export const shortCode = (bytes) => hex(sha256(bytes)).slice(0, 16).match(/.{4}/g).join(' ');   // regex-ok: grouping in fours

export async function pack(keyHex, { name, type = 'application/octet-stream', bytes }) {
  const head = new TextEncoder().encode(JSON.stringify({ name: String(name).slice(0, 200), type, size: bytes.length }));
  const all = new Uint8Array(2 + head.length + bytes.length);
  new DataView(all.buffer).setUint16(0, head.length); all.set(head, 2); all.set(bytes, 2 + head.length);
  return sealBytes(await importKey(keyHex), AAD, NAME, all);
}
/** null when it was not sealed with this key, or was altered */
export async function unpack(keyHex, sealed) {
  const all = await openBytes(await importKey(keyHex), AAD, NAME, sealed);
  if (!all || all.length < 2) return null;
  const n = new DataView(all.buffer, all.byteOffset, all.byteLength).getUint16(0);
  let head; try { head = JSON.parse(new TextDecoder().decode(all.subarray(2, 2 + n))); } catch { return null; }
  const bytes = all.slice(2 + n);
  if (head.size !== bytes.length) return null;
  return { name: String(head.name), type: String(head.type), bytes };
}
/** the same bytes every time, for a test anyone can repeat */
export function sample(n = 2048) { const out = new Uint8Array(n); let s = 0x2026; for (let i = 0; i < n; i++) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; out[i] = s >>> 24; } return out; }
