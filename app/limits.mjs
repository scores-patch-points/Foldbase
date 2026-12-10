// limits.mjs: how much a blind relay will hold, so that nobody can fill one by starting boxes and putting junk in them. Shared by relay.mjs (and serve.mjs, which uses it) and the
// Cloudflare Worker, so both refuse the same things in the same way.
//
// A relay holds sealed bytes and cannot tell a real space from junk. So it limits what any ONE box can take (bytes and objects), how many boxes there can be, how much the whole relay
// holds, and how many pairing drops wait at once. It can also let a box that nobody has touched for a long time go: a device that still has the space puts it back on its next sync (the
// engine repairs a route that fell behind), so nothing is lost that a device still holds.
//
// A refusal is 507, never 413. The route client reads 413 as "that piece is too big, send smaller ones", and a full box would then be fed ever smaller pieces.
//
// TYPED GAP: the defaults are our guesses, not measured against real use. An operator sets them from their own disk and traffic (see fromVars for the names); 0 turns a limit off.
// NOT COVERED: a relay that anyone may start boxes on can still be filled to these limits, and new spaces are then turned away until idle boxes go. What stops that completely is the owner key
// (box.mjs: only its holder starts a box). A work puzzle for new boxes would make it cost something without one; that needs the client to solve it, and is not built.
export const MB = 1024 * 1024, DAY = 24 * 60 * 60 * 1000;
export const DEFAULTS = { boxBytes: 512 * MB, boxObjects: 50_000, boxes: 1000, totalBytes: 0, pairs: 10_000, idleMs: 0 };
export const FULL_BOX = 'this space has used all the room this relay gives one space';
export const FULL_RELAY = 'this relay is full';

const num = (v, d) => { if (v === undefined || v === null || v === '') return d; const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : d; };
/** the limits to use: what was given, over the defaults. Anything that is not a number of zero or more is ignored, so a typo never switches a limit off. */
export const limits = (given = {}, defaults = DEFAULTS) => Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, num(given[k], num(defaults[k], DEFAULTS[k]))]));

/** the limits named in environment variables or Worker variables: <prefix>BOX_MB, MAX_BOXES, RELAY_MB, BOX_OBJECTS, MAX_PAIRS, IDLE_DAYS (EODB_ for relay.mjs and serve.mjs, none for the Worker) */
export function fromVars(vars = {}, prefix = '') {
  const get = (k) => vars[prefix + k], scale = (v, unit) => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v) * unit);
  return { boxBytes: scale(get('BOX_MB'), MB), boxes: get('MAX_BOXES'), totalBytes: scale(get('RELAY_MB'), MB), boxObjects: get('BOX_OBJECTS'), pairs: get('MAX_PAIRS'), idleMs: scale(get('IDLE_DAYS'), DAY) };
}

/**
 * may this put go in? `use` is what the box holds now ({ bytes, objects }), `isNew` whether the box has nothing yet, `boxes` and `total` what the whole relay holds.
 * Null when it may, else the refusal. Putting the same object again is no put: ask only for objects that are not there.
 */
export function mayPut(L, { size, use, isNew, boxes, total }) {
  if (isNew && L.boxes && boxes >= L.boxes) return { status: 507, why: FULL_RELAY };
  if (L.totalBytes && total + size > L.totalBytes) return { status: 507, why: FULL_RELAY };
  if (L.boxBytes && use.bytes + size > L.boxBytes) return { status: 507, why: FULL_BOX };
  if (L.boxObjects && use.objects + 1 > L.boxObjects) return { status: 507, why: FULL_BOX };
  return null;
}
/** may one more pairing drop wait? */
export const mayPair = (L, waiting) => !(L.pairs && waiting >= L.pairs) ? null : { status: 507, why: FULL_RELAY };
/** has a box gone untouched for longer than the relay keeps one? */
export const expired = (L, last, now) => L.idleMs > 0 && now - last > L.idleMs;
