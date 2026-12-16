// ground.mjs: what Prentice stands on while she acts (PLAN.md). It says what she expects, takes what happened, and lets
// Penelope's test re-judge, so a mismatch changes her next act in the same run.
import { buttonOutcomes, boxBeliefs, groundedBox, weigh } from './past.mjs';

/** { steps, seen }: her step record and her seen-after-saving records; otherwise: (part, fields) -> box */
// a seeded uniform, a normal and a gamma, so a draw from a Dirichlet is reproducible (no library needed)
function generator(seed) {
  let a = seed >>> 0;
  const uniform = () => { a += 0x6D2B79F5; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const normal = () => Math.sqrt(-2 * Math.log(uniform() || 1e-12)) * Math.cos(2 * Math.PI * uniform());
  const gamma = (k) => { const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d); for (;;) { let x, v; do { x = normal(); v = 1 + c * x; } while (v <= 0); v **= 3; const u = uniform(); if (Math.log(u || 1e-12) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v; } };
  return { beta: (x, y) => { const p = gamma(x), q = gamma(y); return p / (p + q); } };
}

export function createGround({ steps, seen = [], otherwise, revising = false, sampling = false, seed = 5, keep = null }) {
  const draw = generator(seed);
  const outcomes = buttonOutcomes(steps);
  const boxes = boxBeliefs(seen);
  let now = 0;
  return {
    /** true: held to save; false: held never to; null: not settled */
    belief(button) {
      if (sampling) return null;   // nothing is ruled out; the draw below decides
      const pages = outcomes.get(button);
      const state = pages ? weigh(pages).state : null;
      return state === 'held' ? true : state === 'refused' ? false : null;
    },
    /** which of these buttons to press: a draw from each one's posterior over {saved, failed}, the highest wins; null when nothing is known of any */
    choose(texts) {
      if (!sampling) return null;
      const seenOf = (t) => [...(outcomes.get(t)?.values() ?? [])];
      if (!texts.some((t) => seenOf(t).length)) return null;
      const draws = texts.map((t) => { const p = seenOf(t); return draw.beta(1 + p.filter((x) => x === 'affirm').length, 1 + p.filter((x) => x === 'deny').length); });
      return texts[draws.indexOf(Math.max(...draws))];
    },
    pickBox: groundedBox(boxes, otherwise),
    /** she pressed `button` expecting the event to be saved and seen; `saved` is what she saw */
    met(button, saved) {
      if (!revising && !sampling) return;   // fixed: what she held stays as it was
      const pages = outcomes.get(button) ?? outcomes.set(button, new Map()).get(button);
      const from = pages.size ? weigh(pages).state : null;
      pages.set(`now${++now}`, saved ? 'affirm' : 'deny');   // a new entry beside the old ones; none is erased
      keep?.(button, saved, { from, to: weigh(pages).state });   // the figure and the change it made to the ground
    },
    retest: revising && !sampling,
  };
}
