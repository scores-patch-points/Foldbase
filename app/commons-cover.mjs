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
