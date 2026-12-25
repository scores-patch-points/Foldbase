// nostr-shelf.mjs: a public Nostr relay as a PLACE for a space's sealed changes (`nostrbox:wss://…`), and not only as an introducer (nostr.mjs, `nostr:`). It is list / get / putNew, the carrier
// interface of net.mjs, so that two devices which are never on at the same time can still meet with nothing of ours running and no account anywhere.
//
// WHAT A RELAY SEES: one public key for each space AT THAT RELAY (made from the space key and the relay's address, so two relays, or two spaces, cannot be matched by it), how many pieces there are, about how big
// they are, when they were left, and the network address they came from. Names and contents are sealed here, over whatever sealing the caller has done.
// WHAT IT CANNOT PROMISE:
//   - it may drop anything at any time. So what is listed is asked for afresh, whole, every FULL_MS, and the engine sends again what is no longer there.
//   - it may never forget. A deletion is only a request there, so there is NO `del` here, and nothing in the app may say that something was removed from such a place. `wipe` asks for all of it to go: each piece is
//     replaced by an empty one, which a relay that keeps to the rules holds in its place. Whoever copied it before still has what they copied.
// SO THE KEY OF A SHARE LINK MUST NOT BE ENOUGH TO READ IT: a link that comes to light years later would open what some relay never let go. The app's own shelves (engine.mjs setShelves) have a secret of their own after
// the `#`, which is told in the sealed log and is never in a link. Without it (`nostrbox:wss://relay` alone, a route somebody put in a link by choice) the space key is all there is.
//   - every holder of the space key can write under the space's key there, a device that may only view included, and could replace a piece. The engine checks what each piece holds, so this can lose a copy and not forge one.
// Large things are refused (413, and `maxFile` for files): these are other people's relays. The engine cuts a long change into pieces of its own when it is refused one.
import { publicKey, makeEvent, tagValue, expiresAt, relay } from './nostr.mjs';
import { sha256 } from './vendor/noble-secp256k1/hashes/sha2.js';

const te = new TextEncoder(), td = new TextDecoder();
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
const unb64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));

/** NIP-78 app data, as an introduction is, told apart by its author */
export const SHELF_KIND = 30078;
// TYPED GAPS, all hand-set and none measured against real use:
export const MAX_OBJECT = 32 * 1024;        // the most in one event: sealed and in base64 it is under 48 KB, and a common relay's limit is 64 KB
export const MAX_FILE = 128 * 1024;         // a file larger than this is not sent to a public relay at all
const DAY = 86400;
const KEEP_S = 90 * DAY, RENEW_S = 30 * DAY; // how long a relay is asked to keep a piece, and how long before that any device of the space leaves it again
const RENEW_AT_ONCE = 5;                    // pieces left again in one look
const LOOK_MS = 15_000, FULL_MS = 10 * 60_000, OVERLAP_S = 3600;   // at most one look in LOOK_MS; everything is asked for in FULL_MS; between those, what is newer than the last look less an hour (clocks differ)
const PAGE = 100, MOST_PAGE = 200, MOST_PAGES = 200;   // MOST_PAGE: what nostr.mjs takes from one request
const REST_MS = 60_000;                     // after "rate-limited", nothing more is sent for this long
const MOST_BYTES = 64 * 1024 * 1024;        // the most read in one look, whatever the relay sends
const HELD_BYTES = 4 * 1024 * 1024;         // contents kept from a listing, so that reading them is not asking again

const err = (status, message) => Object.assign(new Error(message), { status });
/** a relay's refusal (NIP-01: a word, a colon, words for people) as the status the engine knows */
export function refusal(message) {
  const m = String(message || ''), word = (/(?:take it: )?([a-z-]+):/.exec(m.replace('the relay would not take it: ', '')) || [])[1];   // regex-ok: NIP-01 machine-readable prefix
  if (word === 'rate-limited') return err(429, m);
  if (/too large|too big|size/i.test(m)) return err(413, m);   // regex-ok: a relay's error text, no prefix exists for it
  if (['blocked', 'restricted', 'auth-required', 'pow', 'invalid'].includes(word)) return err(403, m);
  return err(503, m);
}

/** the relay's address, as every device of the space writes it */
export const shelfAddress = (url) => { const u = new URL(url); return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`; };   // regex-ok: a closing slash

export function nostrShelf(url, { spaceKey, connect = relay, now = Date.now, lookMs = LOOK_MS, fullMs = FULL_MS, keepS = KEEP_S, renewS = RENEW_S, page = PAGE } = {}) {
  const at = shelfAddress(url), own = new URL(url).hash.slice(1), root = sha256(te.encode(`eodb-nostrbox/1|${spaceKey}|${at}${own ? `|${own}` : ''}`));
  const part = (what) => sha256(te.encode(`eodb-nostrbox/1|${what}|${hex(root)}`));
  const sk = part('sign'), author = publicKey(sk), nameOf = part('name');
  const slot = (name) => hex(sha256(te.encode(`${hex(nameOf)}|${name}`))).slice(0, 32);
  let key = null; const aes = () => (key ||= globalThis.crypto.subtle.importKey('raw', part('seal'), 'AES-GCM', false, ['encrypt', 'decrypt']));
  const seal = async (d, name, bytes) => {
    const n = te.encode(name), plain = new Uint8Array(2 + n.length + bytes.length); plain[0] = n.length >> 8; plain[1] = n.length & 255; plain.set(n, 2); plain.set(bytes, 2 + n.length);
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12)), body = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(d) }, await aes(), plain));
    const out = new Uint8Array(12 + body.length); out.set(iv); out.set(body, 12); return b64(out);
  };
  const open = async (e) => {
    try {
      const d = tagValue(e, 'd'), u = unb64(e.content), p = new Uint8Array(await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12), additionalData: te.encode(d) }, await aes(), u.subarray(12)));
      const n = (p[0] << 8) | p[1], name = td.decode(p.subarray(2, 2 + n)); return slot(name) === d ? { name, bytes: p.slice(2 + n) } : null;
    } catch { return null; }   // not ours, or damaged: not there
  };
  let client = null; const via = () => (client ||= connect(at, { openMs: 8000, answerMs: 12000, idleMs: 60_000 }));
  const secs = () => Math.floor(now() / 1000);

  const emptied = new Map();   // slot -> when it was emptied: an older piece that a relay still shows is not there
  let known = new Map();   // name -> { d, at, until, bytes | null }
  let lookedAt = -Infinity, fullAt = -Infinity, restUntil = 0, held = 0, looking = null;
  const alive = (x) => !x.until || x.until > secs();
  const keep = (map, name, e, bytes) => {
    const was = map.get(name); if (was && was.at > e.created_at) return;
    const room = held + bytes.length <= HELD_BYTES; if (room) held += bytes.length;
    map.set(name, { d: tagValue(e, 'd'), at: e.created_at, until: expiresAt(e), bytes: room ? bytes : null });
  };
  /** every event of the space from `since` on, a page at a time from the newest back */
  async function read(since) {
    const seen = new Set(), out = []; let until, most = page, bytes = 0;
    for (let n = 0; ; n++) {
      if (n >= MOST_PAGES) throw err(503, 'there is more on this relay than can be read');   // never a part of the list told as the whole
      const got = await via().query({ authors: [author], kinds: [SHELF_KIND], limit: most, ...(since ? { since } : {}), ...(until !== undefined ? { until } : {}) });
      const fresh = got.filter((e) => !seen.has(e.id)); for (const e of fresh) { seen.add(e.id); out.push(e); if ((bytes += e.content.length) > MOST_BYTES) throw err(503, 'there is more on this relay than can be read'); }
      if (!got.length) return out;
      const oldest = Math.min(...got.map((e) => e.created_at));
      if (fresh.length) { until = oldest; continue; }   // the same second again until it brings nothing new
      if (got.length < most) { until = oldest - 1; most = page; continue; }
      if (most >= MOST_PAGE) throw err(503, 'too much was left on this relay in one second to be read whole');
      most = Math.min(MOST_PAGE, most * 4);   // a full page of one second: there may be more of that second behind it
    }
  }
  async function look() {
    const t = now(), full = t - fullAt >= fullMs, events = await read(full ? 0 : Math.floor(lookedAt / 1000) - OVERLAP_S), next = full ? new Map() : known;
    if (full) held = 0;
    for (const e of events) if (e.content === '') emptied.set(tagValue(e, 'd'), Math.max(e.created_at, emptied.get(tagValue(e, 'd')) || 0));
    for (const e of events) { if (e.created_at <= (emptied.get(tagValue(e, 'd')) || 0)) continue; const x = await open(e); if (x) keep(next, x.name, e, x.bytes); }
    known = next; lookedAt = t; if (full) { fullAt = t; await renew(); }
  }
  async function send(name, bytes) {
    if (now() < restUntil) throw err(429, 'this relay asked for fewer messages: waiting');
    const d = slot(name), before = known.get(name), e = makeEvent({ sk, kind: SHELF_KIND, tags: [['d', d], ['expiration', String(secs() + keepS)]], content: await seal(d, name, bytes), created_at: Math.max(secs(), before ? before.at + 1 : 0, (emptied.get(d) || -1) + 1) });
    try { await via().publish(e); } catch (x) {
      if (!String(x.message).includes('would not take it')) throw err(503, x.message);
      const no = refusal(x.message); if (no.status === 429) restUntil = now() + REST_MS; throw no;
    }
    keep(known, name, e, bytes);
  }
  /** what is near its end is left again, by whichever device sees it first: a space stays as long as one device opens it now and then */
  async function renew() {
    const due = [...known].filter(([, x]) => x.until && x.until - secs() < renewS && alive(x)).sort((a, b) => a[1].until - b[1].until).slice(0, RENEW_AT_ONCE);
    for (const [name] of due) { try { const b = await api.get(name); if (b) await send(name, b); } catch { return; } }   // tried again at the next whole look
  }
  const api = {
    maxFile: MAX_FILE, author,
    async list() {
      if (now() - lookedAt >= lookMs) await (looking ||= look().catch((e) => { throw e.status ? e : err(503, e.message); }).finally(() => { looking = null; }));
      return [...known].filter(([, x]) => alive(x)).map(([n]) => n);
    },
    async get(name) {
      const x = known.get(name); if (x && x.bytes && alive(x)) return x.bytes.slice();
      let got; try { got = await via().query({ authors: [author], kinds: [SHELF_KIND], '#d': [slot(name)], limit: 5 }); } catch (e) { throw err(503, e.message); }
      for (const e of got.sort((a, b) => b.created_at - a.created_at)) { if (e.content === '') { emptied.set(slot(name), e.created_at); return null; } const o = await open(e); if (o && o.name === name && !(expiresAt(e) && expiresAt(e) <= secs())) { keep(known, name, e, o.bytes); return o.bytes; } }
      return null;
    },
    async putNew(name, bytes) {
      if (bytes.length > MAX_OBJECT || te.encode(name).length > 1024) throw err(413, 'too large for a public relay');
      // looked for first, unless the list is fresh and says it is not there
      const there = known.has(name) || now() - lookedAt > LOOK_MS ? await api.get(name) : null;
      if (there) { if (there.length === bytes.length && there.every((b, i) => b === bytes[i])) return; throw err(409, `${name} exists with different bytes`); }
      await send(name, bytes);
    },
    /** ask for everything here to go: each piece is replaced by an empty one that ends within the hour. Throws when the relay stops taking them, so that it is asked again. -> how many */
    async wipe() {
      const newest = new Map(); for (const e of await read(0)) { const d = tagValue(e, 'd'), was = newest.get(d); if (!was || was.created_at < e.created_at) newest.set(d, e); }
      let n = 0; for (const [d, e] of newest) { if (e.content === '') continue; const at1 = Math.max(secs(), e.created_at + 1);
        try { await via().publish(makeEvent({ sk, kind: SHELF_KIND, tags: [['d', d], ['expiration', String(at1 + 3600)]], content: '', created_at: at1 })); } catch (x) { throw String(x.message).includes('would not take it') ? refusal(x.message) : err(503, x.message); } emptied.set(d, at1); n++; }
      known = new Map(); held = 0; lookedAt = fullAt = -Infinity; return n;
    },
    close() { client?.close(); client = null; },
  };
  return api;
}
