// gate: the admission check for a bridge. A segment may enter a scope only if every entry in it COUNTS there: signed by a key that is a root or
// holds a capability covering the entry's writer, address and time, and not revoked (lib/access.mjs). Without this a bridge is a way to
// inject entries. Portable (core + access + sync).
//
//   const admit = gate(replica, { roots });   await bridge(from, to, { admit });
// `replica` is the bridge node's own handle on the scope (keep it fetched from the destination so the gate sees the grants and
// revocations already there); the gate also remembers what it has admitted. Capability, signature and device-key entries are
// self-authenticating (they only ever grant what a valid chain allows) and pass; every other kind, retractions included, must count.
import * as core from './core.mjs';
import { verifyAccess } from './access.mjs';
import { heldMap } from './sync.mjs';

const META = new Set(['signature', 'capability', 'device-key']);

/** of what is held, all that can bear on whether `cands` count: the grants, the withdrawals that reach a candidate or a grant (at any remove), and the signatures over these. The rest of the log cannot change the answer. */
export function bearing(held, cands) {
  const want = new Set(cands.map((e) => e.id)), pool = [...held, ...cands], out = new Map(cands.map((e) => [e.id, e]));
  for (const e of pool) if (e.kind === 'capability' || e.kind === 'device-key') { want.add(e.id); out.set(e.id, e); }
  const takes = pool.filter((e) => e.kind === 'retract');
  for (let more = true; more;) { more = false; for (const r of takes) if (!out.has(r.id) && Array.isArray(r.of) && r.of.some((id) => want.has(id))) { out.set(r.id, r); want.add(r.id); more = true; } }
  for (const e of pool) if (e.kind === 'signature' && e.body && Array.isArray(e.body.ids) && e.body.ids.some((id) => want.has(id))) out.set(e.id, e);
  return [...out.values()];
}

export function gate(h, { roots = {} } = {}) {
  const known = new Map();
  async function admit(name, ents, accepted = []) {
    const all = new Map(heldMap(h)); for (const e of known.values()) all.set(e.id, e); for (const e of accepted) all.set(e.id, e); for (const e of ents) all.set(e.id, e);
    const r = verifyAccess(core.overlay(h.name, [...all.values()]), { roots });   // judged where they lie: no copy of the log
    for (const e of ents) {
      if (META.has(e.kind)) continue;
      if (!r.counted.has(e.id)) { const u = r.uncounted.find((x) => x.id === e.id); return { ok: false, why: u ? u.why : 'does not count in this scope' }; }
    }
    for (const e of ents) known.set(e.id, e);
    return { ok: true };
  }
  // entries-level policy for lib/intake.mjs: which candidates count, judged together with everything this replica holds
  admit.filter = (replica, cands) => {
    const near = bearing(heldMap(replica).values(), cands), r = verifyAccess(core.overlay(replica.name, near), { roots }), ok = new Set(), why = new Map(), said = new Map(r.uncounted.map((x) => [x.id, x.why]));
    // withdrawn before it got here: let in as it was written, beside its withdrawal. Left outside, it would be a hole on this device alone (a history pinned by a link would never verify) and could not be restored here.
    const taken = new Set(cands.filter((e) => !META.has(e.kind) && !r.counted.has(e.id) && !said.has(e.id)).map((e) => e.id));
    let was = null;
    if (taken.size) { const caps = new Set(near.filter((e) => e.kind === 'capability').map((e) => e.id)); was = verifyAccess(core.overlay(replica.name, near.filter((e) => e.kind !== 'retract' || e.of.some((id) => caps.has(id)))), { roots }).counted; }   // judged with only the withdrawals of grants
    for (const e of cands) { if (META.has(e.kind) || r.counted.has(e.id) || (taken.has(e.id) && was.has(e.id))) ok.add(e.id); else why.set(e.id, said.get(e.id) || 'does not count in this scope'); }
    return { ok, why };
  };
  return admit;
}
