// welcome.mjs: adding a person to a network over a channel that is not private (mail). PROTOTYPE; tested in test/access-over-mail.test.mjs against a stand-in mailbox, never against a real provider.
//
// THE PROBLEM. The link that invites someone holds the network's key. If it goes by mail, whoever can read that mailbox (the provider, anyone with the person's login) has the key, and the key opens everything
// sent to that mailbox. So the link must travel sealed to the person's own device key, which their device makes and keeps. Two small steps, and one check:
//   request(space, drop)             the person's device says: here is my device key and my drop address, and a short CODE made from both.
//   invite(space, request, {link,code})   the founder, having been told the code another way (read aloud, a QR, in person), checks the request against it and seals the link to the key.
//   accept(space, sealed)            the person's device opens it and has the link.
// WHY THE CODE. A request that travelled by mail can be swapped on the way (a different key, or a different drop address, so that the pieces go to someone else). The code is made from both and is
// compared by people on a channel the mailbox does not carry. Without it, sealing the link to "the key in the request" seals it to whoever last touched the request.
// Typed gap: the code is 80 bits (16 letters and digits, in groups of four): enough that nobody can find a lookalike key by trying, and short enough to read aloud. It is a stated size, not measured.
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
const te = new TextEncoder();
const norm = (s) => String(s).toLowerCase().replace(/[^a-z2-7]/g, '');   // regex-ok: letters of a code a person typed, not language

const shortCode = async (text) => {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(text)));
  let bits = 0, acc = 0, out = ''; for (const b of d) { acc = (acc << 8) | b; bits += 8; while (bits >= 5 && out.length < 16) { out += B32[(acc >> (bits - 5)) & 31]; bits -= 5; } if (out.length >= 16) break; }
  return out.match(/.{4}/g).join('-');   // regex-ok: grouping a code in fours
};
/** the short code that stands for a request: made from the device key and the drop address together */
export const codeOf = ({ box, drop }) => shortCode(`foldbase-welcome/1|${String(box).toLowerCase()}|${String(drop).trim().toLowerCase()}`);
/** the short code that stands for a device in a network: made from the device's own key and the key it published to be written to. Two people compare it by voice before one seals anything to the other. */
export const deviceCode = ({ pub, box }) => shortCode(`foldbase-device/1|${String(pub).toLowerCase()}|${String(box).toLowerCase()}`);
/** a code a person typed, in any case and with any gaps, against a code */
export const sameCode = (typed, code) => norm(code).length === 16 && norm(typed) === norm(code);
/** is it still the key that was compared? A device that publishes another key to be written to is not the device whose code was compared, whatever its name. `record` is the key that was verified. */
export const stillVerified = (record, member) => !!record && !!member && record === member.box;
/** what the person's device sends to whoever is inviting them (it is not secret, and it must be checked) */
export async function request(space, drop) { const box = space.boxPublic; if (!box) throw new Error('this device has no key to be invited with'); const r = { box, drop }; return { ...r, code: await codeOf(r) }; }
/** the founder's side. `code` is what the person read out, not what the request says about itself. Refuses a request that does not match it. Returns the sealed invitation, which may travel by mail. */
export async function invite(space, req, { link, code }) {
  if (norm(await codeOf(req)) !== norm(code)) throw Object.assign(new Error('that request does not match the code: the key or the address was changed on the way'), { code: 'CODE_MISMATCH' });
  return JSON.stringify(await space.sealFor(req.box, link));
}
/** the person's side: the link, or an error if the invitation was not sealed to this device */
export async function accept(space, sealed) { return space.openSealed(JSON.parse(sealed)); }
