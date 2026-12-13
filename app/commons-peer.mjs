// commons-peer.mjs: stigmergic node quarantine by disuse, from ants.
//
// No one decides about another node. Each device keeps PRIVATE per-peer reluctance: 0 is eager, higher is back off.
// A peer's failures in MY observations raise it; successes lower it. Nothing is woven, nothing is shared, no verdict is
// named. A node every peer backs off from is isolated emergently — and resumes the moment its traces do. Trail evaporation,
// not exile. (The immune work refuses to judge a device; this honours that by never judging one either, only ranking whom
// *I* dial first from what *I* saw.)
//
// An ant trail is pheromone that evaporates unless reinforced. A peer I have not heard well of lately is a trail gone cold:
// I try others first, and it, and I forget the coldness when it answers. Forgetting is the point — a grudge would be a verdict.
export const CAP = 8;

/** uncounted reasons that are evidence against the writer (forgery, unauthorized speaking), not mere lag (unsigned, expired, not yet valid). Falsifiable: only these raise reluctance. */
export const BAD_REASONS = new Set(['bad signature', 'signer not authorized']);

/**
 * fold verifyAccess output into reluctance, by writer. Counted entries reinforce (trail kept up); BAD-reason uncounted entries raise reluctance (trail goes cold);
 * neutral uncounted entries (unsigned, expired, not yet valid, scope) are ignored — a new or lagging device is not punished for being new. Nothing is woven or shared.
 */
export function observeVerified(reluctance, { entries = [], counted = new Set(), uncounted = [] } = {}) {
  const byId = new Map(entries.map((e) => [e && e.id, e]));
  for (const e of entries) {
    if (!e || typeof e.by !== 'string') continue;
    if (counted.has(e.id)) { reluctance.observe(e.by, true); continue; }
    const u = uncounted.find((x) => x && x.id === e.id);
    if (u && BAD_REASONS.has(u.why)) reluctance.observe(e.by, false);
  }
  return reluctance;
}

/** per-peer reluctance, private to this device and held in memory only. */
export function makePeerReluctance({ cap = CAP } = {}) {
  const reluctance = new Map();   // peer pub -> 0..cap
  const get = (peer) => reluctance.get(peer) || 0;
  return {
    /** one observation of one peer, from this device only: true if the sync verified and answered, false if it failed, refused, or its entries did not count here. */
    observe(peer, ok) {
      if (!peer || typeof peer !== 'string') return get(peer);
      const r = get(peer);
      const next = ok ? Math.max(0, r - 1) : Math.min(cap, r + 1);
      if (next === 0) reluctance.delete(peer); else reluctance.set(peer, next);
      return next;
    },
    /** how reluctant this device is to dial a peer: 0 is eager. Unknown peers are eager (a stranger is not a suspect). */
    level(peer) { return get(peer); },
    /** order peers eager-first for dialling: lowest reluctance first, ties keep their order. Never drops anyone: even the most reluctant is still dialled last, not refused. */
    prefer(peers) {
      const list = [...(peers || [])];
      const rank = new Map(list.map((p, i) => [p, i]));
      return list.sort((a, b) => (get(a) - get(b)) || (rank.get(a) - rank.get(b)));
    },
    /** forget one peer (it left, or this device chooses to). Forgetting is safe: an unknown peer is eager. */
    forget(peer) { reluctance.delete(peer); },
    /** forget all. A restart does this: a device that has just opened tries every peer once. */
    forgetAll() { reluctance.clear(); },
    size() { return reluctance.size; },
  };
}
