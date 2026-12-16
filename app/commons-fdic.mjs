// comradeFDIC: a collective reserve of offloading that can be moved quickly. Like deposit insurance for the commons: members pledge spare capacity in advance,
// and when a host is reclaimed (or fails) with nowhere else to go, the reserve covers it — fast, because it was already committed, not negotiated in the moment.
// NUL baseline: no pledges means no reserve; escape falls back to regular candidates, then honest shortfall. Every pledge and every draw is recorded, so the
// reserve is auditable: who put in what, what was taken for whom, and what is owed back (replenishment is the holder's job to notice; this file only records).
export function makeReserve() {
  const pledged = new Map();   // host -> { member, capacity, used }
  const draws = [];
  return {
    /** a member pledges a host's spare capacity to the commons. Returns what is now pledged there. */
    pledge(host, member, capacity) {
      if (!host || typeof member !== 'string' || !(capacity > 0)) return null;
      const p = pledged.get(host) || { member, capacity: 0, used: 0 };
      p.member = member; p.capacity += capacity;
      pledged.set(host, p);
      return { host, member, capacity: p.capacity, used: p.used };
    },
    /** reserve candidates with free room, fairest first (least-drawn first, so no single host is drained). For passing to escapePlan as fallback. */
    candidates() {
      return [...pledged.entries()].filter(([, p]) => p.capacity - p.used > 0).map(([host, p]) => ({ host, free: p.capacity - p.used }))
        .sort((a, b) => (a.free === b.free ? 0 : a.free < b.free ? -1 : 1));
    },
    /** record a draw: the plan used this reserve host for these bytes. Returns the draw for the audit trail. */
    draw(host, file, bytes) {
      const p = pledged.get(host);
      if (!p || p.capacity - p.used < bytes) return null;
      p.used += bytes;
      const d = { host, file, bytes, at: Date.now() };
      draws.push(d);
      return d;
    },
    /** a member takes a host back out of the reserve. What was already drawn stays on the books. */
    release(host) { return pledged.delete(host); },
    /** who pledged what, what is free, what was drawn and for what. The whole reserve, inspectable. */
    audit() {
      return {
        pledged: [...pledged.entries()].map(([host, p]) => ({ host, member: p.member, capacity: p.capacity, used: p.used, free: p.capacity - p.used })),
        draws: draws.map((d) => ({ ...d })),
      };
    },
    size() { return pledged.size; },
  };
}
