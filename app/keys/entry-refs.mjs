// entry-refs.mjs: the ids an entry cites, in the one place that says so. An entry names what it is about (`of`) and what its writer had seen (`seen`); both are ids, both are inside the hash that makes the entry's id
// (vendor/pharos/core.mjs entryId), so together they are the entry's parents in the hash DAG. fold-ratchet.mjs and pin-head.mjs both read them from here.
/** the distinct ids an entry cites; an entry with neither field cites none */
export const refsOf = (e) => [...new Set([...((e && e.of) || []), ...((e && e.seen) || [])])];
