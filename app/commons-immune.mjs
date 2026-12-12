// commons-immune.mjs: two clocks of response. A STARTLE that acts at once on one observation, on the object only, and stops by itself; and an IMMUNE
// response that is slow, specific, needs several independent witnesses, and remembers. Neither ever decides about a person or a device.
//
// WHY TWO CLOCKS. A startle response is innate, stereotyped and wrong much of the time: it fires at any sudden stimulus, not at a threat. Its job is not
// accuracy, it is to buy time for the slower system (this is the whole reason it exists). So the fast layer may only do cheap, reversible, object-scoped
// things: stop serving, back off, mark suspect, tell the neighbours. The slow layer may confirm a pathogen, and it may do so only on a quorum of
// INDEPENDENT witnesses. If the slow layer ran at the fast speed, one bad signal would quarantine the commons (a cytokine storm). If the fast layer waited
// for the slow one, there would be no response at all, because the slow layer needs the time the fast one was supposed to buy.
//
// WHAT MAKES IT BIOLOGICAL RATHER THAN THEATRICAL IS INHIBITION. Habituation: a benign repeating stimulus stops firing. Sensitization: a confirmed harm
// lowers the threshold for the same receptor. Prepulse inhibition: a weak prior signal dampens the next one. Tolerance: a receptor that fires on this
// device's own material is suppressed, and counted, because autoimmunity is the first failure of every immune system. A startle without habituation is a
// seizure.
//
// THE REPERTOIRE IS DATA, AND RESPONSES ARE COMPOSED. A receptor is a small declarative predicate over an observation, so anyone can write one, diff one,
// and run one with no deployment (this is the EO unlock: typed events are an enumerable alphabet, EOQL-shaped predicates are the receptors). Two receptors
// can be composed into a third that nobody wrote by hand; that is how a response appears that was never planned, without the system becoming unpredictable.
// What is planned is the ALPHABET and the GATE. The rest is free to surprise.
//
// NON-DECISIVE, DELIBERATELY. The house law for every adaptive organ is that the final state is identical with it on and off (PHAROS_NO_SIG). This module
// therefore returns recommendations only, and every recommendation names an OBJECT (a shelf, a segment, a name). There is no verdict about a writer, a
// device or a person, and no action that destroys anything: the strongest thing it can say is "quarantine this object until it is looked at". Nothing in
// the engine calls it to decide anything yet; wiring it is a later, gated step.
//
// TYPED GAPS (ours, not measured): the tick counts below, the habituation threshold and the quorum numbers are hand-set. They are placeholders for a curve to
// be measured from the material, not derived numbers, and they are named here so they are not mistaken for findings.

export const STARTLE = Object.freeze({ ticks: 3, escalate: 12, habituateAt: 3, cap: 8, prepulse: 4 });
export const QUORUM = Object.freeze({ witnesses: 3, effective: 2 });
/** how specific a receptor is. A composed receptor is more specific than any of its parts, so it wins when both fire: the invented response is allowed to
 *  override the generic one, which is the whole point of composing. */
const specificity = (r) => (r.composed ? 1000 + r.composed.reduce((a, x) => a + specificity(x), 0) : ((r.all || []).length + (r.any || []).length));

const OPS = {
  eq: (v, x) => v === x,
  ne: (v, x) => v !== x,
  gte: (v, x) => typeof v === 'number' && typeof x === 'number' && v >= x,
  lte: (v, x) => typeof v === 'number' && typeof x === 'number' && v <= x,
  in: (v, x) => Array.isArray(x) && x.includes(v),
  has: (v, x) => Array.isArray(v) && v.includes(x),
  present: (v) => v !== undefined && v !== null,
  absent: (v) => v === undefined || v === null,
};
const holds = (o, c) => {
  if (!c || typeof c !== 'object') return false;
  const v = (o.facts || {})[c.fact];
  if (c.eq !== undefined) return OPS.eq(v, c.eq);
  if (c.ne !== undefined) return OPS.ne(v, c.ne);
  if (c.gte !== undefined) return OPS.gte(v, c.gte);
  if (c.lte !== undefined) return OPS.lte(v, c.lte);
  if (c.in !== undefined) return OPS.in(v, c.in);
  if (c.cidr !== undefined) return typeof v === 'string' && Array.isArray(c.cidr) && c.cidr.some((r) => inCidr(v, r));
  if (c.has !== undefined) return OPS.has(v, c.has);
  if (c.present) return OPS.present(v);
  if (c.absent) return OPS.absent(v);
  return false;
};

/** does a receptor fire on one observation? A receptor is data: { id, kind?, all?: [..], any?: [..], composed?: [receptors] } */
export function fires(receptor, o) {
  if (!receptor || !o) return false;
  if (receptor.composed) return receptor.composed.every((r) => fires(r, o));
  if (receptor.kind && receptor.kind !== o.kind) return false;
  if (receptor.any) return receptor.any.some((c) => holds(o, c));
  if (receptor.all) return receptor.all.every((c) => holds(o, c));
  return true;
}
/** two or more receptors become a third that no one wrote by hand: it fires only when every part does */
export const compose = (id, ...parts) => ({ id, composed: parts });
/** the fingerprint a memory keeps for a receptor: the shape, not the content */
export const signature = (r) => r.id + '|' + (r.kind || 'any');

/** strict IPv4 membership in a CIDR range (a.b.c.d/e). IPv6, names and garbage are never members: a reputation
 *  receptor must fail closed, never match something it cannot parse. */
export function inCidr(ip, cidr) {
  const m = /^((?:\d{1,3}\.){3}\d{1,3})\/(\d{1,2})$/.exec(String(cidr));
  const oct = String(ip).split('.');
  if (!m || oct.length !== 4) return false;
  const a = oct.map((x) => parseInt(x, 10));
  const b = m[1].split('.').map((x) => parseInt(x, 10));
  const bits = parseInt(m[2], 10);
  if (a.some((x) => !Number.isInteger(x) || x < 0 || x > 255) || b.some((x) => !Number.isInteger(x) || x < 0 || x > 255) || bits < 0 || bits > 32) return false;
  let ai = 0, bi = 0;
  for (let i = 0; i < 4; i++) { ai = ai * 256 + a[i]; bi = bi * 256 + b[i]; }
  const mask = bits === 0 ? 0 : (0xFFFFFFFF - (2 ** (32 - bits) - 1));
  return (ai & mask) === (bi & mask);
}

/** independence is the whole game, so this is the number that matters. Reports from one address are one voice, however many witnesses say them. */
export function effectiveN(reports) {
  const by = new Map();
  for (const r of reports || []) { const k = r.address || r.witness || 'unknown'; by.set(k, (by.get(k) || 0) + 1); }
  const w = [...by.values()], sum = w.reduce((a, b) => a + b, 0), sq = w.reduce((a, b) => a + b * b, 0);
  return { witnesses: (reports || []).length, addresses: by.size, effective: sq ? (sum * sum) / sq : 0 };
}

/** a startle, an immune response, memory and habituation, all local to one device and held in memory only */
export function makeImmune({ receptors = [], self = new Set(), habituate = true } = {}) {
  const level = new Map();   // receptor|subject -> -cap (sensitized) .. +cap (habituated)
  const vigilance = new Map();   // receptor -> -cap (sensitized for the whole class) .. 0. A confirmed harm primes the receptor, not just the instance.
  const memory = new Set();  // signatures confirmed by an immune response
  const recent = new Map();  // subject -> { receptor, at }, for prepulse inhibition
  const k = (r, s) => r + '|' + s;
  const bump = (key, n) => { const v = Math.max(-STARTLE.cap, Math.min(STARTLE.cap, (level.get(key) || 0) + n)); level.set(key, v); return v; };

  return {
    receptors,
    /** the fast clock: one observation in, one cheap reversible recommendation out. Never decisive, never about a device. */
    startle(o, at = 0) {
      if (!o) return { fire: false, reason: 'none' };
      const subject = o.subject;
      if (self.has(subject) || (o.address && self.has(o.address))) return { fire: false, reason: 'self', subject };
      const hit = (receptors || []).filter((x) => fires(x, o)).sort((x, y) => specificity(y) - specificity(x))[0];
      if (!hit) return { fire: false, reason: 'none', subject };
      const r = hit, key = k(r.id, subject), lvl = (level.get(key) || 0) + (vigilance.get(r.id) || 0);
      const before = recent.get(subject);
      const damp = !!(before && before.receptor !== r.id && at - before.at <= STARTLE.prepulse);
      if (habituate && lvl + (damp ? 1 : 0) >= STARTLE.habituateAt) return { fire: false, reason: 'habituated', receptor: r.id, subject, level: lvl };
      const sig = signature(r), known = memory.has(sig);
      recent.set(subject, { receptor: r.id, at });
      return {
        fire: true, receptor: r.id, subject, sig,
        action: known ? 'quarantine' : 'suspect',
        until: at + (known ? STARTLE.escalate : STARTLE.ticks),
        reason: lvl < 0 ? 'sensitized' : (damp ? 'prepulse' : 'fire'),
      };
    },
    /** the slow clock: many reports, several independent voices, a confirmation that is written to memory. */
    immune(reports, quorum = QUORUM) {
      const groups = new Map();
      for (const r of reports || []) {
        if (!r || self.has(r.subject) || self.has(r.address) || self.has(r.witness)) continue;   // tolerance: never against self
        const g = r.receptor + '|' + r.subject;
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g).push(r);
      }
      const out = [];
      for (const [g, rs] of groups) {
        const harm = rs.filter((r) => r.claim === 'harm');
        const n = effectiveN(harm);
        if (!harm.length) { out.push({ group: g, verdict: 'repair', reason: 'lagging is not malicious', ...effectiveN(rs) }); continue; }
        if (n.witnesses >= quorum.witnesses && n.effective >= quorum.effective) {
          for (const r of harm) { memory.add(r.receptor + '|' + (r.kind || 'any')); vigilance.set(r.receptor, Math.max(-STARTLE.cap, (vigilance.get(r.receptor) || 0) - 2)); }
          out.push({ group: g, verdict: 'confirmed', action: 'quarantine-object', ...n });
        } else out.push({ group: g, verdict: 'insufficient', gap: 'thin_independence', ...n });
      }
      return out;
    },
    /** a receptor that fired and was later shown benign: habituation. One that was confirmed: sensitization. */
    learn(receptor, subject, outcome) {
      if (outcome === 'harm') vigilance.set(receptor, Math.max(-STARTLE.cap, (vigilance.get(receptor) || 0) - 2));
      return bump(k(receptor, subject), outcome === 'harm' ? -2 : 1);
    },
    /** let the organ think WITHOUT learning: run fn, then put memory, habituation, sensitization and priming back exactly as
     *  they were. A diagnostic has to ask what the organ would do, and asking must not change the answer. */
    dry(fn) {
      const lv = new Map(level), vg = new Map(vigilance), mem = new Set(memory), rc = new Map(recent);
      try { return fn(); } finally {
        level.clear(); for (const [k, v] of lv) level.set(k, v);
        vigilance.clear(); for (const [k, v] of vg) vigilance.set(k, v);
        memory.clear(); for (const k of mem) memory.add(k);
        recent.clear(); for (const [k, v] of rc) recent.set(k, v);
      }
    },
    /** take receptors back out (a withdrawn or superseded batch). Habituation, sensitization, priming and
     *  memory scoped to them are dropped; the repertoire forgets what it never wrote. */
    retire(ids) {
      const gone = new Set(ids || []);
      receptors.splice(0, receptors.length, ...receptors.filter((r) => !gone.has(r.id)));
      for (const k of [...level.keys()]) if (k.split("|")[0] && gone.has(k.split("|")[0])) level.delete(k);
      for (const id of gone) vigilance.delete(id);
      for (const m of [...memory]) if (gone.has(m.split("|")[0])) memory.delete(m);
      for (const [subj, r] of [...recent.entries()]) if (gone.has(r.receptor)) recent.delete(subj);
      return { retired: [...gone], repertoire: receptors.map((r) => r.id) };
    },
    /** take a vaccine: add receptors nobody here wrote. A duplicate id is ignored, so re-installing is harmless. */
    adopt(list) {
      let added = 0;
      for (const r of list || []) if (r && typeof r.id === 'string' && !receptors.some((x) => x.id === r.id)) { receptors.push(r); added++; }
      return { added, repertoire: receptors.map((r) => r.id) };
    },
    known: (sig) => memory.has(sig),
    level: (receptor, subject) => level.get(k(receptor, subject)) || 0,
    remember: (sig) => memory.add(sig),
    forget() { level.clear(); vigilance.clear(); memory.clear(); recent.clear(); },
    memory: () => [...memory],
  };
}

/** a contradiction proof anyone can check with no root and no authority: two signed entries by one writer at one position cannot both be true. */
export function contradiction(a, b) {
  if (!a || !b || a.id === b.id || a.writer !== b.writer || a.seq !== b.seq) return null;
  if (typeof a.verify !== 'function' || typeof b.verify !== 'function') return null;
  if (!a.verify() || !b.verify()) return null;
  return { kind: 'eodb-contradiction/1', a: a.id, b: b.id, writer: a.writer, seq: a.seq };
}
/** an NK cell: check the proof without trusting who brought it. The entries may come from an untrusted shelf; their own signatures are the evidence. */
export function verifyContradiction(proof, byId) {
  if (!proof || proof.kind !== 'eodb-contradiction/1' || typeof byId !== 'function') return false;
  const a = byId(proof.a), b = byId(proof.b);
  if (!a || !b || a.id === b.id || a.writer !== b.writer || a.seq !== b.seq) return false;
  if (a.writer !== proof.writer || a.seq !== proof.seq) return false;
  return typeof a.verify === 'function' && typeof b.verify === 'function' && a.verify() && b.verify();
}

/** THE INCENTIVE TEST, as arithmetic. Reach grows with the square root of what is SERVED; risk grows linearly with what is RETAINED. So the best retention
 *  is what is served, and every further record has negative value: holding more is the losing move, by construction rather than by policy. */
export function retention({ served = 0, retained = 0, riskPerRecord = 0.01, gain = 1 } = {}) {
  const value = gain * Math.sqrt(Math.max(0, served)), cost = riskPerRecord * Math.max(0, retained);
  return { utility: value - cost, value, cost, best: Math.max(0, served), over: Math.max(0, retained - served) };
}
/** the marginal value of one more held record: negative unless it is served. This is the falsifier for "incentives run opposite of big data". */
export const marginalRetention = (riskPerRecord = 0.01) => -riskPerRecord;
