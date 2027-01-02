// read-whole.mjs: which pieces of the log this device has read whole, kept between openings, so that opening a phone does not fetch and check its whole history again.
// Kept with what each piece held, and believed only where the log here still holds all of it. So a piece that waits for its grant, or whose entries this device has lost, is fetched again, as it always was.
const START = 16;   // as much of an id as is kept: it is compared with this device's own log and with nothing else
export const startOf = (id) => String(id).slice(0, START);
/** `read`: Map name -> { key, ids }; `known`: the names read whole. What to keep, for the key in use. */
export const toKeep = (read, known, key) => ({ key, read: [...read].filter(([n, x]) => x.key === key && known.has(n)).map(([n, x]) => [n, x.ids]) });
/** of what was kept, what still holds: Map name -> { key, ids }. `entries`: the log as it is here now, with what was let go from memory (core.trail): its bytes are still here. Anything odd: nothing is believed. */
export function stillWhole(kept, key, entries) {
  const out = new Map(); if (!kept || kept.key !== key || !Array.isArray(kept.read) || !kept.read.length) return out;
  const here = new Set(entries.map((e) => startOf(e.id)));
  for (const x of kept.read) if (Array.isArray(x) && typeof x[0] === 'string' && Array.isArray(x[1]) && x[1].length && x[1].every((id) => here.has(id))) out.set(x[0], { key, ids: x[1] });
  return out;
}
