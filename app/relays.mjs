// relays.mjs: the relays that carry web sites, and which two a page goes through. Read by the app (sealed-net.mjs) and by the relay itself (pipe/server.mjs --relays).
// Kept by hand: a relay is here because we know who runs it. `by` says who that is; two relays with the same `by` are never used together. Adding one: deploy/pipe/README.md, "Two relays".
// With one `by` in the list the app uses the one relay it always used.
export const RELAYS = [
  { at: 'wss://matrix.foldbase.org/pipe/', by: 'Foldbase' },
];

const who = (by) => String(by ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();   // regex-ok: spaces in a label
/** how many different people run them */
export const operators = (list) => new Set(list.map((r) => who(r?.by))).size;
/** the list, ready to use; it throws where an entry cannot be trusted to mean what it says, so that a slip is never one relay fewer */
export function checked(list) {
  const seen = new Map();
  return list.map((r) => {
    let u; try { u = new URL(r.at); } catch { /* below */ }
    const by = who(r?.by); if (!by || u?.protocol !== 'wss:' || u.port || u.search || u.hash || u.username) throw new Error('The list of relays has a mistake in it.');
    if ((seen.get(u.hostname) ?? by) !== by) throw new Error('The list of relays has one relay under two names.');
    seen.set(u.hostname, by); return { at: u.href.endsWith('/') ? u.href : `${u.href}/`, host: u.hostname, by };
  });
}
const chance = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
/** one of them: first who runs it, then which of theirs, so that nobody is used more for listing more */
const draw = (from, random) => { const by = [...new Set(from.map((r) => r.by))], b = by[Math.floor(random() * by.length)], theirs = from.filter((r) => r.by === b); return theirs[Math.floor(random() * theirs.length)]; };
/** the first relay: the one kept, while it is listed */
export function firstOf(list, { kept, random = chance } = {}) { if (operators(list) < 2) throw new Error('Two relays run by different people are needed.'); return list.find((r) => r.at === kept) || draw(list, random); }
/** a second for it, always run by somebody else; `not` (those that lately did not answer) are left alone while there is another */
export function secondOf(list, first, { not = new Set(), random = chance } = {}) {
  const others = list.filter((r) => r.by !== first.by), up = others.filter((r) => !not.has(r.at)); if (!others.length) throw new Error('There is no second relay run by somebody else.');
  return draw(up.length ? up : others, random);
}
/** this device's first relay, the same for as long as it is listed. The first sees who is asking, and one that worked with a second could put the halves together: drawn anew each time, sooner or later
 * everybody would meet such a pair; kept, most people never do. So it is not changed when it is down either (whoever could block it could then choose the next). What is kept says which relay, and
 * that sites were read here: no site, no time, nothing of the second. */
const KEY = 'eodb-first-relay'; let mine = null;
export function steadyFirst(list, { store, random } = {}) {
  try { store ??= globalThis.localStorage; } catch { /* a browser that keeps nothing: the same until the app is closed */ }
  let kept = null; try { kept = store?.getItem(KEY); } catch { /* as above */ }
  const first = firstOf(list, { kept: kept || mine, random }); mine = first.at;
  if (first.at !== kept) try { store?.setItem(KEY, first.at); } catch { /* as above */ }
  return first;
}
/** for a relay: those of the list that somebody else runs. One that is not listed yet has all but itself */
export function othersThan(list, host) { const me = list.find((r) => r.host === host); return list.filter((r) => r.host !== host && r.by !== me?.by); }
