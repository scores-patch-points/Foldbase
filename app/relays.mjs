// relays.mjs: the relays that carry web sites, and which two a page goes through. Read by the app (sealed-net.mjs) and by the relay itself (pipe/server.mjs --relays).
// Kept by hand: a relay is here because we know who runs it. `by` says who that is; two relays with the same `by` are never used together. Adding one: deploy/pipe/README.md, "Two relays".
// With one `by` in the list the app uses the one relay it always used.
// `only: 'first'`: never drawn as the second. Ours is, because the same server carries Gmail and the mailbox and so meets the same people by address: as a second it could put the halves together.
// `soon: true`: the other relays already know it, the app does not use it yet.
// Keep one entry to a line, as here: second-relay.sh takes only lines of this shape.
export const RELAYS = [
  { at: 'wss://matrix.foldbase.org/pipe/', by: 'Foldbase', only: 'first' },
];

const who = (by) => String(by ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();   // regex-ok: spaces in a label
/** how many different people run them */
export const operators = (list) => new Set(list.map((r) => who(r?.by))).size;
/** the list, ready to use; it throws where an entry cannot be trusted to mean what it says, so that a slip is never one relay fewer */
export function checked(list) {
  const seen = new Map();
  return list.map((r) => {
    let u; try { u = new URL(r.at); } catch { /* below */ }
    const by = who(r?.by); if (!by || u?.protocol !== 'wss:' || u.port || u.search || u.hash || u.username || u.hostname.endsWith('.') || ![undefined, 'first'].includes(r.only)) throw new Error('The list of relays has a mistake in it.');
    if ((seen.get(u.hostname) ?? by) !== by) throw new Error('The list of relays has one relay under two names.');
    seen.set(u.hostname, by); return { at: u.href.endsWith('/') ? u.href : `${u.href}/`, host: u.hostname, by, ...(r.only ? { only: r.only } : {}) };
  });
}
const chance = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
/** one of them: first who runs it, then which of theirs, so that nobody is used more for listing more */
const draw = (from, random) => { const by = [...new Set(from.map((r) => r.by))], b = by[Math.floor(random() * by.length)], theirs = from.filter((r) => r.by === b); return theirs[Math.floor(random() * theirs.length)]; };
const secondsFor = (list, first) => list.filter((r) => r.by !== first.by && r.only !== 'first');
/** the first relay: the one kept, while it is listed and there is a second for it */
export function firstOf(list, { kept, random = chance } = {}) { const can = list.filter((r) => secondsFor(list, r).length); if (!can.length) throw new Error('Two relays run by different people are needed.'); return can.find((r) => r.at === kept) || draw(can, random); }
/** a second for it, always run by somebody else; `not` (those that lately did not answer) are left alone while there is another */
export function secondOf(list, first, { not = new Set(), random = chance } = {}) {
  const others = secondsFor(list, first), up = others.filter((r) => !not.has(r.at)); if (!others.length) throw new Error('There is no second relay run by somebody else.');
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
/** for a relay: those that somebody else runs, and its own operator's. One that is not listed (or whose name is misspelt) has no others: it cannot tell which are its own */
export function placeOf(list, host) { const me = list.find((r) => r.host === host); return { listed: !!me, onlyFirst: me?.only === 'first', others: me ? list.filter((r) => r.by !== me.by) : [], ours: me ? list.filter((r) => r.by === me.by).map((r) => r.host) : [host] }; }
