// rekey-rhythm.mjs: does the founder change the key on a rhythm, and what is it? SIG·Pattern: it reads the traces the founder's own key changes leave in the log, so that an interval can be PROPOSED from what was done
// and never typed in (nexus rule 13: a line is measured against a null or derived from the material). Nothing is applied: a proposal is for the owner to adopt as a policy entry, and the owner can overrule it.
//
// THE SIGNAL. Each `rekey` entry is the founder acting (engine.mjs removeDevices and rotateKeys weave it; only the founder can). Its `at` is when. If the founder changes the key about every so often, the gaps between
// changes are more alike than chance puts them. THE NULL is the founder acting at random times: the same number of changes thrown at random into the same span (given the count and the two ends, the rest fall
// uniformly). THE TEST: the gaps' spread (standard deviation over mean) of the real changes against the same number for each of `draws` random schedules. A rhythm is EVIDENCED only if the real changes are more regular than
// EVERY random schedule; then the proposed interval is the median gap. Otherwise: no rhythm is evidenced, and the honest answer is a typed gap that asks the owner.
//   How many are drawn is not typed (it was 999): it sets itself (commons-dmd.mjs `drawn`), as many as make a difference to the verdict. Few changes are tested by few schedules, and chance passes for a rhythm more often
//   there: about 1 time in draws+1, given back as `floor`, for the owner to see beside the proposal. The generator is
//   seeded from the times themselves (a hash of them), so the same log gives the same answer on every device and in every replay.
//
// WHAT IT DOES NOT CLAIM (typed gaps):
//   - A KEY CHANGE FOR A REMOVAL IS NOT A JUDGEMENT ABOUT AGE. removeDevices and rotateKeys weave the same kind, and the entry does not say which one made it, so the rhythm mixes the two. It is a rhythm of the founder acting, not yet
//     of the founder judging a key old.
//   - IT NEEDS MORE THAN IT USUALLY HAS. With fewer than two gaps there is no spread to compare; with a few, no schedule is more regular than every random one except an exactly even one. That is the test being honest about
//     small numbers, not a tuned cut-off: the count is not a parameter anywhere. A space with few key changes gets "too few" or "no rhythm evidenced".
//   - THE CLOCK IS THE WRITER'S (`at` is not witnessed), and a wrong clock gives a wrong rhythm.
//   - IT TRUSTS WHAT THE LOG ADMITTED. It does not check a signature: it reads the `rekey` entries it is handed (core.entries), and only the founder's can have come in (engine.mjs FOUNDER_ONLY at the gate). A learner of this kind
//     is steered by whoever can write what it reads, so it must never read a kind a member can write.
//   - IT TIGHTENS NOTHING BY ITSELF. Whether a proposed interval becomes a rule, and whether it may only shorten what the owner chose, is the owner's (OPEN: key-age-limit).
import { drawn } from '../../commons-dmd.mjs';
const ms = (t) => { const n = Date.parse(t); return Number.isFinite(n) ? n : null; };

/** the times (ms) at which the founder changed the key, oldest first, one for each distinct moment */
export function changes(entries) {
  const at = new Set();
  for (const e of Array.isArray(entries) ? entries : []) if (e && e.kind === 'rekey' && e.body && typeof e.body.from === 'string') { const t = ms(e.at); if (t !== null) at.add(t); }
  return [...at].sort((a, b) => a - b);
}
const gaps = (ts) => ts.slice(1).map((t, i) => t - ts[i]);
const spread = (g) => { const m = g.reduce((s, x) => s + x, 0) / g.length; if (!(m > 0)) return Infinity; const v = g.reduce((s, x) => s + (x - m) ** 2, 0) / g.length; return Math.sqrt(v) / m; };
const median = (g) => { const s = [...g].sort((a, b) => a - b), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
// a seed made from the material: FNV-1a over the times
const seedOf = (ts) => { let h = 0x811c9dc5; for (const t of ts) for (const c of String(t)) { h ^= c.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; };
const mulberry32 = (a) => () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/**
 * -> { events, gaps, verdict: 'too-few' | 'no-rhythm-evidenced' | 'rhythm', spread, nullSpreads: { draws, floor, fewer }, intervalMs, why }
 * `fewer`: how many random schedules were AS regular as the real one or more (0 is what a rhythm needs).
 */
export function rhythm(entries, { draws: given } = {}) {
  if (given !== undefined && (!Number.isInteger(given) || given < 1)) throw new RangeError('draws is at least 1');
  const ts = changes(entries), g = gaps(ts);
  const out = { events: ts.length, gaps: g.length, verdict: 'too-few', spread: null, nullSpreads: { draws: 0, floor: null, fewer: null }, intervalMs: null, why: '' };
  if (g.length < 2) { out.why = `${ts.length} key change${ts.length === 1 ? '' : 's'} leave ${g.length} gap${g.length === 1 ? '' : 's'}: a rhythm needs two to compare`; return out; }
  const real = spread(g), rnd = mulberry32(seedOf(ts)), lo = ts[0], hi = ts[ts.length - 1];
  if (!(hi > lo)) { out.why = 'every change is at one moment'; return out; }
  let fewer = 0;
  const { draws, beats } = drawn(ts.length, () => { const mid = Array.from({ length: ts.length - 2 }, () => lo + rnd() * (hi - lo)).sort((a, b) => a - b), x = spread(gaps([lo, ...mid, hi])); if (x <= real) fewer++; return -x; }, -real, { draws: given });
  out.spread = real; out.nullSpreads = { draws, floor: 1 / (draws + 1), fewer };
  if (beats) { out.verdict = 'rhythm'; out.intervalMs = median(g); out.why = `the real gaps are more regular than all ${draws} random schedules of the same number of changes in the same span`; }
  else { out.verdict = 'no-rhythm-evidenced'; out.why = `${fewer} of ${draws} random schedules ${fewer === 1 ? 'was' : 'were'} as regular or more: a rhythm is not shown`; }
  return out;
}
