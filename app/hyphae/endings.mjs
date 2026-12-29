// endings.mjs: WHO MAY END WHAT. A tombstone destroys: every copy that heeds it erases what it names, and nothing brings that back. Being able to write in a space is not being able to
// destroy what somebody else put in it. So a tombstone is heeded only when the key that wrote and signed it is the owner's, or is the key that wrote and signed the thing it names.
//
// One that is not heeded is not part of the view at all (engine.mjs gives this to keptList's `include`), which is why nothing that reads the view has to ask again: the page's fold, the sweep that erases
// bytes here, the reaper that erases them from places, and the removal of a file's key from a relay all see the same answer. There is no second door to forget to guard.
//
// It fails closed. A tombstone whose target has not arrived, or whose signature has not, is not heeded yet; the engine folds again when they do.
const ENDING = 'tombstone';

/**
 * `get(id)`: the raw entry, or undefined. `authors(e)`: the keys that wrote and signed an entry under their own name (a signature that only vouches for somebody's entry is not one).
 * `owners(e)`: the keys that may end `e` for the owner, as anything with `has(key)`.
 */
export function endings({ get, authors, owners }) {
  return function heeded(e) {
    if (e.kind !== ENDING) return true;
    const target = e.body && typeof e.body.of === 'string' ? get(e.body.of) : undefined;
    if (!target) return false;
    const who = authors(e); if (!who.length) return false;
    const owns = owners(e); if (who.some((k) => owns.has(k))) return true;
    const theirs = new Set(authors(target));
    return who.some((k) => theirs.has(k));
  };
}
