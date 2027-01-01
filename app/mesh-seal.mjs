// mesh-seal.mjs: Foldbase's own lock on a message between two Foldbases over a MeshCore radio, inside the radio's. The radio's lock has a check of two bytes and a key that cannot be changed.
// Each Foldbase has a key pair of its own (X25519). The public half rides on messages until the other side shows that it has it; from then on every message is sealed, and none goes unsealed again.
//   keys    HKDF-SHA256 of the X25519 secret, salted with both public keys, one pair of keys for each direction
//   known   when the person says whose radio it is, the keys come from the secret of their private talk (pairs.mjs) in place of X25519. Nothing of it is ever sent by radio, so who holds a radio, or its
//           key, or the MeshCore app beside it, can neither read these nor write one; and no key that comes by radio is believed for that person any more
//   sealing the tag is HMAC-SHA256 over the head, the time and the words, cut to TAG bytes; the same tag starts AES-256-CTR (the SIV construction: nothing random has to be sent, and the
//           same words in another second look different)
// What it does not do: a key that is stolen opens what was sent before (no ratchet: on a radio messages are lost, and there is no room); that something was sent, when and how long, is still seen;
// the first key that comes is believed, since it comes inside the radio's own encryption. Made here of standard parts; nobody outside has checked it.
import { x25519 } from './vendor/pharos/vendor/noble-curves/ed25519.js';
import { toText, fromText } from './few-bytes.mjs';

export const SEAL = '\x7f';                  // a sealed message, or one that carries a key, begins with it. Nobody types it, the radio passes it on
export const TAG = 8, KEY = 32;
export const HEADS = 9, DATA = 8;            // the first number in it: 0 to 7 a message (below), DATA a piece of a Foldbase's changes (mesh-data.mjs)
const C = () => globalThis.crypto.subtle, enc = new TextEncoder(), dec = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(''), unhex = (s) => Uint8Array.from(s.match(/../g) || [], (x) => parseInt(x, 16));   // regex-ok: hex digits
const join = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
export const isKey = (k) => typeof k === 'string' && k.length === 64 && [...k].every((c) => '0123456789abcdef'.includes(c));
export function newKey() { const s = x25519.utils.randomSecretKey(); return { s: hex(s), k: hex(x25519.getPublicKey(s)) }; }

async function keysOut(secret, salt, info) {
  const b = new Uint8Array(await C().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(info) }, await C().importKey('raw', secret, 'HKDF', false, ['deriveBits']), 512));
  return { mac: await C().importKey('raw', b.slice(0, 32), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), key: await C().importKey('raw', b.slice(32), 'AES-CTR', false, ['encrypt', 'decrypt']) };
}
/** the keys for what `from` writes to `to` (public halves), made from my secret and their public half. noble refuses a public half that makes the secret zero */
const keysFor = (s, theirs, from, to) => keysOut(x25519.getSharedSecret(unhex(s), unhex(theirs)), join(unhex(from), unhex(to)), 'foldbase mesh message 1');
/** the same from what a private talk shares: { q, side }, for what the side `by` ('a' or 'b') writes */
const keysKnown = (q, by) => keysOut(unhex(q), enc.encode(by), 'foldbase mesh known 1');
const tagOf = async (mac, head, at, words) => new Uint8Array(await C().sign('HMAC', mac, join(Uint8Array.from([head, at & 255, (at >>> 8) & 255, (at >>> 16) & 255, (at >>> 24) & 255]), words))).slice(0, TAG);
const ctr = (tag) => ({ name: 'AES-CTR', counter: join(tag, new Uint8Array(16 - TAG)), length: 64 });
const same = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; };

/** bytes sealed with a key both have, TAG bytes longer and nothing else: for entries of a log (engine.mjs deltaFor). The same bytes look the same twice */
export async function sealShort(key, info, bytes) { const K = await keysOut(unhex(key), new Uint8Array(0), info), tag = await tagOf(K.mac, 0, 0, bytes); return join(tag, new Uint8Array(await C().encrypt(ctr(tag), K.key, bytes))); }
export async function openShort(key, info, b) { if (b.length < TAG) return null; const K = await keysOut(unhex(key), new Uint8Array(0), info), tag = b.slice(0, TAG), bytes = new Uint8Array(await C().decrypt(ctr(tag), K.key, b.subarray(TAG))); return same(tag, await tagOf(K.mac, 0, 0, bytes)) ? bytes : null; }

/* the head, one of HEADS: packed words or plain ones (0, 1), and sealed (0), sealed with the writer's key before it (2), or a key and words that are not sealed (4), or sealed with what a private talk shares (6) */
const inside = (air, mark) => (air[0] === mark ? [0, fromText(air.slice(1)).bytes()] : [1, enc.encode(air)]);
const outside = (plain, bytes, mark) => (plain ? dec.decode(bytes) : mark + toText(bytes));
/** `air`: as onAir gives it; mark: what a packed one begins with. mine: { s, k }; theirs: their public half, or null; give: put my public half on it; at: the second it is sent, which the radio sends along */
export async function seal(air, { mine, theirs, give, at, mark, known }) {
  const [plain, words] = inside(air, mark), key = give && !known ? unhex(mine.k) : new Uint8Array(0);
  if (known) { const K = await keysKnown(known.q, known.side), tag = await tagOf(K.mac, 6 + plain, at, words); return SEAL + toText(join(tag, new Uint8Array(await C().encrypt(ctr(tag), K.key, words))), [[6 + plain, HEADS]]); }
  if (!theirs) return SEAL + toText(join(unhex(mine.k), words), [[4 + plain, HEADS]]);
  const head = plain + (give ? 2 : 0), K = await keysFor(mine.s, theirs, mine.k, theirs), tag = await tagOf(K.mac, head, at, words);
  return SEAL + toText(join(key, tag, new Uint8Array(await C().encrypt(ctr(tag), K.key, words))), [[head, HEADS]]);
}
/** the most bytes `seal` can make of it: which bytes come out is chance, and it is a byte more for some */
export const most = (air, { theirs, give, mark, known }) => enc.encode(SEAL + toText(new Uint8Array(inside(air, mark)[1].length + (known ? TAG : theirs ? TAG + (give ? KEY : 0) : KEY)).fill(255), [[7, HEADS]])).length;
/** -> { air, k: the key that came with it, tag, by: if it was sealed, and to which of my keys } or { k, shut: true } when none of my keys opens it. mine: all of mine; theirs: the one they gave before; known: [{ q, side, pair }], what my private talks share. `pair`: the one that opened it */
export async function open(wire, { mine, theirs, at, mark, known = [] }) {
  let f, head, b; try { f = fromText(wire.slice(1)); head = f.take(HEADS); if (head === DATA) return { shut: true }; b = f.bytes(); } catch { return { shut: true }; }
  const plain = head & 1, kind = head >> 1; let k = null;
  if (kind === 3) {
    if (b.length >= TAG) for (const o of known) try { const K = await keysKnown(o.q, o.side === 'a' ? 'b' : 'a'), tag = b.slice(0, TAG), words = new Uint8Array(await C().decrypt(ctr(tag), K.key, b.subarray(TAG))); if (same(tag, await tagOf(K.mac, head, at, words))) return { air: outside(plain, words, mark), k: null, tag: hex(tag), pair: o }; } catch { /* not this talk's */ }
    return { shut: true };
  }
  if (kind) { if (b.length < KEY) return { shut: true }; k = hex(b.subarray(0, KEY)); b = b.subarray(KEY); }
  if (kind === 2) try { return { air: outside(plain, b, mark), k }; } catch { return { shut: true }; }
  if (b.length >= TAG && (k || theirs)) for (const m of mine) try {
    const K = await keysFor(m.s, k || theirs, k || theirs, m.k), tag = b.slice(0, TAG), words = new Uint8Array(await C().decrypt(ctr(tag), K.key, b.subarray(TAG)));
    if (same(tag, await tagOf(K.mac, head, at, words))) return { air: outside(plain, words, mark), k, tag: hex(tag), by: m.k };
  } catch { /* not this one */ }
  return { shut: true };      // a key that came with something that does not open is not believed
}

/* ---- after a handshake (mesh-shake.mjs) ----
   The keys are made from the same secret and both handshakes, so a side that holds another handshake opens nothing. The tag is as long as before, in two parts: CHECK bytes over the number, the time and
   what goes on the air, so it is from them; and the rest over the words as the writer meant them, so it was read right. Only the first right: from them, and not read right. Forging a message
   that is shown takes both. The number itself is not sent: the reader tries the ones it may be. */
const CHECK = 5, READ = TAG - CHECK;
export const AHEAD = 64;                     // typed gap: so many messages in a row may be lost and the next still opens
const four = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const mac = async (key, n, ...parts) => new Uint8Array(await C().sign('HMAC', key, join(...parts))).slice(0, n);
/** lock: { known } or { mine, theirs }; out: what I write, else what they write */
const secretOf = ({ known, mine, theirs }, out) => (known ? [unhex(known.q), enc.encode((known.side === 'a') === out ? 'a' : 'b')] : [x25519.getSharedSecret(unhex(mine.s), unhex(theirs)), out ? join(unhex(mine.k), unhex(theirs)) : join(unhex(theirs), unhex(mine.k))]);
const keysAfter = (lock, { mine, theirs }, out) => { const [s, salt] = secretOf(lock, out); return keysOut(s, join(salt, unhex(out ? mine.p : theirs.p), unhex(out ? theirs.p : mine.p)), 'foldbase mesh shaken 1'); };
/** a handshake (hex) sealed for the other side */
export async function sealShake(lock, p, at) { const [s, salt] = secretOf(lock, true), K = await keysOut(s, salt, 'foldbase mesh shake 1'), b = unhex(p), tag = await tagOf(K.mac, 0, at, b); return join(tag, new Uint8Array(await C().encrypt(ctr(tag), K.key, b))); }
/** -> { p, tag }, or null when none of `locks` opens it */
export async function openShake(locks, b, at) {
  if (b.length <= TAG) return null;
  for (const lock of locks) try { const [s, salt] = secretOf(lock, false), K = await keysOut(s, salt, 'foldbase mesh shake 1'), tag = b.slice(0, TAG), p = new Uint8Array(await C().decrypt(ctr(tag), K.key, b.subarray(TAG))); if (same(tag, await tagOf(K.mac, 0, at, p))) return { p: hex(p), tag: hex(tag) }; } catch { /* not this one */ }
  return null;
}
/** air: as it is packed, or the text itself; text: what it says; way: { mine, theirs }, the two handshakes */
export async function sealAfter(air, text, { lock, way, no, at, mark }) {
  const [plain, words] = inside(air, mark), head = plain + (lock.known ? 6 : 0), K = await keysAfter(lock, way, true), n = Uint8Array.from([...four(at), ...four(no)]);
  const meant = await mac(K.mac, READ, Uint8Array.from([32]), n, enc.encode(text)), tag = join(await mac(K.mac, CHECK, Uint8Array.from([16 + head]), n, meant, words), meant);
  return SEAL + toText(join(tag, new Uint8Array(await C().encrypt(ctr(tag), K.key, words))), [[head, HEADS]]);
}
/** ways: the handshakes it may have gone under; came(way): Map of the numbers that came. -> { air, way, no, tag, right(text) }, or null: not one of these */
export async function openAfter(wire, { locks, ways, came, at, mark }) {
  let head, b; try { const f = fromText(wire.slice(1)); head = f.take(HEADS); b = f.bytes(); } catch { return null; } if (b.length < TAG || ![0, 1, 6, 7].includes(head)) return null;
  const tag = b.slice(0, TAG), meant = tag.slice(CHECK), t = Uint8Array.from(four(at));
  for (const lock of locks) { if (!!lock.known !== head > 1) continue; for (const way of ways) {
    let K; try { K = await keysAfter(lock, way, false); } catch { continue; } const words = new Uint8Array(await C().decrypt(ctr(tag), K.key, b.subarray(TAG))), had = came(way), top = Math.max(0, ...had.keys()), first = Math.max(1, top - AHEAD);
    for (let i = 1; i <= AHEAD + top + 1 - first; i++) {      // the next one first, then those that were lost, or lie behind
      const no = i <= AHEAD ? top + i : top + 1 - (i - AHEAD), n = join(t, Uint8Array.from(four(no))); if (!same(tag.subarray(0, CHECK), await mac(K.mac, CHECK, Uint8Array.from([16 + head]), n, meant, words))) continue;
      return { air: head & 1 ? dec.decode(words) : mark + toText(words), way, no, tag: hex(tag), missed: Math.max(0, no - top - 1), right: async (text) => same(meant, await mac(K.mac, READ, Uint8Array.from([32]), n, enc.encode(text))) };
    }
  } }
  return null;
}
