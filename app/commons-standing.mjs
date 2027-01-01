// commons-standing.mjs: what the trace says of each of this device's own routes, as conclusions reached by the difference that makes a difference.
// PURE over a trace; no clock, no I/O. Rows are for THIS device's own routes only: there is no row for anyone else's, and nothing here is a map.
//
// Each conclusion names what it is a difference TO, because a window belongs to (material, conclusion, for-whom) and never to the route alone (retrieval-frame.js).
//   answers   does this route usually answer?          'answers' | 'silent' | 'changed' (no recent window reproduces the whole: a change of regime)
//   sticks    does a repair on it stay repaired?        'sticks'  | 'refuses' | 'changed'   (a lagging shelf stays repaired; a refusing one does not: no signed head needed)
//   timeout   how long should an answer be waited for?  the p95 of answered listings, over the shallowest window that gives the whole's value within its own noise
//   flapping  does it change its mind more than chance? yes only if its transitions are strictly more than the most any of as many seeded shuffles as make a difference give
// Every verdict is a typed gap when the material is too thin (`insufficient_history`), never a guess, and never a default.
//
// THE TYPED RULE IT IS COMPARED WITH: two misses in a row start a backoff (route-memory.mjs STREAK, on branch ask-plain). `differs` lists where the two disagree.
// This slice only COMPARES. Nothing acts on a verdict.
import { dmdWindow, dmdValue, depthsFor, beatsShuffleNull, p95 } from './commons-dmd.mjs';
import { labelOf } from './commons-trace.mjs';

export const STREAK = 2;   // route-memory.mjs's own, mirrored for the comparison only
const majority = (obs) => (obs.reduce((s, x) => s + x, 0) / obs.length >= 0.5 ? 1 : 0);   // "more often than not": the midpoint, not a tuned line
const tail = (obs, depth) => obs.slice(Math.max(0, obs.length - depth));

function discrete(obs, labels, frame) {
  const candidates = depthsFor(obs.length);
  if (candidates.length < 2) return { gap: 'insufficient_history', n: obs.length, frame };   // one depth is not a window, it is a coin
  const w = dmdWindow(obs, (o) => labels[majority(o)], { candidates, stable: true, frame });
  if (w.window) return { verdict: labels[majority(obs)], window: w.window, n: obs.length, frame };
  return { verdict: 'changed', gap: w.gap, now: labels[majority(tail(obs, candidates[candidates.length - 1]))], n: obs.length, frame };
}
const transitions = (xs) => { let n = 0; for (let i = 1; i < xs.length; i++) if (xs[i] !== xs[i - 1]) n++; return n; };

export function standingOf(trace, uri) {
  const frame = (conclusion) => ({ route: labelOf(uri), conclusion, for: 'this device' });
  const answers = trace.answersOf(uri), ms = trace.msOf(uri), bound = trace.lagBound();
  const a = discrete(answers, ['silent', 'answers'], frame('does this route usually answer'));
  const s = bound === null ? { gap: 'no_lag_evidence', frame: frame('does a repair on this route stay repaired') }
    : discrete(trace.stickObservations(uri, bound), ['refuses', 'sticks'], frame('does a repair on this route stay repaired'));
  const t = dmdValue(ms, p95, { frame: frame('how long to wait for an answer') });
  const f = answers.length < 16 ? { gap: 'insufficient_history', n: answers.length, frame: frame('does this route change its mind more than chance') }
    : (() => { const r = beatsShuffleNull(answers, transitions); return { flapping: r.beats, transitions: r.observed, shuffleMax: r.max, draws: r.draws, n: answers.length, frame: frame('does this route change its mind more than chance') }; })();
  let streak = 0; for (let i = answers.length - 1; i >= 0 && answers[i] === 0; i--) streak++;
  const typed = { streak, backsOff: streak >= STREAK };
  const differs = [];
  if (typed.backsOff && a.verdict === 'answers') differs.push('the typed rule would back off; the material says it usually answers');
  if (!typed.backsOff && a.verdict === 'silent') differs.push('the typed rule keeps dialling; the material says it is mostly silent');
  if (a.verdict === 'changed') differs.push(`this route's behaviour changed: lately it is "${a.now}"`);
  if (s.verdict === 'refuses') differs.push('repairs do not stay repaired here (the typed rule has no view of this)');
  if (f.flapping) differs.push('it changes its mind more than chance');
  return { route: labelOf(uri), answers: a, sticks: s, timeout: t, flapping: f, typed, refusals: trace.refusalsOf(uri), differs };
}

/** one row per route this device has used. Local to this device; never merged, never exported. */
export const standingsOf = (trace) => trace.routes().map((uri) => standingOf(trace, uri));
