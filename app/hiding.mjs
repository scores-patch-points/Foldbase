// hiding.mjs: DOES COVER TRAFFIC MAKE A DIFFERENCE HERE? The owner's rule (app/hyphae/HIDING.md): hiding who talks to whom is spent only when the network is rich enough to hide a pattern, decided by the
// difference that makes a difference (DMD, commons-dmd.mjs): the number comes from the material, never from a typed count of members. Otherwise: a typed gap, no cover, and plain words.
//
// THE MODEL (a stated default, not the only one; the watcher is a parameter of the question, and a different one is a different function with the same verdict shape):
//   One mix between the members, as in the mixnets the plan names (Loopix, Katzenpost). Every message is sealed and the same size, and reaches its recipient after a random delay (exponential, mean `meanDelay`).
//   Every member also sends COVER: messages to random other members at `cover` times that member's own real rate, delayed the same way, which nobody but the sender can tell from real ones.
//   THE WATCHER sees every message go in (when, from whom) and come out (when, to whom), and knows the delay distribution (the worst case for us). It wants the recipient of each REAL message. Its guess: the
//   member (not the sender) whose arrivals after the message went in are most likely under the delay distribution (a sum of the delay density over those arrivals).
//   Its PRIOR is what the volume alone told it: the member who receives most. "A pattern to hide" is the watcher doing better than its prior by more than its own noise.
//   "Hidden" is the watcher no better than its prior by more than its own noise, at the CHEAPEST cover level from a declared ladder. If no level on the ladder does it, that is `not_enough_to_hide_in`.
// WHAT IT DOES NOT COVER (typed gaps, stated so the verdict is not read as more than it is):
//   - Each message has ONE recipient here. A Foldbase pocket write goes to every member through a shared place, and the watcher there also sees which names each device fetches: a link that cover traffic does
//     not remove. This answers "does cover help against timing", which is the plan's question about cover, and nothing wider.
//   - The ladder of cover levels (COVER_LADDER), the mean delay and the number of draws (DRAWS_PER_LEVEL) are OURS, declared, not measured: the top of the ladder is the most traffic we would ever spend, the delay is a cost
//     the person accepts, and the draws average away OUR randomness (the delays and the cover); the traffic itself is the fixed material.
//   - MATERIALITY. "Beyond its own noise" is a statement about noise, not about size: on a long trace even a tiny leak is detectable. How big a leak is worth spending cover on is a decision about what is at stake,
//     not something the traffic can say, and it is not made here: the verdict is statistical, and `leakFraction` (how far from its prior to certainty the watcher gets) is returned so a person can see the size.
//   - LONG WATCHING. This measures what cover does to ONE message's link. A watcher who adds up its guesses over thousands of messages learns each member's usual partner whatever the cover does to any one
//     message (the statistical disclosure attack, which the mixnet papers acknowledge). How long that takes is itself a thing to measure, and it is not measured here.
//   - The traffic is whatever series the caller gives. Generated traffic (syntheticTraffic) gives EXPLORATORY verdicts only; a real pocket's own log (who wrote when) is the material this is meant for.
import { mulberry32, bootstrapSpread } from './commons-dmd.mjs';

export const COVER_LADDER = Object.freeze([0.25, 0.5, 1, 2, 4, 8]);
export const DRAWS_PER_LEVEL = 5;                                      // independent draws of the delays and the cover per level, averaged: it is OUR randomness, so it is averaged away   // cover per member as a multiple of that member's own real rate: from 1/4, doubling, to 8 times
const WINDOW = 8;                                                      // the watcher looks this many mean delays ahead of a message going in: a delay longer than that is under 0.04% of them
const mean = (xs) => xs.reduce((s, x) => s + x, 0) / (xs.length || 1);

/** generated traffic for tests and exploration, and for nothing else: `members` members, each with `partners` of the others to talk to (the first a heavy favourite), `rate` messages per member per unit time */
export function syntheticTraffic({ members, partners = members - 1, rate, duration, seed = 1 }) {
  const R = mulberry32(seed), out = [];
  const friends = Array.from({ length: members }, (_, m) => { const others = Array.from({ length: members }, (_, i) => i).filter((i) => i !== m); for (let i = others.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [others[i], others[j]] = [others[j], others[i]]; } return others.slice(0, Math.min(partners, others.length)); });
  for (let m = 0; m < members; m++) for (let t = -Math.log(1 - R()) / rate; t < duration; t -= Math.log(1 - R()) / rate) { const f = friends[m], pick = R() < 0.5 ? f[0] : f[Math.floor(R() * f.length)]; out.push({ t, from: m, to: pick }); }
  return out.sort((a, b) => a.t - b.t);
}

const expo = (R, meanDelay) => -Math.log(1 - R()) * meanDelay;

/** what the watcher sees when `trace` is sent through the mix with this much cover: every arrival (when, to whom), real and cover alike */
function arrivals(trace, { members, cover, meanDelay, seed }) {
  const Rd = mulberry32(seed ^ 0x51ed270b);                                     // the real messages' delays: the SAME for every cover level, so the levels are compared on the same real traffic
  const real = trace.map((m) => ({ ...m, out: m.t + expo(Rd, meanDelay) }));
  const egress = real.map((m) => ({ t: m.out, to: m.to }));
  if (cover > 0 && trace.length) {
    const Rc = mulberry32((seed ^ 0x2545f491) + Math.round(cover * 1000)), T = trace[trace.length - 1].t, sent = new Array(members).fill(0);
    for (const m of trace) sent[m.from]++;
    for (let s = 0; s < members; s++) {
      const rate = cover * sent[s] / (T || 1);
      if (!(rate > 0)) continue;
      for (let t = -Math.log(1 - Rc()) / rate; t < T; t -= Math.log(1 - Rc()) / rate) { let to = Math.floor(Rc() * (members - 1)); if (to >= s) to++; egress.push({ t: t + expo(Rc, meanDelay), to }); }
    }
  }
  const by = Array.from({ length: members }, () => []);
  for (const e of egress) by[e.to].push(e.t);
  for (const a of by) a.sort((x, y) => x - y);
  return { real, by, counts: by.map((a) => a.length) };
}

const firstAfter = (a, t) => { let lo = 0, hi = a.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (a[mid] <= t) lo = mid + 1; else hi = mid; } return lo; };

/** per real message: 1 if the watcher names the recipient, else 0. `timing: false` is the prior alone (the member who receives most). */
function guesses(seen, { members, meanDelay, timing = true, priorCounts = seen.counts }) {
  const ok = [];
  for (const m of seen.real) {
    let best = -1, bestScore = -Infinity;
    for (let d = 0; d < members; d++) {
      if (d === m.from) continue;
      let score = priorCounts[d] * 1e-9;                                       // the prior breaks a tie, and is the whole answer when timing says nothing
      if (timing) { const a = seen.by[d]; for (let i = firstAfter(a, m.t); i < a.length && a[i] <= m.t + WINDOW * meanDelay; i++) score += Math.exp(-(a[i] - m.t) / meanDelay) / meanDelay; }
      if (score > bestScore) { bestScore = score; best = d; }
    }
    ok.push(best === m.to ? 1 : 0);
  }
  return ok;
}

/**
 * coverMakesADifference(trace, { members, meanDelay, seed, ladder })
 *   -> { worth: true, cover, cost, ... }                                  the cheapest cover level that brings the watcher back to its prior
 *    | { worth: false, gap: 'no_pattern_to_hide', ... }                    watching teaches the watcher nothing it did not know: nothing to spend cover on
 *    | { worth: false, gap: 'not_enough_to_hide_in', ... }                 no level on the ladder hides it: the network is too thin for cover to work at a cost we would spend
 *    | { worth: false, gap: 'insufficient_traffic', ... }                  too few messages to say anything
 * `tried` lists every level with the watcher's advantage over its prior and that advantage's own spread. `trace` is [{ t, from, to }] in time order; `meanDelay` is in the same unit as `t`.
 */
export function coverMakesADifference(trace, { members, meanDelay, seed = 1, ladder = COVER_LADDER, frame = null } = {}) {
  if (!Number.isInteger(members) || members < 2) throw new TypeError('coverMakesADifference: `members` is how many there are (2 or more)');
  if (!(meanDelay > 0)) throw new TypeError('coverMakesADifference: `meanDelay` is the delay the person accepts, and it is required: it is a cost, not a default');
  const f = { members, messages: trace.length, meanDelay, model: 'one mix, equal-size sealed messages, exponential delay, uniform cover, a watcher at the mix who knows the delay', frame };
  if (trace.length < 30) return Object.freeze({ worth: false, gap: 'insufficient_traffic', ...f });
  const seeds = Array.from({ length: DRAWS_PER_LEVEL }, (_, k) => seed + k * 7919);
  const average = (lists) => lists[0].map((_, i) => mean(lists.map((l) => l[i])));
  const quiets = seeds.map((sd) => arrivals(trace, { members, cover: 0, meanDelay, seed: sd }));
  const prior = guesses(quiets[0], { members, meanDelay, timing: false }), bare = average(quiets.map((q) => guesses(q, { members, meanDelay })));
  const learns = bare.map((x, i) => x - prior[i]), spread0 = bootstrapSpread(learns, mean), adv0 = mean(learns);
  const base = { advantageWithoutCover: adv0, spread: spread0, priorAccuracy: mean(prior), watcherAccuracy: mean(bare), leakFraction: adv0 / (1 - mean(prior) || 1) };
  if (!(adv0 > spread0)) return Object.freeze({ worth: false, gap: 'no_pattern_to_hide', ...base, ...f });
  const tried = [];
  for (const cover of [...ladder].sort((a, b) => a - b)) {
    const got = average(seeds.map((sd, k) => guesses(arrivals(trace, { members, cover, meanDelay, seed: sd }), { members, meanDelay, priorCounts: quiets[k].counts })));
    const left = got.map((x, i) => x - prior[i]), adv = mean(left), spread = bootstrapSpread(left, mean);
    tried.push({ cover, advantage: adv, spread });
    if (adv <= spread) return Object.freeze({ worth: true, cover, cost: 1 + cover, advantageWithCover: adv, ...base, tried: Object.freeze(tried), ...f });   // the cheapest level at which the watcher is no better than its prior, within its own noise
  }
  return Object.freeze({ worth: false, gap: 'not_enough_to_hide_in', ...base, tried: Object.freeze(tried), ...f });
}

/**
 * coverByDelay(trace, { members, delays, seed }): the verdict at each delay the person might accept, shortest first. Delay and cover trade against each other (the plan, from the mixnet papers): a longer wait
 * puts more messages in flight together, so less cover is needed, down to none. `delays` is declared by the caller (in the unit of `t`), because how long a person will wait is theirs to say.
 */
export function coverByDelay(trace, { members, delays, seed = 1, ladder = COVER_LADDER } = {}) {
  if (!Array.isArray(delays) || !delays.length) throw new TypeError('coverByDelay: `delays` are the waits worth trying, declared by the caller');
  return [...delays].sort((a, b) => a - b).map((meanDelay) => ({ meanDelay, ...coverMakesADifference(trace, { members, meanDelay, seed, ladder }) }));
}

/** what to tell the person, in plain words. It says what is and is not done and what it costs. It never says secure, safe or anonymous. */
export function say(r) {
  if (r.worth) return `Foldbase sends extra messages that look like real ones, about ${r.cover} for every real one, and holds each message back a little, so that someone watching the network cannot tell who is talking to whom from the timing. This uses about ${(1 + r.cover).toFixed(1)} times the data and makes messages slower. It does not hide that you use Foldbase.`;
  if (r.gap === 'no_pattern_to_hide') return 'Watching the timing of messages here would not tell an observer more than they could already guess, so Foldbase does not send extra messages.';
  if (r.gap === 'not_enough_to_hide_in') return 'There is too little traffic here for extra messages to hide who is talking to whom at a cost worth paying, so Foldbase does not send any. What is sent is still sealed.';
  return 'There are too few messages here to say whether hiding who talks to whom would help, so Foldbase does not send extra ones.';
}
