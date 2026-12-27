// beside.mjs: what a device shows on its screen to add another device that is beside it, with no relay (a QR code, or the same text to copy).
//
// The device already in the network shows ONE code (INVITE). It holds three things, in this order: the link that lets a device in (which holds the network's key, as any link does), a
// one-time secret that stands in for the grant the new device cannot have yet (peers.mjs, inviteBeside), and the introduction a direct connection starts from (the addresses the device can be
// reached at, signed). The new device shows ONE code back (the reply, sealed under the network's key: engine.mjs, besideJoin), and when the first device has read it the two are connected.
// Two scans, one each way. Nothing here touches a network: it is the framing of two pieces of text, and it can be tested without a browser.
//
// What the code is: text, so that it can be shown as a QR code, read out of one, or pasted. Base64url of [2 bytes: link length][link][16 bytes: secret][the introduction's bytes], after a
// word saying what it is and which version. The introduction is already compressed (media.mjs pack), so the code is as small as it can be made without changing what a direct connection
// needs to say. What a code cannot hold is checked, so that a QR code too dense to read is refused here and not found out at a camera.

const te = new TextEncoder(), td = new TextDecoder();
export const INVITE = 'FBQ1.';
/** the most bytes one QR code is asked to carry (a typed gap: the most a phone camera reads from a laptop screen has not been measured here; the format's own limit is 2,953 at the lowest correction) */
export const MOST = 1800;

const b64 = (u) => btoa(String.fromCharCode(...u)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const unb64 = (t) => Uint8Array.from(atob(t.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const HEX32 = /^[0-9a-f]{32}$/;   // regex-ok: key format

/** { link, secret (32 hex), offer (bytes) } -> the text to show. Throws if it would not fit a QR code. */
export function inviteText({ link, secret, offer }) {
  if (typeof link !== 'string' || !link.startsWith('eodb-join:')) throw new Error('that is not a link that lets a device in');
  if (!HEX32.test(secret || '')) throw new Error('a one-time secret is 32 hex characters');
  const l = te.encode(link), body = new Uint8Array(2 + l.length + 16 + offer.length);
  body[0] = l.length >> 8; body[1] = l.length & 255; body.set(l, 2);
  body.set(Uint8Array.from(secret.match(/../g), (x) => parseInt(x, 16)), 2 + l.length);   // regex-ok: hex format
  body.set(offer, 2 + l.length + 16);
  const text = INVITE + b64(body);
  return text;   // may be too long to draw (MOST): the screen then shows the short code, or the moving one, or the text
}

/** the text a person scanned or pasted -> { link, secret, offer }, or null if it is not one of ours */
export function readInvite(text) {
  const t = String(text || '').trim().replace(/\s+/g, '');   // regex-ok: whitespace in a pasted code, not language
  if (!t.startsWith(INVITE)) return null;
  try {
    const body = unb64(t.slice(INVITE.length)), n = (body[0] << 8) | body[1];
    if (body.length < 2 + n + 16 + 1) return null;
    const link = td.decode(body.slice(2, 2 + n));
    if (!link.startsWith('eodb-join:')) return null;
    const secret = [...body.slice(2 + n, 2 + n + 16)].map((x) => x.toString(16).padStart(2, '0')).join('');
    return { link, secret, offer: body.slice(2 + n + 16) };
  } catch (e) { return null; }
}

// SHORT CODES (SAS). A bulky code authenticates nothing by itself: nobody can compare 900 characters. So each code shown has a short fingerprint both
// people compare instead: 16 base32 letters in fours, a SHA-256 of the exact text. Whitespace-normalized first, so a code pasted with line breaks
// matches the one shown. The fingerprint binds this session's randomness (every seal uses fresh keys), so a code swapped for another session's fails
// the comparison even when it opens. Compare with sameSas, never ==: typing is case- and gap-blind (welcome.mjs's rule).
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
const sasNorm = (s) => String(s || '').toLowerCase().replace(/[^a-z2-7]/g, '');   // regex-ok: letters of a code a person typed, not language
/** the short fingerprint of a code as shown. Resolves to `xxxx-xxxx-xxxx-xxxx`. */
export async function sasOf(text) {
  const t = String(text || '').trim().replace(/\s+/g, '');   // regex-ok: whitespace in a pasted code, not language
  const d = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', te.encode(`eodb-sas/1|${t}`)));
  let bits = 0, acc = 0, out = '';
  for (const b of d) { acc = (acc << 8) | b; bits += 8; while (bits >= 5 && out.length < 16) { out += B32[(acc >> (bits - 5)) & 31]; bits -= 5; } if (out.length >= 16) break; }
  return out.match(/.{4}/g).join('-');   // regex-ok: grouping a code in fours
}
/** what a person typed against the code the other side shows */
export const sameSas = (typed, code) => sasNorm(typed).length === 16 && sasNorm(typed) === sasNorm(code);

/** does this text fit one QR code a phone camera reads from a laptop screen (MOST above)? */
export const fitsQR = (text) => String(text || '').length <= MOST;
/** the text to show, or a refusal in plain words when it would not fit one code */
export function assertFitsQR(text, what = 'this code') {
  if (!fitsQR(text)) throw new Error(`${what} is too long to show as one code: carry it as text instead`);
  return text;
}
