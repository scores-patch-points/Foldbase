// route-trails.mjs: what the routes have lately done with what was put on them, as ants keep it: a trail to a route that delivered, a mark on one that said no. Both fade.
// It is this device's own, held in memory and shared by every Foldbase open on it (a relay full for one is full for all). Nothing is written to a log, a link or a place, so it maps nobody.
//   a delivery   adds to the route's trail, more for more bytes and less for a slower answer
//   a find       (something read from it) adds the same way, so the next search goes up toward where things are. It leaves a mark as it is: reading says nothing about room
//   a refusal    (full; too large is about the one object, not the route) wipes the trail, so it is earned again, and repels puts from a quarter of that size up. Smaller ones still go: a full relay often takes a note.
//   fading       the repulsion holds for one half-life, twice as long after each refusal in a row. Then ONE put goes to find out (the scout); if it is taken the mark is gone.
// It never forbids a route that nothing has refused, and it never chooses one route over the others: they are all used side by side, and this only says which to leave alone and which to ask first.
// Typed gaps (hand-set, not measured): the two half-lives and the longest wait. A repellent lasting about twice the attractant is from Robinson et al. 2008 (Pharaoh's ants), read second hand.
export const YES_HALF_MS = 5 * 60_000, NO_HALF_MS = 60_000, NO_LONGEST_MS = 10 * 60_000, NEAR = 4;   // NEAR: pieces are of many sizes, and a place too full for one is too full for one a quarter of it

export function routeTrails({ now = Date.now } = {}) {
  const m = new Map();   // route -> { yes, at, no: { file, log } }
  const of = (uri) => m.get(uri) || m.set(uri, { yes: 0, at: 0, no: {} }).get(uri);
  const faded = (v, at, half) => v * 2 ** (-(now() - at) / half);
  const half = (no) => Math.min(NO_HALF_MS * 2 ** (no.times - 1), NO_LONGEST_MS);
  const repel = (uri) => Math.max(0, ...Object.values(m.get(uri)?.no || {}).map((no) => faded(1, no.at, half(no))));
  const trail = (uri) => { const x = m.get(uri); return x ? faded(x.yes, x.at, YES_HALF_MS) : 0; };
  return {
    /** may a put of `size` bytes of this kind ('file' or 'log') go to this route now? */
    allow(uri, kind, size) {
      const no = m.get(uri)?.no[kind]; if (!no || size < no.size / NEAR) return true;
      if (faded(1, no.at, half(no)) > 0.5) return false;
      no.at = now(); no.scout = true; return true;   // the scout: the others wait for what it finds
    },
    delivered(uri, kind, size, ms = 0) {
      const x = of(uri); x.yes = trail(uri) + Math.log2(2 + size / 1024) / (1 + ms / 1000); x.at = now();
      if (x.no[kind] && size >= x.no[kind].size) delete x.no[kind];
    },
    refused(uri, kind, size) {
      const x = of(uri), no = x.no[kind]; x.yes = 0;
      x.no[kind] = { at: now(), size: Math.min(size, no ? no.size : Infinity), times: no ? no.times + (no.scout || faded(1, no.at, half(no)) <= 0.5 ? 1 : 0) : 1 };
    },
    /** something was found there: the trail toward it grows, so the next search asks there sooner. It says nothing about room, so a mark stays. */
    found(uri, size, ms = 0) { const x = of(uri); x.yes = trail(uri) + Math.log2(2 + size / 1024) / (1 + ms / 1000); x.at = now(); },
    /** it did not answer: what it had earned is gone (route-memory.mjs says when to ask it again) */
    missed(uri) { const x = m.get(uri); if (x) x.yes = 0; },
    repel, trail,
    /** the same routes, those not repelling first and the stronger trail first; ties keep their order */
    order: (routes) => routes.map((r, i) => ({ r, i, no: repel(r.uri) > 0.5 ? 1 : 0, yes: trail(r.uri) })).sort((a, b) => a.no - b.no || b.yes - a.yes || a.i - b.i).map((x) => x.r),
    forget(uri) { if (uri) m.delete(uri); else m.clear(); },
  };
}
export const deviceTrails = routeTrails();
