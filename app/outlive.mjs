// outlive.mjs: if this went away, would the space still sync? Worked out from the places it has NOW, for the three things that can go: everything of Foldbase's own, any one company, and the internet.
// Pure. It says only what the places allow, never that they will: a place that did not answer the last time does not count, and one that answers today may not tomorrow.
//
// TYPED GAPS: `OURS` is a hand-kept list of what Foldbase's own maker runs (whoever hosts a copy elsewhere has another). Companies are told apart by operatorOf (repack.mjs), which does not know who rents from whom.
import { placeKind, roleOf } from './network-plan.mjs';
import { operatorOf, hostOf } from './repack.mjs';

export const OURS = ['foldbase.org', 'prometheoid.workers.dev', 'hyphae.social'];
export const isOurs = (uri) => { const h = hostOf(uri).toLowerCase(); return OURS.some((o) => h === o || h.endsWith(`.${o}`)); };
/** public relays run by unrelated people, that took messages this size when asked on 2026-12-24 */
export const PUBLIC_RELAYS = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net', 'wss://nostr.mom'];
export const PUBLIC_ROUTES = PUBLIC_RELAYS.map((u) => `nostrbox:${u}`);

/**
 * `places`: [{ uri, ok, role? }]; `reach`: this space's address at somebody's own computer, or ''; `people`: 1 for a person's own devices; `direct`: straight connections are on; `devices`: how many there are.
 * -> { ours, company, internet }, each { level: 'yes' | 'some' | 'no', say }
 */
export function outlive({ places = [], reach = '', people = 1, direct = false, devices = 1 } = {}) {
  const serves = (p) => { const k = placeKind(p.uri); return p.ok !== false && p.uri !== reach && roleOf(p.uri, p.role) !== 'live' && (k.reaches === 'everyone' || (k.reaches === 'same-account' && people <= 1)); };
  const good = places.filter(serves), theirs = good.filter((p) => !isOurs(p.uri)), companies = (l) => new Set(l.map((p) => operatorOf(p.uri)));
  const bridges = places.filter((p) => p.ok !== false && placeKind(p.uri).reaches === 'bridge').length, home = !!reach && places.some((p) => p.uri === reach && p.ok !== false);
  const n = companies(theirs).size, all = companies(good).size, few = [home && 'while the computer that is a server is on', bridges && 'between devices that have the same folder or bridge', direct && 'while two devices are on together'].filter(Boolean);
  const ours = n >= 2 ? { level: 'yes', say: `Yes. ${n} places that are not Foldbase\u2019s keep it in step.` } : n === 1 ? { level: 'some', say: 'Yes, through one place. Add another, so that it does not hang on that one.' }
    : few.length ? { level: 'some', say: `Only ${few.join(', or ')}.` } : { level: 'no', say: 'Not yet. Your devices keep what they have, but could no longer reach each other.' };
  const company = all >= 2 ? { level: 'yes', say: `Yes. It is kept with ${all} different companies or people.` } : few.length ? { level: 'some', say: `Only ${few.join(', or ')}.` } : { level: 'no', say: all ? 'Not yet. Everything goes through one company.' : 'Not yet. No place is answering.' };
  const internet = { level: 'some', say: devices > 1 ? 'You can go on working. Two devices on the same Wi-Fi can be joined with a code, or you can carry a file.' : 'You can go on working, and it syncs when the internet is back.' };
  return { ours, company, internet };
}
