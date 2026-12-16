// reseal.mjs: the Resealer (REC·Figure). Lock ONE object so that only the readers named for it can open it, and lock it again, for fewer readers, without touching the network's key. Pure: bytes in, bytes out, no routes,
// no engine. The design, and what the engine would have to change, is SCOPES.md in this folder.
//
// THE SHAPE. A lock has a key `L` of its own (32 random bytes, made here and never returned or written). The object is sealed in the ordinary envelope (envelope.mjs) under `L`, marked with `L`'s own tag key like any other,
// so it is read by the same code (`lockHandle` gives a lock's key as the envelope takes it). The lock's id, a hash of `L`, is in the card and no longer on the object. `L` exists only as WRAPS, one for each reader, made by a function the caller gives for that reader: the engine's own `sealFor` to
// a device's box key (`deviceWrap`), or a person's own secret (recovery.mjs `wrapLink`, as keylogin.mjs does). A wrap is bytes this file does not look inside. The wraps travel in a CARD: the lock's id, which number it is
// (`gen`), the lock it replaces (`prev`), the object's name, the address it is for, the time, the wraps (sorted, and with no name of a reader on them: a reader tries each), and a signature by whoever made it.
//
// WHAT COUNTS. A card counts if it is whole, signed by the key it names, made for this network, and that key held read AND grant on the card's address at the card's own time (`mayRelock`): re-locking decides who reads,
// which is what the grant right is. The newest lock is read the way the kind says (LOCK_KIND, `latest: 'descent'`): a card that no other counting card cites is a head, and two heads are two heads (`heads`). Who is wrapped
// to is asked of access.mjs, not typed: `readersOf` is `canRead`, which was written for exactly this and which no code in the app called until now (one test of the vendored copy does).
//
// WHAT IT DOES NOT DO, said so it is not assumed.
//  - It takes nothing back. A reader that opened a lock still has its key and the bytes; a copy of the old object opens for it. Only erasing the old object from the places that hold it (the Eraser) removes the bytes.
//  - The FIRST lock of an object sealed under the network's key leaves that original where it is. Everyone who holds the network key still opens the original, until it is erased.
//  - It cannot stop a reader from passing its key on, and it cannot tell who a wrap is for: that is the point of a card with no names, and it is why the owner's own device has to keep the list of who each lock was made for.
//  - A card's time is its writer's own clock, as an entry's is. A card by a key whose right to lock has a start or an end therefore counts only when a log entry that holds it counts (access.mjs: a standing key signed for that entry). A revoked grant takes the card with it (the grant is gone, not only its later cards).
//  - Not built, and said as typed tests: where a card is kept, the engine reading a locked object, the device signing a card, locking again after a removal, a sweep when a lease ends. Nothing in the engine calls this file.
//  - This file is not exported by index.mjs: it needs envelope.mjs, which is Hyphae's by the plan and pure, but still sits in app/ (the seam test would refuse it). One path changes when envelope.mjs moves.
import * as E from '../keys/ins-figure/envelope.mjs';
import * as A from '../vendor/pharos/access.mjs';
import { signBytes, verifyBytes, isLine } from '../vendor/pharos/identity.mjs';
import { LOCK_KIND } from './kinds.mjs';

const te = new TextEncoder(), td = new TextDecoder();
export const LOCK_VERSION = 1;
export { LOCK_KIND };
export class LockError extends Error { constructor(code, message) { super(message); this.name = 'LockError'; this.code = code; } }
const bad = (code, message) => { throw new LockError(code, message); };

const HEXCH = '0123456789abcdef', B64CH = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const hex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => { const out = new Uint8Array(s.length >> 1); for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(2 * i, 2 * i + 2), 16); return out; };
const b64u = (u) => { let s = ''; for (const b of u) s += String.fromCharCode(b); return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', ''); };
const unb64u = (t) => { const p = String(t).replaceAll('-', '+').replaceAll('_', '/'); return Uint8Array.from(atob(p + '==='.slice((p.length + 3) % 4)), (c) => c.charCodeAt(0)); };
const concat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const isHex = (v, n) => typeof v === 'string' && v.length === n && Array.from(v).every((c) => HEXCH.includes(c));
const clear = (v) => typeof v === 'string' && v !== '' && isLine(v) && !v.includes('\r');
const isTime = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString() === v;   // one way to write a time, so that a later one sorts later as text, which is how access.mjs compares

const HANDLES = new WeakMap();
const keyOf = async (L) => { const k = await crypto.subtle.importKey('raw', L, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']); HANDLES.set(k, { key: k, tag: E.tagKeyOf(hex(L)) }); return k; };
/** a lock's key as the envelope takes it (with its tag key, where it was made here); `lock` is the lock's id, for an object from before ids came off the front */
export const lockHandle = (key, lock = null) => ({ ...(HANDLES.get(key) || { key }), epoch: lock ? unhex(lock) : null });
/** the id of a lock: a hash of its key under a name of its own, so it names the lock and gives nothing of the key (and is not mistaken for an epoch key's id) */
const lockIdOf = async (L) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(`eodb-lockid/1|${hex(L)}`))).subarray(0, E.EPOCH_LEN));

// ---- the card ----------------------------------------------------------------------------------------------------------------------------------------------------
const FIELDS = ['v', 'space', 'addr', 'name', 'from', 'lock', 'gen', 'prev', 'at', 'wraps', 'by', 'sig'];
/** the text that is signed: a field to a line, nothing escaped, so a value holding a newline is never accepted (the same rule as a capability's) */
const cardText = (c) => `eodb-lock/${c.v}\n${c.space}\n${c.addr}\n${c.name}\n${c.from || ''}\n${c.lock}\n${c.gen}\n${c.prev || ''}\n${c.at}\n${c.wraps.join(',')}\n${c.by}`;
/** the statement a device's own key signs to make a card: tag, lock id, generation, signer. The engine holds no raw private key to sign with — its device key signs only fixed statements (signStatement `hyphae-lock/1`) — so an engine-made card carries this statement's signature where a hand-made card carries cardText's. Either way the card still counts only for read and grant holders. */
export const lockText = (lock, gen, by) => `hyphae-lock/1\n${lock}\n${gen}\n${by}`;
/** the card that counts, written where cards live: the log, under the lock kind. The engine calls this instead of naming the kind itself (its ratchet counts every line that names a kind; the knowledge belongs with the card). */
export const appendCard = (space, card) => space.append(LOCK_KIND.op, card);
/** the first field of a card that is not safe to sign or not in its one form, or null */
function unclear(c) {
  if (c.v !== LOCK_VERSION) return 'v';
  for (const k of ['space', 'addr', 'name']) if (!clear(c[k])) return k;
  if (c.from !== null && !clear(c.from)) return 'from';
  if (!isHex(c.lock, 2 * E.EPOCH_LEN)) return 'lock';
  if (!Number.isInteger(c.gen) || c.gen < 1) return 'gen';
  if (c.prev !== null && !isHex(c.prev, 2 * E.EPOCH_LEN)) return 'prev';
  if (!isTime(c.at)) return 'at';
  if (!Array.isArray(c.wraps) || !c.wraps.length || !c.wraps.every((w) => typeof w === 'string' && w !== '' && Array.from(w).every((ch) => B64CH.includes(ch))) || !c.wraps.every((w, i) => i === 0 || c.wraps[i - 1] < w)) return 'wraps';
  if (!isHex(c.by, 64)) return 'by';
  if (!isHex(c.sig, 128)) return 'sig';
  return null;
}
/** the wraps of a card, as bytes */
export const wrapsOf = (card) => card.wraps.map(unb64u);
export const cardBytes = (card) => te.encode(JSON.stringify(card));
export const cardFrom = (bytes) => JSON.parse(td.decode(bytes));
/** what a card shows to anyone who holds it: how many readers, how long each wrap is, and the lengths: the same object and readers always give the same one */
export const shapeOf = (card, object = null) => ({
  fields: Object.keys(card).sort(), wraps: card.wraps.length, wrapLengths: wrapsOf(card).map((w) => w.length), sorted: card.wraps.every((w, i) => i === 0 || card.wraps[i - 1] < w),
  lockLength: card.lock.length, objectLength: object ? object.length : null,
});

// ---- locking and opening --------------------------------------------------------------------------------------------------------------------------------------------
/**
 * Lock `plain` for `readers`, each a function `(secret: Uint8Array(32)) => wrap bytes` that seals it to one reader. Returns { object, card }: the object to put at `name` (it is bound to that name and to `aad`, the kind of
 * object it is, as every envelope is) and the card to keep with it. With `prev` (the card of the lock this one replaces) it is the next one: `gen` is one more and `prev` cites it. `sign` is { pub, priv }.
 * A lock nobody could open is never made: no readers, a reader that cannot wrap, an empty wrap, and a result that does not open are all errors, and none of them leaves a reader out without a word.
 */
export async function lockObject(plain, { space, addr, name, from = null, aad, readers, prev = null, sign, at = new Date().toISOString() } = {}) {
  if (!(plain instanceof Uint8Array)) bad('BAD_LOCK', 'lock bytes, not text');
  if (typeof aad !== 'string' || !aad) bad('BAD_LOCK', 'say what kind of object this is (aad)');
  if (!sign || !isHex(sign.pub, 64) || (typeof sign.priv !== 'string' && typeof sign.statement !== 'function')) bad('BAD_LOCK', 'a card is signed by a key, or by a statement only its device key may sign');
  if (prev !== null && !(prev && Number.isInteger(prev.gen) && isHex(prev.lock, 2 * E.EPOCH_LEN))) bad('BAD_LOCK', 'prev is the card of the lock this one replaces');
  const gen = prev ? prev.gen + 1 : 1, head = { v: LOCK_VERSION, space, addr, name, from, lock: '0'.repeat(2 * E.EPOCH_LEN), gen, prev: prev ? prev.lock : null, at, wraps: ['A'], by: sign.pub, sig: '0'.repeat(128) };
  const field = unclear(head); if (field) bad('BAD_LOCK', `${field} cannot be signed: text with no newline, in its one form`);
  if (!Array.isArray(readers) || !readers.length) bad('NO_READERS', 'a lock needs at least one reader, or nobody could open it');
  const L = crypto.getRandomValues(new Uint8Array(32));
  try {
    const lock = await lockIdOf(L), key = await keyOf(L), object = await E.seal(plain, { ...lockHandle(key), aad, name }), wraps = [];
    for (const wrap of readers) {
      let w; try { w = await wrap(new Uint8Array(L)); } catch (e) { bad('BAD_READER', `a reader could not be wrapped to: ${String(e && e.message || e)}`); }
      if (!(w instanceof Uint8Array) || !w.length) bad('BAD_READER', 'a reader gave no wrap');
      wraps.push(b64u(w));
    }
    wraps.sort();
    const card = { ...head, lock, wraps };
  card.sig = typeof sign.statement === 'function'
    ? await sign.statement(lockText(card.lock, card.gen, card.by))
    : signBytes(sign.priv, te.encode(cardText(card)));
    const back = await E.open(object, { ring: [lockHandle(key)], aad, name });
    if (!back || !same(back, plain)) bad('NOT_OPENABLE', 'the lock made does not open: nothing is returned');
    return { object, card };
  } finally { L.fill(0); }
}

/** open a locked object: `unwrap(wrapBytes)` is the reader's own, and gives back the 32 bytes or nothing; each wrap in the card is tried, and a key that is not this lock's (another object's wrap, a made-up answer) is not used. null if nothing opens. */
export async function openLocked(object, card, { unwrap, aad, name } = {}) {
  try {
    if (!(object instanceof Uint8Array) || !card || !Array.isArray(card.wraps) || typeof unwrap !== 'function' || object.length < E.OVERHEAD) return null;
    for (const w of card.wraps) {
      let L; try { L = await unwrap(unb64u(w)); } catch (e) { continue; }
      if (!(L instanceof Uint8Array) || L.length !== 32 || await lockIdOf(L) !== card.lock) continue;
      const key = await keyOf(L), plain = await E.open(object, { ring: [lockHandle(key, card.lock)], aad, name: name === undefined ? card.name : name });
      if (plain) return plain;
    }
    return null;
  } catch (e) { return null; }
}

/** the ring the engine reads a locked object with: from the `lock=` cards it holds, the ones this device's own key can unwrap give a lock id to the key of that lock. A card whose wraps this device cannot
 *  open (a reader who was withdrawn, or another reader's card) is simply not in the ring, so an object it must not read stays closed. Returns Map<lock id hex, CryptoKey>. */
export async function lockRing(cards, { unwrap } = {}) {
  const ring = new Map();
  if (typeof unwrap !== 'function') return ring;
  for (const card of cards || []) {
    if (!card || typeof card.lock !== 'string' || !Array.isArray(card.wraps)) continue;
    for (const w of card.wraps) {
      let L; try { L = await unwrap(unb64u(w)); } catch (e) { continue; }
      if (!(L instanceof Uint8Array) || L.length !== 32 || await lockIdOf(L) !== card.lock) continue;
      ring.set(card.lock, await keyOf(L));
      break;
    }
  }
  return ring;
}

/** lock an object again: open it with the reader's own key, and make the next lock for `readers` (who are the readers NOW) at `next.name`. null if this reader cannot open it: only a reader of the old lock can lock it again. */
export async function relock(object, card, { unwrap, aad, name, next, readers, sign, at } = {}) {
  if (!next || typeof next.name !== 'string') bad('BAD_LOCK', 'say what the new object is called (next.name)');
  const plain = await openLocked(object, card, { unwrap, aad, name }); if (!plain) return null;
  return lockObject(plain, { space: card.space, addr: card.addr, name: next.name, from: card.name, aad, readers, prev: card, sign, at });
}

// ---- who counts ----------------------------------------------------------------------------------------------------------------------------------------------------------
/** why a card does not count, or null if it does: `may(pub, addr, at, card)` says whether that key may lock that address at that time, with that card (`mayFrom` over a log) */
export function cardWhy(card, { space, may } = {}) {
  if (!card || typeof card !== 'object' || Array.isArray(card)) return 'not a card';
  const keys = Object.keys(card); if (keys.length !== FIELDS.length || !FIELDS.every((k) => keys.includes(k))) return 'not a card: its fields are not the card\'s';
  const field = unclear(card); if (field) return `${field} is not in its one form`;
  if (card.space !== space) return 'made for another network';
  const hand = verifyBytes(card.by, te.encode(cardText(card)), card.sig);
  const self = !hand && verifyBytes(card.by, te.encode(lockText(card.lock, card.gen, card.by)), card.sig);
  if (!hand && !self) return 'not signed by the key it names';
  if (typeof may !== 'function' || may(card.by, card.addr, card.at, card) !== true) return 'its signer did not hold read and grant there and then';
  return null;
}
export const cardOk = (card, o) => cardWhy(card, o) === null;

/** the newest lock of each object, by descent: the cards that count and that no other counting card cites. A card that claims a place in a chain it does not fit (a number that is not one more, another address) is dropped, and so is one that cites a dropped card. Two heads are both returned: nothing picks one. */
export function heads(cards, { space, may } = {}) {
  const valid = (cards || []).filter((c) => cardOk(c, { space, may })), all = new Map(valid.map((c) => [c.lock, c]));
  let live = valid;
  for (let changed = true; changed;) {
    changed = false;
    const by = new Map(live.map((c) => [c.lock, c]));
    const fits = live.filter((c) => { if (c.prev === null) return c.gen === 1; if (c.gen < 2) return false; const p = by.get(c.prev); return p ? c.gen === p.gen + 1 && c.addr === p.addr : !all.has(c.prev); });   // a lock it cites that is held and out is out for it too; one not held is not judged
    if (fits.length !== live.length) { live = fits; changed = true; }
  }
  const cited = new Set(live.map((c) => c.prev).filter(Boolean));
  return live.filter((c) => !cited.has(c.lock)).sort((x, y) => y.gen - x.gen || (x.lock < y.lock ? -1 : 1));
}

// ---- access: who is a reader, and who may lock ----------------------------------------------------------------------------------------------------------------------------
const inScope = (scope, addr) => scope.some((p) => p === '*' || (addr !== '*' && addr.startsWith(p)));
const now = () => new Date().toISOString();
/** of `candidates` (each { pub, ... }), those that hold a read capability covering `addr` at `at`: the question access.mjs `canRead` was written for. A lease that ended, was revoked, or covers another area leaves its holder out. */
export const readersOf = (h, candidates, addr, { roots = {}, at = now() } = {}) => candidates.filter((c) => A.canRead(h, c.pub, addr, { roots, at }));
/** the question "may this key lock this address at this time" over ONE reading of the log: `mayFrom(h, roots)` reads the standing capabilities once, the first time it is asked, and answers as many times as it is asked (a batch of cards, a sweep). It does not see a change made to the log afterwards. A root may; any other key must hold BOTH read and grant over the address then. A delegation that was wider than its grantor's, and everything delegated from a revoked grant, is already out of `verifyAccess`.
 *  Asked about a CARD (the fourth argument, as `cardWhy` does), `at` is that card's own word, so a capability with dates is not enough by itself: the card must also be held by a lock entry that counts. `entriesOf(h)` is how the caller's core lists the log; without it no such card counts. */
export function mayFrom(h, roots = {}, entriesOf = () => []) {
  let read = null, held = null;
  const said = (c) => `${cardText(c)}\n${c.sig}`;
  const counted = (card) => (held ||= new Set(entriesOf(h).filter((e) => e.kind === LOCK_KIND.kind && read.counted.has(e.id) && e.body && !unclear(e.body)).map((e) => said(e.body)))).has(said(card));
  return (pub, addr, at = now(), card = null) => !!roots[pub] || (read ||= A.verifyAccess(h, { roots })).caps.some((c) => c.subject === pub && c.rights.includes('read') && c.rights.includes('grant') && inScope(c.scope, addr) && (!c.from || at >= c.from) && (!c.until || at <= c.until) && (!card || !(c.from || c.until) || counted(card)));
}
/** may `pub` lock `addr` at `at`, by the log as it is now (one reading for one question: for many, use `mayFrom`) */
export const mayRelock = (h, pub, addr, { roots = {}, at = now() } = {}) => mayFrom(h, roots)(pub, addr, at);

// ---- a device as a reader -------------------------------------------------------------------------------------------------------------------------------------------------
const EPH = 65, IV = 12, TAG = 16;   // the older wrap: an uncompressed P-256 point, an IV, and AES-GCM
// The hybrid wrap (app/keys/con-figure/pq-wrap.mjs, suite "xw1") is written "XW1" | KEM ciphertext (1120) | IV | AES-GCM, as that file describes it. A P-256 point starts with 0x04, so the two cannot be taken for each other.
// (The numbers are repeated here, not imported: this folder loads no Foldbase file but the envelope. app/test/pq-wired.test.mjs round-trips a hybrid device through deviceWrap, so it fails if they drift.)
const XW1 = Uint8Array.of(0x58, 0x57, 0x31), KEM_CT = 1120;
/** the engine's own sealing to a device, for `space`: `to(boxHex)` is the reader function for the device whose box key that is, `unwrap` is this device's. Nothing here keys anything; it only changes the shape of `sealFor` and `openSealed`. */
export const deviceWrap = (space) => ({
  to: (box) => async (secret) => { const w = await space.sealFor(box, hex(secret)); return w.s === 'xw1' ? concat(XW1, unhex(w.eph), unhex(w.iv), unhex(w.ct)) : concat(unhex(w.eph), unhex(w.iv), unhex(w.ct)); },
  unwrap: async (bytes) => {
    try {
      if (!(bytes instanceof Uint8Array)) return null;
      const hybrid = bytes.length >= XW1.length + KEM_CT + IV + TAG && XW1.every((b, i) => bytes[i] === b);
      if (!hybrid && bytes.length < EPH + IV + TAG) return null;
      const from = hybrid ? XW1.length : 0, eph = hybrid ? KEM_CT : EPH;
      const w = { eph: hex(bytes.subarray(from, from + eph)), iv: hex(bytes.subarray(from + eph, from + eph + IV)), ct: hex(bytes.subarray(from + eph + IV)) };
      const L = unhex(await space.openSealed(hybrid ? { s: 'xw1', ...w } : w));
      return L.length === 32 ? L : null;
    } catch (e) { return null; }
  },
});
