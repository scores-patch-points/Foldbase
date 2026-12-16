// rules.mjs: a pocket's RULES LIST. What the person who made a pocket has decided about it, one entry per rule, the newest of each standing. Pure: it reads entries and says what they mean, and writes nothing.
//
// THE SHAPE. In this code one space is one pocket (one log, one key, one device that made it), so a pocket's list is entries of the kind `rule-set` in that pocket's own log, written by the device that made it.
// A device that was let in by a link ("a guest": its writer starts `guest.`) may write one too, because the log cannot stop it, and it counts for NOTHING: every reader goes through `readRules`, which skips it.
// The person's own DEFAULTS are the same kind of entry, marked `default`, in the account's own log (app/keys/ins-pattern/account-store.mjs), never in a pocket (the mark is in the address too, so a default and the log's own rule are two referents); a new pocket is given a copy of them once (`copyPlan`), and from then on the pocket's own entry wins.
//
// SCHEMA FIRST (the owner's rule: "declare what counts as latest per kind, then fold backward on a referent"). The kind declares `latest: 'descent'` (hyphae/kinds.mjs), and `readRules` honours it: the referent is one rule's name
// (the entry's address is `rule:<name>`), its heads are found by causal descent (an entry that another rule entry of the same name saw is no longer a head), and a tie between two heads is broken by the entry's own
// clock and then its id, and said (`contested`). A rule nobody has set takes `fallback`, and the fallback is what the engine really does when the list says nothing: it is NOT the value a new pocket starts with.
//
// WHAT IS REAL. A rule is only worth showing if the engine does what it says. The two rules here decide what a LINK gives (`linkRights`, read by the engine when the founder makes a link) and whether the founder may hand
// a member a link of its own (`memberLinks`). A link carries the key that signs a new device's grant, so a link that gave read and write could be forwarded and add anyone, whatever a rule said. So when the founder
// says the people who arrive should wait, the link carries read only, the key in it cannot sign a write, and only the founder's own countersign (engine `letIn`) makes a device that writes. app/test/rules.test.mjs
// runs that against a real relay and a modified client, and checks `arrivalOf` against what the engine does for every combination.
// What is NOT held, and the screen says so: a device that arrives by a link can still LOOK at what is in the space (the link carries the space's key) until the founder takes it out.
import { PharosError } from '../vendor/pharos/core.mjs';

export const RULE_KIND = 'rule-set';

/**
 * The rules, and for each its values, what a NEW pocket starts with (`start`: what the account's defaults begin at) and what holds when the list says nothing (`fallback`: the way spaces worked before there were rules).
 *   add        who may add other people to this pocket: `founder` only me / `approve` members may pass a link on, each new device waits for me / `members` members may add, and a new device is in at once
 *   newDevice  what a device that is let in may do: `read` look only / `write` look and change
 */
export const RULES = Object.freeze({
  add: Object.freeze({ values: Object.freeze(['founder', 'approve', 'members']), start: 'founder', fallback: 'members' }),
  newDevice: Object.freeze({ values: Object.freeze(['read', 'write']), start: 'write', fallback: 'write' }),
});
export const RULE_NAMES = Object.freeze(Object.keys(RULES));

/** the body of a `rule-set` entry, or a typed error: nothing outside the table is ever written. `asDefault`: the person's DEFAULT for pockets they will make, which is a different referent (its address says so) from the rule of the log it is written in */
export function ruleBody(rule, value, { asDefault = false } = {}) {
  const def = Object.hasOwn(RULES, rule) ? RULES[rule] : null;
  if (!def) throw new PharosError('NO_SUCH_RULE', `there is no rule called "${String(rule).slice(0, 40)}"`);
  if (!def.values.includes(value)) throw new PharosError('BAD_RULE_VALUE', `"${String(value).slice(0, 40)}" is not one of ${def.values.join(', ')} for the rule "${rule}"`);
  return asDefault ? { rule, value, default: true } : { rule, value };
}

const isRuleEntry = (e, defaults) => !!e && e.kind === RULE_KIND && !!e.body && (e.body.default === true) === defaults && Object.hasOwn(RULES, e.body.rule) && RULES[e.body.rule].values.includes(e.body.value);
const stamp = (e) => (typeof e.at === 'number' ? e.at : Date.parse(e.at) || 0);
const newer = (a, b) => (stamp(a) !== stamp(b) ? stamp(a) - stamp(b) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
/** the writer of a pocket's founder: anything that is not a device let in by a link */
export const byFounder = (by) => !String(by).startsWith('guest.');

/**
 * The rules as set, from the entries of a log (raw entries: `{ id, kind, by, at, seen, of, body }`).
 * @param counted    (entry) => boolean: does the log vouch for this entry (a valid signature of a device that may speak as its writer), or is it this device's own? Default: yes
 * @param defaults   false (the default): the rules of THIS log. true: the person's defaults for pockets to come, which an account's log holds beside its own rules and which never change them
 * @param trustedBy  (writer, entry) => boolean: whose word is a rule. A caller that trusts particular devices asks who signed the entry: the writer is only a name. A pocket: the device that made it (not a guest). The account's defaults: also the devices the person has marked as theirs. Default: not a guest
 * @returns { [rule]: { value, id, by, at, contested } } for each rule that has been set; a rule nobody has set is absent
 */
export function readRules(entries, { counted = () => true, trustedBy = byFounder, defaults = false } = {}) {
  const all = new Map(), out = {};
  for (const e of entries) if (e && typeof e.id === 'string') all.set(e.id, e);
  const word = (e) => trustedBy(e.by, e) && counted(e);   // one test for every entry, retractions too: a guest's word is skipped by the default `trustedBy`
  const gone = new Set();
  for (const e of all.values()) if (e.kind === 'retract' && word(e)) for (const id of e.of || []) gone.add(id);
  const live = [...all.values()].filter((e) => isRuleEntry(e, defaults) && !gone.has(e.id) && word(e));
  const byRule = new Map();
  for (const e of live) (byRule.get(e.body.rule) || byRule.set(e.body.rule, []).get(e.body.rule)).push(e);
  for (const [rule, list] of byRule) {
    let heads = list;
    if (list.length > 1) {   // a head is an entry that no other of the same rule saw, however many entries lie between (the whole log's graph is walked, not only these entries)
      const ids = new Set(list.map((e) => e.id)), seenBy = new Set();
      for (const e of list) {
        const todo = [...(e.seen || []), ...(e.of || [])], visited = new Set();
        while (todo.length) { const id = todo.pop(); if (visited.has(id)) continue; visited.add(id); if (ids.has(id) && id !== e.id) seenBy.add(id); const p = all.get(id); if (p) todo.push(...(p.seen || []), ...(p.of || [])); }
      }
      heads = list.filter((e) => !seenBy.has(e.id));
      if (!heads.length) heads = list;   // a loop of entries that each saw the other cannot happen in a log that only grows; if it did, no answer is guessed beyond the newest
    }
    const best = [...heads].sort(newer).at(-1);
    out[rule] = { value: best.body.value, id: best.id, by: best.by, at: best.at, contested: heads.length > 1 };
  }
  return out;
}

/** what holds now: every rule's value, with the fallback for a rule nobody has set, and which of them were set. Frozen. */
export function effectiveRules(rules = {}) {
  const out = {}, set = {};
  for (const [name, def] of Object.entries(RULES)) { out[name] = rules[name] ? rules[name].value : def.fallback; set[name] = !!rules[name]; }
  return Object.freeze({ ...out, set: Object.freeze(set) });
}

/** the rules a new pocket is given from the person's defaults (`defaults`: `readRules` of the account's log) and what the pocket already says (`pocket`: `readRules` of the pocket). The pocket's own entry always stands: a rule it has is never in the plan. */
export function copyPlan(defaults = {}, pocket = {}) {
  const plan = [];
  for (const [name, def] of Object.entries(RULES)) if (!pocket[name]) plan.push({ rule: name, value: defaults[name] ? defaults[name].value : def.start });
  return plan;
}

// ---- what the rules do ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** what the link the founder makes lets a device that opens it do: read and write only when members may add AND a new device may write. Every other combination makes a link that carries read only. */
export const linkRights = (eff) => (eff.add === 'members' && eff.newDevice === 'write' ? ['read', 'write'] : ['read']);
/** may the founder hand a member a link of its own (engine sponsorLink)? Not when only the founder adds people. */
export const memberLinks = (eff) => eff.add !== 'founder';
/** what a person who opens a link finds: `writes` (changes things at once), `waits` (looks, and changes things only once the founder lets that device in), `reads` (looks, and that is all it will ever do unless the founder says otherwise) */
export const arrivalOf = (eff) => (linkRights(eff).includes('write') ? 'writes' : eff.newDevice === 'write' ? 'waits' : 'reads');
/** the devices waiting for the founder (engine `devices()`): the ones that may look and not change, other than the AI assistants' and the servers the founder marked always on. Only where the founder has set a rule; before that every read-only device is a mirror by the old way of things. */
export const waitingDevices = (devices, eff) => (eff.newDevice === 'write' && (eff.set.add || eff.set.newDevice) ? (devices || []).filter((d) => d && d.mirror && !d.assistant && !d.alwaysOn && !d.self) : []);
/** what the founder may give a waiting device: read and write, never the right to grant (a device the founder let in cannot let in another) */
export const LET_IN = Object.freeze(['read', 'write']);
export const sameLinks = (a, b) => JSON.stringify(linkRights(a)) === JSON.stringify(linkRights(b)) && memberLinks(a) === memberLinks(b);
