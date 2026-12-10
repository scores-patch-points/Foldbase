// pacing.mjs: how often a device looks, from what IT found.
//
// A device that looks at its routes every few seconds spends the relay's requests whether or not anything happens (an idle device sends about 2.4 a second, whatever the
// number of devices). This lets it look less often while nothing is found, and at its own full rate again as soon as something is, or as soon as it writes.
//
// What it is, and what it is not:
//  - The device's own setting is the CEILING on how often it looks (`base`, the engine's syncMs): a trail can only slow a device down from it, never make it look faster
//    (archive amendment A9: a trail advises, a floor is the device's own). A flood of fake arrivals therefore cannot make a device poll faster than it chose to.
//  - The signal is PRIVATE: only what this device's own passes found. No relay keeps anything for it and nothing is sent. (tools/netsim/RESULTS.md: a private signal gave the
//    whole measured gain at a normal budget; a shared trace on the relay led only at a low one, and did not decide where to look.)
//  - It never changes what is fetched or what is believed, only when the next look happens. A pass that fails says nothing about quiet and is not counted.
//
// The rule is the one tools/netsim simulated (arm PR): the level is a decaying count of passes that found news, its half-life found from the gaps between finds (their median, as
// in cache.mjs); two running averages of that level, a short one and a long one; the rate is the device's own rate times the short over the long, never above 1 and never below
// `gMin`. So it slows when its own recent finds fall below its own long-run level, and returns when they rise.
//
// Two things the simulation did NOT test, added for a real device and tested here: a device has seen nothing to call quiet until it has looked `warm` times, and its own write
// is activity, so it holds its full rate for `hold` passes after one (otherwise a reply to what you just wrote could take 4 times as long to arrive).
//
// Every number in PACE is chosen by someone and is a typed gap: the simulation (exploratory, a model) validated fast, slow and gMin only at the values below.

export const PACE = {
  fast: 20,             // typed gap: passes in the short average (simulated)
  slow: 200,            // typed gap: passes in the long average (simulated)
  gMin: 0.25,           // typed gap: the lowest share of its own rate a device falls to, so at most 4 times slower (simulated)
  gaps: 16,             // typed gap: how many recent gaps between finds the half-life is found from (simulated)
  halfLifeStart: 30_000, // typed gap: ms, the half-life until five gaps are known (simulated as 30 ticks of a second)
  offset: 0.2,          // typed gap: the constant in the long average's denominator that keeps a level near 0 from reading as a rise (simulated)
  warm: 20,             // typed gap: passes at the full rate before a device may call itself quiet (NOT simulated)
  hold: 20,             // typed gap: passes at the full rate after the device's own write (NOT simulated)
};

const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

/** base: ms between looks at the device's own full rate. over: replaces any of PACE. clock: ms (a test passes its own). */
export function makePacer(base, over = {}, clock = Date.now) {
  const P = { ...PACE, ...over };
  let v = 0, t0 = 0, last = -1, gaps = [], aFast = 0, aSlow = 0, passes = 0, hold = 0;
  const half = () => (gaps.length >= 5 ? Math.max(1, median(gaps)) : P.halfLifeStart);
  const level = (t) => v * Math.pow(0.5, (t - t0) / half());
  const deposit = (t) => { v = level(t) + 1; t0 = t; if (last >= 0) { gaps.push(t - last); if (gaps.length > P.gaps) gaps.shift(); } last = t; };
  const factor = () => (passes < P.warm || hold > 0 ? 1 : Math.min(1, Math.max(P.gMin, (aFast + 1e-9) / (aSlow + 1e-9 + P.offset))));
  return {
    /** ms until the next look */
    every: () => Math.round(base / factor()),
    /** a pass that reached its routes: found = it brought in something new. (Not called for a pass that failed.) */
    pass({ found = false } = {}) {
      const t = clock(); passes++; if (hold > 0) hold--;
      if (found) deposit(t);
      const l = level(t); aFast += (l - aFast) / P.fast; aSlow += (l - aSlow) / P.slow;
    },
    /** this device wrote something: look at the full rate for a while */
    touch() { hold = P.hold; },
    state() { return { base, every: Math.round(base / factor()), factor: factor(), level: level(clock()), passes, hold, halfLife: half() }; },
  };
}
