// pacing.mjs: how often a device looks, from what IT found and what its owner does.
//
// A device that looks at its routes every few seconds spends the relay's requests whether or not anything happens (an idle device sends about 2.4 a second, whatever the
// number of devices). This lets it look less often while nothing is found, and at its own full rate again as soon as something is, or as soon as it writes.
//
// What it is, and what it is not:
//  - The device's own setting (`base`, the engine's syncMs) is the CEILING on how often it looks: a trail can only slow a device down from it, never make it look faster
//    (archive amendment A9: a trail advises, a floor is the device's own). A flood of fake arrivals therefore cannot make it poll faster than it chose to.
//  - The signal is PRIVATE: only what this device's own passes found. No relay keeps anything for it and nothing is sent. (tools/netsim/RESULTS.md: a private signal gave the
//    whole measured gain at a normal budget; a shared trace on the relay led only at a low one, and did not decide where to look.)
//  - It never changes what is fetched or what is believed, only when the next look happens. A pass that fails says nothing about quiet and is not counted.
//
// The rule is the one tools/netsim simulated (arm PR): the level is a decaying count of passes that found news, its half-life found from the gaps between finds (their median, as
// in cache.mjs); two running averages of that level, a short one and a long one; the rate is the device's own rate times the short over the long, never above 1, never below
// base / wait. So it slows when its own recent finds fall below its own long-run level, and returns when they rise. (A rule with no averages at all, "look as seldom as you have been
// quiet", was simulated too (arm LR) and does not hold the gain: it lies on the frontier of plain congestion control, where this rule is 12 to 16% faster at the same cost.)
//
// THE ONE SETTING is `maxWait`: the longest a quiet device waits between looks. It cannot come from the find stream (how late is too late is the owner's), so it is GENERATED from
// what the owner does with what the device finds, by the project's own test for a difference that makes a difference (see `coupled`): a person who writes soon after something
// arrives, sooner than writes at random times would follow, shows how long they wait; a wait longer than that is a wait that matters. Until that is seen, or when it is not seen
// (no writes, a server, a space nobody answers in), the wait is the declared safety ceiling, `ceilingShare` of the device's own interval: a budget is never implicit. An owner who
// declares `maxWait` themselves is not overruled.
// The same material gives how long to stay at the full rate after the device's own write: as long as replies to its writes have been taking (nothing before it has seen any).
//
// NOT settings: fast, slow, gaps, the cold-start half-life and offset were each moved over 10 paired seeds against a null in tools/netsim (`--only sweep`): the first, the third
// and the cold start moved nothing, the others slide cost along the same frontier (what `maxWait` already does). They are fixed here, in units of the device's own passes.

const P = Object.freeze({
  fast: 20,          // passes in the short average (idle in the sweep)
  slow: 200,         // passes in the long average (a weak dial in the sweep)
  gaps: 16,          // recent gaps between finds the half-life is found from (idle)
  startPasses: 12,   // the half-life, in passes, until five gaps are known (idle; 30 s at 2.5 s a pass)
  offset: 0.2,       // keeps a level near 0 from reading as a rise (a dial that slides cost, as maxWait does)
  warmLooks: 3,      // looks before it may call itself quiet: the streaming DMD's own minimum (two pairs of looks), not a tuned value
  events: 32,        // how many recent finds and own writes are kept for what the owner does
  ceilingShare: 4,   // DECLARED safety ceiling: a quiet device waits at most this many of its own intervals unless its owner says otherwise (what was 1/gMin)
});
export const PACE = P;

const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const rng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

/** for each anchor, how long after the latest event at or before it (both ascending); an anchor with no event before it has no lag */
export function lags(anchors, events) {
  const out = []; let j = -1;
  for (const a of anchors) { while (j + 1 < events.length && events[j + 1] <= a) j++; if (j >= 0) out.push(a - events[j]); }
  return out;
}

/**
 * Does `anchors` follow `events` more closely than chance? The null keeps each stream's own structure and breaks only their alignment: the anchors are slid round the span by a
 * random offset (uniform random fake events would be clumpier than real finds and make any writer look coupled). It is drawn as many times as there are lags, and the observed
 * median lag must be shorter than EVERY draw's: the project's rule for a difference that makes a difference, no significance level and no cut-off. The number of lags is the
 * resolution (a chance coupling passes about once in n + 1), reported by n and not chosen. Fewer than two lags cannot be decided, which is a gap and never a pass. -> the median lag, or null.
 */
export function coupled(anchors, events, from, to, seed = 1) {
  const seen = lags(anchors, events);
  if (seen.length < 2 || events.length < 2 || to <= from) return null;
  const draw = rng(seed); let least = Infinity;
  for (let k = 0; k < seen.length; k++) {
    const slide = draw() * (to - from), moved = anchors.map((x) => from + ((x - from + slide) % (to - from))).sort((x, y) => x - y);
    const got = lags(moved, events); if (got.length) least = Math.min(least, median(got));
  }
  const m = median(seen);
  return least < Infinity && m < least ? m : null;   // the null is uniform: a person and a relay that are both busy in the same hours will look coupled, which errs toward looking sooner, never later
}

/** base: ms between looks at the device's own full rate. over: { maxWait } (ms, declared by the owner) is the only setting. clock: ms (a test passes its own). */
export function makePacer(base, over = {}, clock = Date.now) {
  const declared = Number.isFinite(over.maxWait) && over.maxWait > 0 ? Math.max(base, over.maxWait) : null;
  const ceiling = base * P.ceilingShare, began = clock();
  let v = 0, t0 = 0, last = -1, gaps = [], aFast = 0, aSlow = 0, passes = 0, holdUntil = 0, lastWrite = -Infinity;
  const finds = [], writes = [];
  const half = () => (gaps.length >= 5 ? Math.max(1, median(gaps)) : P.startPasses * base);
  const level = (t) => v * Math.pow(0.5, (t - t0) / half());
  const deposit = (t) => { v = level(t) + 1; t0 = t; if (last >= 0) { gaps.push(t - last); if (gaps.length > P.gaps) gaps.shift(); } last = t; };
  const keep = (a, t) => { a.push(t); if (a.length > P.events) a.shift(); };
  // what the owner does is read again only when it has changed
  let memo = null;
  const ownerWaits = () => {
    const key = `${finds.length}:${writes.length}:${finds.at(-1)}:${writes.at(-1)}`;
    if (memo && memo.key === key) return memo;
    const now = clock(), seed = (finds.length * 2654435761 + writes.length * 40503 + (writes.at(-1) | 0)) >>> 0;
    const react = coupled(writes, finds, began, now, seed), reply = coupled(finds, writes, began, now, seed ^ 0x9E3779B9);
    return (memo = { key, react, reply });
  };
  const wait = () => { if (declared) return { ms: declared, from: 'declared' }; const r = ownerWaits().react; return r == null ? { ms: ceiling, from: 'ceiling' } : { ms: Math.min(ceiling, Math.max(base, r)), from: 'owner' }; };
  const factor = () => (passes < P.warmLooks || clock() < holdUntil ? 1 : Math.min(1, Math.max(base / wait().ms, (aFast + 1e-9) / (aSlow + 1e-9 + P.offset))));
  return {
    /** ms until the next look */
    every: () => Math.round(base / factor()),
    /** a pass that reached its routes: found = it brought in something new. (Not called for a pass that failed.) */
    pass({ found = false } = {}) {
      const t = clock(); passes++;
      if (found) { deposit(t); keep(finds, t); }
      const l = level(t); aFast += (l - aFast) / P.fast; aSlow += (l - aSlow) / P.slow;
    },
    /** this device wrote something (counted once per interval of its own, so typing is one write): look at the full rate for as long as replies have been taking */
    touch() { const t = clock(); if (t - lastWrite < base) return; lastWrite = t; keep(writes, t); holdUntil = t + Math.min(ownerWaits().reply || 0, wait().ms); },   // past `wait` a quiet device looks that often anyway
    state() { const w = wait(); return { base, every: Math.round(base / factor()), factor: factor(), wait: w.ms, waitFrom: w.from, replyLag: ownerWaits().reply, level: level(clock()), passes, finds: finds.length, writes: writes.length, holding: clock() < holdUntil }; },
  };
}
