// link.mjs: a join link sealed under a password, for sending over email or chat. The mail then carries only ciphertext: opening it needs the
// password, which travels separately (in the person's head). The password is stretched with PBKDF2 and the link sealed with AES-GCM, so a
// wrong password is detected and nothing about the space is readable without it.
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
/** what a person pasted (a whole address, or just the link) -> { join } or { sealed }, else null */
export function readPasted(text) {
  const t = String(text || '').replace(/\s+/g, '');            // regex-ok: mail clients wrap long links
  const s = /[#&]pjoin=([A-Za-z0-9_-]+)/.exec(t); if (s) return { sealed: s[1] };   // regex-ok: link format
  const j = /(eodb-join:[12]:[A-Za-z0-9_-]+)/.exec(t); return j ? { join: j[1] } : null;   // regex-ok: link format
}
