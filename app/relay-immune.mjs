// relay-immune.mjs: whether a relay asks for work at all. None is asked until the immune system's fast response (commons-immune.mjs: startle) fires on
// what the relay sees of one put. It acts on the object, never on a person, and it stops by itself: the facts are read again at every put.
// Typed gap: both lines are hand-set (relay-work.mjs DEFAULTS: warnBoxes, warnFill), not measured against real traffic. warnFill 0 asks always.
import { makeImmune } from './commons-immune.mjs';

const DAY = 24 * 60 * 60 * 1000;
/** `lately`: boxes one source has started in the last day. `fill`: how full the pool is, 0 to 1. */
export function warranted(W, { box, lately = 0, fill = 0 }) {
  const receptors = [{ id: 'box-flood', kind: 'put', all: [{ fact: 'lately', gte: W.warnBoxes }] }, { id: 'pool-filling', kind: 'put', all: [{ fact: 'fill', gte: W.warnFill }] }];
  return makeImmune({ receptors }).startle({ kind: 'put', subject: box, facts: { lately, fill } }).fire;
}
/** boxes started by each source in the last day, for a relay that keeps them in memory */
export function makeStarts(now = Date.now) {
  const by = new Map();
  const live = (source) => { const t = now(), had = (by.get(source) || []).filter((x) => t - x < DAY); if (had.length) by.set(source, had); else by.delete(source); return had; };
  return { lately: (source) => live(source).length, started: (source) => { by.set(source, [...live(source), now()]); } };
}
