// commons-clock.mjs: a private clock on which time passes ONLY when something makes a difference.
//
// Ported (the rule unchanged, the store removed) from facade/marks.mjs `clock()` and facade/SIG.md section 3d, which in turn is the user's rule of 2026-11-14
// (archive pharos-lazy/PREREG-A12.md): "deposit when savings is a difference that makes a difference, not just raw less". It is here and not imported because
// facade/ is Node-only and this runs in a browser.
//
// WHY A DIFFERENCE CLOCK AND NOT A CALENDAR. Something that fades by the wall clock forgets everything during an outage: a device that was offline for three days
// would come back knowing nothing about its routes. On this clock nothing happens while nothing makes a difference, so nothing fades; and when differences are
// frequent the memory turns over fast. The half-life is the MEDIAN gap, in differences, between one difference on a kind and the next on the SAME kind (how fast
// a useful trail is actually come back to). A mark is forgotten once it is older than the LONGEST such gap ever seen: nothing has ever returned to a trail that
// stale. A mark that is itself a difference is never dropped, only weighted down: the differences ARE the clock and the record of what mattered.
// With fewer than MIN_REUSE observed gaps there is no evidence of a rate, so nothing fades.
//
// Everything here is a function of the marks alone: no `Date`, no `now`. In memory only. Never written to the log, never sent anywhere.
//
// TYPED GAPS (ours, not measured here): MIN_REUSE is facade/marks.mjs's own 5; MAX_GAPS bounds memory on a device and is not derived.
export const MIN_REUSE = 5;
export const MAX_GAPS = 256;

const medianOf = (xs) => { const t = [...xs].sort((x, y) => x - y); return t.length % 2 ? t[(t.length - 1) / 2] : (t[t.length / 2 - 1] + t[t.length / 2]) / 2; };

/** a difference clock. `tick(kinds)` is one event that made a difference to each of `kinds`; a mark remembers `clock.ticks` at the moment it was laid. */
export function differenceClock({ minReuse = MIN_REUSE, maxGaps = MAX_GAPS } = {}) {
  let ticks = 0; const last = new Map(), gaps = [];
  const known = () => gaps.length >= minReuse;
  return {
    /** one event, however many kinds it touched, is one tick (facade/marks.mjs: "one read is one tick") */
    tick(kinds = []) {
      ticks++;
      for (const k of new Set(kinds)) { if (last.has(k)) { gaps.push(ticks - last.get(k)); if (gaps.length > maxGaps) gaps.shift(); } last.set(k, ticks); }
      return ticks;
    },
    get ticks() { return ticks; },
    get gaps() { return gaps.length; },
    get known() { return known(); },
    get halfLife() { return known() ? medianOf(gaps) : null; },
    get maxReuse() { return known() ? Math.max(...gaps) : null; },
    /** how many differences have happened since this mark was laid */
    age: (m) => ticks - m.tick,
    /** 2^(-age / half-life); 1 until there is a rate to measure */
    weight(m) { const h = known() ? medianOf(gaps) : null; return h ? Math.pow(2, -(ticks - m.tick) / h) : 1; },
    /** still in the air: always, until a rate is known; then a difference always is, anything else only within the longest gap ever seen */
    alive(m) { return !known() || m.difference === true || (ticks - m.tick) <= Math.max(...gaps); },
  };
}
