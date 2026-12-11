// prune.mjs: the Pruner (SEG·Pattern). Which nodes of a pocket go when a person is taken out of it: the person's nodes, and everything they let in.
//
// This is a closure over two relations the pocket's founder holds, and nothing else. It knows keys and nothing about links, entries or spaces; the engine gives it the relations.
//   KIN      nodes that are one person's: a pair both nodes signed (pair.mjs). The founder sees only these; a device of the same person that was never paired is invisible to it.
//   SPONSOR  who let a node in: the member a link was made FOR (engine `sponsorLink`), or `null` when the founder made it for no one. `null` is never removed and removes nothing.
// DESIGN STATUS: one link per sponsor, made by the founder, is the design the main session chose as the safest. The owner has not confirmed it.
//
// prune(seeds) = seeds, the nodes in the pocket that are kin of any of them, the nodes that a member of the set let in, and so on until nothing is new. A node let in by two sponsors
// goes if either is in the set (a device that holds two links is the sponsor's who is pruned: it would otherwise slip out by redeeming one more link).
import { pairs } from './pair.mjs';

/** the nodes that are one person's by the pairs in a pocket (bodies of its pair entries): Map<pub, Set<pub>>, both ways, counting only pairs both nodes signed */
export function samePerson(pairBodies) {
  const out = new Map(), add = (a, b) => (out.get(a) || out.set(a, new Set()).get(a)).add(b);
  for (const [younger, elders] of pairs(pairBodies)) for (const elder of elders) { add(younger, elder); add(elder, younger); }
  return out;
}

/**
 * @param seeds      keys named for removal. A seed that is not in the pocket any more still counts as a sponsor and as kin (the person was removed by hand; what they let in is still there)
 * @param nodes      the keys in the pocket now (the founder's own is not among them: it is never removed, and no kin path leads through it)
 * @param sponsorsOf (pub) => [pub | null]  who let this node in
 * @param kin        Map<pub, Set<pub>> (`samePerson(pairBodies)`)
 * @returns the nodes of the pocket to remove, sorted
 */
export function pruneSet(seeds, { nodes, sponsorsOf, kin: kinOf = new Map() }) {
  const here = new Set(nodes), out = new Set([...seeds].filter(Boolean));   // a null or empty seed is the founder's place, never a person
  for (let grew = true; grew;) {
    grew = false;
    for (const p of [...out]) for (const q of kinOf.get(p) || []) if (here.has(q) && !out.has(q)) { out.add(q); grew = true; }
    for (const n of here) if (!out.has(n) && sponsorsOf(n).some((s) => s && out.has(s))) { out.add(n); grew = true; }
  }
  return [...out].filter((p) => here.has(p)).sort();
}
