// sweep.mjs: the first-start sweep. One canary round trip on each place this device can reach, to learn which of them can hold sealed bytes, so that what works is used
// and what does not is left alone. Nothing here adds a place: the places are handed in (the routes a space holds, and the places a person has signed in to), and the
// engine's own tests and pacing (route-memory.mjs, commons-standing.mjs) go on judging the places a space already uses. This asks a new question of every place, once:
// would you keep a sealed object for me, give it back unchanged, and let me take it away?
//
// THE CANARY goes through the shelf contract and nothing else (net.mjs; foldbase-transport-addendum.md section 1): putNew a tiny sealed object under a random name, get it
// back, compare the bytes, del it where the place has del, and time each call. It is sealed the way a log segment is: the same envelope (sealedCarrier, whose own default is
// the segment's), the same kind of sealed name (`s1/<seal>`, nameSealer, salted with the place's own account where it has one), a name of the same shape and length as
// a segment's, and a size that is a rung of commons-cover.mjs's ladder (the whole object on the wire is that many bytes, never its real length). It is sealed under a key made
// for the one canary and thrown away, never the space's key: so the place cannot tell it from a segment, and no device of the space can open it, list it as one of its own,
// or mistake it for one (a canary left in a box is a name the space's sealer does not open, and is skipped as any other name that is not the space's).
//
// WHY NOT segmentCarrier.putNew. It is the same sealing, but on a refusal for size (or on a network error with a large body) it sends again in pieces: up to dozens of
// requests. A canary must be ONE pattern per place per sweep, so it makes the one request itself, through the same sealing pieces. Test 6 opens a canary with segmentCarrier.get to show it is the same path.
//
// WHAT A PLACE IS CALLED (one reading per place per sweep; a reading is a measurement, never a verdict: the next sweep adds another and the older one stays, rule 11):
//   fast         kept it, gave back the same bytes, and a put and a get together took no longer than one sync pass
//   slow         the same, but longer than one sync pass
//   refused      answered "no": 401 no pass, 403 the owner's key is needed, 404 nothing there, 413 piece too large, anything else that is not "no answer" (the shelf is up)
//   full         507: it will not hold more (the engine never retries a 507 smaller: the canary does not either)
//   lying        its answers do not agree with each other: it returned other bytes than were written, or said "not there" for what it had just taken, or said a fresh random name was
//                already taken (409). A lying place is never fast or slow, whatever time it took.
//   unreachable  no answer: 408, 429, 502, 503, 504, a dropped connection, a call that outlasted the wait. This is route-memory.mjs's own `unreachable`, the rule the engine acts on.
// Not asked at all (and so not a reading): a place the engine is waiting out (route-memory's backoff: it was not called, so it says nothing), or one offered twice.
//
// WHAT IT LEAVES BEHIND. Where the place has del, the canary is taken away, whatever the read said (a lying place gets a del too: what was written is removed). Where del is missing,
// refused (the relay deletes only `key/` objects: 405 on any other name) or unanswered, the canary stays, and the reading says so: `left: true`, `cleanup` says why, and `wire` is
// its name at that place, so it can be taken away later or by the place's owner. It is one sealed object of one ladder rung per sweep, which only this device could ever open.
//
// FOOTPRINT. Every probe is a request the place sees. So: one canary per place per sweep (the same pattern for every place: put, get, del, never a retry, never a second size or
// name); the same rung for every place in a sweep, except that a place whose last canary stayed (it cannot delete) is only ever given the smallest rung, because what stays is the
// place's own room; places visited one at a time in an order drawn by `rand`, with a gap of commons-cover's own cadence between them (BASE_MS plus up to JITTER_MS), never a burst;
// and the first sweep a device ever makes uses the smallest rung. A pulse that carries probes calls `canary` for one place per beat.
// HOW OFTEN: rarely. The shipped relay removes only `key/` objects and, by default (limits.mjs DEFAULTS), lets no box idle out and holds 512 MB and 50,000 objects a box. A canary on it is
// therefore permanent, 1 KiB a sweep once capped: a sweep an hour adds 24 KiB a day and fills the object count in about 5.7 years. Without the cap a rung drawn from the ladder (mean 324 KiB)
// would fill a 512 MB box in about 67 days at that rate, and a smaller box sooner. A sweep belongs at first start and when a place is new or has changed, not on every beat.
//
// WHERE IT IS KEPT. The readings are this device's own: in memory, and in one secret of this device's sealed store (`keep`), like route-memory's state but kept across a restart
// so that the next sweep knows it is not the first. Never in the log, never sent, never merged with another device's. A place is kept under a hash of its address (a mailbox
// route carries its token in the address), and shown by its label (scheme and host, labelOf). Removing all of it changes no fold: the sweep writes nothing a fold reads.
//
// TYPED GAPS (ours, not measured), in plain words (`GAPS` below says them again):
//   1. SLOW is judged against one sync pass (`passMs`: the engine hands in its own syncMs, 2.5 s unless set). A place that cannot put and get inside one pass cannot keep up with a pass.
//      The pass length is typed in the engine, not measured: a measured pass length (its window by commons-dmd.mjs, for "this device's sync pass") would replace it. The sweep
//      refuses to run without `passMs` and types no default of its own. With only one reading per place per sweep, no line can be derived from the material at the first sweep.
//   2. A call is waited for 15 s plus the body at 32 KB a second (net.mjs's own: manyCarrier's give-up, fetchT's rate), then it is no answer. Neither is measured.
//   3. The ladder, the cadence and the jitter are commons-cover.mjs's typed gaps. The rung after the first sweep is drawn uniformly from the ladder: no rung is favoured, none is measured.
//   4. 404 on a get after a put that was accepted is called lying. One read cannot tell a place that denies what it took from a place whose reads lag behind its writes; a later sweep
//      that finds it fine supersedes the reading, but the reading says `absent-after-write` so the two can be told apart.
//   5. A del that answers "ok" but keeps the object is not seen (that would be a fourth request). The test world checks it from inside.
//   6. The relay removes only `key/` objects, so a canary left on a relay stays for good (limits.mjs idles nothing out by default). It is held to the smallest rung there (above), which
//      costs 1 KiB of the space's box a sweep. The cure is a relay that lets a device remove what it put (not built; app/relay.mjs is not this slice's).
//   7. 500, 501 and 505 and above are "answered no" (refused), as in the addendum and route-memory.mjs, not "no answer": the brief's "5xx" is wider than the engine's rule.
//   8. Places not swept: a shared radio (lora), devices met live or by hand (webrtc, direct, nearby, reticulum, lxmf, file), and any scheme not named below: their probe is a
//      message to a person's device or airtime others share. A caller may still offer one explicitly as `extra`.
//   9. Readings kept per place (32) and places kept (32) are memory bounds, not derived (commons-trace.mjs says the same of its caps).
import { sealedCarrier, nameSealer, importKey, newSpaceKey } from './net.mjs';
import { OVERHEAD } from './keys/ins-figure/envelope.mjs';
import { sha256 } from './vendor/pharos/core.mjs';
import { BUCKETS, BASE_MS, JITTER_MS, nextTick, bucketFor } from './commons-cover.mjs';
import { unreachable } from './route-memory.mjs';
import { labelOf } from './commons-trace.mjs';

export const CLASSES = Object.freeze(['fast', 'slow', 'refused', 'full', 'lying', 'unreachable']);
export const CAPS = Object.freeze({ rows: 32, places: 32 });
export const GIVE_UP_MS = 15_000, BYTES_PER_MS = 32;   // net.mjs: manyCarrier's give-up, and fetchT's "32 KB a second"
/** the kinds of place a sweep tries, and the kinds it leaves alone with the reason (a route scheme names them: installs.mjs ROUTES) */
export const SWEPT = Object.freeze(['relay', 'http', 'mailbox', 'outlook', 'jmap', 'matrix', 'gdrive']);
export const LEFT_ALONE = Object.freeze({
  others: 'other people\'s devices: each piece is read back from the one that holds it as it is used (others-place.mjs), and one that loses pieces is left',
  nostrbox: 'a public relay run by somebody else: a canary there would be one more thing it cannot be made to delete, and its keeper sees each one',
  gmail: 'the person\'s own mailbox: Google allows only so many lines and bytes a day, and the person\'s mail needs them',
  webdav: 'a folder of the person\'s own server: the sweep has not been tried there',
  lora: 'a shared radio with a duty cycle: one probe is dozens of frames of airtime that other people share',
  webrtc: 'a device met live holds nothing: a probe would be a message to someone\'s other device',
  direct: 'a device reached straight holds nothing that stays: a probe would be a message to its owner',
  nearby: 'a phone beside this one holds nothing that stays',
  reticulum: 'a mesh path that can take a minute to open: a probe would be a message into the mesh',
  lxmf: 'store-and-forward over a mesh: a probe would be a message to a member',
  file: 'a file moved by hand has no round trip',
});
export const GAPS = Object.freeze([
  'Slow is judged against one sync pass, whose length is typed in the engine (syncMs), not measured. The sweep needs it handed in and types none of its own.',
  'A call is waited for 15 seconds plus the body at 32 KB a second, then it counts as no answer. Neither number is measured.',
  'The probe sizes, the spacing between probes and its jitter are the cover traffic\'s typed numbers; the size after the first sweep is drawn evenly from the ladder.',
  'A place that says "not there" for what it just accepted is called lying; one read cannot tell that from a place whose reads lag its writes. The reading says which it saw.',
  'A delete that answers ok but keeps the object is not seen: it would take a fourth request.',
  'A relay removes only key objects, so a canary left on a relay stays for good (a place that cannot delete is given only the smallest size, 1 KiB). A relay that lets a device remove what it put is not built.',
  'A 500 or a 501 is "answered no" (refused), as the engine reads it; it is not "no answer".',
  'Places reached live or by hand, a shared radio, and kinds of place the sweep has not been told about are not swept unless the caller offers them.',
  'The readings kept per place (32) and the places kept (32) are memory bounds, not derived.',
]);

const te = new TextEncoder();
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const idOf = (what) => hex(sha256(te.encode(`eodb-sweep-id/1|${what}`))).slice(0, 16);
const pick = (rand, n) => Math.min(n - 1, Math.floor(rand() * n));
const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const napping = (ms) => new Promise((done) => { const t = setTimeout(done, ms); if (t.unref) t.unref(); });

/** the gap between two probes: the cover traffic's own cadence, slipped by its jitter */
export const gapMs = (rand = Math.random) => nextTick(0, BASE_MS, JITTER_MS, rand);

/** a place, from what a caller may hand in: { uri, shelf } (the engine's routes) or { name, carrier } (account-places.mjs) */
export function asPlace(p) {
  const shelf = (p && (p.shelf || p.carrier || p.raw)) || null;
  return p && p.uri ? { id: idOf(`u|${p.uri}`), label: labelOf(p.uri), shelf } : { id: idOf(`n|${(p && p.name) || ''}`), label: String((p && p.name) || 'a place'), shelf };
}

/** the places to sweep out of the routes a space holds ([{ uri, raw, direct, live }], as the engine builds them) and any the caller offers outright ({ uri, shelf } or { name, carrier }).
 *  `left` says which were not swept and why. */
export function placesFrom(routes = [], extra = []) {
  const places = [], left = [];
  for (const r of routes) {
    const uri = String((r && r.uri) || ''), i = uri.indexOf(':'), scheme = i < 0 ? uri : uri.slice(0, i), label = labelOf(uri);
    if (r.direct || r.live) left.push({ label, why: LEFT_ALONE.webrtc });
    else if (LEFT_ALONE[scheme]) left.push({ label, why: LEFT_ALONE[scheme] });
    else if (!SWEPT.includes(scheme)) left.push({ label, why: 'a kind of place the sweep has not been told about' });
    else if (!r.raw) left.push({ label, why: 'nothing to call' });
    else places.push({ uri, shelf: r.raw });
  }
  for (const x of extra) places.push(x);
  return { places, left };
}

/** what one failed call means, by the vocabulary the engine acts on (addendum section 1). `held`: the engine is waiting out this place (route-memory's backoff), so it was not asked. */
export function verdict(e, step = 'put') {
  if (e && e.backoff) return { held: true };
  if (unreachable(e)) return { class: 'unreachable', why: e && e.status ? `no answer (${e.status})` : 'no answer' };
  const s = e && e.status;
  if (step === 'get' && s === 404) return { class: 'lying', why: 'absent-after-write' };
  if (s === 401) return { class: 'refused', why: 'no-pass' };
  if (s === 403) return { class: 'refused', why: 'owner-key' };
  if (s === 404) return { class: 'refused', why: 'absent' };
  if (s === 409) return { class: 'lying', why: 'name-taken' };   // the name is random and fresh: a place that says it is taken, with other bytes, contradicts itself
  if (s === 413) return { class: 'refused', why: 'too-large' };
  if (s === 507) return { class: 'full', why: 'full' };
  return { class: 'refused', why: `answered no${s ? ` (${s})` : ''}` };
}

/** a name of the shape and length of a log segment's: `<8 hex>.<4 hex>/<6 digits>-<count>-<8 hex>.seg` (engine.mjs), made of `rand` */
function segmentLikeName(rand) {
  const some = (n, base) => Array.from({ length: n }, () => pick(rand, base).toString(base)).join('');
  return `${some(8, 16)}.${some(4, 16)}/${some(6, 10)}-${1 + pick(rand, 9)}-${some(8, 16)}.seg`;
}

async function call(fn, now, waitMs) {
  const t0 = now(); let timer;
  try {
    const value = await Promise.race([Promise.resolve().then(fn), new Promise((_, no) => { timer = setTimeout(no, waitMs, Object.assign(new Error('no answer in time'), { name: 'AbortError' })); if (timer.unref) timer.unref(); })]);
    return { ok: true, value, ms: now() - t0 };
  } catch (error) { return { ok: false, error, ms: now() - t0 }; } finally { clearTimeout(timer); }
}

/**
 * one canary on one place: put, get, del, as above. `bytes` is a rung of the ladder (what goes on the wire). Returns the reading, or `{ held: true, label }` when the engine is waiting out
 * the place and it was not called. `key` (hex) is for tests only: left out, each canary is sealed under a key made for it.
 */
export async function canary(place, { bytes = BUCKETS[0], now = Date.now, rand = Math.random, passMs, key: keyHex = null, giveUpMs = GIVE_UP_MS } = {}) {
  if (bucketFor(bytes) !== bytes) throw new TypeError(`canary: a probe is one rung of the ladder (${BUCKETS.join(', ')}), not ${bytes}`);
  if (!(Number.isFinite(passMs) && passMs > 0)) throw new TypeError('canary: passMs, the length of one sync pass in ms (the engine\'s syncMs), is required: slow is judged against it and no default is typed here');
  const p = asPlace(place), shelf = p.shelf;
  const row = { id: p.id, label: p.label, at: now(), bytes, class: null, why: null, ms: { put: null, get: null, del: null }, rt: null, cleanup: 'none', left: false, wire: null };
  if (!shelf || typeof shelf.putNew !== 'function' || typeof shelf.get !== 'function') return { ...row, class: 'refused', why: 'not-a-shelf' };   // nothing to call: no request
  const hexKey = keyHex || newSpaceKey(), key = await importKey(hexKey), sealer = nameSealer(hexKey), logical = segmentLikeName(rand), payload = new Uint8Array(bytes - OVERHEAD);   // zeros: sealed, they look like anything
  let sealed = null; await sealedCarrier({ putNew: async (_n, b) => { sealed = b; } }, key).putNew(logical, payload);   // the segment's own sealing, with nothing to call
  if (sealed.length !== bytes) throw new Error(`canary: sealed to ${sealed.length} bytes, not the rung ${bytes}`);
  const wait = (n) => giveUpMs + Math.ceil(n / BYTES_PER_MS);
  let wrote = 'no', verdictNow = null, wire = null;
  const salt = await call(() => (shelf.account ? shelf.account() : ''), now, wait(0));
  if (!salt.ok) verdictNow = verdict(salt.error);
  else {
    wire = await sealer.seal('seg', String(salt.value ?? ''), logical);
    const put = await call(() => shelf.putNew(wire, sealed), now, wait(bytes));
    row.ms.put = put.ms;
    if (put.ok) wrote = 'yes'; else { verdictNow = verdict(put.error); if (unreachable(put.error)) wrote = 'maybe'; }   // a put that got no answer may have landed
    if (wrote === 'yes') {
      const got = await call(() => shelf.get(wire), now, wait(bytes));
      row.ms.get = got.ms;
      if (!got.ok) verdictNow = verdict(got.error, 'get');
      else if (got.value == null) verdictNow = { class: 'lying', why: 'absent-after-write' };
      else {
        const back = got.value instanceof Uint8Array ? got.value : got.value instanceof ArrayBuffer ? new Uint8Array(got.value) : null;
        if (!back) verdictNow = { class: 'lying', why: 'not-bytes' };
        else if (!sameBytes(back, sealed)) verdictNow = { class: 'lying', why: 'other-bytes' };
        else { const opened = await sealedCarrier({ get: async () => back }, key).get(logical); if (!opened || !sameBytes(opened, payload)) verdictNow = { class: 'lying', why: 'unopenable' }; }
      }
    }
  }
  if (verdictNow && verdictNow.held) return { held: true, label: p.label };
  if (wrote !== 'no') {   // whatever the read said, what was written is taken away where the place can
    if (typeof shelf.del !== 'function') row.cleanup = 'no-del';
    else {
      const d = await call(() => shelf.del(wire), now, wait(0));
      row.ms.del = d.ms; row.cleanup = d.ok ? 'deleted' : d.error && d.error.backoff ? 'not-tried' : unreachable(d.error) ? 'no-answer' : 'refused';
    }
    row.left = row.cleanup !== 'deleted'; if (row.left) row.wire = wire;
  }
  if (verdictNow) { row.class = verdictNow.class; row.why = verdictNow.why; }
  else { row.rt = row.ms.put + row.ms.get; row.class = row.rt > passMs ? 'slow' : 'fast'; }
  return row;
}

/** what this device has learned from its sweeps, per place, bounded. `keep` is { load(), save(object) }: this device's sealed secret, or nothing (memory only). */
export function sweepMemory({ keep = null, caps = CAPS } = {}) {
  const m = new Map(); let loaded = null;   // id -> { label, rows: [] }
  const snapshot = () => ({ v: 1, places: [...m].map(([id, x]) => ({ id, label: x.label, rows: x.rows })) });
  return {
    hydrate() {
      return loaded ||= (async () => {
        if (!keep) return;
        try { const v = await keep.load(); if (v && v.v === 1 && Array.isArray(v.places)) for (const x of v.places.slice(-caps.places)) if (x && typeof x.id === 'string' && Array.isArray(x.rows)) m.set(x.id, { label: String(x.label || ''), rows: x.rows.slice(-caps.rows) }); } catch (e) { /* unreadable: start empty, as a device that has just opened */ }
      })();
    },
    async remember(reading) {
      await this.hydrate();
      const x = m.get(reading.id) || (m.size >= caps.places && m.delete(m.keys().next().value), m.set(reading.id, { label: reading.label, rows: [] }).get(reading.id));
      x.rows.push(reading); if (x.rows.length > caps.rows) x.rows.shift();
      m.delete(reading.id); m.set(reading.id, x);   // most recently swept last
      if (keep) { try { await keep.save(snapshot()); } catch (e) { /* only this device's memory: losing it costs one more first sweep, never a fold */ } }
    },
    empty: () => m.size === 0,
    /** the latest reading of one place, or null */
    last: (id) => { const x = m.get(id); return x && x.rows.length ? { ...x.rows[x.rows.length - 1] } : null; },
    /** the readings kept for a place, oldest first */
    readings: (id) => (m.get(id) ? m.get(id).rows.map((r) => ({ ...r })) : []),
    /** the latest reading of every place */
    latest: () => [...m.values()].map((x) => ({ ...x.rows[x.rows.length - 1] })),
    forget: (id) => m.delete(id),
  };
}

/**
 * sweep({ places, now, rand, passMs, ... }): one canary on each place, one at a time, spaced. `places` are { uri, shelf } or { name, carrier }. `now` and `rand` are injectable, as is
 * `sleep(ms)`, so a pulse (or a test) owns the clock; `stop()` ends it early; `bytes` fixes the rung (the pulse's own bucket); `keep` is this device's secret store (above);
 * `memory` hands in one already made. Returns { at, bytes, readings, skipped, gaps }. Does not schedule itself.
 */
export async function sweep({ places = [], now = Date.now, rand = Math.random, sleep = napping, passMs, bytes = null, stop = () => false, keep = null, memory = null, key = null, giveUpMs = GIVE_UP_MS } = {}) {
  if (!(Number.isFinite(passMs) && passMs > 0)) throw new TypeError('sweep: passMs, the length of one sync pass in ms (the engine\'s syncMs), is required: slow is judged against it and no default is typed here');
  const mem = memory || sweepMemory({ keep }); await mem.hydrate();
  const rung = bytes != null ? bytes : mem.empty() ? BUCKETS[0] : BUCKETS[pick(rand, BUCKETS.length)];   // the first sweep a device makes is the smallest
  if (bucketFor(rung) !== rung) throw new TypeError(`sweep: a probe is one rung of the ladder (${BUCKETS.join(', ')}), not ${rung}`);
  const seen = new Set(), todo = [], skipped = [];
  for (const raw of places) { const p = asPlace(raw); if (seen.has(p.id)) { skipped.push({ label: p.label, why: 'offered twice' }); continue; } seen.add(p.id); todo.push({ ...p, raw }); }
  for (let i = todo.length - 1; i > 0; i--) { const j = pick(rand, i + 1); [todo[i], todo[j]] = [todo[j], todo[i]]; }   // no fixed order
  const readings = [], gaps = [], at = now();
  for (let i = 0; i < todo.length; i++) {
    if (stop()) { for (const p of todo.slice(i)) skipped.push({ label: p.label, why: 'stopped' }); break; }
    const last = mem.last(todo[i].id), r = await canary(todo[i].raw, { bytes: last && last.left ? BUCKETS[0] : rung, now, rand, passMs, key, giveUpMs });   // what stays is the place's room: the smallest rung only
    if (r.held) skipped.push({ label: r.label, why: 'the engine is waiting this place out' });
    else { readings.push(r); await mem.remember(r); }
    if (i + 1 < todo.length && !r.held && r.ms.put !== null) { const gap = gapMs(rand); gaps.push(gap); await sleep(gap); }   // a place that was not called costs the next one no wait
  }
  return { at, bytes: rung, readings, skipped, gaps };
}
