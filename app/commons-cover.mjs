// commons-cover.mjs: stigmergic cover traffic. No central dispatcher tells anyone when to send cover; each device follows the same local rule, and the
// collective result is that idle and busy devices look the same to an observer counting bytes and times. An ant patrols even with no food found: routine
// presence, not a response. Same here: a fixed cadence, fixed sizes, real work folded in when there is any, cover when there is not.
//
// What it hides: whether THIS window carried anything new (cadence is fixed) and how big it was (sizes are bucketed). What it does not hide: that a device
// exists and talks at all (presence), nor which routes it uses. That is the honest limit, named here, not a promise broken later.
// NUL baseline: no routes to talk to means no cover (nowhere to send it); empty input means nothing scheduled. Cover is for blending in, not shouting alone.
export const BUCKETS = Object.freeze([1024, 16384, 262144, 1048576]);   // 1K, 16K, 256K, 1M: what goes out is always one of these, never its real size
export const BASE_MS = 60000;   // a tick a minute absent real work: often enough to blend, seldom enough to cost little
export const JITTER_MS = 5000;  // each tick slips by up to this, so ticks do not themselves form a beacon

/** the bucket a byte count goes out as: the smallest bucket that holds it, or null if it fits in none (too big: split it, do not leak its size). */
export function bucketFor(n, buckets = BUCKETS) {
  if (!Number.isSafeInteger(n) || n < 0) return null;
  for (const b of [...buckets].sort((a, b) => a - b)) if (n <= b) return b;
  return null;
}

/** pad bytes out to a bucket: same content, bucket length, zero-filled. What goes on the wire never says how long the words were. */
export function padTo(bytes, bucket) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (!Number.isSafeInteger(bucket) || b.length > bucket) return null;
  const out = new Uint8Array(bucket);
  out.set(b);
  return out;
}

/** when the next tick falls: base cadence from the last tick, slipped by jitter (deterministic from the tick count, so tests are stable; pass Math.random for live jitter). */
export function nextTick(lastTickAt, baseMs = BASE_MS, jitterMs = JITTER_MS, rand = () => 0.5) {
  return (lastTickAt || 0) + baseMs + Math.floor(rand() * (jitterMs + 1));
}

/** should this device send cover now? Only if it has routes to talk to, nothing real went out since the last tick, and the tick is due. Pure: all state passed in. */
export function shouldCover({ lastRealAt = 0, lastTickAt = 0, now = Date.now(), baseMs = BASE_MS, jitterMs = JITTER_MS, rand, hasRoutes = true } = {}) {
  if (!hasRoutes) return { cover: false, why: 'nowhere-to-send' };
  if (lastRealAt > lastTickAt) return { cover: false, why: 'real-work-went' };
  if (now < nextTick(lastTickAt, baseMs, jitterMs, rand)) return { cover: false, why: 'not-yet' };
  return { cover: true, why: 'cadence' };
}

// ---- THE COMMON PULSE (pulse.mjs): constants only. Nothing above this line changes: shouldCover / nextTick / bucketFor / padTo behave as they did. ----
// One convention for every device, the same in advance (the essay's "convention that is not a centre"): nothing here is tuned to a device, because anything that adapts to the device shows on the wire
// (simulation of 2026-12-15, exploratory: 40 devices x 2 places, chance 2.5%; as built 100% paired; one fixed jittered cadence, a message every tick, one size: 3.7%; a cadence tuned per device 25%;
// a cadence that follows recent activity 100%). So these are typed in, public and rarely changed, and the engine never moves them for a device.
//
// TYPED GAPS (declared, not derived; each is the owner's to set from a measurement that does not exist yet):
//   BASE_MS 60000 and JITTER_MS 5000 above: the beat and its slip. A real event waits half a beat on average (a minute at worst) before a place hears of it; a place sees about 1,380 ticks a day from a device.
//   readsPerTick, preMs, cacheBytes, confirmLists, ring: below.
export const PULSE = Object.freeze({
  slotPeriods: 2,                 // from the design (the essay, part seven): a cover slot is deleted by its writer when it is two periods old
  coverBucket: BUCKETS[0],        // the ONE size cover goes out at: the arm that held used one size. A real message that does not fit it goes out at its own bucket: that is a size signal, closed by the wrapper that pads (veil), not here
  readsPerTick: 4,                // TYPED GAP: how many objects a tick fetches after its listing. The count follows what OTHER devices wrote (the place sees those writes anyway), never what this device wrote
  preMs: 500,                     // TYPED GAP: how long before a tick the device's own buffer is turned into the one piece that tick will carry (buffer-only work: no wire)
  cacheBytes: 8 * 1024 * 1024,    // TYPED GAP: how much fetched-but-not-yet-taken data a place's buffer keeps
  confirmLists: 3,                // TYPED GAP: a piece this device sent is believed to be there until three listings in a row fail to show it; then the device sends it again (self-repair without a ladder)
  queue: 1,                       // TYPED GAP: how many real pieces a place's buffer holds unsent. Past it the buffer answers "the next beat is already carrying one", so everything written meanwhile reaches the engine's NEXT piece as one batch (one message a tick can never carry three pieces a write: a segment, a head, the head's own entry)
  retryCap: 8,                    // TYPED GAP: after a real piece fails, the buffer takes no new one for 2, 4, 8 ... ticks up to this many (cover goes out meanwhile); then the engine, which no longer sees the piece listed, builds it again with whatever came after
  ring: 3,                        // a place that cannot delete (create-only): cover reuses this many names, so cover can never take more than this many objects of a box (limits.mjs: boxObjects)
  staleTicks: 3,                  // a place no pass has named for this many periods is let go
});
