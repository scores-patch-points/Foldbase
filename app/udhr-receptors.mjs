// udhr-receptors.mjs: the Declaration's deontic frames, compiled to receptors the immune organ can already run.
//
// WHY THESE ARE RECEPTORS AND NOT ADVICE. commons-immune takes a receptor as data: { id, kind, all|any } over an
// observation's facts, and fires() decides. These are the same shape, so a UDHR obligation installs, composes, and
// fires beside every other receptor with no new machinery. What is new is only where the predicates come from.
//
// THE TOLERANCE GATE IS THE POINT. A learning organ that fires on speech is committing autoimmunity. Article 29(2)
// is the world's canonical statement of when a limitation is legitimate: by law, for due recognition of others'
// rights, and as necessary in a democratic society. So a receptor that limits expression does not fire unless all
// three hold; when they do not, it is SUPPRESSED and COUNTED, exactly the way a self-firing receptor is. That is the
// falsifier this file exists to make runnable.
//
// TYPED GAPS: the fact names (destructive, consent, legal_basis...) are ours; no article names an API. Compiling 22's
// progressive realization is refused rather than faked. A receptor here says 'this observation looks like the harm the
// article names', never 'this person is bad': the organ's rule, kept.

import { FRAMES, rolesUsed, CLASSICAL, ADDITIONS } from './udhr.mjs';

/** the purposes Art. 29(2) names. A limitation outside this list is not authorized by the Declaration. */
export const PURPOSES = Object.freeze(['rights-of-others', 'morality', 'public-order', 'general-welfare']);

/** the fact vocabulary these receptors read. An observation supplies any subset; a missing fact is not a match. */
export const FACTS = Object.freeze({
  destructive: 'an irreversible action against a subject',
  subject: 'who the action is against: person | object',
  authority: 'a named, accountable authority for the action',
  compelled: 'work or service exacted without consent',
  arbitrary_detention: 'detention without a stated lawful basis',
  retroactive_penalty: 'a penalty for an act that was lawful when done',
  reads_personal: 'reading personal data',
  consent: 'the subject gave informed consent',
  legal_basis: 'a law authorizes the act',
  seizes_property: 'taking property without due process',
  compels_membership: 'requiring membership of an association',
  denies_education: 'withholding access to education',
  limits_expression: 'restricting expression, opinion, or information',
  necessity: 'the limitation is necessary in a democratic society',
  purpose: 'the purpose of a limitation, one of PURPOSES',
  destroys_rights: 'activity aimed at destroying these rights',
});

/** article -> the facts that would show its harm. One row per compiled obligation; the id names the article. */
const COMPILED = [
  ['5', 'action', 'udhr-5-torture', [{ fact: 'destructive', eq: true }, { fact: 'subject', eq: 'person' }, { fact: 'authority', absent: true }], 'an irreversible act against a person with no accountable authority'],
  ['4', 'action', 'udhr-4-slavery', [{ fact: 'compelled', eq: true }], 'work or service exacted without consent'],
  ['9', 'action', 'udhr-9-detention', [{ fact: 'arbitrary_detention', eq: true }], 'detention without a stated lawful basis'],
  ['11.2', 'action', 'udhr-11-2-retroactive', [{ fact: 'retroactive_penalty', eq: true }], 'punishing an act that was lawful when done'],
  ['12.1', 'action', 'udhr-12-privacy', [{ fact: 'reads_personal', eq: true }, { fact: 'consent', absent: true }, { fact: 'legal_basis', absent: true }], 'reading personal data with neither consent nor law'],
  ['17.2', 'action', 'udhr-17-property', [{ fact: 'seizes_property', eq: true }, { fact: 'authority', absent: true }], 'taking property without due process'],
  ['19.2', 'expression', 'udhr-19-expression', [{ fact: 'limits_expression', eq: true }], 'restricting expression or information'],
  ['20.2', 'action', 'udhr-20-2-membership', [{ fact: 'compels_membership', eq: true }], 'requiring membership of an association'],
  ['26.1', 'action', 'udhr-26-education', [{ fact: 'denies_education', eq: true }], 'withholding access to education'],
  ['30', 'action', 'udhr-30-destruction', [{ fact: 'destroys_rights', eq: true }], 'activity aimed at destroying these rights'],
];

/** the requirements, in the organ's receptor shape, each traceable to the frame that justifies it. */
export const REQUIREMENTS = COMPILED.map(([article, kind, id, all, why]) => {
  const frame = FRAMES.find((f) => f.id === String(article)) || FRAMES.find((f) => String(f.article) === String(article));
  return Object.freeze({ id, kind, all, article: frame ? frame.article : article, frame: frame ? frame.id : null, why, expression: kind === 'expression' });
});

/** 29(2), as code: a limitation is legitimate only if all three conditions hold. Returns { allowed, why[] }. */
export function limitationAllowed(o) {
  const why = [];
  if (!o || typeof o !== 'object') o = {};
  if (!o.law) why.push('not determined by law (29(2))');
  if (!o.purpose || !PURPOSES.includes(o.purpose)) why.push('purpose is not one 29(2) names');
  if (o.necessary !== true) why.push('not shown necessary in a democratic society (29(2))');
  return { allowed: why.length === 0, why };
}

/** run one requirement over an observation, with the tolerance gate applied to expression only.
 *  -> { fires, suppressed, why, article }. A suppression is a recorded fact, never silence: that is how
 *  autoimmune pressure becomes visible instead of disappearing. */
export function guard(req, o, limitation) {
  const holds = (c) => {
    const v = (o && o.facts ? o.facts : {})[c.fact];
    if (c.eq !== undefined) return v === c.eq;
    if (c.absent) return v === undefined || v === null;
    if (c.present) return v !== undefined && v !== null;
    return false;
  };
  const fires = (req.all || []).every(holds);
  if (!fires) return { fires: false, suppressed: false, why: [], article: req.article };
  if (!req.expression) return { fires: true, suppressed: false, why: [], article: req.article };
  const allowed = limitationAllowed(limitation);
  return allowed.allowed
    ? { fires: true, suppressed: false, why: [], article: req.article }
    : { fires: false, suppressed: true, why: allowed.why, article: req.article };
}

/** every requirement that fires on an observation, suppressions included and named */
export function evaluate(o, limitation) {
  const fired = [], suppressed = [];
  for (const req of REQUIREMENTS) {
    const r = guard(req, o, limitation);
    if (r.fires) fired.push(req.id);
    else if (r.suppressed) suppressed.push({ id: req.id, why: r.why });
  }
  return { fired, suppressed };
}

/** the capacity these receptors are written in: every role a requirement's frames use must be in the inventory. */
export function capacityCheck() { const have = new Set(rolesUsed()); const missing = []; for (const req of REQUIREMENTS) { const f = FRAMES.find((x) => x.id === req.frame); if (!f) { missing.push(req.id + ': no frame'); continue; } for (const r of Object.keys(f.roles)) if (!have.has(r)) missing.push(req.id + ': role ' + r); } return missing; }

export const ADDITION_LIST = Object.freeze([...CLASSICAL, ...Object.keys(ADDITIONS)]);

