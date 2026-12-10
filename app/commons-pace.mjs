// commons-pace.mjs: how often to look at each route, from that route's own trail. A visit that made no difference makes the next one wait longer; a visit that did
// makes it come at once. PACING ONLY: it decides WHEN to look, never WHAT to believe. It touches no answer, no signature, no write.
//
// THE RULE (the user's, 2026-11-14, archive pharos-lazy/PREREG-A12.md: "deposit when savings is a difference that makes a difference, not just raw less"; and facade/SIG.md 3d:
// time passes only when something makes a difference). A visit that found nothing new and put nothing new made no difference, so it earns the route a longer wait (doubling);
// one that did resets the route to one pass. The wait is counted in PASSES, never in minutes: a device that slept has not aged its routes (commons-clock.mjs).
//
// WHAT IS NEVER PACED (the correctness plane, kept out of this module on purpose):
//   - a write: own entries not yet on any route force a full pass (engine.mjs calls `undelivered()`); nothing this device wrote waits for a timer;
//   - a pass someone asked for (`syncOnce()` with no options), a first look at a route, and any pass while a live link (direct, nearby) is up;
//   - the floor is today's rate: a route with news every pass is due every pass, so a flood of fake news can drive a device no faster than it goes now.
// A route that stays quiet is still looked at at least once every `ceiling` passes, so a route that has gone dark and comes back is found again (heimdall route-stats.js:
// "a route that is stopped being chosen never produces new evidence, so a recovered route is never found again": that lock-in is exactly what the ceiling prevents).
//
// A put of a name this device has ALREADY put on the route is not news. Without that, a shelf that takes every write and lists none (the "hole" relay of
// commons-sim.mjs) would count each re-send as a difference and never back off.
//
// TYPED GAPS (ours, not measured on real traffic): CEILING 16 passes (40 s at the engine's 2.5 s timer) is the knee of the simulated policies B8/B16/B64 in commons-sim.mjs
// (24 seeds, exploratory: B16 used about 12 times fewer requests than one listing a pass with no visible latency cost in that world). It is to be replaced by the DMD window over this
// device's own news gaps once there are traces to derive it from. SEEN bounds the memory of names already put. The doubling is the engine's own backoff shape (route-memory.mjs).
export const CEILING = 16;
export const SEEN = 256;

export function makePacer({ ceiling = CEILING, seen = SEEN } = {}) {
  const routes = new Map();   // uri -> { iv, next, lastLen, news, put: Set }
  let pass = 0;
  const of = (uri) => { let r = routes.get(uri); if (!r) routes.set(uri, r = { iv: 1, next: 0, lastLen: null, news: false, put: new Set() }); return r; };
  return {
    /** a timer-driven pass begins; returns its number */
    begin() { return ++pass; },
    /** is this route worth a look this pass? An unknown route always is: every route is tried once. */
    due(uri) { const r = routes.get(uri); return !r || pass >= r.next; },
    /** the engine saw this route list `n` names: the first listing of a route, or more names than last time, is news */
    listed(uri, n) { const r = of(uri); if (r.lastLen === null || n > r.lastLen) r.news = true; r.lastLen = n; },
    /** a put of `name` on this route went through: news the first time only */
    put(uri, name) { const r = of(uri); if (r.put.has(name)) return; r.put.add(name); if (r.put.size > seen) r.put.delete(r.put.values().next().value); r.news = true; },
    /** this route was visited: news resets it to one pass; an empty visit doubles the wait, never past the ceiling */
    visited(uri) { const r = of(uri); r.iv = r.news ? 1 : Math.min(ceiling, r.iv * 2); r.news = false; r.next = pass + r.iv; return r.iv; },
    /** something happened that makes every route worth a look now (the network came back; a wake-up; a person asked) */
    force() { for (const r of routes.values()) { r.next = 0; r.iv = 1; } },
    drop(uri) { routes.delete(uri); },
    get ceiling() { return ceiling; },
    get passes() { return pass; },
    /** one row per route, for tests and for this device's own eyes: the wait now, and how many passes until it is next due */
    state() { return [...routes].map(([uri, r]) => ({ uri, wait: r.iv, dueIn: Math.max(0, r.next - pass) })); },
    size() { let n = 0; for (const r of routes.values()) n += 1 + r.put.size; return n; },
  };
}
