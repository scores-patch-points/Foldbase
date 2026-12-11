// viewkept.mjs: A LIST KEPT BETWEEN CALLS, EXTENDED AT THE END. The engine's view() made an object for every entry of the log on every call (0.3 to 0.5 microseconds an entry: 12 ms at 32,000 entries, nine tenths of what an action cost
// once the page's own fold and LOG were incremental). The log only GROWS AT THE END when the person writes, so what was made stays and only the new entries are made.
//
// What is kept is a list made from a source list of entries (the core's, in causal order): `include` says which source entries are in it, `shape(entry, place)` makes the item (place = its number among those included, from 1). A call:
//   1. reads the source (a copy; the core hands one out) and checks that the part held is still there, entry by entry, by identity or else by id. An entry is its own hash (core.mjs entryId: everything it says), so the same id is the same
//      entry whatever happened to the rest of the log; what can differ under one id is only what depends on the rest of the log, which is `place` (an entry taken in at the middle shifts every place after it: the check fails there) and what
//      `shape` reads from outside the entry (who has vouched for it: `touched` says which ids that changed for, `stale` says anything may have).
//   2. if it is still there and the source is not shorter: makes the items of the new entries and puts them at the end, and makes again the ones `touched` named (a NEW object, so a list handed out before keeps what it had).
//   3. otherwise makes every item again, as before.
// What a call hands out is a COPY of the list (the objects in it are shared and never changed: a changed one is replaced), so a list held across an await is never changed under its holder and a caller may sort or splice its own.
// It is still a pass over the source to check the prefix (identity compares, about a nanosecond an entry) and a copy of the list (a memory copy): the cost of a call is that and the new entries, not the making of every object.
// Nothing here knows what an entry is: app/engine.mjs gives it the core's entries, what it keeps, and how it shapes them. test/viewkept.test.mjs holds the oracle: the old pass beside this one over random sources.
export function keptList({ entries, include, shape, count = null }) {
  let src = [], base = [], out = [], at = new Map(), tally = 0, gen = 0, built = -1;   // src: the source as last read; base: the source entries that are in `out`, one for one; at: id -> place in out (from 0)
  const dirty = new Set();
  const stats = { calls: 0, whole: 0, extended: 0, patched: 0 };
  const add = (e) => { const s = shape(e, out.length + 1); out.push(s); base.push(e); at.set(e.id, out.length - 1); if (count && count(s)) tally++; };
  const whole = (ents) => { out = []; base = []; at = new Map(); tally = 0; for (const e of ents) if (include(e)) add(e); src = ents; built = gen; dirty.clear(); stats.whole++; };
  return {
    stats,
    /** anything about what is shown may have changed (who is refused, who has vouched for what): make every item again at the next call */
    stale() { gen++; },
    /** what `shape` reads from outside the entry changed for these ids (and only these): make their items again */
    touched(ids) { for (const id of ids) dirty.add(id); },
    /** the list: a copy, each item the one made for that entry (shared, never changed) */
    list() {
      stats.calls++;
      const ents = entries();
      let still = built === gen && ents.length >= src.length;
      for (let i = 0; still && i < src.length; i++) { const a = ents[i], b = src[i]; if (a !== b && a.id !== b.id) still = false; }
      if (!still) whole(ents);
      else {
        if (ents.length > src.length) stats.extended++;
        for (let i = src.length; i < ents.length; i++) if (include(ents[i])) add(ents[i]);
        src = ents;
        for (const id of dirty) { const p = at.get(id); if (p !== undefined) { out[p] = shape(base[p], p + 1); stats.patched++; } }
        dirty.clear();
      }
      return out.slice();
    },
    /** how many items of the list as last made `count` said yes to (kept with it, not counted again) */
    counted() { return tally; },
  };
}
