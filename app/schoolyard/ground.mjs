// ground.mjs: what Prentice stands on while she acts (PLAN.md). It says what she expects, takes what happened, and lets
// Penelope's test re-judge, so a mismatch changes her next act in the same run.
import { buttonOutcomes, boxBeliefs, groundedBox, weigh } from './past.mjs';

/** { steps, seen }: her step record and her seen-after-saving records; otherwise: (part, fields) -> box */
export function createGround({ steps, seen = [], otherwise }) {
  const outcomes = buttonOutcomes(steps);
  const boxes = boxBeliefs(seen);
  let now = 0;
  return {
    /** true: held to save; false: held never to; null: not settled */
    belief(button) {
      const pages = outcomes.get(button);
      const state = pages ? weigh(pages).state : null;
      return state === 'held' ? true : state === 'refused' ? false : null;
    },
    pickBox: groundedBox(boxes, otherwise),
    /** she pressed `button` expecting the event to be saved and seen; `saved` is what she saw */
    met(button, saved) {
      const pages = outcomes.get(button) ?? outcomes.set(button, new Map()).get(button);
      pages.set(`now${++now}`, saved ? 'affirm' : 'deny');
    },
  };
}
