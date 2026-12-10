// latest.mjs: WHAT COUNTS AS LATEST IS SAID BY THE KIND. "We only need the latest definition of a node, but we do need the schema that defines what counts as latest."
// A write history on a referent (everything ever written at one address) is not read the same way for every kind. Pharos names three ways (pharos repo, lib/pharos.mjs "WHAT COUNTS AS LATEST IS DECLARED BY THE KIND"):
//   descent  the head or heads by causal descent: read BACKWARD from the newest and stop on proof, so the cost is the history of the referent and not of the log. Two heads are a contested referent.
//   at       the newest by the entry's own clock, for entries written with no causal frontier (bulk or hot writes); a clock proves nothing about older entries, so every place is searched.
//   all      there is no latest: every live entry stands (an act: each is its own).
// With the rule known, a reader does not have to fold the whole log forward to answer a question about one referent; and a sync can fetch the schema first and the data newest first (docs/SYNC.md, "Schema syncs first").
// This module says which rule a kind has. A kind may DECLARE it (`latest` on its descriptor). One that does not has it DERIVED from the material, never typed in (CLAUDE.md rule 13): a kind whose address is the
// same every time names a referent that can be written again, so it is `descent`; one whose address ends in a fresh nonce makes every entry a referent of its own, so it is `all`. `at` is never derived: it is a
// decision to write without a frontier, and only a declaration can make it. What cannot be derived is a typed gap (`underivable`), not a guess ("a kind that has not said what latest means is not guessed for").
// Typed gap: a derived rule says how the kind is ADDRESSED, not that its readers fold it that way. latest.test.mjs lists where the name of the operation (`=` replaces, `+` adds) and the derived rule disagree, so that a person
// decides those, not this file.
export const LATEST_RULES = Object.freeze(['descent', 'at', 'all']);

// a body that answers 'x' to any field: enough to ask an address function what it would do, without knowing the body it wants
const probe = () => new Proxy({}, { get: (_, k) => (typeof k === 'symbol' ? undefined : 'x') });

/** the rule of one kind descriptor: { rule, how } or a typed gap { gap, why } */
export function latestRuleOf(d) {
  if (!d || typeof d.addr !== 'function') return { gap: 'underivable', why: 'no address function' };
  if (d.latest !== undefined) return LATEST_RULES.includes(d.latest) ? { rule: d.latest, how: 'declared' } : { gap: 'unknown_latest_rule', rule: d.latest };
  try {
    let uniq = 0; const n = () => `n${++uniq}`;
    const a = d.addr(probe(), n), b = d.addr(probe(), n);
    if (typeof a !== 'string' || typeof b !== 'string') return { gap: 'underivable', why: 'its address is not a string' };
    return a === b ? { rule: 'descent', how: 'derived: the same address every time' } : { rule: 'all', how: 'derived: a fresh address for every entry' };
  } catch (e) { return { gap: 'underivable', why: `its address needs a real body (${String(e && e.message).slice(0, 60)})` }; }
}

/** the rule of every kind in a table (kindTable): Map op -> { rule, how } | { gap, why } */
export function latestRules(table) {
  const out = new Map();
  for (const op of Object.keys(table.ops)) out.set(op, latestRuleOf(table.descriptor(op)));
  return out;
}
