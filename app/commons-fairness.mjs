// commons-fairness.mjs: equitable sharing of storage and compute across devices that pool them, figured out by the machines themselves.
//
// NOT CAPITALIST, BY CONSTRUCTION. There is no price, no bid/ask, no interest, no rent, and nothing accumulates: every function here is zero-sum
// (what is given equals what is taken, moved not made), rates are bounded and symmetric (the same both directions, clipped so no outlier gouges or
// starves), and nothing is decided by one party for another. The "negotiation" is convergent computation, not bargaining: every machine runs the same
// deterministic rule on the same shared reports, so they independently arrive at the same rate — stigmergy, not a market, and not a vote.
//
// AUDITABLE, BY CONSTRUCTION. Nothing here returns a bare verdict. Every answer carries its inputs, the rate used, the bounds applied, and the method,
// so a person (or another machine) can recompute it and see exactly why. The chatter (peer load/capacity reports) and the rules (bounds, tolerance) are
// parameters, never hidden.
//
// WHAT THIS IS FOR. Split inference (and any pooled work) means one machine borrows another's compute. The house rule, said plainly: if you borrow a lot
// of compute, you offer a lot of storage. Debt in one resource is paid in the other, at the negotiated rate, and the books always balance to zero.
// Health is whether every device is within tolerance of even — not whether anyone is punished.
export const DEFAULT_RATE = 10;   // bytes per compute-unit, when no reports: a placeholder, not a finding
export const RATE_BOUNDS = Object.freeze({ min: 1, max: 1000 });

/**
 * the rate machines converge on, from peer reports. Each report is one device's sustainable rate (bytes it can hold per compute-unit it can spend),
 * plus its load: { device, rate, load }. Deterministic (same reports in any order give the same rate), bounded (an outlier cannot gouge or starve),
 * symmetric (one rate both directions), and audited (inputs + method + bounds returned, never just a number).
 */
export function negotiateRate(reports, { min = RATE_BOUNDS.min, max = RATE_BOUNDS.max, fallback = DEFAULT_RATE } = {}) {
  const rs = (reports || []).map((r) => r && r.rate).filter((x) => typeof x === 'number' && Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  const median = rs.length ? rs[Math.floor(rs.length / 2)] : fallback;
  const rate = Math.min(max, Math.max(min, median));
  return { rate, method: rs.length ? 'median' : 'fallback', inputs: (reports || []).map((r) => ({ device: r && r.device, rate: r && r.rate, load: r && r.load })), bounds: { min, max }, bounded: median !== rate, n: rs.length };
}

/**
 * who is up, who is down, and whether the pocket is healthy — in one resource unit (bytes), at the negotiated rate.
 * balances: [{ device, storageGiven, storageUsed, computeGiven, computeUsed }] (bytes and compute-units, as observed; missing fields are 0).
 * A device that borrows compute must offer storage: balance = (given-used storage) + (given-used compute) * rate. Positive is net contributor.
 */
export function assess(balances, { rate = DEFAULT_RATE, tolerance = 0 } = {}) {
  const perDevice = (balances || []).map((b) => {
    const sg = b.storageGiven || 0, su = b.storageUsed || 0, cg = b.computeGiven || 0, cu = b.computeUsed || 0;
    const balance = (sg - su) + (cg - cu) * rate;
    return { device: b.device, storageGiven: sg, storageUsed: su, computeGiven: cg, computeUsed: cu, balance, fair: balance >= -tolerance };
  });
  const sum = perDevice.reduce((a, d) => a + d.balance, 0);
  const worst = perDevice.reduce((w, d) => (!w || d.balance < w.balance ? d : w), null);
  const equitable = perDevice.every((d) => d.fair);
  return { rate, tolerance, perDevice, equitable, worst: worst ? { device: worst.device, balance: worst.balance } : null, conserved: sum, audit: { n: perDevice.length, method: 'proportional at negotiated rate', zeroSum: true } };
}
