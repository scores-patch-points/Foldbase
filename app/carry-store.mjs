// carry-store.mjs: what a relay holds for THE COMMON CARRY (carry.mjs): sealed cells of one size, for anyone, from anyone. No names, no boxes, no passes, no address kept (a count per salted address for an hour, makeShare, tied to no cell): a sender posts records, a reader is
// given the next few after a cursor, always the same number of bytes (what is missing is made up with random records, which nobody but a key holder could tell from real ones, and no key opens them).
// HARD LIMITS: a record is exactly RECORD bytes (4 of expiry hour, CELL of cell); it lives to its hour and no longer than MAX_HOURS; the place keeps at most `cap` of them and drops the oldest first.
// Nothing can be fetched by name, and there is no delete call. Memory only here; the Worker (cloudflare/src/carry.js) keeps the same rules in D1.
import { sha256 } from './vendor/pharos/core.mjs';

export const CELL = 4096, RECORD = 4 + CELL, MAX_HOURS = 3, POST_MOST = 8, TAKE_MOST = 64, QUANTUM = 8;
export const CAP = 16384;   // typed gap: about 64 MB
export const SOURCE_HOUR = 600;   // typed gap: cells one network address may post in an hour (five devices behind one router at the normal beat)

/** how many cells one address has posted this hour, and nothing else: in memory, under a salt drawn at each start and each hour, never written, and never tied to WHICH cells. An address that is not
 *  known (a proxy that does not say) is not counted, since counting it would cap everybody together. */
export function makeShare({ most = SOURCE_HOUR, now = Date.now } = {}) {
  let hour = -1, salt, counts = new Map();
  return (source, cells) => {
    if (!source || /^(::1|::ffff:127\.|127\.|proxied)/.test(source)) return true;   // regex-ok: a loopback address
    const h = hourAt(now()); if (h !== hour) { hour = h; salt = random(16); counts = new Map(); }
    const k = hex(sha256(new TextEncoder().encode(`${hex(salt)}|${source}`))), had = counts.get(k) || 0;
    if (had + cells > most || (!had && counts.size >= 100_000)) return false;
    counts.set(k, had + cells); return true;
  };
}
export const hourAt = (ms) => Math.floor(ms / 3_600_000);
export const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
export const random = (n) => { const out = new Uint8Array(n); for (let at = 0; at < n; at += 65536) globalThis.crypto.getRandomValues(out.subarray(at, Math.min(n, at + 65536))); return out; };

/** the records of a post body, or null when it is not whole records with hours a place may keep */
export function readPost(body, now) {
  if (!body || !body.length || body.length % RECORD || body.length > POST_MOST * RECORD) return null;
  const h = hourAt(now), out = [];
  for (let at = 0; at < body.length; at += RECORD) {
    const record = body.subarray(at, at + RECORD), exp = new DataView(record.buffer, record.byteOffset, 4).getUint32(0);
    if (exp <= h || exp > h + MAX_HOURS) return null;
    out.push({ exp, record: Uint8Array.from(record), hash: hex(sha256(record.subarray(4))) });
  }
  return out;
}
/** what a reader is given: u32 cursor to ask after next, u32 newest there is, then records: as many as there are after the cursor, up to `n`, rounded UP to a step of QUANTUM with random ones. So the size says how
 *  much everybody has posted, which every reader is given alike, and nothing about the reader. */
export function reply(rows, { after, head, n, now }) {
  const count = Math.min(n, Math.max(1, Math.ceil(rows.length / QUANTUM)) * QUANTUM);
  const out = new Uint8Array(8 + count * RECORD), v = new DataView(out.buffer), exp = hourAt(now) + 2;
  v.setUint32(0, rows.length ? rows[rows.length - 1].seq : Math.min(after, head)); v.setUint32(4, head);
  for (let i = 0; i < count; i++) {
    const at = 8 + i * RECORD;
    if (rows[i]) out.set(rows[i].record, at);
    else { out.set(random(RECORD), at); v.setUint32(at, exp); }
  }
  return out;
}
export const askedCount = (u) => Math.max(1, Math.min(TAKE_MOST, Number(u.searchParams.get('n')) || 8));
export const askedAfter = (u) => Math.max(0, Math.min(0xffffffff, Number(u.searchParams.get('after')) || 0));

export function makeCarryStore({ cap = CAP, most = SOURCE_HOUR, now = Date.now } = {}) {
  const rows = new Map();   // hash -> { seq, exp, record }, in order of arrival
  let seq = 0;
  const sweep = () => { const h = hourAt(now()); for (const [k, r] of rows) if (r.exp <= h) rows.delete(k); };
  return {
    share: makeShare({ most, now }), now, sweep, size: () => rows.size, hashes: () => [...rows.keys()],
    post(recs) {
      sweep();
      for (const r of recs) if (!rows.has(r.hash)) rows.set(r.hash, { seq: ++seq, exp: r.exp, record: r.record });   // the same cell again is not a second one, and does not live longer
      while (rows.size > cap) rows.delete(rows.keys().next().value);
    },
    take(after, n) {
      sweep();
      const from = after > seq ? 0 : after, out = [];   // a cursor from before this place restarted starts over
      for (const r of rows.values()) if (r.seq > from) { out.push(r); if (out.length === n) break; }
      return reply(out, { after: from, head: seq, n, now: now() });
    },
  };
}
const te = new TextEncoder();
/** the two calls: POST /carry (records), GET /carry?after=&n=. -> { status, body }. Anything else is 404. */
export function carryAnswer(store, method, u, body, source = '', now = Date.now()) {
  if (u.pathname !== '/carry') return { status: 404, body: te.encode('not found') };
  if (method === 'GET') return { status: 200, body: store.take(askedAfter(u), askedCount(u)) };
  if (method !== 'POST') return { status: 405, body: te.encode('method not allowed') };
  const recs = readPost(body, store.now ? store.now() : now);
  if (!recs) return { status: 400, body: te.encode('not whole cells with a time this place keeps') };
  if (store.share && !store.share(source, recs.length)) return { status: 429, body: te.encode('this address has posted its share for now') };
  store.post(recs);
  return { status: 200, body: te.encode('ok') };
}
