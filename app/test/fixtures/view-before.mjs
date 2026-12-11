// The engine's `viewAll` as it was before it kept anything (app/engine.mjs at 1b0c110, verbatim but for the three names it read from its scope, which are arguments here): an object for every entry of the log, each time it was asked.
// It is the oracle of app/test/viewkept.test.mjs and app/test/view-kept-engine.test.mjs, and it is not used by the app.
export function viewAllBefore(entries, INFRA, KIND_OP, refused, shape) {
  const out = []; let i = 0;
  for (const e of entries) { if (INFRA.has(e.kind) || !KIND_OP[e.kind] || refused.has(e.id)) continue; out.push(shape(e, ++i)); }
  return out;
}
// and the line of `view()` that asked whether any branch had been made: a pass over the whole list
export const hasBranchBefore = (all) => all.some((e) => e.op === 'branch+');
