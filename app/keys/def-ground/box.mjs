// box.mjs: who may touch what on a blind relay. Each space has its own box there. A device opens it with a PASS made from the space key it already
// holds, so nothing is typed and nothing new goes in a link. The relay keeps objects under the pass's fingerprint: list, get and put see that box and no
// other. The pass cannot be turned back into the space key, and it is made for one relay address, so a relay that sees it can use it nowhere else.
//
// Two reads need no pass, on purpose: one shared file by its exact object name (a 256-bit keyed hash, which is what a file link carries), and a
// one-time pairing drop (the device collecting it holds nothing yet).
//
// A relay's owner may also set an OWNER KEY: then only a request carrying it can start a NEW box. Boxes that exist carry on without it.
//
// Used by the page (net.mjs), by relay.mjs and serve.mjs, and by the Cloudflare Worker: it needs only WebCrypto.
export const PASS_HEADER = 'x-relay-pass', KEY_HEADER = 'x-relay-key';   // not "authorization": a relay that allows headers by "*" would not allow that one
const te = new TextEncoder();
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from(String(h).match(/../g) || [], (x) => parseInt(x, 16));   // regex-ok: hex format
const sha256 = async (text) => hex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', te.encode(text))));

/** the address a pass is made for: scheme, host and port (a page may name a relay without the scheme, so it is read against the page's own) */
export const relayOrigin = (url) => new URL(url, globalThis.location?.href).origin;

/** this space's pass for the relay at `url` */
export async function passFor(spaceKeyHex, url) {
  const base = await globalThis.crypto.subtle.importKey('raw', unhex(spaceKeyHex), 'HKDF', false, ['deriveBits']);
  return hex(new Uint8Array(await globalThis.crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('eodb-relay-box/1'), info: te.encode(relayOrigin(url)) }, base, 256)));
}

/** the box a pass opens, or null when what was sent is not a pass. The relay keeps this, never the pass. */
export const boxOf = async (pass) => (/^[0-9a-f]{64}$/.test(pass || '') ? sha256(`eodb-box/1|${pass}`) : null);   // regex-ok: pass format

/** a shared file's object name: the one thing readable without a pass */
export const isFileName = (name) => /^blob\/[0-9a-f]{64}$/.test(name);   // regex-ok: object name format

/** was the owner key sent? Compared by fingerprint, so the time it takes says nothing about the key. */
export const isOwner = async (sent, ownerKey) => !!ownerKey && !!sent && (await sha256(sent)) === (await sha256(ownerKey));

/** the owner key of a person's own cloud, made from the secret its setup gave them: nothing more to type, and that secret is not sent with every put */
export const cloudOwnerKey = async (operatorToken) => sha256(`foldbase-cloud-owner/1|${operatorToken}`);

// WHO MAY REMOVE. Everybody who can read a space holds its key, so everybody holds its pass, a view-only link included: a pass opens a box for reading and for adding, and never for removing.
// Removing takes the KEEPER, which only the device that made the space can work out (it is made from that device's own key), for one relay and one space key. The put that starts a box carries the
// keeper's fingerprint, which the relay pins the first time it is told one and never changes; a removal carries the keeper itself. A box that was never told one is as boxes were before: its pass removes
// (a document's link and a portal keep a box of their own, whose pass is theirs alone).
export const KEEPER_HEADER = 'x-relay-keeper', PIN_HEADER = 'x-relay-keeper-pin';
export async function keeperFor(makerSeedHex, spaceKeyHex, url) {
  const base = await globalThis.crypto.subtle.importKey('raw', unhex(makerSeedHex), 'HKDF', false, ['deriveBits']);
  return hex(new Uint8Array(await globalThis.crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('eodb-relay-keeper/1'), info: te.encode(`${relayOrigin(url)}|${spaceKeyHex}`) }, base, 256)));
}
export const pinOf = async (keeper) => sha256(`eodb-keeper/1|${keeper}`);
/** the fingerprint a put asks to have pinned, or null when it sent none */
export const pinSent = (sent) => (/^[0-9a-f]{64}$/.test(sent || '') ? sent : null);   // regex-ok: fingerprint format
/** may a removal go ahead at a box pinned to `pin` (null: to nobody), given the keeper it sent? null when it may, else what to answer */
export async function noRemoving(pin, sent) {
  if (!pin) return null;
  if (!/^[0-9a-f]{64}$/.test(sent || '') || (await pinOf(sent)) !== pin) return { status: 403, why: KEEPER_ONLY };   // regex-ok: key format
  return null;
}
export const KEEPER_ONLY = 'only the device that made this space can remove anything of it from here';

export const NO_PASS = 'this relay needs the pass of a space';
export const OWNER_ONLY = 'this relay takes new spaces only from its owner';
