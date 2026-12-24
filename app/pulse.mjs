// pulse.mjs: THE COMMON PULSE. Every place a space uses is spoken to on one public beat, whether or not there is news, and whatever the place answered.
//
// WHY (simulation of 2026-12-15, exploratory: 40 devices x 2 places, bursty activity, chance 2.5%, an attacker pairing each device's two streams by cadence and activity shape):
//   as built 100% paired; delay only 100%; a message only when there is news 100%; ONE cadence for everyone, jittered, an independent phase per place, a message every tick, one size: 3.7%
//   (1.5 x chance); a cadence tuned per device from its own demand 25%; a cadence that follows recent activity 100%. So: nothing that adapts to the device may show on the wire. Adaptation belongs
//   inside the seal, or to the person; the beat is a convention that is the same for everyone (commons-cover.mjs: BASE_MS and JITTER_MS are TYPED GAPS, said there, and not moved here).
//
// WHAT IT DOES. The engine's pass no longer reaches a place. It is handed a BUFFER for each place (`take`): a listing, objects already fetched, and an outbox. The wire is touched only here, by the place's own
// timer, and a tick does the same four things every time:
//   one LIST of the place; the fetches of at most `readsPerTick` objects that list showed (what OTHER devices wrote; never what this device wrote);
//   one WRITE: the oldest real piece in the outbox if there is one, else a cargo piece (below), else cover;
//   one DELETE: the cover slot that is two periods old, or a name that was never there (so the request count does not tell a tick that wrote cover from one that wrote real data).
// Each place has its own phase (a draw in [0, BASE_MS)) and its own jitter, and the next tick is worked out from THIS tick's scheduled time and that place's own draw before anything is asked of the place, so no
// answer, no error, no slow request and no signed-out place can move any place's schedule. (b) in test/pulse.test.mjs plays exactly that. A tick whose timer fires more than a whole beat late (a sleeping laptop)
// does not burst to catch up: it is counted (`missed`) and the beat goes on from now.
//
// WHAT IT DOES NOT DELAY. Devices and direct links are not buffered: a change still goes at once to them (engine.mjs: a write wakes a pass over devices only). It reaches the providers on the next tick: the pulse
// runs a buffer-only pass `preMs` before each tick so everything written since the last one is ONE piece in that tick's message (typing is not a segment a pass). A real event waits half a beat on average.
//
// COVER. A tick with nothing real carries cover: `coverBucket` bytes that look like a sealed object, under a name that looks like a sealed name (same prefix, same length as the last real one), derived with a keyed hash from
// the space (the writer's own secret, the place, the slot): `slot = floor(scheduled time / beat)`. Cover is a ROLLING SLOT: deleted by its writer through `del` when it is `slotPeriods` periods old. Real data is never
// a slot: it is an ordinary segment, and stays.
//   A shelf that cannot delete (create-only: the relay answers 405 to a delete of anything but a content key; the transport addendum says so) gets a RING instead: cover reuses `ring` names, with the same bytes each time
//   (a put of the same bytes under a taken name is a no-op, and a one-name box slot is all it ever costs), so cover can never take more than `ring` objects of a box and cannot reach limits.mjs's flood limits
//   (boxObjects 50,000, boxBytes 512 MB). Said about both: the provider still sees WHICH names stay. Real objects are the ones that stay, so the growth of what a place holds tells the ticks that carried real data. The
//   beat hides requests (when, how many, how big); it does not hide the stored set, nor an object's creation time at the place. That is a typed gap, not a promise.
//
// ERRORS. A failed list, put, get or delete is counted in `state()` and shows nowhere else. A real piece that failed is dropped, and the buffer takes no new piece for 2, 4, 8 ... ticks (`retryCap`; cover goes out between), after which
// the engine, which no longer sees the piece listed, builds it again with whatever came after (one write per tick, always). One the place refuses as already taken (409) holds this very content (the name carries its hash): counted as there. A piece sent is believed to be there until `confirmLists` listings in a row fail to show
// it; then the engine sends it again. That is the repair, with no ladder: the ladder (commons-repair.mjs), pacing (commons-pace.mjs, pacing.mjs) and the route memory's hold are OFF while this runs, because each of
// them changes WHEN a place is spoken to according to what the place did or what this device did, and the schedule is the one thing that must not follow either.
//
// CARGO. `pulse.cargo(fn)` lets other code put work ON the pulse and never beside it. `fn({ uri, tick, at, slot, bucket })` is asked once per tick per place, synchronously, and may return
//     { put: { name, bytes }, read: { name }, done(result) }
//   `put` takes the place of cover (never of real data, which goes first) and must already be an object of a ladder size (bucketFor(len) === len: the pulse does not pad what it did not seal); it is written at the
//   raw level (below the segment seal) and is deleted when two periods old like cover unless `slot: false`. `read` is made after the list, ahead of the ordinary fetches. `done` is told what came of each:
//     { phase: 'put' | 'read', ok, error?, bytes?, deferred?, uri, tick }
//   A canary probe (write an object, read it back a tick later) is two ticks of cargo and nothing more on the wire than any other two ticks.
//
// TYPED GAPS (ours, none measured on a real provider): the constants in commons-cover.mjs's PULSE section; the size of a REAL piece (the pulse sends what the engine sealed; padding it to the ladder is the wrapper's, not
// built into the pulse: `veil: true` pads them to the ladder, and a real piece larger than `coverBucket` is a size signal either way); gets per tick follow other devices' writes; what the engine does outside a pass
// (key-change handover, file blobs, mail compaction, introduction drops, on-demand downloads) does not go on the pulse and, where it passes the buffer, fails closed (`dark`) instead of going straight; deleting a file
// for good removes its key record at once, off the beat; a device with the pulse on does not end an era (it could not leave the others their records), and reads its own record on a tick; a place that never answers a
// first listing is never written to.
import { BASE_MS, JITTER_MS, PULSE, bucketFor, nextTick } from './commons-cover.mjs';

const te = new TextEncoder();
const b64u = (u8) => btoa(String.fromCharCode(...u8)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const pending = (why) => Object.assign(new Error(`not on the pulse yet: ${why}`), { pending: true });

const MACS = new Map();
const macKey = (secret) => {
  let k = MACS.get(secret);
  if (!k) { k = globalThis.crypto.subtle.importKey('raw', te.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); MACS.set(secret, k); if (MACS.size > 32) MACS.delete(MACS.keys().next().value); }
  return k;
};
/** n bytes that cannot be told from random without the secret: keyed hash blocks */
export async function stream(secret, label, n) {
  const key = await macKey(secret), out = new Uint8Array(n);
  for (let i = 0; i * 32 < n; i++) out.set(new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', key, te.encode(`${label}|${i}`))).subarray(0, Math.min(32, n - i * 32)), i * 32);
  return out;
}
/** the name of a cover slot: deterministic from the secret, the place and the slot, shaped like a sealed segment name (`prefix` + base64url of `nameBytes` bytes) */
export const coverName = async (secret, uri, slot, { prefix = 's1/', nameBytes = 56 } = {}) => prefix + b64u(await stream(secret, `eodb-cover-name/1|${uri}|${slot}`, nameBytes));
/** the bytes of a cover object: deterministic from its name, so a name reused (a ring) is the same bytes each time and a put of it is a no-op, never a 409 */
export const coverBytes = (secret, name, size) => stream(secret, `eodb-cover-bytes/1|${name}`, size);

const realClock = { now: () => Date.now(), setTimer: (f, ms) => { const t = setTimeout(f, ms); if (t && t.unref) t.unref(); return t; }, clearTimer: (t) => clearTimeout(t) };
const cryptoRand = () => globalThis.crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
const status = (e) => (e && Number.isFinite(e.status) ? e.status : null);
const begin = async (f) => f();   // begins the call now, and turns an adapter that throws at once into an ordinary refusal
const cannotDelete = (e) => [405, 501].includes(status(e));   // the shelf says it has no such call for this name; any other failure is not an answer about what it can do

/**
 * o.secret: async () => string. REQUIRED: the writer's own secret (cover names and bytes are keyed from it); without one cover could be told from real objects, so there is no default.
 * o.clock: { now, setTimer, clearTimer } (a test passes its own); o.rand: (uri) => () => [0,1) (one stream per place); o.base, o.jitter: ms (the typed beat); o.digest: async () => void (a buffer-only pass of the engine);
 * o.active: () => boolean (false once this device is withdrawn: nothing is sent, the beat goes on silently); o.interest: (name) => boolean (names worth fetching ahead of being asked for); o.namePrefix, o.nameBytes (the length of a sealed name to begin with; it follows what the place is seen to hold).
 */
export function makePulse(o = {}) {
  if (typeof o.secret !== 'function') throw new Error('pulse: needs `secret`: a function giving this writer\'s own secret (cover must not be told from real objects, so there is no default)');
  const clock = o.clock || realClock, base = o.base ?? BASE_MS, jitter = o.jitter ?? JITTER_MS, bucket = o.bucket ?? PULSE.coverBucket;
  const reads = o.reads ?? PULSE.readsPerTick, preMs = o.preMs ?? PULSE.preMs, periods = o.slotPeriods ?? PULSE.slotPeriods, confirm = o.confirmLists ?? PULSE.confirmLists;
  const queueMax = o.queue ?? PULSE.queue, retryCap = o.retryCap ?? PULSE.retryCap, ring = o.ring ?? PULSE.ring, cap = o.cacheBytes ?? PULSE.cacheBytes, stale = (o.staleTicks ?? PULSE.staleTicks) * (base + jitter), prefix = o.namePrefix ?? 's1/';
  const randFor = o.rand || (() => cryptoRand), active = o.active || (() => true), digest = o.digest || (async () => {}), interest = o.interest || (() => true);
  const places = new Map(), cargos = new Set(), inflight = new Set(), served = new Set();   // `served`: names the engine has been given, from any place: not fetched again by another
  let running = false, epoch = null, nameBytes = o.nameBytes ?? 56;
  const track = (p) => { inflight.add(p); p.then(() => inflight.delete(p), () => inflight.delete(p)); return p; };
  let gated = false;   // the engine's own gate (a person who syncs only on their VPN) said no at its last pass: nothing is sent while it does, and the beat goes on silently
  const turn = async () => { try { const r = await digest(); gated = !!(r && r.paused); } catch (e) { /* a pass reports its own errors */ } };
  const slotOf = (at) => Math.floor(at / base);

  function newPlace(uri) {
    const P = { uri, inner: null, raw: null, rand: randFor(uri), tick: 0, missed: 0, nextAt: 0, timer: null, pre: null, seenAt: clock.now(), snap: null, lists: 0, listSeq: 0, applied: 0,
      pool: [], fails: 0, hold: 0, mine: new Map(), cache: new Map(), cacheBytes: 0, wants: new Set(), tried: new Map(), side: new Map(), sideWants: new Set(), live: [], deletable: null, cover: null, ringBytes: new Map(),
      sent: 0, exists: 0, fetched: 0, covered: 0, cargoed: 0, errors: 0, lastError: null, deleted: 0, writeOnly: false, epoch };
    const take = (n, bytes) => { P.cache.delete(n); P.cache.set(n, bytes); P.cacheBytes += bytes.length; for (const [x, b] of P.cache) { if (P.cacheBytes <= cap) break; if (x === n) continue; P.cache.delete(x); P.cacheBytes -= b.length; } };
    P.keep = take;
    // what the engine's pass sees as the place: a listing, objects, an outbox. It never reaches the wire.
    P.facade = {
      async list() { if (!P.snap) throw pending('the place has not been listed yet'); return [...new Set([...P.snap, ...P.mine.keys()])]; },
      async get(n) {
        const m = P.mine.get(n); if (m) { served.add(n); return m.bytes; }
        const c = P.cache.get(n); if (c) { served.add(n); return c; }
        P.wants.add(n); throw pending(`${n} is not fetched yet`);   // an error, never null: a null would read as "the place has not got it" and a repair would follow
      },
      async putNew(n, bytes) {
        const m = P.mine.get(n), b = Uint8Array.from(bytes);
        if (m) { if (same(m.bytes, b)) return; throw Object.assign(new Error(`${n} exists with different bytes; carriers never overwrite`), { status: 409 }); }
        if (P.snap && P.snap.has(n)) { const c = P.cache.get(n); if (c && same(c, b)) return; throw Object.assign(new Error(`${n} exists; carriers never overwrite`), { status: 409 }); }
        // ONE message a tick: with a piece already waiting for the beat, a second is refused (the engine keeps what it meant to send and sends it with the next piece, all in one). Nothing was recorded as sent.
        if (P.tick < P.hold || [...P.mine.values()].filter((m) => m.state !== 'sent').length >= queueMax) throw pending('waiting for the next beat');
        P.mine.set(n, { name: n, bytes: b, state: 'queued', tries: 0, sentList: 0 });
          },
      version: () => undefined,
    };
    const no = () => Promise.reject(Object.assign(new Error(`${uri} is spoken to on the pulse only`), { pending: true, dark: true }));
    P.dark = { list: no, get: no, putNew: no, del: no };
    // the one thing read beside the log: a `key/` record (this device's era keys, keys/rec-pattern/eras.mjs). Asked for, it is fetched by a later tick, out of that tick's reads; nothing is put or removed this way.
    P.records = {
      async list() { if (!P.snap) throw pending('the place has not been listed yet'); return [...P.snap]; },
      async get(n) {
        const c = P.side.get(n); if (c) return c;
        if (typeof n !== 'string' || !n.startsWith('key/') || !P.snap || !P.snap.has(n)) return null;
        P.sideWants.add(n); throw pending(`${n} is not fetched yet`);
      },
      putNew: no, del: no,
    };
    return P;
  }

  // `offbeat`: file objects and key records (`blob/`, `key/`) go straight to the place, so that files sync and eras can still be ended, and are SEEN to go. Everything else asked of the raw place stays dark.
  const BESIDE = /^(blob|key)\//;   // regex-ok: object name format
  const beside = (P, raw) => {
    const only = (op) => (n, ...a) => (BESIDE.test(n) ? raw[op](n, ...a) : P.dark[op](n, ...a));
    const out = { list: () => P.facade.list(), get: only('get'), putNew: only('putNew') };
    if (typeof raw.del === 'function') out.del = only('del');
    return out;
  };

  // ---- the schedule: nothing in a tick's work is read before the next tick is set ----
  function arm(P, at) {
    P.nextAt = at;
    const wait = Math.max(0, at - clock.now());
    P.timer = clock.setTimer(() => fire(P, at), wait);
    if (preMs > 0 && wait > preMs) P.pre = clock.setTimer(() => { P.pre = null; if (running) track(turn()); }, wait - preMs);
    if (P.deletable !== false) track(prepare(P, at));   // the cover this tick would carry, made ahead so that the request itself waits on no crypto
  }
  function start1(P) { arm(P, clock.now() + Math.floor(P.rand() * base)); }   // an independent phase for this place
  function fire(P, at) {
    P.timer = null;
    if (!running || places.get(P.uri) !== P) return;
    if (clock.now() - P.seenAt > stale) { places.delete(P.uri); return; }   // no pass has named this place for a while: it was dropped
    const k = ++P.tick;
    let next = nextTick(at, base, jitter, P.rand);
    if (next <= clock.now()) { P.missed++; next = nextTick(clock.now(), base, jitter, P.rand); }
    arm(P, next);
    if (active() && !gated) track(visit(P, k, at));
  }

  async function prepare(P, at) {
    const slot = slotOf(at), secret = await o.secret(), len = P.pool.length ? 12 + 8 + P.pool[(Math.imul(slot, 2654435761) >>> 0) % P.pool.length] : nameBytes;   // a sealed name is an iv (12), the name, and a check (8): net.mjs nameSealer
    const name = await coverName(secret, P.uri, slot, { prefix, nameBytes: len }), dummy = await coverName(secret, P.uri, slot - periods, { prefix, nameBytes: len });
    P.cover = { at, slot, name, dummy, bytes: await coverBytes(secret, name, bucket) };
  }
  async function ringCover(P, slot) {
    const secret = await o.secret(), i = ((slot % ring) + ring) % ring, len = P.pool.length ? 12 + 8 + P.pool[i % P.pool.length] : nameBytes, name = await coverName(secret, P.uri, `ring${i}`, { prefix, nameBytes: len });
    if (!P.ringBytes.has(name)) P.ringBytes.set(name, await coverBytes(secret, name, bucket));
    return { slot, name, bytes: P.ringBytes.get(name) };
  }

  const offers = (P, k, at, slot) => {
    const out = [];
    for (const f of cargos) { let c = null; try { c = f({ uri: P.uri, tick: k, at, slot, bucket }); } catch (e) { c = null; } if (c && (c.put || c.read)) out.push(c); }
    return out;
  };
  const told = (c, r) => { if (c && typeof c.done === 'function') { try { c.done(r); } catch (e) { /* a cargo's own failure is its own */ } } };

  async function visit(P, k, at) {
    const slot = slotOf(at), got = { uri: P.uri, tick: k };
    if (served.size > 200000) served.clear();
    // WHAT THIS TICK CARRIES, decided at once from what is in the outbox now: real data first, then cargo, then cover. The request counts are the same whichever.
    const real = [...P.mine.values()].find((m) => m.state === 'queued') || null;
    const asked = offers(P, k, at, slot);
    let cargo = null;
    if (real) { real.state = 'sending'; for (const c of asked) if (c.put) told(c, { ...got, phase: 'put', ok: false, deferred: true }); }
    else for (const c of asked) { if (!c.put || cargo) { if (c.put) told(c, { ...got, phase: 'put', ok: false, deferred: true }); continue; }
      const b = c.put.bytes; if (b instanceof Uint8Array && typeof c.put.name === 'string' && bucketFor(b.length) === b.length) cargo = c; else told(c, { ...got, phase: 'put', ok: false, error: 'not an object of a ladder size' }); }
    // everything that needs crypto is made BEFORE any request is begun, so that nothing can fail unobserved while a request is in flight
    let cover = null;
    try {
      if (P.deletable !== false && (!P.cover || P.cover.at !== at)) await prepare(P, at);
      if (!real && !cargo) cover = P.deletable === false ? await ringCover(P, slot) : P.cover;
    } catch (e) { P.errors++; P.lastError = String((e && e.message) || e).slice(0, 160); if (real) real.state = 'queued'; return; }
    if (!P.inner || !P.raw) { if (real) real.state = 'queued'; return; }
    // the requests of this tick, all begun now
    const writing = begin(() => (real ? P.inner.putNew(real.name, real.bytes) : cargo ? P.raw.putNew(cargo.put.name, cargo.put.bytes) : P.raw.putNew(cover.name, cover.bytes)));
    const seq = ++P.listSeq, listing = P.writeOnly ? null : begin(() => P.inner.list());
    let target = null, deleting = null;
    if (P.deletable !== false && typeof P.raw.del === 'function') {
      target = P.live.find((d) => !d.busy && d.slot <= slot - periods) || { name: P.cover.dummy, dummy: true };
      target.busy = true; deleting = begin(() => P.raw.del(target.name));
    } else if (P.deletable === null) P.deletable = false;   // no del at all
    if (!real && !cargo && P.deletable !== false) P.live.push({ slot, name: cover.name, busy: false });
    if (cargo && cargo.put.slot !== false && P.deletable !== false) P.live.push({ slot, name: cargo.put.name, busy: false });
    const [w, l, d] = await Promise.allSettled([writing, listing, deleting]);
    // ---- what came of it: counted, never acted on in a way the schedule could see ----
    const fail = (e) => { P.errors++; P.lastError = String((e && e.message) || e).slice(0, 160); };
    if (real) {
      if (w.status === 'fulfilled') { real.state = 'sent'; real.sentList = P.lists; P.sent++; P.fails = 0; P.keep(real.name, real.bytes); }
      else if (status(w.reason) === 409) { real.state = 'sent'; real.sentList = P.lists; P.exists++; }   // the name holds the content's own hash: the place has this very piece already (another device bridged a copy of it, sealed afresh). Not a fault; the listing will show it.
      else { fail(w.reason); P.mine.delete(real.name); P.fails++; P.hold = P.tick + Math.min(2 ** P.fails, retryCap); }   // dropped, not retried by name: the engine no longer sees it listed and builds it again, with anything newer, once the hold is over. The ticks between carry cover.
    } else if (cargo) { if (w.status === 'fulfilled') P.cargoed++; else fail(w.reason); told(cargo, w.status === 'fulfilled' ? { ...got, phase: 'put', ok: true } : { ...got, phase: 'put', ok: false, error: String((w.reason && w.reason.message) || w.reason) }); }
    else if (w.status === 'fulfilled') P.covered++; else fail(w.reason);
    if (target) {
      target.busy = false;
      if (d.status === 'fulfilled' || status(d.reason) === 404) { P.deletable = true; P.deleted += target.dummy ? 0 : 1; if (!target.dummy) P.live = P.live.filter((x) => x !== target); }
      else if (cannotDelete(d.reason)) { P.deletable = false; P.live = []; }   // the shelf's answer about what it can do, not a fault
      else fail(d.reason);
    }
    if (l && l.status === 'fulfilled') land(P, l.value, seq); else if (l) fail(l.reason);
    // reads: the cargo's own first, then what the listing showed that the engine has not been given
    if (P.snap && !P.writeOnly && l && l.status === 'fulfilled') {
      const jobs = [];
      for (const c of asked) if (c.read && typeof c.read.name === 'string') jobs.push(begin(() => P.raw.get(c.read.name)).then((bytes) => told(c, { ...got, phase: 'read', ok: !!bytes, bytes }), (e) => told(c, { ...got, phase: 'read', ok: false, error: String((e && e.message) || e) })));
      for (const n of [...P.sideWants].slice(0, Math.max(0, reads - jobs.length))) {
        P.sideWants.delete(n);
        jobs.push(begin(() => P.raw.get(n)).then((bytes) => { if (bytes) { P.side.set(n, bytes); if (P.side.size > 64) P.side.delete(P.side.keys().next().value); } }, fail));
      }
      const left = Math.max(0, reads - jobs.length), want = [...P.wants].filter((n) => P.snap.has(n) && !P.cache.has(n));
      const fresh = [...P.snap].filter((n) => !served.has(n) && !P.cache.has(n) && !P.mine.has(n) && !P.wants.has(n) && !n.startsWith('key/') && !n.startsWith('blob/') && interest(n));   // a file's objects and a key record are not pieces of the log: fetching them ahead would spend every tick's reads on what never opens as one
      for (const n of [...want, ...fresh].sort((a, b) => (P.tried.get(a) || 0) - (P.tried.get(b) || 0)).slice(0, left)) {
        P.tried.set(n, (P.tried.get(n) || 0) + 1);
        jobs.push(begin(() => P.inner.get(n)).then((bytes) => { if (bytes) { P.keep(n, bytes); P.wants.delete(n); P.tried.delete(n); P.fetched++; } }, fail));
      }
      // `padReads`: a tick fetches exactly `reads` objects, whether or not anybody wrote. Without it the count follows other devices' writes, and a watcher pairs the two by it. What is fetched to make up the number is
      // a listed object again (or a name that is not there, when nothing is listed), and is thrown away.
      if (o.padReads) { const all = [...P.snap]; while (jobs.length < reads) jobs.push(begin(() => P.raw.get(all.length ? all[Math.floor(P.rand() * all.length)] : P.cover ? P.cover.dummy : `${prefix}none`)).catch(() => {})); }
      await Promise.allSettled(jobs);
      if (P.tried.size > 4096) P.tried.clear();
    }
    await turn();   // news is taken in, and what was written since is turned into the piece the next tick carries
  }

  /** a listing came back. Applied only if no later one has: two slow requests may finish out of order. */
  function land(P, names, seq) {
    if (seq < P.applied) return; P.applied = seq;
    P.snap = new Set(names); P.lists++;
    const pool = []; for (const n of names) if (!interest(n)) pool.push(n.length);   // the names of this device's own pieces: cover takes its name's length from among these (a deterministic draw per slot), so the lengths a place sees in cover are the lengths it sees in real pieces
    if (pool.length) P.pool = pool.slice(-64);
    for (const [n, m] of P.mine) if (m.state === 'sent') { if (P.snap.has(n)) { P.mine.delete(n); } else if (P.lists - m.sentList >= confirm) P.mine.delete(n); }   // shown, or not shown for long enough that the engine should send it again
    for (const n of P.wants) if (!P.snap.has(n)) P.wants.delete(n);
  }

  function reset(P) { P.snap = null; P.mine.clear(); P.cache.clear(); P.cacheBytes = 0; P.wants.clear(); P.tried.clear(); P.side.clear(); P.sideWants.clear(); P.live = []; P.epoch = epoch; }

  return {
    /** the engine's pass asks for its routes; this answers with the same routes where a pass may use them as they are (devices, direct links, and everything before `start`), and a BUFFER where it may not (a provider).
     *  A provider not listed yet is left out of the pass. `o.devices`: devices only (a write wakes a pass for them; the providers wait for their tick). */
    take(all, t = {}) {
      const now = clock.now(), out = [];
      if (running && t.epoch !== undefined && t.epoch !== epoch) { epoch = t.epoch; for (const P of places.values()) reset(P); served.clear(); }
      for (const r of all) {
        if (r.direct || r.live || !running) { out.push(r); continue; }
        let P = places.get(r.uri); if (!P) { P = newPlace(r.uri); places.set(r.uri, P); start1(P); }
        P.inner = r.carrier; P.raw = r.raw; P.seenAt = now; P.writeOnly = r.carrier.verify === false;
        if (P.writeOnly && !P.snap) P.snap = new Set();   // a drop that cannot be listed: nothing to wait for
        if (P.writeOnly) P.facade.verify = false; else delete P.facade.verify;
        if (t.devices || !P.snap) continue;
        out.push({ ...r, carrier: P.facade, raw: o.offbeat ? beside(P, r.raw) : P.dark, records: P.records });
      }
      return out;
    },
    start() { if (running) return; running = true; for (const P of places.values()) start1(P); track(turn()); },
    stop() { running = false; for (const P of places.values()) { if (P.timer) clock.clearTimer(P.timer); if (P.pre) clock.clearTimer(P.pre); P.timer = P.pre = null; } },
    /** put work on the pulse (see CARGO above). Returns a function that takes it off. */
    cargo(fn) { cargos.add(fn); return () => cargos.delete(fn); },
    /** resolves when nothing the pulse started is still running (a test advances its clock, then waits for this) */
    async idle() { while (inflight.size) await Promise.allSettled([...inflight]); },
    get running() { return running; },
    /** one row per place, for tests and for this device's own eyes */
    state() { return [...places.values()].map((P) => ({ uri: P.uri, ticks: P.tick, nextAt: P.nextAt, missed: P.missed, ready: !!P.snap, queued: [...P.mine.values()].filter((m) => m.state !== 'sent').length, sent: P.sent, exists: P.exists, covered: P.covered, cargoed: P.cargoed, fetched: P.fetched, deleted: P.deleted, deletable: P.deletable, errors: P.errors, lastError: P.lastError, live: P.live.length })); },
  };
}
