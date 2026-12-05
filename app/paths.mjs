// paths.mjs: learning which way of connecting to try first. Every attempt leaves a trace (who, over what kind of network, which way, whether
// it worked, how long it took). The order to try is a fold of those traces. They stay on the device that made them.
//
// The choice is Thompson sampling: for each way, draw from what its record supports (successes and failures so far), and try the highest
// draw first. A way with no record can still come first, one that has always failed seldom does, and a network that changes is found again
// without any hand-set decay rate or exploration rate. Declared gap: the starting belief is one imagined success and one failure (the uniform
// prior), and old traces weigh as much as new ones; neither has been measured against a fixed order.

export const WAYS = {
  any: { label: 'direct if possible, otherwise your video relay', policy: 'all' },
  relay: { label: 'through your video relay', policy: 'relay', needsRelay: true },
};

/** a draw from Beta(a, b) for whole a, b >= 1: the a-th smallest of a + b - 1 uniform draws */
export function beta(a, b, random = Math.random) { const u = Array.from({ length: a + b - 1 }, random).sort((x, y) => x - y); return u[a - 1]; }

const median = (v) => { if (!v.length) return null; const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
/** the record of one way to one peer on one kind of network. The newest 60 traces are enough to draw from (a bound on work, not a judgement). */
export function record(traces, { peer, net, way }) {
  const mine = traces.filter((t) => t.peer === peer && t.net === net && t.way === way).slice(-60);
  const ok = mine.filter((t) => t.ok);
  return { tries: mine.length, ok: ok.length, failed: mine.length - ok.length, ms: median(ok.map((t) => t.ms).filter(Number.isFinite)) };
}
/** the ways to try, best draw first. `hasRelay` says whether a video relay is set up. */
export function order(traces, { peer, net, hasRelay, random = Math.random }) {
  return Object.keys(WAYS).filter((w) => hasRelay || !WAYS[w].needsRelay)
    .map((way) => { const r = record(traces, { peer, net, way }); return { way, ...r, draw: beta(r.ok + 1, r.failed + 1, random) }; })
    .sort((a, b) => b.draw - a.draw || (a.ms ?? Infinity) - (b.ms ?? Infinity));
}

const RELAY_URL = /^turns?:[A-Za-z0-9.\-\[\]:]+(\?transport=(udp|tcp))?$/;   // regex-ok: TURN address format
/** the addresses of a video relay from what a person typed: one or more, separated by spaces or commas */
export function relayUrls(text) { const u = String(text || '').split(/[\s,]+/).filter(Boolean); return u.length && u.length <= 6 && u.every((x) => x.length < 200 && RELAY_URL.test(x)) ? u : null; }   // regex-ok: list separators
