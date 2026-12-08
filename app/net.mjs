// net.mjs: how a space reaches other browsers. Two pieces, both small:
//   httpCarrier(url)        list / get / putNew against a blind relay (relay.mjs), the carrier interface the pharos sync code already uses
//   sealedCarrier(c, key)   everything put on the carrier is AES-256-GCM encrypted first, bound to its object name; what comes back is decrypted and
//                           checked. The relay (or whoever runs it) sees object names, sizes and timing, never contents.
// Nothing here names or assumes a particular server: the relay address is data in the share link.
import { PharosError, sha256 } from './vendor/pharos/core.mjs';
import { PASS_HEADER, KEY_HEADER, OWNER_ONLY, passFor } from './box.mjs';
const te = new TextEncoder();
const httpErr = (r, what) => Object.assign(new Error(`relay ${what} failed: ${r.status}`), { status: r.status });
// a route that is down must fail fast, not hang the whole sync: every request aborts after a short wait; one sending a large body is given
// longer, enough for 32 KB a second (typed gap: a hand-set rate)
const TIMEOUT_MS = 5000;
const fetchT = async (u, opts = {}) => { const c = new AbortController(); const t = setTimeout(() => c.abort(), TIMEOUT_MS + Math.ceil((opts.body?.byteLength || 0) / 32)); try { return await fetch(u, { ...opts, signal: c.signal }); } finally { clearTimeout(t); } };

// `spaceKey` (hex) opens this space's own box on the relay (box.mjs); without it only a shared file can be read there. `ownerKey()` gives the key a relay
// may ask for before it starts a new box.
export function httpCarrier(base, { spaceKey, ownerKey } = {}) {
  const url = (p) => base.replace(/\/+$/, '') + p;
  let pass = null, plain = false;
  const call = async (p, opts = {}) => {
    const headers = spaceKey ? { [PASS_HEADER]: await (pass ||= passFor(spaceKey, base)) } : {}, key = opts.method === 'PUT' && ownerKey && ownerKey();
    if (key) headers[KEY_HEADER] = key;
    if (plain) { const r = await fetchT(url(p), opts); if (r.status !== 401) return r; plain = false; }   // 401: it has boxes now
    try { return await fetchT(url(p), { ...opts, headers }); }
    catch (e) {
      // a cloud of someone's own from before boxes allows only some headers, so a browser stops a request carrying the pass before sending it: ask it the
      // old way. Nothing is given away by this: a relay with boxes allows the header, and refuses what comes without it.
      if (!spaceKey || e.name !== 'TypeError') throw e;
      const r = await fetchT(url(p), opts); plain = r.status !== 401; return r;
    }
  };
  return {
    async list() { const r = await call('/o'); if (!r.ok) throw httpErr(r, 'list'); return r.json(); },
    async get(name) { const r = await call('/o/' + encodeURIComponent(name)); if (r.status === 404) return null; if (!r.ok) throw httpErr(r, 'get'); return new Uint8Array(await r.arrayBuffer()); },
    async del(name) { const r = await call('/o/' + encodeURIComponent(name), { method: 'DELETE' }); if (!r.ok) throw httpErr(r, 'delete'); },   // only a key object may be removed
    async putNew(name, bytes) {
      const r = await call('/o/' + encodeURIComponent(name), { method: 'PUT', body: bytes });
      if (r.status === 409) throw Object.assign(new Error(`${name} exists with different bytes; carriers never overwrite`), { status: 409 });
      if (r.status === 403) throw Object.assign(new Error(OWNER_ONLY), { status: 403 });
      if (!r.ok) throw httpErr(r, 'put');
    },
  };
}

// mailboxCarrier(base, token): the same three calls against a mailbox server (app/mailbox/mailbox.mjs): objects at /v1/objects/<name>, a list at /v1/list.
// The token, if any, goes in an Authorization header (never in a URL). A route is written  mailbox:<base url>#<token>  : the part after # is the token.
export function mailboxCarrier(base, token) {
  const root = base.replace(/\/+$/, ''), headers = token ? { authorization: `Bearer ${token}` } : {};
  const path = (name) => name.split('/').map(encodeURIComponent).join('/');      // slashes stay slashes: names are paths
  const bad = (r, what) => Object.assign(new Error(r.status === 401 ? `mailbox ${what}: the token was refused` : r.status === 413 ? `mailbox ${what}: full or too large` : `mailbox ${what} failed: ${r.status}`), { status: r.status });
  return {
    async list() { const r = await fetchT(`${root}/v1/list`, { headers }); if (!r.ok) throw bad(r, 'list'); return (await r.json()).objects.map((o) => o.name); },
    async get(name) { const r = await fetchT(`${root}/v1/objects/${path(name)}`, { headers }); if (r.status === 404) return null; if (!r.ok) throw bad(r, 'get'); return new Uint8Array(await r.arrayBuffer()); },
    async del(name) { const r = await fetchT(`${root}/v1/objects/${path(name)}`, { method: 'DELETE', headers }); if (!r.ok && r.status !== 404) throw bad(r, 'delete'); },
    async putNew(name, bytes) {
      const r = await fetchT(`${root}/v1/objects/${path(name)}`, { method: 'PUT', headers, body: bytes });
      if (r.status === 409) throw Object.assign(new Error(`${name} exists; carriers never overwrite`), { status: 409 });
      if (!r.ok) throw bad(r, 'put');
    },
  };
}
export const parseMailboxRoute = (uri) => { const body = uri.slice('mailbox:'.length), i = body.lastIndexOf('#'); return i < 0 ? { base: body, token: '' } : { base: body.slice(0, i), token: decodeURIComponent(body.slice(i + 1)) }; };

export const importKey = (hex) => globalThis.crypto.subtle.importKey('raw', Uint8Array.from(hex.match(/../g), (x) => parseInt(x, 16)), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
export const newSpaceKey = () => [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');

export function sealedCarrier(inner, key, { aad = 'eodb-seg/1' } = {}) {
  return {
    inner,
    list: () => inner.list(),
    async get(name) {
      const sealed = await inner.get(name); if (!sealed) return null;
      try { return new Uint8Array(await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.slice(0, 12), additionalData: te.encode(`${aad}|${name}`) }, key, sealed.slice(12))); }
      catch (err) { return null; } // wrong key, tampered, or moved to another name: unreadable, reported by the caller as such
    },
    async putNew(name, bytes) {
      const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(`${aad}|${name}`) }, key, bytes));
      const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
      return inner.putNew(name, out);
    },
  };
}

// ---- a file or a log segment on a route, whole or in pieces -----------------------------------------------------------------
// Each is one sealed object at its name when the route takes it. Otherwise it is cut into pieces, each sealed and bound to its own name, and
// the object at the name is the list of them. The list is put last, so what is there is there whole. A piece's name has the same form as a
// file's, so a route cannot tell them apart. Behind the Cloudflare relay is D1, which holds 2,000,000 bytes in a row.
export const WHOLE_MAX = 1_500_000;   // typed gap: the largest file sent as one object
export const PIECE_SIZES = [900 * 1024, 256 * 1024, 64 * 1024, 16 * 1024];   // typed gap: a route that refuses one size is offered the next
const FILE = { whole: 'eodb-file/1', list: 'eodb-file-list/1', piece: 'eodb-file-piece/1' };
const SEGMENT = { whole: 'eodb-seg/1', list: 'eodb-seg-list/1', piece: 'eodb-seg-piece/1' };
const isFileObject = (n) => typeof n === 'string' && /^blob\/[0-9a-f]{64}$/.test(n);   // regex-ok: object name format
// refused for its size: said outright, or as good as (a large body cut off before any answer, or failed by what stands behind the relay)
const tooBig = (e, sent) => e.status !== 409 && (e.status === 413 || sent > WHOLE_MAX || (!e.status && sent > PIECE_SIZES[0]));

// the list of a file's pieces is written by whoever holds the key: it takes room only as its pieces arrive, and no piece twice, so it cannot ask for
// more than is there
function readList(bytes) {
  let m; try { m = JSON.parse(new TextDecoder().decode(bytes)); } catch (e) { return null; }
  if (!m || !Array.isArray(m.pieces) || !Number.isSafeInteger(m.size) || m.size < 0 || m.size > m.pieces.length * PIECE_SIZES[0] || !m.pieces.every(isFileObject) || new Set(m.pieces).size !== m.pieces.length) return null;
  return m;
}

async function putObject(raw, key, name, payload, kinds, { wholeUpTo, takenIsFine, pieceName, held, pieceMax = Infinity }) {
  const put = async (aad, n, bytes, fine) => { try { await sealedCarrier(raw, key, { aad }).putNew(n, bytes); } catch (e) { if (!(fine && e.status === 409)) throw e; } };
  if (payload.length <= wholeUpTo) {
    try { return await put(kinds.whole, name, payload, takenIsFine); }
    catch (e) { if (!tooBig(e, payload.length) || payload.length <= PIECE_SIZES.at(-1)) throw e; }
  }
  const sizes = PIECE_SIZES.filter((s) => s < payload.length && s <= pieceMax), there = await held();
  for (const [k, size] of sizes.entries()) {
    const pieces = []; let sent = 0;
    try {
      for (let at = 0; at < payload.length; at += size) {
        const p = await pieceName(size, pieces.length); pieces.push(p);
        if (!there.has(p)) await put(kinds.piece, p, payload.subarray(at, at + size), true);   // a piece's name says what is in it
        sent++;
      }
    } catch (e) { if (!sent && k + 1 < sizes.length && tooBig(e, size)) continue; throw e; }
    return put(kinds.list, name, te.encode(JSON.stringify({ size: payload.length, pieces })), takenIsFine);
  }
}

async function getObject(raw, key, name, kinds) {
  const sealed = await raw.get(name); if (!sealed) return null;
  const open = (aad, n, bytes) => sealedCarrier({ get: async () => bytes }, key, { aad }).get(n);
  const whole = await open(kinds.whole, name, sealed); if (whole) return whole;
  const list = await open(kinds.list, name, sealed), m = list && readList(list); if (!m) return null;
  const parts = []; let at = 0;
  for (const p of m.pieces) {
    const part = await open(kinds.piece, p, await raw.get(p));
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
export const putFile = (raw, key, name, payload, { pieceName, held = new Set(), pieceMax = Infinity }) => putObject(raw, key, name, payload, FILE, { wholeUpTo: Math.min(WHOLE_MAX, pieceMax), takenIsFine: true, pieceName, held: async () => held, pieceMax });
/** a file's payload from a route, whole or put back together. null if it is not there or cannot be opened with this key. */
export const getFile = (raw, key, name) => getObject(raw, key, name, FILE);

/** a file's payload on a route, read a part at a time: only the pieces that cover what is asked are fetched, and only the last `held` are kept.
 *  Resolves to null if it is not there or cannot be opened with this key, else { size, pieces, read(from, to) }. A part cannot be checked against
 *  the whole file's hash. Each piece is checked by its seal, which is bound to its name: whoever runs the route cannot alter or swap one, but a
 *  holder of the key could. `onFetch(name, bytes)` is told of every object fetched. */
export async function openFile(raw, key, name, { held = 16, onFetch = () => {} } = {}) {   // typed gap: a hand-set number of pieces kept
  const fetched = async (n) => { const b = await raw.get(n); if (b) onFetch(n, b.length); return b; };
  const open = (aad, n, bytes) => sealedCarrier({ get: async () => bytes }, key, { aad }).get(n);
  const sealed = await fetched(name); if (!sealed) return null;
  const whole = await open(FILE.whole, name, sealed);
  if (whole) return { size: whole.length, pieces: 1, read: async (from, to) => whole.slice(Math.max(0, from), Math.max(0, to)) };
  const list = await open(FILE.list, name, sealed), m = list && readList(list); if (!m) return null;
  // every piece but the last is one size, so the size follows from how many there are
  const step = PIECE_SIZES.find((s) => s < m.size && Math.ceil(m.size / s) === m.pieces.length); if (!step) return null;
  const cache = new Map();   // piece index -> its plain bytes, on the way or here
  const piece = (i) => {
    let p = cache.get(i);
    if (p) { cache.delete(i); cache.set(i, p); return p; }
    p = (async () => {
      for (let again = false; ; again = true) {   // a damaged one is asked for once more, of a reader that can ask elsewhere
        const part = await fetched(m.pieces[i]), plain = part && await open(FILE.piece, m.pieces[i], part);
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

/** a space's log segments on a route: sealed as sealedCarrier seals them, and cut into pieces only when the route will not take one whole, so
 *  that one large entry cannot stop every later one. A name already taken is still refused (409): the sender steps past it. `tag` names the
 *  key, so that pieces sealed under one key are never taken for pieces sealed under another. */
export function segmentCarrier(raw, key, tag) {
  return {
    inner: raw,
    list: () => raw.list(),
    // a segment with a piece missing is one that cannot be read yet, as any other: it is asked for again
    async get(name) { try { return await getObject(raw, key, name, SEGMENT); } catch (e) { if (e.broken) return null; throw e; } },
    putNew(name, bytes) {
      let of = null;   // the content's hash, worked out only if it has to be cut up
      const pieceName = (size, i) => `blob/${hex(sha256(te.encode(`eodb-seg-piece/1|${tag}|${(of ||= hex(sha256(bytes)))}|${size}|${i}`)))}`;
      return putObject(raw, key, name, bytes, SEGMENT, { wholeUpTo: Infinity, takenIsFine: false, pieceName, held: async () => new Set(await raw.list()) });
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
//     kind(1)=file | routeLen(1)+route | blob(32) | hash(32) | key(32) | typeLen(1)+type | nameLen(2)+name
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
export function fileShareLink({ routes, blob, hash, key, type = '', name = '' }) {
  if (!Array.isArray(routes) || !routes.length || typeof blob !== 'string' || typeof hash !== 'string' || typeof key !== 'string') throw new PharosError('BAD_LINK', 'fileShareLink needs routes, blob, hash and key');
  const rb = te.encode(routes[0]), bb = unhex(blob), hb = unhex(hash), kb = unhex(key), tb = te.encode(type), nb = te.encode(name);
  if (bb.length !== 32 || hb.length !== 32 || kb.length !== 32) throw new PharosError('BAD_LINK', 'blob, hash and key must be 64 hex characters');
  const out = new Uint8Array(1 + 1 + rb.length + 32 + 32 + 32 + 1 + tb.length + 2 + nb.length);
  let o = 0;
  out[o++] = 1;                                     // kind: file
  out[o++] = rb.length; out.set(rb, o); o += rb.length;
  out.set(bb, o); o += 32; out.set(hb, o); o += 32; out.set(kb, o); o += 32;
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
  if (b.length < 3 || b[o++] !== 1) fail();
  const rl = b[o++]; if (b.length < o + rl + 32 + 32 + 32) fail(); const route = new TextDecoder().decode(b.subarray(o, o + rl)); o += rl;
  const blob = hex(b.subarray(o, o + 32)); o += 32;
  const hash = hex(b.subarray(o, o + 32)); o += 32;
  const key = hex(b.subarray(o, o + 32)); o += 32;
  if (b.length < o + 1) fail(); const tl = b[o++]; const type = new TextDecoder().decode(b.subarray(o, o + tl)); o += tl;
  if (b.length < o + 2) fail(); const nl = (b[o] << 8) | b[o + 1]; o += 2; const name = new TextDecoder().decode(b.subarray(o, o + nl)); o += nl;
  if (!route || !/^[0-9a-f]{64}$/.test(blob) || !/^[0-9a-f]{64}$/.test(hash) || !/^[0-9a-f]{64}$/.test(key)) fail();
  return { routes: [route], blob, hash, key, type, name };
}

/** open a shared file with nothing but its link: fetch by its keyed object name, decrypt with the file key, and check the bytes hash to their fingerprint. */
export async function fetchSharedFile(link) {
  const s = parseFileShare(link);
  const raw = await getFile(httpCarrier(s.routes[0]), await importKey(s.key), `blob/${s.blob}`);
  if (!raw) throw new PharosError('NO_FILE', 'the shared file is not reachable (relay down, or the sharer has not synced it)');
  const tl = raw[0], bytes = raw.slice(1 + tl);
  if (hex(sha256(bytes)) !== s.hash) throw new PharosError('BAD_FILE', 'file bytes do not match their fingerprint');
  return { bytes, type: s.type || new TextDecoder().decode(raw.subarray(1, 1 + tl)), name: s.name || null };
}
