// rules-space.mjs: a pocket's rules list on a real space. The reading and the table are hyphae/rules.mjs (pure); this is the part that touches a space: what this device reads as the rules, the founder's way to change one,
// the person's defaults in their account's own log and the copy of them a new pocket gets, and the devices waiting for the founder.
//
// WHERE THINGS LIVE
//   a pocket's rules   `rule-set` entries in the pocket's own log, written by the device that made it. Everyone in the pocket reads them; a device let in by a link may write one and it counts for nothing (rules.mjs `readRules`).
//   the person's defaults   the same kind of entry, marked as a default, in the account's own log (app/keys/ins-pattern/account-store.mjs: a space only the person's own devices are in), never in a pocket. Written from a device of the person: the device that made the
//                     account space, or one the person marked as theirs. Copied into each new pocket the person makes (`copyDefaults`) and not read again: the pocket's own entry wins from then on.
// WHAT THE ENGINE DOES WITH THEM (engine.mjs, three small hunks, none of which names the kind): the link it makes carries what `linkRights` says; `sponsorLink` refuses when `memberLinks` says no; a device that arrived on a link that
// carries read only is a mirror until the founder's own grant says it may write (`letIn`), and then it writes; and when a rule changes what a link gives, `renewLinks` ends the standing links (everyone already in stays) so that the
// next link is made as the rules now say. WHAT IS NOT HELD: a device that arrives by a link can look at what is in the space until the founder takes it out; the words say so (rules-ui.mjs).
import * as R from './hyphae/rules.mjs';

export class RulesError extends Error { constructor(code, message) { super(message); this.name = 'RulesError'; this.code = code; } }

const isFounder = (space) => !!space.networkSummary().founder;
const founderOnly = (space, what) => { if (!isFounder(space)) throw new RulesError('NOT_FOUNDER', `only the device that made this space can ${what}`); };
const OP = 'rule=';

/** which entries of this log the log vouches for, or this device wrote itself and has not signed yet (a rule must read back at once on the device that wrote it) */
function countedBy(space) {
  const ok = new Map(space.viewAll().filter((e) => e.op === OP || e.op === 'retract').map((e) => [e.id, e.ok === true])), mine = `${space.network().self}.`;
  return (e) => ok.get(e.id) === true || (String(e.by).startsWith(mine) && space.authors(e).includes(space.devicePub));
}

/** the rules as set in this pocket, as this device reads them: { [rule]: { value, id, by, at, contested } } */
export const rulesOf = (space, opts = {}) => R.readRules(space.raw(), { counted: countedBy(space), ...opts });
/** what holds in this pocket now, with the fallback for a rule nobody has set */
export const effectiveOf = (space) => R.effectiveRules(rulesOf(space));
/** may the founder make a link for a member (engine `sponsorLink`)? What the rules say now: the engine refuses with MEMBER_LINKS_OFF when they say no. */
export const memberLinksOn = (space) => R.memberLinks(effectiveOf(space));

/**
 * The founder says a rule. If that changes what a link gives, the standing links end and everyone already in stays (engine renewLinks), so that nothing the old rule allowed is left open: a link a member kept
 * would otherwise go on adding people for ever. Returns { rule, value, renewed }.
 */
export async function setRule(space, rule, value) {
  founderOnly(space, 'change the rules');
  const body = R.ruleBody(rule, value), before = effectiveOf(space);
  space.append(OP, body);
  const after = effectiveOf(space), renewed = !R.sameLinks(before, after);
  if (renewed) await space.renewLinks();
  return { ...body, renewed };
}

/** the devices waiting for the founder's yes: they may look and not change. [{ pub, id, name, device }]. Founder's device only (a guest sees none). */
export function pendingOf(space) { return R.waitingDevices(space.devices(), effectiveOf(space)); }

/** the founder lets a waiting device change things too. Returns { pub, rights }. */
export async function letIn(space, pub) {
  founderOnly(space, 'let a device in');
  return space.letIn(pub, R.LET_IN);
}

// ---- the person's defaults, in their account's own log ------------------------------------------------------------------------------------------------------------------------------------------------------
/** whose word counts in the account's log: the device that made it, and a device the person has marked as theirs (engine members(): `mine`), known by its signature on the entry */
function mineBy(space) { const keys = new Set(space.members().filter((m) => m.mine).map((m) => m.pub)); return (by, e) => R.byFounder(by) || space.authors(e).some((k) => keys.has(k)); }
/** the defaults the person has set: { [rule]: { value, ... } } (a rule they have not set is absent, and a new pocket starts at its `start`; a person with no account has set none) */
export const defaultsOf = (accountSpace) => !accountSpace ? {} : R.readRules(accountSpace.raw(), { counted: countedBy(accountSpace), trustedBy: mineBy(accountSpace), defaults: true });
/** the person changes a default: what NEW pockets will start with. A pocket that already has its own rule is not changed. */
export function setDefault(accountSpace, rule, value) { const body = R.ruleBody(rule, value, { asDefault: true }); accountSpace.append(OP, body); return body; }
/**
 * Give a new pocket the person's defaults, once: each rule the pocket has no entry for is written into it, from the account's default or from where a new pocket starts. The founder's device only, and a rule the pocket
 * already has is never touched, so calling it twice, or after the founder chose, changes nothing. Returns what was written: [{ rule, value }].
 */
export async function copyDefaults(accountSpace, pocket) {
  founderOnly(pocket, 'give a space its starting rules');
  const plan = R.copyPlan(defaultsOf(accountSpace), rulesOf(pocket));
  for (const { rule, value } of plan) await setRule(pocket, rule, value);
  return plan;
}

// ---- what the screen reads (rules-ui.mjs) ------------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** { founder, rules: [{ rule, value, set, contested }], arrival, waiting: [device] } for rulesHtml. A guest sees the list and cannot change it. */
export function viewOf(space) {
  const rules = rulesOf(space), eff = R.effectiveRules(rules), founder = isFounder(space);
  return { founder, arrival: R.arrivalOf(eff), rules: R.RULE_NAMES.map((rule) => ({ rule, value: eff[rule], set: eff.set[rule], contested: !!(rules[rule] && rules[rule].contested) })), waiting: founder ? pendingOf(space).map((d) => ({ pub: d.pub, id: d.id, name: d.name || d.device || '' })) : [] };
}
