// copy-target.mjs: how many owners a file should be at, worked out from how this device's own places have failed.
//
// THE QUESTION. Two copies survive the loss of one owner. They do not survive two owners going at once. So the target is one more than the largest number of owners (repack.mjs operatorOf) that this device has
// seen fail TOGETHER, more often than their failing separately would produce; and two when none have. Failing together is measured against a null (commons-dmd.mjs beatsColumnNull): the same record with each
// owner's failures shuffled on their own, so each keeps how often it fails and loses only when. As many draws as make a difference; a conclusion must be strictly more than the most any of them gives.
//
// THE MATERIAL. One row each time the answer to "which of my owners is not answering" CHANGES, taken at the end of a pass that got an answer from somewhere (so the device itself was online). An owner is not
// answering when every place of theirs failed at its last use. One long outage is one row, however many passes it lasted: one bad afternoon is one observation.
//
// THE FALLBACK, DECLARED. 2 (repack.mjs REPACK_DEFAULTS.copies, typed), for as long as the record could not have shown a joint failure even if the owners had failed as together as their own counts allow. That is
// asked of the same null, so no count of rows is typed. `from` says which it is: 'measured' or 'fallback'.
//
// TYPED GAPS (ours, not measured): ROWS bounds memory. "One more than the largest group" assumes the groups seen are the groups there are.
import { beatsColumnNull } from './commons-dmd.mjs';
import { operatorOf, REPACK_DEFAULTS } from './repack.mjs';

export const ROWS = 512;
const FLOOR = 2;   // not a measurement: the smallest number of owners at which losing one owner loses nothing

/** which owners these places make, and which of them is not answering now: { owners, down }. A place not yet asked says nothing. */
export function stateOf(places) {
  const up = new Map();
  for (const p of places || []) { if (!p || (p.ok !== true && p.ok !== false)) continue; const o = operatorOf(p.uri); if (o) up.set(o, up.get(o) || p.ok); }
  const owners = [...up.keys()].sort();
  return { owners, down: owners.filter((o) => !up.get(o)) };
}

/** add `state` to `rows` if it differs from the last one; returns whether it was added */
export function record(rows, state) {
  if (!state.owners.length) return false;
  const last = rows[rows.length - 1], row = state.down;
  if (last ? last.length === row.length && last.every((x, i) => x === row[i]) : !row.length) return false;   // a record starts at the first failure
  rows.push([...row]); if (rows.length > ROWS) rows.shift();
  return true;
}

const atOnce = (k) => (m) => m.reduce((n, r) => n + (r.reduce((s, x) => s + x, 0) >= k ? 1 : 0), 0);

/** the target these rows support: { copies, from: 'measured' | 'fallback', together, rows }. `together` is the largest number of owners seen failing together beyond chance (1: none). Pure; the same rows give the same answer. */
export function copyTarget(rows) {
  const owners = [...new Set((rows || []).flat())].sort(), n = (rows || []).length;
  const fallback = { copies: REPACK_DEFAULTS.copies, from: 'fallback', together: 1, rows: n };
  if (owners.length < 2) return fallback;
  const matrix = rows.map((down) => owners.map((o) => (down.includes(o) ? 1 : 0)));
  // could this record show it at all? the two that failed most, moved so that they fail as together as their own counts allow
  const counts = owners.map((_, c) => matrix.reduce((s, r) => s + r[c], 0)), [a, b] = [...counts].sort((x, y) => y - x);
  const best = Array.from({ length: n }, (_, i) => [i < a ? 1 : 0, i < b ? 1 : 0]);
  if (!beatsColumnNull(best, atOnce(2)).beats) return fallback;
  let together = 1;
  for (let k = 2; k <= owners.length; k++) if (beatsColumnNull(matrix, atOnce(k)).beats) together = k;
  return { copies: Math.max(FLOOR, together + 1), from: 'measured', together, rows: n };
}

/** the target in words, for the summary a person or a test reads */
export function describeTarget(t) {
  if (t.from !== 'measured') return `a typed gap: the repack's target of ${t.copies}, not measured yet; this device has not seen enough of its places fail to work one out (${t.rows} ${t.rows === 1 ? 'change' : 'changes'} seen)`;
  return t.together > 1 ? `measured on this device: ${t.together} owners have failed together more often than chance, over ${t.rows} changes` : `measured on this device: no two owners have failed together more often than chance, over ${t.rows} changes`;
}
