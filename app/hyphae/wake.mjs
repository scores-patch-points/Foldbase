// wake.mjs: silent wake, governed, with an immune layer that only subtracts. Pure: no push, no WoL, no sockets, no clock.
// The daemon that actually pushes (ntfy/Web Push) or sends a magic packet lives in the app, exactly as Tor lives in the app.
// A wake is a capability that governance budgets and the immune system can only subtract from; nothing in the chain can wake a
// device for a purpose its person did not name, and everything that happens is an object, never a verdict about a person.
//
// GRANT (made on the target, by the person; never leaves it): who may wake it, for what, how often, when to stay quiet.
// REQUEST (sealed to the target): a single use, bound to one grant by id+digest, with its own nonce and expiry.
// RECEIPT (back to the requester, maybe): what happened, jittered/batched/optional per the grant — the presence oracle, mitigated.
export const WAKE_VERSION = 1;

/** a grant id: random, unique. In production the caller mints it (crypto random); tests pass their own. */
export function grantFor({ id, space, requester, classes, purpose, maxPerHour = 6, maxPerDay = 40, quiet = null, jitter = 5000, receipts = 'batched', until, sign }) {
  if (!id || typeof id !== 'string') throw new Error('a grant needs an id');
  if (!space || typeof space !== 'string') throw new Error('a grant names its space');
  if (!requester || typeof requester !== 'string') throw new Error('a grant names who may wake');
  if (!Array.isArray(classes) || !classes.length || !classes.every((c) => typeof c === 'string' && c)) throw new Error('a grant names at least one wake class');
  if (!purpose || typeof purpose !== 'string') throw new Error('a grant names its purpose');
  return { v: WAKE_VERSION, id, space, requester, classes: [...classes], purpose, maxPerHour, maxPerDay, quiet: quiet || null, jitter, receipts, until: until || null, sign: sign || null };
}

/** is `at` inside quiet hours "HH:MM-HH:MM" (UTC)? null quiet means never quiet. */
export function inQuiet(at, quiet) {
  if (!quiet) return false;
  const m = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(quiet);
  if (!m) return false;
  const t = new Date(at).getUTCHours() * 60 + new Date(at).getUTCMinutes();
  const [a, b] = [(+m[1]) * 60 + (+m[2]), (+m[3]) * 60 + (+m[4])];
  return a <= b ? t >= a && t < b : t >= a || t < b;
}

const sameDay = (a, b) => { const x = new Date(a), y = new Date(b); return x.getUTCFullYear() === y.getUTCFullYear() && x.getUTCMonth() === y.getUTCMonth() && x.getUTCDate() === y.getUTCDate(); };
const sameHour = (a, b) => sameDay(a, b) && new Date(a).getUTCHours() === new Date(b).getUTCHours();

/**
 * may this request wake? Checks in order (first failure stops): transport class, capability, governance, immune. Pure: all state passed in, nothing read.
 * @param grant the grant (or null: no grant)
 * @param req the request { id, grantId, space, requester, class, purpose, nonce, expires }
 * @param o { at, spent:Set (nonces already used; the valid nonce is added on allow), usage:{hour,day} (counts this hour/day), policy:{budgets,classes,quietHours,coalesceMs,standingFloor}, immune:{suppress,bool,reason}, standing (peer standing 0..1), verify:(grant)=>bool }
 * @returns { ok } or { no: 'reason' }. Immune suppress returns { no:'suppressed', counted:true } — counted, never silent about suppressing.
 */
export function admits(grant, req, o = {}) {
  const { at = new Date().toISOString(), spent = new Set(), usage = { hour: 0, day: 0 }, policy = {}, immune = null, standing = 1, verify = () => true } = o;
  if (!grant) return { no: 'no-grant' };
  if (grant.space !== req.space) return { no: 'space' };
  if (grant.requester !== req.requester) return { no: 'requester' };
  if (!grant.classes.includes(req.class)) return { no: 'class' };
  if (grant.purpose !== req.purpose) return { no: 'purpose' };
  if (grant.until && at > grant.until) return { no: 'expired' };
  if (req.expires && at > req.expires) return { no: 'expired' };
  if (spent.has(req.nonce)) return { no: 'replayed' };
  if (verify && !verify(grant)) return { no: 'bad-grant' };
  const budgets = policy.budgets || { perPeerHour: grant.maxPerHour ?? 6, perPeerDay: grant.maxPerDay ?? 40 };
  if (usage.hour >= (budgets.perPeerHour ?? 6)) return { no: 'budget' };
  if (usage.day >= (budgets.perPeerDay ?? 40)) return { no: 'budget' };
  const quiet = policy.quietHours !== undefined ? policy.quietHours : grant.quiet;
  if (quiet && inQuiet(at, quiet)) return { no: 'quiet' };
  if (policy.classes && !policy.classes.includes(req.class)) return { no: 'class-policy' };
  if (standing < (policy.standingFloor ?? 0)) return { no: 'standing' };
  if (immune && immune.suppress) return { no: 'suppressed', counted: true };
  spent.add(req.nonce);
  return { ok: true };
}

/** coalesce requests in a window: one wake carries many. Groups by (space, requester, class); returns [{ lead, count, ids }]. */
export function coalesce(requests, ms = 60000) {
  const groups = new Map();
  for (const r of requests || []) {
    const k = `${r.space || ''}|${r.requester || ''}|${r.class || ''}`;
    const g = groups.get(k) || { lead: r, count: 0, ids: [], at: 0 };
    if (!g.at || (r.at || 0) - g.at > ms) { if (g.count) groups.set(k + '#' + g.count, g); groups.set(k, { lead: r, count: 0, ids: [], at: r.at || 0 }); }
    const cur = groups.get(k);
    cur.count++; cur.ids.push(r.id);
    if (r.at && (!cur.at || r.at < cur.at)) { cur.at = r.at; cur.lead = r; }
  }
  return [...groups.values()].filter((g) => g.count > 0);
}

/** a receipt for a request: what happened, when, how. Signed by the target (sig passed in; verified by verifyReceipt). */
export function receiptFor(req, { wokeAt, outcome, why = null, sign = null } = {}) {
  if (!req || !req.id || !req.nonce) throw new Error('a receipt names its request');
  return { v: WAKE_VERSION, kind: 'wake-receipt', requestId: req.id, nonce: req.nonce, wokeAt: wokeAt || new Date().toISOString(), class: req.class || null, outcome, why, sig: sign };
}

/** a receipt counts if it names its request, carries the request's nonce, and its signature checks. Pure: verify is injected. */
export function verifyReceipt(r, req, verify) {
  if (!r || r.kind !== 'wake-receipt' || !req || r.requestId !== req.id || r.nonce !== req.nonce) return false;
  if (typeof verify !== 'function') return false;
  try { return !!verify(r, req); } catch { return false; }
}
