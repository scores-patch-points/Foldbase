// nostr.mjs: just enough Nostr (NIP-01 events, relays over WebSocket) to leave a sealed, short-lived INTRODUCTION on a relay, so two devices can find each other where there is no relay of the space's own.
// Not a shelf: a Nostr relay holds nothing of the space. Portable: the browser and Node (a WebSocket is the platform's own).
//
// An event is signed with BIP-340 Schnorr over secp256k1 (vendor/noble-secp256k1, checked against the BIP's vectors). The key is a THROWAWAY one, made for one introduction and never kept, so a relay cannot tell
// that two introductions came from one device or one space. The payload is sealed by the caller under the space key; the relay sees a random-looking blob, a hash for a name, a time, and an address.
// A relay may keep an event after its expiry or ignore a deletion request, so nothing here counts on either: what is left is sealed, and stale ones are not used (relay-side expiry is a courtesy).
import { schnorr } from './vendor/noble-secp256k1/curves/secp256k1.js';
import { sha256 } from './vendor/noble-secp256k1/hashes/sha2.js';

const te = new TextEncoder();
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from(String(h).match(/../g) || [], (x) => parseInt(x, 16));   // regex-ok: hex format
const HEX = (n) => (v) => typeof v === 'string' && v.length === n && /^[0-9a-f]+$/.test(v);   // regex-ok: hex format

/** kinds by NIP-01: ephemeral ones are forwarded and not stored; addressable ones are kept, one per (kind, key, d tag) */
export const isEphemeral = (k) => k >= 20000 && k < 30000;
export const isAddressable = (k) => k >= 30000 && k < 40000;
/** NIP-78 "arbitrary custom app data": addressable, so a relay may keep it until its expiry. What an introduction is. */
export const INTRO_KIND = 30078;

export const newKey = () => schnorr.utils.randomSecretKey();
export const publicKey = (sk) => hex(schnorr.getPublicKey(sk));
/** NIP-01: the id is the SHA-256 of [0, pubkey, created_at, kind, tags, content] as compact JSON */
export const eventId = (e) => hex(sha256(te.encode(JSON.stringify([0, e.pubkey, e.created_at, e.kind, e.tags, e.content]))));
export const tagValue = (e, name) => (e.tags.find((t) => t[0] === name) || [])[1];
/** may this introduction be used now? Only if it is no older than the wait and has not expired. A relay may keep or return one past either, so the device decides, not the relay. */
export const fresh = (e, now, ttl) => e.created_at >= now - ttl && (expiresAt(e) || 0) > now;
export const expiresAt = (e) => { const v = Number(tagValue(e, 'expiration')); return Number.isFinite(v) && v > 0 ? v : null; };   // NIP-40

export function makeEvent({ sk, kind, tags = [], content = '', created_at = Math.floor(Date.now() / 1000) }) {
  const e = { pubkey: publicKey(sk), created_at, kind, tags, content }; e.id = eventId(e); e.sig = hex(schnorr.sign(unhex(e.id), sk)); return e;
}
/** is this a well-formed event whose id is its content's hash and whose signature is its key's? Never throws. */
export function verifyEvent(e) {
  try {
    if (!e || !HEX(64)(e.id) || !HEX(64)(e.pubkey) || !HEX(128)(e.sig) || !Number.isInteger(e.created_at) || !Number.isInteger(e.kind) || typeof e.content !== 'string') return false;
    if (!Array.isArray(e.tags) || !e.tags.every((t) => Array.isArray(t) && t.every((x) => typeof x === 'string'))) return false;
    return e.id === eventId(e) && schnorr.verify(unhex(e.sig), unhex(e.id), unhex(e.pubkey));
  } catch (err) { return false; }
}
/** the cheap look before the dear one (a signature): an event of no known form fits nothing */
const fits = (f, e) => { try { return !!e && matches(f, e); } catch (x) { return false; } };
/** a NIP-01 filter against one event: ids, authors, kinds, since, until, and #x tag filters */
export function matches(f, e) {
  if (f.ids && !f.ids.some((p) => e.id.startsWith(p))) return false;
  if (f.authors && !f.authors.some((p) => e.pubkey.startsWith(p))) return false;
  if (f.kinds && !f.kinds.includes(e.kind)) return false;
  if (f.since !== undefined && e.created_at < f.since) return false;
  if (f.until !== undefined && e.created_at > f.until) return false;
  for (const k of Object.keys(f)) if (k.length === 2 && k[0] === '#') { if (!e.tags.some((t) => t[0] === k[1] && f[k].includes(t[1]))) return false; }
  return true;
}

/**
 * One relay over one WebSocket, kept and reused for a while, opened again when it drops. `publish(event)` resolves when the relay says it took it (and says why when it did not); `query(filter)`
 * resolves with the events that came back before the relay said it had sent all it had (EOSE), checked: an event that does not verify is left out. Both give up after `answerMs`.
 * Typed gaps: the waits are hand-set. A new look each time means a request per poll to a public relay, which some limit; one kept subscription would be gentler.
 */
/** typed gap: hand-set. The longest message taken from a relay: many times what anything here leaves on one */
const MOST_FRAME = 512 * 1024;
export function relay(url, { WebSocket: WS = globalThis.WebSocket, openMs = 5000, answerMs = 5000, idleMs = 30000 } = {}) {
  let ws = null, opening = null, idle = null, n = 0; const waiting = new Map();
  const bye = (why) => { for (const [k, w] of [...waiting]) { waiting.delete(k); w.fail(new Error(why)); } };
  function open() {
    if (ws && ws.readyState === 1) return Promise.resolve(ws);
    if (opening) return opening;
    return (opening = new Promise((resolve, reject) => {
      if (typeof WS !== 'function') { opening = null; return reject(new Error('no WebSocket in this Node: use Node 22 or later, or Node 20.10 or later started with --experimental-websocket')); }   // said in words, not "WS is not a constructor"
      let s; try { s = new WS(url); } catch (e) { opening = null; return reject(e); }
      const t = setTimeout(() => { try { s.close(); } catch (e) { /* gone */ } opening = null; reject(new Error('the relay did not open')); }, openMs);
      s.onopen = () => { clearTimeout(t); ws = s; opening = null; resolve(s); };
      s.onerror = () => {};
      s.onclose = () => { clearTimeout(t); if (ws === s) ws = null; if (opening) { opening = null; reject(new Error('the relay closed')); } bye('the relay closed'); };
      s.onmessage = (m) => {
        if ((m.data.length || m.data.byteLength || 0) > MOST_FRAME) return; let a; try { a = JSON.parse(typeof m.data === 'string' ? m.data : new TextDecoder().decode(m.data)); } catch (e) { return; }
        if (!Array.isArray(a)) return;
        if (a[0] === 'OK') waiting.get('ok:' + a[1])?.done([a[2], a[3]]);
        else if (a[0] === 'EVENT') waiting.get('sub:' + a[1])?.event(a[2]);
        else if (a[0] === 'EOSE') waiting.get('sub:' + a[1])?.done();
        else if (a[0] === 'CLOSED') waiting.get('sub:' + a[1])?.fail(new Error(`the relay closed the request: ${a[2] || ''}`));
      };
    }));
  }
  const watches = new Set();   // while anything is watched the socket is kept
  const touch = () => { clearTimeout(idle); if (watches.size) return; idle = setTimeout(() => api.close(), idleMs); idle.unref?.(); };
  const ask = (key, send, handlers) => new Promise((resolve, reject) => {
    const t = setTimeout(() => { waiting.delete(key); reject(new Error('the relay did not answer')); }, answerMs); t.unref?.();
    waiting.set(key, { ...handlers, done: (v) => { clearTimeout(t); waiting.delete(key); resolve(v); }, fail: (e) => { clearTimeout(t); waiting.delete(key); reject(e); } });
    try { send(); } catch (e) { clearTimeout(t); waiting.delete(key); reject(e); }
  });
  const api = {
    url,
    async publish(event) {
      const s = await open(); touch();
      const [ok, msg] = await ask('ok:' + event.id, () => s.send(JSON.stringify(['EVENT', event])), {});
      if (!ok) throw new Error(`the relay would not take it: ${msg || 'no reason given'}`);
    },
    async query(filter) {
      const s = await open(); touch(); const sub = 'q' + (++n) + Math.random().toString(36).slice(2, 8), got = [];
      try { await ask('sub:' + sub, () => s.send(JSON.stringify(['REQ', sub, filter])), { event: (e) => { if (got.length < 200) got.push(e); } }); }
      finally { try { if (s.readyState === 1) s.send(JSON.stringify(['CLOSE', sub])); } catch (e) { /* gone */ } }
      return got.filter((e) => fits(filter, e) && verifyEvent(e));
    },
    /** hear every event that fits, as it comes, until the function given back is called. Opened again when the relay goes, ever less often (typed gap: 2 s, doubling to 5 minutes) */
    watch(filter, on) {
      let over = false, key = '', timer = null, wait = 2000; const w = { end };
      const again = () => { key = ''; if (over) return; clearTimeout(timer); timer = setTimeout(go, wait); timer.unref?.(); wait = Math.min(300_000, wait * 2); };
      async function go() {
        try {
          const s = await open(); if (over) return touch(); clearTimeout(idle);
          const sub = 'w' + (++n) + Math.random().toString(36).slice(2, 8); key = 'sub:' + sub;
          waiting.set(key, { event: (e) => { if (!over && fits(filter, e) && String(e.content).length <= 65536 && verifyEvent(e)) on(e); }, done: () => { wait = 2000; }, fail: () => { waiting.delete('sub:' + sub); again(); } });
          s.send(JSON.stringify(['REQ', sub, filter]));
        } catch (e) { again(); }
      }
      function end() { if (over) return; over = true; clearTimeout(timer); watches.delete(w); if (key) { waiting.delete(key); try { if (ws && ws.readyState === 1) ws.send(JSON.stringify(['CLOSE', key.slice(4)])); } catch (e) { /* gone */ } } touch(); }
      watches.add(w); go(); return end;
    },
    close() { clearTimeout(idle); for (const w of [...watches]) w.end(); clearTimeout(idle); const s = ws; ws = null; if (s) { try { s.close(); } catch (e) { /* gone */ } } bye('closed'); },
  };
  return api;
}
