// Libraries less some pieces, and programs with those pieces written out. The writing out itself is the tongue's.
// Only trees are moved here: nothing is run.
import { expand, kidsOf } from '../tongue/tongue.mjs';

export const byName = (lib) => Object.fromEntries((lib?.learned ?? []).map((p) => [p.name, p]));
/** pieces: { name: Piece } of those to be written out; the rest stay as they are. */
export const writeOut = (body, pieces) => expand(body, { learned: Object.values(pieces) });
export const inFull = (program, pieces) => ({ ...program, body: writeOut(program.body, pieces) });
/** The names of the pieces a tree uses, and (with `pieces`) those used inside them. */
export function used(x, pieces = {}, into = new Set()) {
  if (x[0] === 'c' && !into.has(x[1])) { into.add(x[1]); if (pieces[x[1]]) used(pieces[x[1]].body, pieces, into); }
  kidsOf(x).forEach((k) => used(k, pieces, into));
  return into;
}
/** The library without some learned pieces. A piece made from one of them keeps its name and has it written out inside. */
export function without(lib, names) {
  const gone = Object.fromEntries(lib.learned.filter((p) => names.includes(p.name)).map((p) => [p.name, p]));
  return { ...lib, learned: lib.learned.filter((p) => !gone[p.name]).map((p) => ({ ...p, body: writeOut(p.body, gone) })) };
}
export const countsWithout = (counts, names) => Object.fromEntries(Object.entries(counts).map(([k, c]) => [k, Object.fromEntries(Object.entries(c).filter(([p]) => !names.includes(p)))]).filter(([, c]) => Object.keys(c).length));
