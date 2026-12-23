// cover.mjs: what the page does about cover traffic. ON unless the person turned it off: the common carry (carry.mjs) starts with the page, in one tab, and the places of a space are spoken to on the
// common beat (pulse.mjs), with files and key records still going straight (`offbeat`) so that they keep syncing. What a day costs is said from the same numbers the node uses.
import { makeDream } from './dream.mjs';
import { makeCarry, PROFILES, perDay } from './carry.mjs';

export const coverChoice = () => {
  const said = globalThis.localStorage?.getItem('eodb-chatter');
  if (PROFILES[said]) return said;
  const c = globalThis.navigator?.connection;
  return c && (c.saveData || c.type === 'cellular') ? 'metered' : 'normal';   // a metered link starts on the smaller budget
};
export function coverWords(k) {
  const d = perDay(PROFILES[k]), mb = Math.round(d.bytes / 1e6), many = Math.round(perDay(PROFILES[k], 50).bytes / 1e6);
  if (k === 'off') return { name: 'Off', says: 'Nothing extra is sent. Your places are spoken to when there is news, so whoever watches can tell when you work and which devices answer each other.' };
  return { name: k === 'metered' ? 'Smaller, for mobile data' : 'On', says: `About ${mb} MB a day of shared traffic while open when a few devices share the places, up to ${many} MB when there are many, whether or not you are doing anything, besides what your own places are asked. Changes reach your places within about ${Math.round(PROFILES[k].beat / 60000)} minute${PROFILES[k].beat > 60000 ? 's' : ''}.` };
}
/** what a place of one's own is asked each beat. Typed gaps: hand-set */
export const PLACE = Object.freeze({ size: 16384, reads: 2 });
let node = null;
/** what to hand openSpace: { carry, hiding, veil }, or nothing when the person turned it off. `routes` are the app's default places: the same for everyone, which is the point. */
export function coverNode(routes = []) {
  const k = coverChoice();
  if (k === 'off') return {};
  // ONE size at a place: cover and real pieces alike go out at 16 KiB (a larger piece at the next size of the ladder, which is seen)
  // the default places, and any carriers the copy of the app names (window.EODB_CARRIERS: addresses that answer /carry, carrier/README.md)
  const relays = [...routes.filter((r) => String(r).startsWith('relay:')).map((r) => r.slice(6)), ...(globalThis.EODB_CARRIERS || [])];
  if (!node) {
    node = makeCarry({ upkeep: makeDream({ places: relays }), relays, profile: k });
    const locks = globalThis.navigator?.locks;
    if (locks) locks.request('eodb-carry', () => { node.start(); return new Promise(() => {}); });   // one tab speaks for the device; another takes over when it closes
    else node.start();
  }
  return { carry: relays.length ? node : null, hiding: { offbeat: true, padReads: true, reads: PLACE.reads, bucket: PLACE.size, base: PROFILES[k].beat }, veil: { buckets: [PLACE.size, 262144, 1048576] } };
}
/** what this tab has done since it opened, for the person to see */
export function coverMeter() {
  const s = node?.state(); if (!s || !s.ticks) return 'Nothing has been sent from this tab yet.';
  return `Since this tab opened: ${s.ticks} turns, ${s.own} of your own pieces sent, ${s.carried} sealed pieces passed on for others, ${s.holding} held now, ${s.errors} failed calls.`;
}
