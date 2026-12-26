// cover.mjs: what the page does about shared traffic. OFF unless the person turns it on. What a day costs is said from the same numbers the node uses.
//   normal, metered   the common carry (carry.mjs) starts with the page, in one tab. A space's own places are spoken to as they always were: a change goes at once.
//   full              that, and a space's own places on the common beat too (pulse.mjs): nothing shows there when something was written, and a change waits for the beat.
// IT NEVER GOES TO THE APP'S DEFAULT RELAYS. They carry what people write, on an allowance by the day; a post here writes several rows, so a few dozen devices would use up what everybody's syncing stands on.
// It goes to carriers (carrier/README.md), which hold only this, within limits of their own: CARRIERS below, or the ones this copy names in window.EODB_CARRIERS ([] for none). With none, nothing is sent and the page says so.
import { makeDream } from './dream.mjs';
import { makeCarry, PROFILES, perDay } from './carry.mjs';
import { BASE_MS } from './commons-cover.mjs';

export const CHOICES = Object.freeze(['off', 'normal', 'metered', 'full']);
export const coverChoice = () => { const said = globalThis.localStorage?.getItem('eodb-chatter'); return CHOICES.includes(said) ? said : 'off'; };
/** what a place of one's own is asked each beat, with `full`. Typed gaps: hand-set */
export const PLACE = Object.freeze({ size: 16384, reads: 2 });
const mb = (n) => Math.round(n / 1e6), carryOf = (k) => PROFILES[k === 'full' ? 'normal' : k];
/** the carriers every copy knows. Naming one turns nothing on: it is spoken to only after a person chooses shared traffic */
export const CARRIERS = Object.freeze(['https://matrix.foldbase.org']);
export const carriers = () => (Array.isArray(globalThis.EODB_CARRIERS) ? globalThis.EODB_CARRIERS : CARRIERS).map(String).filter((u) => u.startsWith('https://') || u.startsWith('http://127.0.0.1'));
export function coverWords(k) {
  if (k === 'off') return { name: 'Off', says: 'Nothing extra is sent. Someone watching a relay can tell when you make changes.' };
  const most = mb(perDay(carryOf(k), 1e6).bytes);
  if (k === 'full') return { name: 'On, and hide when I make changes', says: `Your own changes wait for the shared beat too, about a minute each way, and longer when there are many. Uses about ${mb(86_400_000 / BASE_MS * PLACE.size * (1 + PLACE.reads))} MB a day for each place your Foldbase is kept, and up to ${most} MB of shared traffic.` };
  return { name: k === 'metered' ? 'On, less data' : 'On', says: `At most ${most} MB a day if left open all day. Your own changes still go at once.` };
}
let node = null;
/** what to hand openSpace: { carry, hiding, veil }, or nothing when it is off */
export function coverNode() {
  const k = coverChoice(), relays = carriers();
  if (k === 'off') return {};
  if (!node && relays.length) {
    node = makeCarry({ upkeep: makeDream({ places: relays }), relays, profile: carryOf(k) });
    const locks = globalThis.navigator?.locks;
    if (locks) locks.request('eodb-carry', () => { node.start(); return new Promise(() => {}); });   // one tab speaks for the device; another takes over when it closes
    else node.start();
  }
  // ONE size at a place: cover and real pieces alike go out at 16 KiB (a larger piece at the next size of the ladder, which is seen)
  return { ...(node ? { carry: node } : {}), ...(k === 'full' ? { hiding: { offbeat: true, padReads: true, reads: PLACE.reads, bucket: PLACE.size, base: BASE_MS }, veil: { buckets: [PLACE.size, 262144, 1048576] } } : {}) };
}
/** what this tab has done since it opened, for the person to see */
export function coverMeter() {
  if (coverChoice() !== 'off' && !carriers().length) return 'No carrier is set up yet, so no shared traffic is being sent.';
  const s = node?.state(); if (!s || !s.ticks) return 'Nothing has been sent from this tab yet.';
  return `Since this tab opened: ${s.ticks} turns, ${s.own} of your own pieces sent, ${s.carried} sealed pieces passed on for others, ${s.holding} held now, ${s.errors} failed calls.`;
}
