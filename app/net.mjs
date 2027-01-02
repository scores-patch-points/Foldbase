// net.mjs: how a space reaches other browsers. Two pieces, both small:
//   httpCarrier(url)        list / get / putNew against a blind relay (relay.mjs), the carrier interface the pharos sync code already uses
//   sealedCarrier(c, key)   everything put on the carrier is AES-256-GCM encrypted first, bound to its object name; what comes back is decrypted and
//                           checked. The relay (or whoever runs it) sees object names, sizes and timing, never contents.
// Nothing here names or assumes a particular server: the relay address is data in the share link.
import { PharosError, sha256 } from './vendor/pharos/core.mjs';
import { PASS_HEADER, STORE_HEADER, KEEPER_PUB_HEADER, KEEPER_SIG_HEADER, KEY_HEADER, POOL_HEADER, OWNER_ONLY, RELEASE_HEADER, WORD_HEADER, passFor, boxOf, releaseWord, releaseMark } from './keys/def-ground/box.mjs';
import { paying } from './relay-work.mjs';
import { seal as sealEnvelope, open as openEnvelope, fits as tagFits, tagKeyOf, EPOCH_LEN, OVERHEAD } from './keys/ins-figure/envelope.mjs';
import { BUCKETS, bucketFor, padTo } from './commons-cover.mjs';
const te = new TextEncoder();
const httpErr = (r, what) => Object.assign(new Error(`relay ${what} failed: ${r.status}`), { status: r.status });
// a route that is down must fail fast, not hang the whole sync: every request aborts after a short wait; one sending a large body is given
// longer, enough for 32 KB a second (typed gap: a hand-set rate). A caller whose way is slower by nature (Tor) gives a longer wait (`waitMs`).
const TIMEOUT_MS = 5000;
// The answer's body is read under limits too, or headers followed by silence (or by bytes that never end) would hold the caller for ever. No gap between pieces of it over 3 x `waitMs`; the whole no slower
// than about 1 KB a second after that; never longer than 15 minutes; never more than 96 MB, over the largest object a mailbox takes (typed gaps: all hand-set).
export const BODY = Object.freeze({ most: 96 * 1024 * 1024, longest: 15 * 60_000 });
const fetchT = async (u, opts = {}, waitMs = TIMEOUT_MS) => {
  const c = new AbortController(); let t = setTimeout(() => c.abort(), waitMs + Math.ceil((opts.body?.byteLength || 0) / 32));
  try {
    const r = await fetch(u, { ...opts, signal: c.signal });
    if (!r.body?.getReader) return r;
    const from = Date.now(), reader = r.body.getReader(), parts = [], gap = 3 * waitMs; let got = 0;
    const arm = () => { clearTimeout(t); t = setTimeout(() => c.abort(), Math.max(0, Math.min(gap, from + Math.min(BODY.longest, gap + got) - Date.now()))); };
    const as = { status: r.status, statusText: r.statusText, headers: r.headers };
    try {
      for (arm(); ; arm()) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; if (got > BODY.most) { c.abort(); throw new Error('the answer is larger than anything asked for here'); } }
    } catch (e) {
      if (c.signal.aborted) throw e;   // our own limit: the route is given up
      // the line broke after the headers came, so the request had arrived: what broke is told to whoever reads the body, never to the caller's fallbacks, which would send the request again without its pass
      return new Response(new ReadableStream({ start: (s) => s.error(e) }), as);
    }
    const body = new Uint8Array(got); let at = 0; for (const p of parts) { body.set(p, at); at += p.length; }
    return new Response(body, as);
  } finally { clearTimeout(t); }
};

// `spaceKey` (hex) opens this space's own box on the relay (box.mjs); without it only a shared file can be read there. `ownerKey()` gives the key a relay
// may ask for before it starts a new box. `keeper()` gives what lets this device remove from the box, or null on a device that may not (box.mjs).
export function httpCarrier(base, { spaceKey, ownerKey, keeper, pool, waitMs, near } = {}) {
  const url = (p) => ((near && near()) || base).replace(/\/+$/, '') + p;   // `near`: a shorter way to the same relay, where this computer is the one that runs it. What opens a box is made from `base` all the same
  let pass = null, plain = false;
  const call = async (p, opts = {}) => {
    const headers = { ...opts.headers, ...(spaceKey ? { [PASS_HEADER]: await (pass ||= passFor(spaceKey, base)) } : {}) }, key = opts.method === 'PUT' && ownerKey && ownerKey();
    if (key) headers[KEY_HEADER] = key;
    const mine = opts.method === 'PUT' && spaceKey && pool ? await pool() : null; if (mine) headers[POOL_HEADER] = mine;   // whose room it is counted in (relay-pools.mjs)
    if (plain) { const r = await fetchT(url(p), opts, waitMs); if (r.status !== 401) return r; plain = false; }   // 401: it has boxes now
    const k = keeper && (opts.method === 'PUT' || opts.method === 'DELETE') ? await keeper() : null;   // { pub, sig }: the same claim on a put (so a box is claimed from its first write on) and a delete
    const kept = k ? { [KEEPER_PUB_HEADER]: k.pub, [KEEPER_SIG_HEADER]: k.sig } : null;
    try {
      if (!kept) return await fetchT(url(p), { ...opts, headers }, waitMs);
      try { return await fetchT(url(p), { ...opts, headers: { ...headers, ...kept } }, waitMs); }
      catch (e) { if (e.name !== 'TypeError') throw e; return await fetchT(url(p), { ...opts, headers }, waitMs); }   // a cloud of someone's own from before keepers allows only some headers
    }
    catch (e) {
      // a cloud of someone's own from before boxes allows only some headers, so a browser stops a request carrying the pass before sending it: ask it the
      // old way. Nothing is given away by this: a relay with boxes allows the header, and refuses what comes without it.
      if (!spaceKey || e.name !== 'TypeError') throw e;
      const r = await fetchT(url(p), opts, waitMs); plain = r.status !== 401;
      if (!plain) throw e;   // it has boxes, so the pass was never what stopped the first one: the line broke. That is told, not a 401 for a pass left out here
      return r;
    }
  };
  return {
    async list() { const r = await call('/o'); if (!r.ok) throw httpErr(r, 'list'); return r.json(); },
    async get(name) { const r = await call('/o/' + encodeURIComponent(name)); if (r.status === 404) return null; if (!r.ok) throw httpErr(r, 'get'); return new Uint8Array(await r.arrayBuffer()); },
    async del(name) { const r = await call('/o/' + encodeURIComponent(name), { method: 'DELETE' }); if (!r.ok) throw httpErr(r, 'delete'); },   // only a key object may be removed
    /** ask the relay to forget this space: it erases the box this pass opens. A request, not a proof; a relay on older code answers 405 and keeps it. */
    async erase({ keepFiles = false } = {}) { const r = await call(keepFiles ? '/o?files=keep' : '/o', { method: 'DELETE' }); if (!r.ok) throw httpErr(r, 'erase'); },
    async putNew(name, bytes, { again } = {}) {
      // a relay that anyone may put into can ask for work first (relay-work.mjs): it is done here, and the put sent again
      const r = await paying((headers) => call('/o/' + encodeURIComponent(name), { method: 'PUT', body: bytes, headers }), async () => ({ box: await boxOf(await (pass ||= passFor(spaceKey, base))), name, size: bytes.length }), again);
      if (r.status === 409) throw Object.assign(new Error(`${name} exists with different bytes; carriers never overwrite`), { status: 409 });
      if (r.status === 403) throw Object.assign(new Error(OWNER_ONLY), { status: 403 });
      if (r.status === 507) throw Object.assign(new Error(await r.text().catch(() => 'this relay is full')), { status: 507 });   // full, not too big: never a reason to send smaller pieces (relay limits, limits.mjs)
      if (!r.ok) throw httpErr(r, 'put');
    },
  };
}

// mailboxCarrier(base, token): the same three calls against a mailbox server (app/mailbox/mailbox.mjs): objects at /v1/objects/<name>, a list at /v1/list.
// The token, if any, goes in an Authorization header (never in a URL). A route is written  mailbox:<base url>#<token>  : the part after # is the token.
export function mailboxCarrier(base, token, { waitMs, spaceKey, myStore, pool } = {}) {
  const root = base.replace(/\/+$/, '');
  let pass = null;
  // with no token, a mailbox nobody owns shows only the box this pass opens (keys/def-ground/box.mjs). `spaceKey`: hex, or a function giving it once there is one.
  const headed = async () => { if (token) return { authorization: `Bearer ${token}` }; const k = typeof spaceKey === 'function' ? spaceKey() : spaceKey; return k ? { [PASS_HEADER]: await (pass ||= passFor(k, base)) } : {}; };
  const path = (name) => name.split('/').map(encodeURIComponent).join('/');      // slashes stay slashes: names are paths
  const bad = (r, what) => Object.assign(new Error(r.status === 401 ? `mailbox ${what}: the token was refused` : r.status === 413 ? `mailbox ${what}: full or too large` : r.status === 503 ? `mailbox ${what}: still connecting, try again soon` : `mailbox ${what} failed: ${r.status}`), { status: r.status });
  // `myStore` (https://host#token): a store of one's own, offered in return (commons-reciprocity.mjs). That store is told, with its token, that it is this box's; the store being used is told only its address.
  let offered = null;
  const offering = async (headers) => {
    const k = typeof spaceKey === 'function' ? spaceKey() : spaceKey;
    if (token || !myStore || !k || !/^(https:|http:\/\/(127\.0\.0\.1|localhost)[:/#])/.test(myStore)) return {};   // regex-ok: its token is not sent in clear
    const { base: own, token: secret } = parseMailboxRoute(`mailbox:${myStore}`), at = own.replace(/\/+$/, '');
    offered ||= fetchT(`${at}/v1/vouch/${await boxOf(headers[PASS_HEADER])}`, { method: 'PUT', headers: { authorization: `Bearer ${secret}` } }, waitMs).then((r) => r.ok).catch(() => false);
    if (await offered) return { [STORE_HEADER]: at };
    offered = null; return {};
  };
  return {
    async list() { const r = await fetchT(`${root}/v1/list`, { headers: await headed() }, waitMs); if (!r.ok) throw bad(r, 'list'); return (await r.json()).objects.map((o) => o.name); },
    async get(name) { const r = await fetchT(`${root}/v1/objects/${path(name)}`, { headers: await headed() }, waitMs); if (r.status === 404) return null; if (!r.ok) throw bad(r, 'get'); return new Uint8Array(await r.arrayBuffer()); },
    async del(name) { const r = await fetchT(`${root}/v1/objects/${path(name)}`, { method: 'DELETE', headers: await headed() }, waitMs); if (!r.ok && r.status !== 404) throw bad(r, 'delete'); },
    // a sender with no token: may it have its own objects removed here (box.mjs, LETTING ONE OBJECT GO)? A mailbox on older code does not say so, and then nothing is asked of it
    ...(token ? {} : {
      async releases() { const r = await fetchT(`${root}/`, {}, waitMs); if (!r.ok) return false; return (await r.json().catch(() => null))?.release === 1; },
      async release(name, secret) { const r = await fetchT(`${root}/v1/objects/${path(name)}`, { method: 'DELETE', headers: { ...await headed(), [WORD_HEADER]: await releaseWord(secret, base, name) } }, waitMs); if (!r.ok && r.status !== 404) throw bad(r, 'release'); },
    }),
    async putNew(name, bytes, { release, again } = {}) {
      const headers = await headed();
      const counted = !token && pool ? await pool() : null; if (counted) headers[POOL_HEADER] = counted;
      Object.assign(headers, await offering(headers), release ? { [RELEASE_HEADER]: await releaseMark(await releaseWord(release, base, name)) } : {});
      const r = await paying((more) => fetchT(`${root}/v1/objects/${path(name)}`, { method: 'PUT', headers: { ...headers, ...more }, body: bytes }, waitMs), async () => ({ box: (await boxOf(headers[PASS_HEADER])) || 'mailbox', name, size: bytes.length }), again);   // the work is for this box alone. A mailbox nobody owns asks for work from whoever has no token
      if (r.status === 409) throw Object.assign(new Error(`${name} exists; carriers never overwrite`), { status: 409 });
      if (!r.ok) throw bad(r, 'put');
    },
  };
}
export const parseMailboxRoute = (uri) => { const body = uri.slice('mailbox:'.length), i = body.lastIndexOf('#'); return i < 0 ? { base: body, token: '' } : { base: body.slice(0, i), token: decodeURIComponent(body.slice(i + 1)) }; };

// what is known of a key made here, kept beside it (a CryptoKey cannot be read back): its tag key, which marks what is sealed under it (envelope.mjs), and its epoch id, which is in the clear on objects from before the tag.
const EPOCHS = new WeakMap(), TAGS = new WeakMap();
export const epochIdOf = (hex) => sha256(te.encode(`eodb-keyid/1|${hex}`)).slice(0, EPOCH_LEN);   // the same id the engine's key-change entries name a key by (its `keyId`)
export const importKey = async (hex) => { const k = await globalThis.crypto.subtle.importKey('raw', Uint8Array.from(hex.match(/../g), (x) => parseInt(x, 16)), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']); EPOCHS.set(k, epochIdOf(hex)); TAGS.set(k, tagKeyOf(hex)); return k; };
/** a key as the envelope takes it */
export const handleOf = (key) => ({ key, tag: TAGS.get(key) || null, epoch: EPOCHS.get(key) || null });
export const newSpaceKey = () => [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Every object is written in the envelope (envelope.mjs): a content key of its own, wrapped under this key. Both kinds are read: one written before envelopes (a bare IV and ciphertext under the network key)
 *  still opens, and nothing is written that way any more. `ring` may be a list of further keys (earlier epochs) to read with. */
export function sealedCarrier(inner, key, { aad = 'eodb-seg/1', ring = null } = {}) {
  return {
    inner,
    list: () => inner.list(),
    async get(name) { const sealed = await inner.get(name); return sealed ? openBytes(key, aad, name, sealed, ring) : null; },   // null: wrong key, tampered, or moved to another name: reported by the caller as unreadable
    async putNew(name, bytes) { return inner.putNew(name, await sealBytes(key, aad, name, bytes)); },
  };
}
/** seal bytes under the network key, in the envelope. For a carrier's objects and for anything else sealed under that key (an introduction, a code a person carries). `name` is what the bytes are bound to. */
export const sealBytes = (key, aad, name, bytes) => sealEnvelope(bytes, { ...handleOf(key), aad, name });
/** the sealer a direct link puts live notes under (direct.mjs bothWays): the space key, bound to the fixed name 'live'. A note is not kept anywhere, so nothing here numbers it: a note replayed by someone ON the channel opens again (typed gap). */
export const liveSealer = (key) => {
  const keyOf = typeof key === 'function' ? key : async () => key;   // a function is asked at each note, so a key change is followed
  return {
    async seal(bytes) { return sealBytes(await keyOf(), 'eodb-live/1', 'live', bytes); },
    async open(sealed) { if (!sealed || !sealed.length) return null; try { return await openBytes(await keyOf(), 'eodb-live/1', 'live', sealed); } catch { return null; } },
  };
};
/** open either kind: an envelope, or what was sealed before envelopes (a bare IV and ciphertext under the network key). null if it will not open. */
export async function openBytes(key, aad, name, sealed, ring = null) {
  const keys = [...(ring || []), key].filter(Boolean).map(handleOf), p = await openEnvelope(sealed, { ring: keys, aad, name }); if (p) return p;
  if (!key || keys.some((h) => tagFits(sealed, h.tag))) return null;   // marked for a key held here and it did not open: it is not one of the old bare ones either
  try { return new Uint8Array(await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.slice(0, 12), additionalData: te.encode(`${aad}|${name}`) }, key, sealed.slice(12))); }
  catch (err) { return null; }
}

// ---- a file or a log segment on a route, whole or in pieces -----------------------------------------------------------------
// Each is one sealed object at its name when the route takes it. Otherwise it is cut into pieces, each sealed and bound to its own name, and
// the object at the name is the list of them. The list is put last, so what is there is there whole. A piece's name has the same form as a
// file's, so a route cannot tell them apart.
export const WHOLE_MAX = 1_500_000;   // typed gap: the largest file sent as one object
export const PIECE_SIZES = [900 * 1024, 256 * 1024, 64 * 1024, 16 * 1024];   // typed gap: a route that refuses one size is offered the next
const FILE = { whole: 'eodb-file/1', list: 'eodb-file-list/1', piece: 'eodb-file-piece/1', padded: { whole: 'eodb-file/1+pad', list: 'eodb-file-list/1+pad', piece: 'eodb-file-piece/1+pad' } };
const SEGMENT = { whole: 'eodb-seg/1', list: 'eodb-seg-list/1', piece: 'eodb-seg-piece/1' };
const isFileObject = (n) => typeof n === 'string' && /^blob\/[0-9a-f]{64}$/.test(n);   // regex-ok: object name format
// refused for its size: said outright, or as good as (a large body cut off before any answer, or failed by what stands behind the relay)
const tooBig = (e, sent) => e.status !== 409 && (e.status === 413 || sent > WHOLE_MAX || (!e.status && sent >= PIECE_SIZES[0]));

// the list of a file's pieces is written by whoever holds the key: it takes room only as its pieces arrive, and no piece twice, so it cannot ask for
// more than is there
function readList(bytes) {
  let m; try { m = JSON.parse(new TextDecoder().decode(bytes)); } catch (e) { return null; }
  const most = m && Number.isSafeInteger(m.step) && m.step > 0 && m.step <= BUCKETS.at(-1) ? m.step : PIECE_SIZES[0];   // a padded list says its own step
  if (!m || !Array.isArray(m.pieces) || !Number.isSafeInteger(m.size) || m.size < 0 || m.size > m.pieces.length * most || !m.pieces.every(isFileObject) || new Set(m.pieces).size !== m.pieces.length) return null;
  return m;
}

/* A PADDED OBJECT (a file written with `pad`): its real length (u32), the bytes, then zeros up to a size of the ladder (commons-cover BUCKETS) less what sealing adds, so that what lands on
   the place is exactly a bucket. It is sealed as a kind of its own (`+pad`), so nothing a person stores is ever taken for one. A list of pieces too long for the top bucket is not padded. */
const roomOf = (bucket) => bucket - OVERHEAD - 4;
function framed(bytes, bucket = bucketFor(bytes.length + 4 + OVERHEAD)) {
  const head = new Uint8Array(4 + bytes.length); new DataView(head.buffer).setUint32(0, bytes.length); head.set(bytes, 4);
  return bucket === null ? head : padTo(head, bucket - OVERHEAD);
}
function unframed(bytes) {
  if (!bytes || bytes.length < 4) return null;
  const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  return n <= bytes.length - 4 ? bytes.subarray(4, 4 + n) : null;
}

async function putObject(raw, key, name, payload, kinds, { wholeUpTo, takenIsFine, pieceName, held, pieceMax = Infinity, pad = false }) {
  const K = pad ? kinds.padded : kinds, body = (bytes, bucket) => (pad ? framed(bytes, bucket) : bytes);
  const put = async (aad, n, bytes, fine) => { try { await sealedCarrier(raw, key, { aad }).putNew(n, bytes); } catch (e) { if (!(fine && e.status === 409)) throw e; } };
  if (payload.length <= wholeUpTo && (!pad || payload.length <= roomOf(BUCKETS.at(-1)))) {
    const whole = body(payload);
    try { return await put(K.whole, name, whole, takenIsFine); }
    catch (e) { if (!tooBig(e, whole.length) || payload.length <= PIECE_SIZES.at(-1)) throw e; }
  }
  const every = pad ? BUCKETS.slice(1).reverse().map(roomOf) : PIECE_SIZES, fit = every.filter((s) => s < payload.length && s <= pieceMax);
  const sizes = fit.length || !pad ? fit : [every.at(-1)], there = await held();
  for (const [k, size] of sizes.entries()) {
    const pieces = []; let sent = 0;
    try {
      for (let at = 0; at < payload.length; at += size) {
        const p = await pieceName(size, pieces.length); pieces.push(p);
        if (!there.has(p)) await put(K.piece, p, body(payload.subarray(at, at + size), size + 4 + OVERHEAD), true);   // a piece's name says what is in it. Padded: every piece a full bucket, the last too
        sent++;
      }
    } catch (e) { if (!sent && k + 1 < sizes.length && tooBig(e, size)) continue; throw e; }
    return put(K.list, name, body(te.encode(JSON.stringify({ size: payload.length, pieces, ...(pad ? { step: size } : {}) }))), takenIsFine);
  }
}

/** what is at a name, opened as whichever it is: { whole } the object itself, { m, piece(name, bytes) } a list of its pieces and how one of them opens, or null. `ring`: further keys it may be under. */
async function openObject(key, name, sealed, kinds, ring = null) {
  const open = (aad, n, bytes) => sealedCarrier({ get: async () => bytes }, key, { aad, ring }).get(n);
  for (const [K, un] of kinds.padded ? [[kinds, (b) => b], [kinds.padded, unframed]] : [[kinds, (b) => b]]) {
    const w = await open(K.whole, name, sealed), whole = w && un(w); if (whole) return { whole };
    const l = await open(K.list, name, sealed), list = l && un(l); if (!list) continue;
    const m = readList(list); if (!m) return null;
    return { m, piece: async (n, bytes) => { const p = await open(K.piece, n, bytes); return p && un(p); } };
  }
  return null;
}

async function getObject(raw, key, name, kinds, ring = null) {
  const sealed = await raw.get(name); if (!sealed) return null;
  const is = await openObject(key, name, sealed, kinds, ring); if (!is) return null;
  if (is.whole) return is.whole;
  const m = is.m, parts = []; let at = 0;
  for (const p of m.pieces) {
    const part = await is.piece(p, await raw.get(p));
    if (!part || at + part.length > m.size) throw Object.assign(new Error('a piece of it is missing or damaged there'), { broken: true });
    parts.push(part); at += part.length;
  }
  if (at !== m.size) return null;
  const out = new Uint8Array(m.size); at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

/** put a file's payload on a route under `name`, in pieces if it is large or the route will not take it whole. `pieceName(size, index)` names
 *  a piece; `held` is what the route already lists, so a file partly sent carries on from there. Throws what the route threw if it will not
 *  take it. A name already taken is another device having just put the same file. */
export const putFile = (raw, key, name, payload, { pieceName, held = new Set(), pieceMax = Infinity, pad = false }) => putObject(raw, key, name, payload, FILE, { wholeUpTo: Math.min(WHOLE_MAX, pieceMax), takenIsFine: true, pieceName, held: async () => held, pieceMax, pad });
/** the names of the pieces that a file's object at `name` is a list of, opened with `key` or one of `ring`: none when the object is the whole file, or will not open */
export async function piecesOf(key, name, sealed, ring = null) {
  const is = await openObject(key, name, sealed, FILE, ring);
  return is && is.m ? is.m.pieces : [];
}
/** a file's payload from a route, whole or put back together. null if it is not there or cannot be opened with this key. */
export const getFile = (raw, key, name, ring = null) => getObject(raw, key, name, FILE, ring);

/** a file's payload on a route, read a part at a time: only the pieces that cover what is asked are fetched, and only the last `held` are kept.
 *  Resolves to null if it is not there or cannot be opened with this key, else { size, pieces, read(from, to) }. A part cannot be checked against
 *  the whole file's hash. Each piece is checked by its seal, which is bound to its name: whoever runs the route cannot alter or swap one, but a
 *  holder of the key could. `onFetch(name, bytes)` is told of every object fetched. */
export async function openFile(raw, key, name, { held = 16, onFetch = () => {}, ring = null } = {}) {   // typed gap: a hand-set number of pieces kept
  const fetched = async (n) => { const b = await raw.get(n); if (b) onFetch(n, b.length); return b; };
  const sealed = await fetched(name); if (!sealed) return null;
  const is = await openObject(key, name, sealed, FILE, ring); if (!is) return null;
  if (is.whole) { const whole = is.whole; return { size: whole.length, pieces: 1, read: async (from, to) => whole.slice(Math.max(0, from), Math.max(0, to)) }; }
  const m = is.m;
  // every piece but the last is one size: a padded list says which, and otherwise the size follows from how many there are
  const fits = (s) => Math.ceil(m.size / s) === m.pieces.length, step = m.step !== undefined ? (Number.isSafeInteger(m.step) && m.step > 0 && fits(m.step) ? m.step : 0) : PIECE_SIZES.find((s) => s < m.size && fits(s)); if (!step) return null;
  const cache = new Map();   // piece index -> its plain bytes, on the way or here
  const piece = (i) => {
    let p = cache.get(i);
    if (p) { cache.delete(i); cache.set(i, p); return p; }
    p = (async () => {
      for (let again = false; ; again = true) {   // a damaged one is asked for once more, of a reader that can ask elsewhere
        const part = await fetched(m.pieces[i]), plain = part && await is.piece(m.pieces[i], part);
        if (plain && plain.length === Math.min(step, m.size - i * step)) return plain;
        await raw.forget?.(m.pieces[i]);
        if (again || !raw.forget) throw Object.assign(new Error('a piece of it is missing or damaged there'), { broken: true });
      }
    })();
    cache.set(i, p); p.catch(() => cache.delete(i));
    if (cache.size > held) cache.delete(cache.keys().next().value);
    return p;
  };
  return {
    size: m.size, pieces: m.pieces.length,
    async read(from, to) {
      const a = Math.max(0, from), b = Math.min(m.size, to); if (b <= a) return new Uint8Array(0);
      const first = Math.floor(a / step), parts = await Promise.all(Array.from({ length: Math.floor((b - 1) / step) - first + 1 }, (_, k) => piece(first + k)));
      const out = new Uint8Array(b - a);
      parts.forEach((part, k) => { const start = (first + k) * step, s = Math.max(a, start), e = Math.min(b, start + part.length); out.set(part.subarray(s - start, e - start), s - a); });
      return out;
    },
  };
}

/** several places that may hold the same sealed objects, read as one (`get` and `forget` only). `sources` are { raw, backup, key }. Sources nothing
 *  is known of are raced. After that the one expected to answer soonest is asked, counting what it is already being asked for, so reads in flight
 *  spread over them; and once the wait is longer than that one and the next usually take together, the next is asked as well and the first answer
 *  wins. A `backup` is asked only
 *  when no other has the object. Whoever answers, the reader checks the seal and the name; `forget(name)` says what was given was damaged, and
 *  that source is not asked for it again. `memory` keeps what is known of each `key` between readers. */
const SAMPLES = 32, GIVE_UP_MS = 15_000;   // typed gaps: how many recent times are kept per source, and how long a silent one is waited for
export function manyCarrier(sources, { memory = new Map(), clock = () => performance.now(), giveUpMs = GIVE_UP_MS } = {}) {
  const known = sources.map((s, i) => { const k = s.key ?? i; return memory.get(k) || memory.set(k, { times: [], flying: 0, answered: 0 }).get(k); });
  const bad = new Map(), served = new Map();   // name -> sources that gave a damaged one;  name -> the source whose answer was used
  const time = (i) => { const t = [...known[i].times].sort((a, b) => a - b); return t.length ? t[t.length >> 1] : 0; };   // what it usually takes
  const order = (name, backup) => sources.map((_, i) => i).filter((i) => !!sources[i].backup === backup && !bad.get(name)?.has(i))
    .sort((a, b) => time(a) * (1 + known[a].flying) - time(b) * (1 + known[b].flying));
  async function ask(i, name) {
    const k = known[i], from = clock(); k.flying++;
    try {
      let silent; const bytes = await Promise.race([sources[i].raw.get(name), new Promise((_, no) => { silent = setTimeout(no, giveUpMs, new Error('no answer')); })]).finally(() => clearTimeout(silent));
      if (!bytes) throw new Error('not there');
      k.times.push(clock() - from); if (k.times.length > SAMPLES) k.times.shift();
      return bytes;
    } finally { k.flying--; }
  }
  const race = (list, name) => new Promise((resolve) => {
    let next = 0, waiting = 0, done = false, late = null;
    const finish = (bytes) => { done = true; clearTimeout(late); resolve(bytes); };
    const start = () => {
      if (done || next >= list.length) return false;
      const i = list[next++]; waiting++;
      clearTimeout(late); late = setTimeout(start, time(i) && time(i) + (next < list.length ? time(list[next]) : 0));
      ask(i, name).then((bytes) => { if (!done) { served.set(name, i); known[i].answered++; finish(bytes); } }, () => { waiting--; if (!done && !start() && !waiting) finish(null); });
      return true;
    };
    if (!start()) resolve(null);
  });
  return {
    async get(name) { return (await race(order(name, false), name)) || race(order(name, true), name); },
    forget(name) { const i = served.get(name); if (i !== undefined) (bad.get(name) || bad.set(name, new Set()).get(name)).add(i); },
    /** what each source has done: how many answers were used, and how long it usually takes */
    seen: () => sources.map((s, i) => ({ key: s.key ?? i, used: known[i].answered, typicalMs: Math.round(time(i)) })),
  };
}

// ---- sealed names -------------------------------------------------------------------------------------------------------------------------
// A log segment is named `<writer>/<seq>-<count>-<hash>.seg`: it tells a route which device wrote it, how often, and how much. The same name sits, letter for letter, in
// every copy of the space, so whoever can look at two routes (a mailbox company that holds two accounts, say) can join them and see who shares a space. So on a route the
// name is itself sealed: it is encrypted under a key made from the space key, so only the space's holders can read it, and it carries the ROUTE'S OWN SALT (`raw.account`:
// the mailbox's account, for a route one person owns), so the same name comes out differently in every account. It is made the same way each time within one account
// (the nonce is a keyed hash of the name), so a name already taken is still refused by the route itself (409), as it was.
//   s1/<seal>   a log segment        b1/<seal>   a file's object (blob/<64 hex>), on a route that has an account to salt it with
// A route with no account (a relay, a mailbox server, a drive that cannot name its account) is salted with its OWN ADDRESS (`raw.routeUri`, given by whoever made the route: the address
// the space's link names, without a token after #, without a closing slash). Every member names the same route the same way, so they still find each other there, and two places never
// hold the same sealed name for one segment: a relay and a drive that held it for the same space were joined by it. A route that does not know its address (a bare carrier handed in by a
// test or a caller) is salted with nothing, as it always was. Typed gap: two spellings of one address are two routes here, and the address is not checked to be the one reached.
// Names sealed before this, under an empty salt on a route that has no account, are still opened, listed, read, refused when taken (409) and kept in the form they have: nothing is written
// twice, and nothing written before is lost. What is still readable to the route: that something was put, when, and how big (sizes are hidden by veil.mjs, not here).
// A device on the older code does not open the names the newer one writes on such a route: a space whose devices run both is read in full by the new, and only in part by the old.
const SEAL_KINDS = { seg: 's1/', blob: 'b1/' };
const NAME_TAG = 64;   // typed gap: the bits of check on a sealed name, chosen so that one still fits in a mailbox's short preview
const nameKeyCache = new Map();
function nameKeys(keyHex) {
  let p = nameKeyCache.get(keyHex);
  if (!p) {
    const sub = globalThis.crypto.subtle, d = async (what) => new Uint8Array(await sub.digest('SHA-256', te.encode(`${what}|${keyHex}`)));
    p = (async () => ({ mac: await sub.importKey('raw', await d('eodb-name-mac/1'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), aes: await sub.importKey('raw', await d('eodb-name-aes/1'), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']) }))();
    nameKeyCache.set(keyHex, p); if (nameKeyCache.size > 64) nameKeyCache.delete(nameKeyCache.keys().next().value);
  }
  return p;
}
/** A PLACE'S OWN NAMES FOR FILES. A file's object, a piece of one and a content key are named `blob/<64 hex>` and `key/<64 hex>`, the same for every holder of the space, so two places that held one
 *  file held one name. On a place the 64 hex go through a keyed permutation instead (four Feistel rounds over the 32 bytes, keyed by the space key and the place's salt): the form is unchanged, which
 *  matters because a relay serves a shared file to someone with no pass by a name of exactly that form, and it is undone by whoever holds the key, so a listing reads back. */
const PLACED = /^(blob|key)\/([0-9a-f]{64})$/;   // regex-ok: object name format
export function placeNames(nameKeyHex) {
  const k = unhex(nameKeyHex);
  const f = (kind, i, half) => { const head = te.encode(`${kind}|${i}|`), msg = new Uint8Array(k.length + head.length + 16); msg.set(k); msg.set(head, k.length); msg.set(half, k.length + head.length); return sha256(msg).subarray(0, 16); };
  const turn = (name, forward) => {
    const x = PLACED.exec(name); if (!x) return name;   // regex-ok: object name format
    const b = unhex(x[2]); let l = b.slice(0, 16), r = b.slice(16);
    for (let i = 0; i < 4; i++) {
      if (forward) { const m = f(x[1], i, r), t = l.map((v, j) => v ^ m[j]); l = r; r = t; }
      else { const m = f(x[1], 3 - i, l), t = r.map((v, j) => v ^ m[j]); r = l; l = t; }
    }
    return `${x[1]}/${hex(l)}${hex(r)}`;
  };
  return { wire: (name) => turn(name, true), plain: (name) => turn(name, false) };
}
/** seals and opens names for one space key (hex). `kind` is 'seg' or 'blob'; `salt` is the route's account, or its address (routeSalt) */
export function nameSealer(keyHex) {
  const aad = (kind, salt) => te.encode(`eodb-name/1|${kind}|${salt}`), sub = () => globalThis.crypto.subtle;
  return {
    id: hex(sha256(te.encode(`eodb-name-id/1|${keyHex}`))).slice(0, 16),
    /** the key of this space's names for files on the place salted `salt` (placeNames) */
    placeKey: (salt) => hex(sha256(te.encode(`eodb-place-names/1|${keyHex}|${salt}`))),
    async seal(kind, salt, name) {
      const { mac, aes } = await nameKeys(keyHex);
      const iv = new Uint8Array(await sub().sign('HMAC', mac, te.encode(`iv|${kind}|${salt}|${name}`))).slice(0, 12);
      const ct = new Uint8Array(await sub().encrypt({ name: 'AES-GCM', iv, additionalData: aad(kind, salt), tagLength: NAME_TAG }, aes, te.encode(name)));
      const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
      return SEAL_KINDS[kind] + b64u(out);
    },
    /** the name a sealed one stands for, or null if it is not one of this space's under this salt */
    async open(kind, salt, wire) {
      if (!wire.startsWith(SEAL_KINDS[kind])) return null;
      try {
        const bytes = unb64u(wire.slice(SEAL_KINDS[kind].length)); if (bytes.length <= 12 + NAME_TAG / 8) return null;
        const { aes } = await nameKeys(keyHex);
        return new TextDecoder().decode(await sub().decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: aad(kind, salt), tagLength: NAME_TAG }, aes, bytes.slice(12)));
      } catch (e) { return null; }
    },
  };
}
// what a route knows about itself, kept on the route's own object for as long as it is held
const SALTS = new WeakMap(), FORMS = new WeakMap(), NAMES = new Map();
/** a route's own address as a salt: what it is called in the link, without a token that rides after #, without a closing slash. '' when the route does not know its address. */
export const routeSalt = (uri) => (typeof uri === 'string' && uri ? `route|${placeBehind(uri) || uri.split('#')[0].replace(/\/+$/, '')}` : '');   // regex-ok: a closing slash of an address
/** A bridge on this computer to a place that OTHER computers reach through bridges of their own (a synced folder, IPFS) says which in its address: http://127.0.0.1:<port>/at/<place>. The port is each computer's
 *  own, so it cannot be what the names are salted with: the others would not know the pieces as this space's. Any other address is salted as it was. */
const placeBehind = (uri) => { const m = /^mailbox:http:\/\/127\.0\.0\.1:\d+\/at\/([a-z]+)\/*(#|$)/.exec(uri); return m ? `at/${m[1]}` : ''; };   // regex-ok: an address's shape
const saltOf = (raw) => () => {
  let p = SALTS.get(raw);
  if (!p) { p = Promise.resolve(raw.account ? raw.account() : routeSalt(raw.routeUri)).then(String); p.catch(() => { if (SALTS.get(raw) === p) SALTS.delete(raw); }); SALTS.set(raw, p); }   // a failed look-up is made again next time, never kept
  return p;
};
/** the salt names were sealed under before a route with no account was salted with its address: empty. Only a route that has an address and no account has an earlier one; any other is salted as it was. */
const earlierSalt = (raw) => (!raw.account && routeSalt(raw.routeUri) ? '' : null);
const mapOf = (weak, raw) => weak.get(raw) || weak.set(raw, new Map()).get(raw);
/** a sealed name opened, remembered: a long listing is not opened again at every pass. Gives { name, old } (`old`: it is under the earlier salt), or null if it is not this space's. */
const opener = (raw, sealer, kind, salt, earlier = null) => async (wire) => {
  const at = await salt(), under = `${sealer.id}|${kind}|${at}|${earlier}`, k = wire;   // kept by key, kind and place, not by the route's object: the engine wraps a route anew at every pass, so nothing was remembered
  if (!NAMES.has(under) && NAMES.size >= 64) NAMES.clear();
  const cache = NAMES.get(under) || NAMES.set(under, new Map()).get(under);
  if (cache.has(k)) return cache.get(k);
  let hit = null, name = await sealer.open(kind, at, wire);
  if (name !== null) hit = { name, old: false };
  else if (earlier !== null && (name = await sealer.open(kind, earlier, wire)) !== null) hit = { name, old: true };
  if (cache.size > 100_000) cache.clear(); cache.set(k, hit); return hit;
};

/** On a route, a file's object names and a content key's (`blob/<64 hex>`, `key/<64 hex>`) are this place's own, so that no two places of a space hold one name for one file: where the route has an
 *  account a file's name is sealed (`b1/`), and where it has only an address it is permuted (placeNames), as a content key's is on either. The names that other code asks for stay as they were: this
 *  answers to the same list / get / putNew / del. What was written before under the name itself is still listed, read and removed. A route that knows neither is returned as it is. */
export function sealedBlobNames(raw, sealer) {
  if (!raw || (!raw.account && !routeSalt(raw.routeUri))) return raw;
  const salt = saltOf(raw), open = opener(raw, sealer, 'blob', salt), forms = mapOf(FORMS, raw), form = (n) => forms.get(`blob|${n}`);
  const w = Object.assign(Object.create(raw), raw);   // its own fields stay its own: a caller that copies a route (engine.mjs listedOnce) keeps its address
  const permuted = (n) => typeof n === 'string' && PLACED.test(n) && !(raw.account && n.startsWith('blob/'));   // regex-ok: object name format
  let own = null; const names = async () => (own ||= placeNames(sealer.placeKey(await salt())));
  const listed = async (from) => {
    const out = new Set(), p = await names();
    for (const n of from) {
      if (raw.account && n.startsWith(SEAL_KINDS.blob)) { const o = await open(n); if (o) { out.add(o.name); forms.set(`blob|${o.name}`, 'sealed'); } continue; }   // not this space's: not listed
      out.add(n);
      if (permuted(n)) out.add(p.plain(n));   // both: the name it stands for here, and itself, in case it was written before places had names of their own
      else if (isFileObject(n)) forms.set(`blob|${n}`, 'plain');
    }
    return [...out];
  };
  w.list = async () => listed(await raw.list());
  if (raw.fetchable) w.fetchable = async () => listed(await raw.fetchable());
  w.get = async (n) => {
    if (permuted(n)) return (await raw.get((await names()).wire(n))) || raw.get(n);
    if (!isFileObject(n) || form(n) === 'plain') return raw.get(n);
    const x = await raw.get(await sealer.seal('blob', await salt(), n)); if (x) { forms.set(`blob|${n}`, 'sealed'); return x; }
    if (form(n) === 'sealed') return null;
    const y = await raw.get(n); if (y) forms.set(`blob|${n}`, 'plain'); return y;   // written before names were sealed
  };
  /** the name this place itself holds it under, once it has been read or listed here: what a person looking at the place would see */
  w.nameAt = async (n) => (permuted(n) ? ((await raw.get((await names()).wire(n))) ? (await names()).wire(n) : n) : !isFileObject(n) || form(n) === 'plain' ? n : sealer.seal('blob', await salt(), n));
  w.putNew = async (n, bytes) => {
    if (permuted(n)) return raw.putNew((await names()).wire(n), bytes);
    if (!isFileObject(n) || form(n) === 'plain') return raw.putNew(n, bytes);
    await raw.putNew(await sealer.seal('blob', await salt(), n), bytes); forms.set(`blob|${n}`, 'sealed');
  };
  if (raw.del) w.del = async (n) => {
    if (permuted(n)) { await raw.del((await names()).wire(n)); return raw.del(n); }   // both forms: the key of a file deleted for good must not be left
    if (!isFileObject(n)) return raw.del(n);
    if (form(n) !== 'plain') await raw.del(await sealer.seal('blob', await salt(), n));
    if (form(n) !== 'sealed') await raw.del(n);   // a name not yet seen either way is removed in both forms: the key of a file deleted for good must not be left
  };
  return w;
}

/** one piece of the history exactly as a place holds it: { at, bytes }, or null. `n` is the piece's own name; what it is called there is sealed (or was not, before names were) */
export async function segmentAt(raw, sealer, n) {
  const salts = [await saltOf(raw)(), earlierSalt(raw)].filter((s) => s !== null);
  for (const at of [...await Promise.all(salts.map((s) => sealer.seal('seg', s, n))), n]) { const bytes = await raw.get(at); if (bytes) return { at, bytes }; }
  return null;
}

/** a space's log segments on a route: sealed as sealedCarrier seals them, and cut into pieces only when the route will not take one whole, so
 *  that one large entry cannot stop every later one. A name already taken is still refused (409): the sender steps past it. `tag` names the
 *  key, so that pieces sealed under one key are never taken for pieces sealed under another. With a `sealer` the names are sealed too (above);
 *  without one, as before: a carrier between two connected devices, or a file passed by hand, has no third party to hide a name from. */
export function segmentCarrier(raw, key, tag, sealer = null, keys = null) {
  // `keys` (keys/rec-pattern/eras.mjs): { seal() the key new pieces are wrapped under, if it is not `key`;  ring() further keys a piece may be under }
  const sealing = async () => (keys && keys.seal && (await keys.seal())) || key, ring = async () => (keys && keys.ring ? keys.ring() : null);
  // what a piece's name is made with: a secret of the key's where it is known. `tag` alone is the epoch id, which older objects carry in the clear.
  const secret = TAGS.has(key) ? hex(sha256(te.encode(`eodb-seg-piece-key/1|${hex(TAGS.get(key))}`))) : tag;
  if (!sealer) {
    return {
      inner: raw,
      list: () => raw.list(),
      // a segment with a piece missing is one that cannot be read yet, as any other: it is asked for again
      async get(name) { try { return await getObject(raw, key, name, SEGMENT, await ring()); } catch (e) { if (e.broken) return null; throw e; } },
      ...(raw.verify === false ? { verify: false } : {}), version: (name) => (raw.version ? raw.version(name) : undefined),
      async putNew(name, bytes) {
        let of = null;   // the content's hash, worked out only if it has to be cut up
        const pieceName = (size, i) => `blob/${hex(sha256(te.encode(`eodb-seg-piece/2|${secret}|${(of ||= hex(sha256(bytes)))}|${size}|${i}`)))}`;
        return putObject(raw, await sealing(), name, bytes, SEGMENT, { wholeUpTo: Infinity, takenIsFine: false, pieceName, held: async () => new Set(await raw.list()) });
      },
    };
  }
  const salt = saltOf(raw), earlier = earlierSalt(raw), open = opener(raw, sealer, 'seg', salt, earlier), forms = mapOf(FORMS, raw), form = (n) => forms.get(`seg|${n}`);
  // a name is found in one of three forms: sealed under this route's salt ('sealed'), sealed under the earlier, empty one ('old'; only where there is one), or as it was written before names were sealed ('plain').
  // Which one is learned from the listing, and kept: what is held in a form is read, refused when taken, and removed in that form.
  const wire = async (n, f) => sealer.seal('seg', f === 'old' ? earlier : await salt(), n);
  // what the route is asked for: the sealed name, or the older form where that is what was listed
  const view = {
    list: () => raw.list(),
    async get(n) {
      if (isFileObject(n) || form(n) === 'plain') return raw.get(n);
      const f = form(n) === 'old' ? 'old' : 'sealed', x = await raw.get(await wire(n, f)); if (x) { forms.set(`seg|${n}`, f); return x; }
      if (form(n) === 'sealed' || form(n) === 'old') return null;
      if (earlier !== null) { const o = await raw.get(await wire(n, 'old')); if (o) { forms.set(`seg|${n}`, 'old'); return o; } }   // written before a route with no account had an address to salt with
      const y = await raw.get(n); if (y) forms.set(`seg|${n}`, 'plain'); return y;
    },
    async putNew(n, bytes) { if (isFileObject(n) || form(n) === 'plain') return raw.putNew(n, bytes); const f = form(n) === 'old' ? 'old' : 'sealed'; await raw.putNew(await wire(n, f), bytes); forms.set(`seg|${n}`, f); },
  };
  return {
    inner: raw,
    async list() {
      const out = new Set();
      for (const n of await raw.list()) {
        if (n.startsWith(SEAL_KINDS.seg)) { const o = await open(n); if (o) { out.add(o.name); forms.set(`seg|${o.name}`, o.old ? 'old' : 'sealed'); } }   // not this space's, or from another account: not listed
        else if (!n.startsWith(SEAL_KINDS.blob)) { out.add(n); if (!isFileObject(n)) forms.set(`seg|${n}`, 'plain'); }
      }
      return [...out];
    },
    async get(name) { try { return await getObject(view, key, name, SEGMENT, await ring()); } catch (e) { if (e.broken) return null; throw e; } },
    ...(raw.verify === false ? { verify: false } : {}),
    /** a mark that changes when what the place holds under this name may have changed, or undefined where the place cannot say */
    async version(name) {
      if (!raw.version) return undefined; if (isFileObject(name) || form(name) === 'plain') return raw.version(name);
      if (form(name) === 'old') return raw.version(await wire(name, 'old'));
      return (await raw.version(await wire(name, 'sealed'))) ?? (earlier !== null ? await raw.version(await wire(name, 'old')) : undefined) ?? raw.version(name);
    },
    async putNew(name, bytes) {
      let of = null;   // the content's hash, worked out only if it has to be cut up
      // a piece's name is the same in every copy unless the route's account (or its address) is in it
      const pieceName = async (size, i) => `blob/${hex(sha256(te.encode(`eodb-seg-piece/2|${secret}|${(of ||= hex(sha256(bytes)))}|${size}|${i}|${await salt()}`)))}`;
      return putObject(view, await sealing(), name, bytes, SEGMENT, { wholeUpTo: Infinity, takenIsFine: false, pieceName, held: async () => new Set(await raw.list()) });
    },
  };
}

// ---- carrying a pharos over a tiny, shared radio link (LoRa and friends) ----------------------------------------
// A LoRa gateway moves only a few hundred bytes per frame, and the airwaves are shared and regulated: the LoRa
// Alliance's rule is "be a good neighbor". So two pieces, composed:
//
//   politeCarrier(inner, policy)  rate-limits every exchange to a duty cycle (default 1% of wall time on air, the EU
//                                 limit), serialises frames, and retries with exponential backoff + jitter. Retries
//                                 are airtime too, so they are metered the same way. Nothing is sent bursty.
//   chunkedCarrier(inner, {mtu})  splits an object into mtu-sized frames + a manifest and reassembles on read, caching
//                                 parts already fetched so a poll does not re-download the airwaves it already spent.
//
// Composition: sealedCarrier(chunkedCarrier(politeCarrier(httpCarrier(gateway)))). The gateway only ever sees sealed
// frames, each within the MTU and within the duty-cycle budget.

/** a carrier wrapper that spends a shared airtime budget before every call, and backs off politely when one fails.
 *  `now`/`sleep` are injectable so the accounting can be tested without waiting. */
export function politeCarrier(inner, policy = {}) {
  const {
    dutyCycle = 0.01,                       // fraction of wall time allowed on air (EU 1%). 0 disables (fast, for tests on a private link).
    airtime = (bytes) => 40 + bytes * 0.8,  // ms on air for a frame of this many bytes (a conservative LoRa estimate)
    burst = 60,                             // frames of credit that may be spent at once before pacing kicks in
    maxRetries = 4,
    rng = Math.random,
    now = () => Date.now(),
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = policy;
  if (dutyCycle <= 0) return inner;         // not a shared radio: no pacing needed
  const creditCap = airtime(0) * burst;
  let credit = 0, last = now();
  const refill = () => { const t = now(); credit = Math.min(credit + Math.max(0, t - last) * dutyCycle, creditCap); last = t; };
  async function spend(bytes) {
    const need = airtime(bytes); refill();
    if (credit < need) { const wait = (need - credit) / dutyCycle; await sleep(wait); credit += wait * dutyCycle; last = now(); }
    credit -= need;
  }
  const backoff = (i) => Math.round(50 * 2 ** i * (0.5 + rng()));
  async function metered(fn, bytes) {
    let err;
    for (let i = 0; i <= maxRetries; i++) {
      try { await spend(bytes); return await fn(); }
      catch (e) { err = e; if (i < maxRetries) await sleep(backoff(i)); }
    }
    throw err;
  }
  return {
    inner,
    list: () => metered(() => inner.list(), 8),
    get: (name) => metered(() => inner.get(name), 8 + name.length),
    putNew: (name, bytes) => metered(() => inner.putNew(name, bytes), bytes.length + name.length),
  };
}

/** split each object into mtu-sized frames + a manifest, reassembling on read. Caches parts it already fetched, so
 *  re-polling a slowly-arriving object does not spend the airwaves again. Store-and-forward: get() returns null until
 *  every frame is present, and the caller retries on its next poll. */
export function chunkedCarrier(inner, { mtu = 200 } = {}) {
  const td = new TextDecoder(), te2 = new TextEncoder();
  const MAN = '/manifest', PART = '/p';
  const cache = new Map();                   // logical name -> { parts: Map<index, bytes> }
  return {
    inner,
    async list() { const all = await inner.list(); return all.filter((n) => n.endsWith(MAN)).map((n) => n.slice(0, -MAN.length)); },
    async get(name) {
      const man = await inner.get(name + MAN); if (!man) return null;
      let meta; try { meta = JSON.parse(td.decode(man)); } catch (e) { return null; }
      const seen = cache.get(name) || cache.set(name, new Map()).get(name);
      const parts = [];
      for (let i = 0; i < meta.parts; i++) {
        let p = seen.get(i);
        if (!p) { p = await inner.get(name + PART + i); if (!p) return null; seen.set(i, p); }
        parts.push(p);
      }
      const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0;
      for (const p of parts) { out.set(p, o); o += p.length; }
      return out.length === meta.total ? out : null;
    },
    async putNew(name, bytes) {
      if (await inner.get(name + MAN)) return;            // content-addressed name: same name means same bytes; send nothing
      const parts = Math.max(1, Math.ceil(bytes.length / mtu));
      for (let i = 0; i < parts; i++) await inner.putNew(name + PART + i, bytes.subarray(i * mtu, (i + 1) * mtu));
      await inner.putNew(name + MAN, te2.encode(JSON.stringify({ parts, total: bytes.length })));
    },
  };
}

// ---- file shares: a short, scoped, read-only link to one file -------------------------------------------
// A file share is a bearer link to a single blob. It carries the file's OWN key (derived from the space key by
// `deriveFileKeyHex`), never the space key, so a link opens exactly one file and reveals nothing else. It also
// carries the object name the file is stored under on a route — that name is a per-space keyed hash (opaque to the
// server), so the recipient fetches it without ever learning the space key. The human name and type ride along
// because a file-share recipient has no access to the log that records them.
//   Link layout: `eodb-file:1:<base64url>` over a compact binary body:
//     kind(1) | routeLen(1)+route | blob(32) | hash(32) | key(32) | (kind 2: names(32)) | typeLen(1)+type | nameLen(2)+name
//   kind 2 is a file on a place with names of its own (placeNames): `names` is that place's name key, without which the reader could not ask for the object or its pieces.
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from(String(h).match(/../g) || [], (x) => parseInt(x, 16));
const b64u = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64u = (t) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((t.length + 3) % 4)), (c) => c.charCodeAt(0));

/** derive one file's AES-256-GCM key from the space key: domain-separated, one-way, so a file key reveals neither the space key nor sibling files. */
export async function deriveFileKeyHex(spaceKeyHex, name) {
  const base = await globalThis.crypto.subtle.importKey('raw', unhex(spaceKeyHex), 'HKDF', false, ['deriveBits']);
  const bits = new Uint8Array(await globalThis.crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('eodb-file-key/1'), info: te.encode(`eodb-file-key/1|${name}`) }, base, 256));
  return hex(bits);
}

/** build a short file-share link. `routes` are bare relay URLs; `blob`/`hash`/`key` are 64 hex chars (`blob` is the keyed object name, no `blob/` prefix). */
export function fileShareLink({ routes, blob, hash, key, type = '', name = '', names = '' }) {
  if (!Array.isArray(routes) || !routes.length || typeof blob !== 'string' || typeof hash !== 'string' || typeof key !== 'string') throw new PharosError('BAD_LINK', 'fileShareLink needs routes, blob, hash and key');
  const rb = te.encode(routes[0]), bb = unhex(blob), hb = unhex(hash), kb = unhex(key), pb = unhex(names), tb = te.encode(type), nb = te.encode(name);
  if (bb.length !== 32 || hb.length !== 32 || kb.length !== 32 || (names && pb.length !== 32)) throw new PharosError('BAD_LINK', 'blob, hash and key must be 64 hex characters');
  const out = new Uint8Array(1 + 1 + rb.length + 32 + 32 + 32 + pb.length + 1 + tb.length + 2 + nb.length);
  let o = 0;
  out[o++] = pb.length ? 2 : 1;                     // kind: file, or file on a place with names of its own
  out[o++] = rb.length; out.set(rb, o); o += rb.length;
  out.set(bb, o); o += 32; out.set(hb, o); o += 32; out.set(kb, o); o += 32; out.set(pb, o); o += pb.length;
  out[o++] = tb.length; out.set(tb, o); o += tb.length;
  out[o++] = (nb.length >> 8) & 255; out[o++] = nb.length & 255; out.set(nb, o); o += nb.length;
  return `eodb-file:1:${b64u(out)}`;
}

/** decode a file-share link back to { routes, blob, hash, key, type, name }. */
export function parseFileShare(link) {
  const m = /^eodb-file:1:([A-Za-z0-9_-]+)$/.exec(String(link).trim());
  if (!m) throw new PharosError('BAD_LINK', 'not a file-share link');
  let b; try { b = unb64u(m[1]); } catch (err) { throw new PharosError('BAD_LINK', 'not a file-share link (malformed)'); }
  const fail = () => { throw new PharosError('BAD_LINK', 'not a file-share link (incomplete)'); };
  let o = 0;
  const kind = b[o++]; if (b.length < 3 || (kind !== 1 && kind !== 2)) fail();
  const rl = b[o++]; if (b.length < o + rl + 32 + 32 + 32 + (kind === 2 ? 32 : 0)) fail(); const route = new TextDecoder().decode(b.subarray(o, o + rl)); o += rl;
  const blob = hex(b.subarray(o, o + 32)); o += 32;
  const hash = hex(b.subarray(o, o + 32)); o += 32;
  const key = hex(b.subarray(o, o + 32)); o += 32;
  const names = kind === 2 ? hex(b.subarray(o, o + 32)) : ''; if (kind === 2) o += 32;
  if (b.length < o + 1) fail(); const tl = b[o++]; const type = new TextDecoder().decode(b.subarray(o, o + tl)); o += tl;
  if (b.length < o + 2) fail(); const nl = (b[o] << 8) | b[o + 1]; o += 2; const name = new TextDecoder().decode(b.subarray(o, o + nl)); o += nl;
  if (!route || !/^[0-9a-f]{64}$/.test(blob) || !/^[0-9a-f]{64}$/.test(hash) || !/^[0-9a-f]{64}$/.test(key)) fail();
  return { routes: [route], blob, hash, key, type, name, ...(names ? { names } : {}) };
}

/** open a shared file with nothing but its link: fetch by its keyed object name, decrypt with the file key, and check the bytes hash to their fingerprint. */
export async function fetchSharedFile(link) {
  const s = parseFileShare(link), there = httpCarrier(s.routes[0]), p = s.names && placeNames(s.names);
  const from = p ? { get: async (n) => (await there.get(p.wire(n))) || there.get(n) } : there;
  const raw = await getFile(from, await importKey(s.key), `blob/${s.blob}`);
  if (!raw) throw new PharosError('NO_FILE', 'the shared file is not reachable (relay down, or the sharer has not synced it)');
  const tl = raw[0], bytes = raw.slice(1 + tl);
  if (hex(sha256(bytes)) !== s.hash) throw new PharosError('BAD_FILE', 'file bytes do not match their fingerprint');
  return { bytes, type: s.type || new TextDecoder().decode(raw.subarray(1, 1 + tl)), name: s.name || null };
}
