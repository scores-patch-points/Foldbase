// link.mjs: a join link sealed under a password, for sending over email or chat. The mail then carries only ciphertext: opening it needs the
// password, which travels separately (in the person's head). The password is stretched with PBKDF2 and the link sealed with AES-GCM, so a
// wrong password is detected and nothing about the space is readable without it.
import { paying } from '../../relay-work.mjs';
// every request has a time limit, so a relay that hangs cannot hold up the others (a typed gap: the limits are not measured)
const WAIT = 8000, SHORT = 3000, GRACE = 1500;
const call = async (url, init = {}, ms = WAIT) => { const c = new AbortController(), t = setTimeout(() => c.abort(), ms); try { const r = await fetch(url, { ...init, signal: c.signal }); return { ok: r.ok, status: r.status, body: r.ok && init.method !== 'PUT' ? await r.arrayBuffer() : null, res: r }; } finally { clearTimeout(t); } };
// a crowded relay asks some work for a pairing drop (relay-pairs.mjs): done here, and the drop sent again
const dropAt = (url, id, body, headers = {}, keepalive = false) => paying(async (more) => (await call(url, { method: 'PUT', headers: { ...headers, ...more }, body, ...(keepalive ? { keepalive } : {}) })).res, async () => ({ box: 'pair', name: id, size: body.byteLength }));
/* One relay or a list of them: the same sealed drop goes to each, and is looked for at each. */
const many = (bases) => [...new Set([bases].flat().filter(Boolean))];
/** the first that works; the others get a moment to finish (a copy collected is a copy gone). All failing: an AggregateError, in the order asked */
async function first(tries) {
  const won = await Promise.any(tries); let t;
  await Promise.race([Promise.allSettled(tries), new Promise((r) => { t = setTimeout(r, GRACE); })]); clearTimeout(t);
  return won;
}
/** leave a drop at every relay; done when one holds it. headers: an object, or (base) => one */
/** `last`: it still arrives when the page goes away meanwhile. A browser allows 64 KB of these at once, so only a last word is one */
export async function leave(bases, id, body, headers, refused, last = false) {
  try {
    await first(many(bases).map(async (base) => {
      const r = await dropAt(`${base}/pair/${id}`, id, body, typeof headers === 'function' ? await headers(base) : headers, last);
      if (!r.ok) throw refused(r.status);
    }));
  } catch (e) { throw e.errors ? e.errors[0] : e; }
}
export const collect = (bases, id, open, ms) => first(many(bases).map(async (base) => {
  const r = await call(`${base}/pair/${id}`, { cache: 'no-store' }, ms);
  if (!r.ok) throw Object.assign(new Error(`relay ${r.status}`), { status: r.status });
  return open(r.body);
}));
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
  await leave(base, id, await crypto.subtle.encrypt({ name: 'AES-GCM', iv: IV }, key, te.encode(link)), headers,
    (status) => new Error(status === 403 ? 'This relay takes new spaces only from its owner. Enter the owner key under Backup routes, then try again.' : `The relay would not take the code (${status})`));
  return enc(secret);
}
/* With several relays a copy stays on one the first device could not reach, until its ten minutes end. The code alone gives nothing: the person still says yes. */
export async function takeCode(code, base) {
  const { id, key } = await codeParts(dec(code));
  for (let round = 1; ; round++) {
    try { return await collect(base, id, async (by) => td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: IV }, key, by))); } catch (e) {
      const statuses = (e.errors || [e]).map((x) => x.status), gone = statuses.filter((x) => x === 404).length;
      if (gone < statuses.length && round < 3) { await new Promise((r) => setTimeout(r, GRACE)); continue; }   // one was out of reach: ask again
      if (gone) throw new Error('This code was already used or is more than ten minutes old. Make a new one on the other device.');
      const status = statuses.find(Boolean);
      throw new Error(status ? `The relay did not answer (${status}). Try again.` : 'No relay could be reached. Check the connection and scan again.');
    }
  }
}
/* The way back for a code: whoever collected it may leave one answer for whoever made it, in a second drop both work out from the same 16 bytes. Every answer takes a fresh
   IV, because a device that reloads answers again under the same key. */
const replyParts = async (secret) => ({ id: [...(await derive('eodb-pair-reply-id/1', secret)).subarray(0, 16)].map((x) => x.toString(16).padStart(2, '0')).join(''),
  key: await crypto.subtle.importKey('raw', await derive('eodb-pair-reply-key/1', secret), 'AES-GCM', false, ['encrypt', 'decrypt']) });
export async function offerReply(code, text, base) {
  const { id, key } = await replyParts(dec(code)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(text))), body = new Uint8Array(12 + ct.length);
  body.set(iv); body.set(ct, 12);
  await leave(base, id, body, {}, (status) => new Error(`The relay would not take the answer (${status})`));
}
/** the answer left for a code, or null while there is none that this code opens */
export async function takeReply(code, base) {
  const { id, key } = await replyParts(dec(code));
  try {
    return await collect(base, id, async (body) => { const by = new Uint8Array(body); return td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: by.subarray(0, 12) }, key, by.subarray(12))); }, SHORT);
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
  await leave(base, id, await crypto.subtle.encrypt({ name: 'AES-GCM', iv: IV }, key, te.encode(text)), headers, (status) => new Error(`The relay would not take it (${status})`));
}
export async function takeExtra(code, base) {
  try {
    const { id, key } = await extraParts(dec(code));
    return await collect(base, id, async (by) => td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: IV }, key, by)), SHORT);
  } catch { return null; }
}
