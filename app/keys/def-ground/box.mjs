// box.mjs: who may touch what on a blind relay. Each space has its own box there. A device opens it with a PASS made from the space key it already
// holds, so nothing is typed and nothing new goes in a link. The relay keeps objects under the pass's fingerprint: list, get and put see that box and no
// other. The pass cannot be turned back into the space key, and it is made for one relay address, so a relay that sees it can use it nowhere else.
//
// Two reads need no pass, on purpose: one shared file by its exact object name (a 256-bit keyed hash, which is what a file link carries), and a
// one-time pairing drop (the device collecting it holds nothing yet).
//
// A relay's owner may also set an OWNER KEY: then only a request carrying it can start a NEW box. Boxes that exist carry on without it.
//
// Used by the page (net.mjs), by relay.mjs and serve.mjs: it needs only WebCrypto and the portable signer (identity-pure.mjs), which runs the same everywhere this does.
import { provider as ED } from '../../vendor/pharos/identity-pure.mjs';
export const PASS_HEADER = 'x-relay-pass', KEY_HEADER = 'x-relay-key', STORE_HEADER = 'x-hyphae-store';   // not "authorization": a relay that allows headers by "*" would not allow that one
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

// WHO MAY REMOVE. Everybody who can read a space holds its key, so everybody holds its pass, a view-only link included: a pass opens a box for reading and for adding, and never for removing.
// Removing takes a CLAIM signed by the device that made the space. Its public half travels with every claim and is free to read (a view-only link's holder already has an equivalent public value in
// the join link: founders are not hidden from guests, only impersonated by them, which is what this stops); nobody else can produce a matching signature, because that takes the founder's own private
// key, which no link, pass or claim ever carries. Whichever valid claim FIRST names a box is the one every later request is checked against, so a forged claim with a made-up key only wins a race that
// starts the moment somebody else already holds the link; it can never forge the FOUNDER's own key once the founder's real claim has been seen, and a founder whose claim is then refused sees plainly
// that a DIFFERENT key already holds this box, not a silent failure indistinguishable from a dropped connection. A box that nobody ever claimed removes on the pass alone, as boxes did before claims
// existed (a document's link and a portal keep a box of their own, whose pass is theirs alone).
export const KEEPER_PUB_HEADER = 'x-relay-keeper-pub', KEEPER_SIG_HEADER = 'x-relay-keeper-sig';
const claimText = (box) => te.encode(`eodb-relay-keeper/2|${box}`);
/** the claim this device's root key makes for `box`: { pub, sig }, both hex. `rootPriv`/`rootPub` are the founder's own device key (engine.mjs's `root`): only the device holding `rootPriv` can make
 *  this, and `rootPub` is already public (every join link carries it, as `root`). */
export function claimFor(rootPriv, rootPub, box) { return { pub: rootPub, sig: ED.sign(rootPriv, claimText(box)) }; }
/** a claim sent on a request, read from its two headers and checked against `box`: the claim's public key, once its signature is verified — or null when it sent none, sent nonsense, or the
 *  signature does not check out. Never trust a pub without checking this: a pub alone proves nothing, the signature is what proves it was made by whoever holds that key's private half. */
export function claimSent(pub, sig, box) {
  if (!/^[0-9a-f]{64}$/.test(pub || '') || !/^[0-9a-f]{128}$/.test(sig || '')) return null;   // regex-ok: key/signature format
  return ED.verify(pub, claimText(box), sig) ? pub : null;
}
// ONE PERSON'S POOL (relay-pools.mjs): every box a person's devices put into is counted together. The pool key is the person's, the same on every merged device, and is for nothing else. What is sent for one box is good
// for that box only, so what one relay is sent adds nothing to a pool anywhere else.
export const POOL_HEADER = 'x-relay-pool';
const poolText = (box) => te.encode(`eodb-relay-pool/1|${box}`);
export const newPool = () => ED.generate();   // { pub, priv }
export const poolFor = (pool, box) => `${pool.pub}.${ED.sign(pool.priv, poolText(box))}`;
/** the pool a request proves, for this box, or null */
export function poolSent(header, box) { const m = /^([0-9a-f]{64})\.([0-9a-f]{128})$/.exec(header || ''); return m && ED.verify(m[1], poolText(box), m[2]) ? m[1] : null; }   // regex-ok: key/signature format
/** `fetcher`, saying the pool on every put that carries a pass. `pool()`: the person's key, or null while there is none */
export const pooled = (fetcher, pool) => async (url, init = {}) => {
  const k = init.method === 'PUT' && init.headers?.[PASS_HEADER] && pool(); if (!k) return fetcher(url, init);
  return fetcher(url, { ...init, headers: { ...init.headers, [POOL_HEADER]: poolFor(k, await boxOf(init.headers[PASS_HEADER])) } });
};

/** may a removal go ahead at a box claimed by `claimedPub` (null: by nobody), given the already-verified pub a request sent (claimSent), or none? null when it may, else what to answer */
export function noRemoving(claimedPub, sentPub) {
  if (!claimedPub) return null;
  if (!sentPub || sentPub !== claimedPub) return { status: 403, why: KEEPER_ONLY };
  return null;
}
export const KEEPER_ONLY = 'only the device that made this space can remove anything of it from here';

// LETTING ONE OBJECT GO. On a mailbox only its owner's token removes. So whoever puts an object may leave beside it the MARK of a release word, and whoever then shows the WORD may have that one object
// removed: its sender, and the reader who found the secret inside a sealed message. The word is made for one mailbox and one name, so it is worth nothing anywhere else; the box's pass alone is not enough.
export const RELEASE_HEADER = 'x-hyphae-release', WORD_HEADER = 'x-hyphae-release-word';
/** the word for the object `name` at the mailbox `url`; `secretHex` is 32 random bytes that only sender and reader hold */
export async function releaseWord(secretHex, url, name) {
  if (!/^[0-9a-f]{64}$/.test(secretHex || '')) throw new Error('a release secret is 32 bytes of hex');   // regex-ok: key format
  const base = await globalThis.crypto.subtle.importKey('raw', unhex(secretHex), 'HKDF', false, ['deriveBits']);
  return hex(new Uint8Array(await globalThis.crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('hyphae-release/1'), info: te.encode(await sha256(`${relayOrigin(url)}|${name}`)) }, base, 256)));
}
/** what lies beside the object: the word's fingerprint, or null for what is not a word */
export const releaseMark = async (word) => (/^[0-9a-f]{64}$/.test(word || '') ? sha256(`hyphae-release-mark/1|${word}`) : null);   // regex-ok: word format

// ONE SPACE'S TOKEN on a mailbox (mailbox/mailbox.mjs). The mailbox's own token opens all of it, so it never goes in a link: a link carries a token made from it, for one space's room there. 'use' lists,
// reads and adds; 'keep' also removes, and stays on the device that made the space. The mailbox knows both by its own token, so there is nothing to set up. A new token on the mailbox ends them all.
const SPACE_TOKEN = /^s-([0-9a-f]{32})-(use|keep)-([0-9a-f]{64})$/;   // regex-ok: token format
export async function spaceToken(token, id, may) {
  const key = await globalThis.crypto.subtle.importKey('raw', te.encode(token), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return `s-${id}-${may}-${hex(new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', key, te.encode(`foldbase-mailbox-space/1|${id}|${may}`))))}`;
}
export const isSpaceToken = (sent) => SPACE_TOKEN.test(sent || '');
/** { id, may } when `sent` is one of `token`'s, else null. Compared by fingerprint, so the time it takes says nothing about it. */
export async function spaceOfToken(sent, token) {
  const m = SPACE_TOKEN.exec(sent || ''); if (!m || !token) return null;
  return (await sha256(sent)) === (await sha256(await spaceToken(token, m[1], m[2]))) ? { id: m[1], may: m[2] } : null;
}

export const NO_PASS = 'this relay needs the pass of a space';
export const OWNER_ONLY = 'this relay takes new spaces only from its owner';
