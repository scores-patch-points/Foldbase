// own-list.mjs: what only the person's own devices read, kept in a log others may read too (CONNECT-MERGE-2026-12-26.md): which devices are theirs, what a password is checked against, the keys of their links.
//
// One saying is { box, to }: the content under a fresh key (AES-256-GCM), padded to a few fixed lengths, and that key wrapped to each of the person's devices (pq-wrap.mjs, X-Wing). The wraps carry no name, stand in a random
// order, and are topped up with wraps to keys nobody holds, to a multiple of EIGHT. So a reader who is not one of them learns that there is a list and when it changed, not who opens it nor how many (up to eight).
// Whose word counts is the engine's to say, by who signed (engine.mjs ownRead): sealing alone proves nothing, since anyone can seal to a published key.
import { newBox, wrapKey, unwrapKey, isWrapKey } from './pq-wrap.mjs';

export const EIGHT = 8, SIZES = [2048, 8192, 32768, 131072, 524288];   // typed gaps: hand-set
const te = new TextEncoder(), td = new TextDecoder(), hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(''), unhex = (h) => Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16));
const b64 = (u) => { let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); }, unb64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
const S = () => crypto.subtle, aad = (at) => `foldbase-own/1|${at}`;

/** `said` ({ k, at, v }) for the devices in `boxes` ({ device key: its box key }), in the Foldbase `at`. Those devices are named inside, so that a later look can tell who is missing */
export async function sealSaid(said, boxes, at) {
  const mine = Object.entries(boxes).filter(([, b]) => isWrapKey(b)), body = te.encode(JSON.stringify({ ...said, for: mine.map(([d]) => d).sort() })), size = SIZES.find((n) => n >= body.length + 4) || body.length + 4;
  const plain = new Uint8Array(size); new DataView(plain.buffer).setUint32(0, body.length); plain.set(body, 4);
  const key = crypto.getRandomValues(new Uint8Array(32)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await S().encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(aad(at)) }, await S().importKey('raw', key, 'AES-GCM', false, ['encrypt']), plain)), box = new Uint8Array(12 + ct.length); box.set(iv); box.set(ct, 12);
  const to = mine.map(([, b]) => b); while (!to.length || to.length % EIGHT) to.push(newBox().pub);
  for (let i = to.length - 1; i > 0; i--) { const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1); [to[i], to[j]] = [to[j], to[i]]; }
  return { box: b64(box), to: await Promise.all(to.map(async (b) => { const w = await wrapKey(b, hex(key), { aad: aad(at) }); return [w.eph, w.iv, w.ct].join('.'); })) };
}
export const isSaid = (b) => !!b && typeof b.box === 'string' && Array.isArray(b.to) && b.to.length <= 512 && b.to.every((w) => typeof w === 'string');
/** what a device with this box secret reads in it, or null */
export async function openSaid(b, secret, at) {
  if (!isSaid(b) || !secret) return null;
  for (const w of b.to) {
    const [eph, iv, ct] = w.split('.'), key = await unwrapKey(secret, { s: 'xw1', eph, iv, ct }, { aad: aad(at) }); if (!key) continue;
    try {
      const box = unb64(b.box), plain = new Uint8Array(await S().decrypt({ name: 'AES-GCM', iv: box.subarray(0, 12), additionalData: te.encode(aad(at)) }, await S().importKey('raw', unhex(key), 'AES-GCM', false, ['decrypt']), box.subarray(12)));
      return JSON.parse(td.decode(plain.subarray(4, 4 + new DataView(plain.buffer).getUint32(0))));
    } catch (e) { return null; }
  }
  return null;
}
/** the newest of each thing said, from sayings already opened: [{ id, by: [keys that signed], said }]. `makers`: the keys of the device that made the Foldbase. Only it says who is on the list; after that, those on it may say the rest */
export function readSaid(opened, makers) {
  const newest = (from) => { const out = new Map(); for (const e of from) { const was = out.get(e.said.k); if (!was || e.said.at > was.said.at || (e.said.at === was.said.at && e.id > was.id)) out.set(e.said.k, e); } return out; };
  const good = opened.filter((e) => e.said && typeof e.said.k === 'string' && Number.isFinite(e.said.at)), byMaker = good.filter((e) => e.by.some((k) => makers.has(k)));
  const nodes = newest(byMaker).get('nodes')?.said.v, own = new Set(nodes && Array.isArray(nodes.own) ? nodes.own : []);
  const all = newest([...byMaker, ...good.filter((e) => e.said.k !== 'nodes' && e.by.some((k) => own.has(k)))]);
  return new Map([...all].map(([k, e]) => [k, e.said]));
}
