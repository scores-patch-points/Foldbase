// infer-seal.mjs: a model request and its reply, readable by the asking device and the serving device only (infer.mjs). Nothing here is new cryptography, only
// the two constructions the repo already has, put together:
//
//   the request   a fresh AES key per request (sealed.mjs), the request sealed under it, and that key sealed to the serving device's X-Wing box (pq-wrap.mjs)
//   the reply     sealed under the same request key, so it opens only for the asker, and only someone who opened the request can write one that opens
//
// Both are bound to what they are for (the space, the request id, who asked, who was asked, the model), so neither can be moved to another request, to another
// device, or read in the other direction. There is no padding: the length of what is sealed follows the length of what was said.
import { newBox, wrapKey, unwrapKey, isHybridKey } from './keys/con-figure/pq-wrap.mjs';
import { newKey, seal, open } from './keys/seg-figure/sealed.mjs';

export { newBox, isHybridKey };

const te = new TextEncoder(), td = new TextDecoder();
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16));   // regex-ok: hex digits in pairs
const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** what a sealed thing is for: `part` is the key, the request or the reply; `ctx` is { log, id, from, to, model } */
const purpose = (part, ctx) => JSON.stringify(['infer', part, ctx.log, ctx.id, ctx.from, ctx.to, ctx.model]);

const sealJson = async (value, key, name) => b64(await seal(te.encode(JSON.stringify(value)), key, name));
async function openJson(text, key, name) {
  if (typeof text !== 'string') return null;
  try {
    const bytes = await open(unb64(text), key, name);
    return bytes ? JSON.parse(td.decode(bytes)) : null;
  } catch { return null; }
}

/** seal a request to the box of the device that is to run it. Returns { key, seal }: `key` stays with the asker, `seal` is what the log holds. */
export async function sealRequest(box, ctx, content) {
  const key = newKey(), w = await wrapKey(box, hex(key), { aad: purpose('key', ctx) });
  return { key, seal: { w, c: await sealJson(content, key, purpose('request', ctx)) } };
}

/** open a request with the box's private half: { key, content }, or null when it was not sealed to this box for this purpose */
export async function openRequest(secret, ctx, sealed) {
  const k = sealed && await unwrapKey(secret, sealed.w, { aad: purpose('key', ctx) });
  if (!k) return null;
  const key = unhex(k), content = await openJson(sealed.c, key, purpose('request', ctx));
  return content ? { key, content } : null;
}

export const sealReply = async (key, ctx, content) => ({ c: await sealJson(content, key, purpose('reply', ctx)) });
/** the reply to a request whose key this is, or null: anything written by someone who never held the key does not open */
export const openReply = async (key, ctx, sealed) => (sealed ? openJson(sealed.c, key, purpose('reply', ctx)) : null);
