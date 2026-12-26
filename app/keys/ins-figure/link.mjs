// link.mjs: a join link sealed under a password, for sending over email or chat. The mail then carries only ciphertext: opening it needs the
// password, which travels separately (in the person's head). The password is stretched with PBKDF2 and the link sealed with AES-GCM, so a
// wrong password is detected and nothing about the space is readable without it.
import { paying } from '../../relay-work.mjs';
// a crowded relay asks some work for a pairing drop (relay-pairs.mjs): done here, and the drop sent again
const dropAt = (url, id, body, headers = {}) => paying((more) => fetch(url, { method: 'PUT', headers: { ...headers, ...more }, body }), async () => ({ box: 'pair', name: id, size: body.byteLength }));
const ITER = 600000, te = new TextEncoder(), td = new TextDecoder();
const enc = (by) => { let bin = ''; for (const x of by) bin += String.fromCharCode(x); return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };   // regex-ok: base64url
const dec = (t) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((t.length + 3) % 4)), (c) => c.charCodeAt(0));   // regex-ok: base64url
const keyFor = async (password, salt) => crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER },
  await crypto.subtle.importKey('raw', te.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
export async function sealLink(link, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFor(password, salt), te.encode(link)));
  const all = new Uint8Array(28 + ct.length); all.set(salt); all.set(iv, 16); all.set(ct, 28);
  return enc(all);
}
export async function openSealed(token, password) {
  try { const by = dec(token); return td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: by.subarray(16, 28) }, await keyFor(password, by.subarray(0, 16)), by.subarray(28))); }
  catch { throw new Error('Wrong password, or the link was cut off'); }
}
/* A pairing code: 16 random bytes, short enough for a coarse QR. The link is sealed under a key derived from them and left on the relay under
   an id also derived from them; the relay hands it out once, within ten minutes. The code travels only in the #part, which is never sent to a server,
   so the relay cannot open what it holds. */
const derive = async (label, secret) => new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array([...te.encode(label), ...secret])));
const codeParts = async (secret) => ({ id: [...(await derive('eodb-pair-id/1', secret)).subarray(0, 16)].map((x) => x.toString(16).padStart(2, '0')).join(''),
  key: await crypto.subtle.importKey('raw', await derive('eodb-pair-key/1', secret), 'AES-GCM', false, ['encrypt', 'decrypt']) });
const IV = new Uint8Array(12);   // each key seals exactly one message
export async function offerCode(link, base, headers = {}) {   // headers: ENGINE.relayHeaders(base), looked at by a relay with an owner key
  const secret = crypto.getRandomValues(new Uint8Array(16)), { id, key } = await codeParts(secret);
  const r = await dropAt(`${base}/pair/${id}`, id, await crypto.subtle.encrypt({ name: 'AES-GCM', iv: IV }, key, te.encode(link)), headers);
  if (r.status === 403) throw new Error('This relay takes new spaces only from its owner. Enter the owner key under Backup routes, then try again.');
  if (!r.ok) throw new Error(`The relay would not take the code (${r.status})`);
  return enc(secret);
}
export async function takeCode(code, base) {
  const { id, key } = await codeParts(dec(code));
  const r = await fetch(`${base}/pair/${id}`, { cache: 'no-store' });
  if (r.status === 404) throw new Error('This code was already used or is more than ten minutes old. Make a new one on your other device.');
  if (!r.ok) throw new Error(`The relay did not answer (${r.status}). Try again.`);
  return td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: IV }, key, await r.arrayBuffer()));
}
/* The way back for a code: whoever collected it may leave one answer for whoever made it, in a second drop both work out from the same 16 bytes. Every answer takes a fresh
   IV, because a device that reloads answers again under the same key. */
const replyParts = async (secret) => ({ id: [...(await derive('eodb-pair-reply-id/1', secret)).subarray(0, 16)].map((x) => x.toString(16).padStart(2, '0')).join(''),
  key: await crypto.subtle.importKey('raw', await derive('eodb-pair-reply-key/1', secret), 'AES-GCM', false, ['encrypt', 'decrypt']) });
export async function offerReply(code, text, base) {
  const { id, key } = await replyParts(dec(code)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(text))), body = new Uint8Array(12 + ct.length);
  body.set(iv); body.set(ct, 12);
  const r = await dropAt(`${base}/pair/${id}`, id, body);
  if (!r.ok) throw new Error(`The relay would not take the answer (${r.status})`);
}
/** the answer left for a code, or null while there is none that this code opens */
export async function takeReply(code, base) {
  const { id, key } = await replyParts(dec(code));
  try {
    const r = await fetch(`${base}/pair/${id}`, { cache: 'no-store' }); if (!r.ok) return null;
    const by = new Uint8Array(await r.arrayBuffer());
    return td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: by.subarray(0, 12) }, key, by.subarray(12)));
  } catch { return null; }
}
/** what a person pasted (a whole address, or just the link) -> { join }, { sealed } or { code }, else null */
export function readPasted(text) {
  const t = String(text || '').replace(/\s+/g, '');            // regex-ok: mail clients wrap long links
  const s = /[#&]pjoin=([A-Za-z0-9_-]+)/.exec(t); if (s) return { sealed: s[1] };   // regex-ok: link format
  const c = /[#&]p=([A-Za-z0-9_-]{22})(?![A-Za-z0-9_-])/.exec(t); if (c) return { code: c[1] };   // regex-ok: link format
  const j = /(eodb-join:[123]:[A-Za-z0-9_-]+)/.exec(t); return j ? { join: j[1] } : null;   // regex-ok: link format
}
/* What rides with a code, in a third drop worked out from the same 16 bytes: handed out once, within ten minutes, readable only with the code. Left before the code is shown, so whoever collects the code finds it. */
const extraParts = async (secret) => ({ id: [...(await derive('eodb-pair-extra-id/1', secret)).subarray(0, 16)].map((x) => x.toString(16).padStart(2, '0')).join(''),
  key: await crypto.subtle.importKey('raw', await derive('eodb-pair-extra-key/1', secret), 'AES-GCM', false, ['encrypt', 'decrypt']) });
export async function offerExtra(code, text, base, headers = {}) {
  const { id, key } = await extraParts(dec(code));
  const r = await dropAt(`${base}/pair/${id}`, id, await crypto.subtle.encrypt({ name: 'AES-GCM', iv: IV }, key, te.encode(text)), headers);
  if (!r.ok) throw new Error(`The relay would not take it (${r.status})`);
}
export async function takeExtra(code, base) {
  try {
    const { id, key } = await extraParts(dec(code)), r = await fetch(`${base}/pair/${id}`, { cache: 'no-store' });
    return r.ok ? td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: IV }, key, await r.arrayBuffer())) : null;
  } catch { return null; }
}
