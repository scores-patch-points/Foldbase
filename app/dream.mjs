// dream.mjs: the network's own upkeep, done in beats that were going to happen anyway. It changes WHICH sealed cell goes in a slot of the common carry (carry.mjs), never when, how many, how big or to where.
//
// THE RULE that keeps it invisible: every cell a node first posted is looked after alike, the real ones and the dummies (it does not know which is which). So being looked after says nothing.
//   watch      a cell this node first posted, and the places it has since been READ BACK from (not merely sent to: what counts is that it comes back).
//   repair     in the spare slot, a watched cell that stands at fewer than two places is posted again to this tick's place: at most once a place, as a carrier would.
//   drill      each turn, one place is taken to be lost (McCauley: can we walk out?): what would be gone with it goes first for repair.
//   threads    a cell posted at one place and read back from another is a thread that delivered, whoever carried it. Strength rises with each and evaporates each turn.
//   fade       a place that gives nothing back is not spent on, except when commons-pace's doubling wait comes round, so a place that recovers is found again.
// LOCAL ONLY: in memory, no names of devices or people (a carrier is never known), never sent, never written to a note or a log; gone at the next start.
import { makePacer } from './commons-pace.mjs';

const WANT = 2, WATCHED_MOST = 512, FADE = 0.98, FAINT = 0.05, SHARE = 0.5;   // typed gaps: hand-set. SHARE: how much of the spare slot upkeep may take from carriage

export function makeDream({ places, rand = Math.random } = {}) {
  const watched = new Map();   // hash -> { record, exp, sent: Set(place), back: Set(place), from: place }
  const strength = new Map(places.map((p) => [p, 1])), threads = new Map(), pacer = makePacer();
  let turn = 0, again = 0, drilled = { place: null, atRisk: 0 };
  return {
    /** what the node posted this turn: its own first posts are watched from here */
    sent(place, out) {
      for (const x of out) {
        if (x.carried || x.again) continue;
        watched.set(x.hash, { record: x.record, exp: x.exp, sent: new Set([place]), back: new Set(), from: place });
        if (watched.size > WATCHED_MOST) watched.delete(watched.keys().next().value);
      }
    },
    /** a place gave this cell back */
    saw(place, hash) {
      const w = watched.get(hash); if (!w || w.back.has(place)) return;
      w.back.add(place); strength.set(place, strength.get(place) + 1); pacer.put(place, hash);
      if (place !== w.from) { const k = `${w.from} > ${place}`; threads.set(k, (threads.get(k) || 0) + 1); }
    },
    /** a spare slot at `place`: { record, hash, exp } to post again, or null to leave it to carriage */
    pick(place, hour) {
      turn++; pacer.begin();
      for (const [p, v] of strength) strength.set(p, v * FADE);
      for (const [k, v] of threads) { if (v * FADE < FAINT) threads.delete(k); else threads.set(k, v * FADE); }
      const due = pacer.due(place); if (due) pacer.visited(place);
      if (rand() > SHARE || ((strength.get(place) || 0) < FAINT && !due)) return null;
      const lost = places[turn % places.length];
      let best = [], score = Infinity, atRisk = 0;
      for (const [hash, w] of watched) {
        if (w.exp <= hour) { watched.delete(hash); continue; }
        const stands = [...new Set([...w.sent, ...w.back])], risk = !stands.some((p) => p !== lost);
        if (risk) atRisk++;
        if (w.sent.has(place) || w.back.has(place) || stands.length >= WANT) continue;
        const s = w.back.size - (risk ? 0.5 : 0);   // not yet seen to come back, and lost if the drilled place goes: first
        if (s < score) { best = [[hash, w]]; score = s; } else if (s === score) best.push([hash, w]);
      }
      drilled = { place: lost, atRisk };
      if (!best.length) return null;
      const [hash, w] = best[Math.floor(rand() * best.length)];
      w.sent.add(place); again++;
      return { record: w.record, hash, exp: w.exp };
    },
    state: () => ({ watching: watched.size, again, drill: drilled, places: Object.fromEntries(strength), threads: Object.fromEntries(threads) }),
  };
}
