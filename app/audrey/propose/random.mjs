// propose/random.mjs: THE CONTROL of mark M3. The same machinery as weave.mjs (the same donor pieces, the same
// re-binding of names, the same parse and undefined-name checks, the same exclusion of the target's own span)
// and the SAME NUMBER of candidates as weave offers for that target; but the donor pieces are dealt at random
// by the seed instead of ranked by motifs. So what differs between the two is the ranking alone.
// Does NOT: read motif weights, run anything, or offer more than weave would.
import { corpus, know, pieces, offer, weaveTarget, dealer, targetsOf, MAX_TARGETS } from './weave.mjs';
import { interleave } from './common.mjs';

export function randomTarget(ctx, target) {
  const want = ctx.randomCount ?? weaveTarget(ctx, target).edits.length; // as many as weave offers here
  if (!want) return { edits: [], info: { want } };
  const C = corpus(ctx, target), K = know(ctx, target, C); if (!K) return { edits: [], info: { want } };
  const pool = pieces(C, null).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : a.kind < b.kind ? -1 : 1));
  // dealt from the seed: the loop's own ctx.rng when there is one (agent.mjs), else the loom's seeded dealer
  const r = typeof ctx.rng === 'function' ? ctx.rng : dealer(`${ctx.seed ?? 'weave'}|random|${target.file}|${target.name}`);
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  return { edits: offer(ctx, target, C, K, pool, 'random', want), info: { want, pool: pool.length } };
}

/** a control proposer with the same donors, cap and number of targets as the weave it stands in for */
export function makeRandom({ donors = null, cap = null, maxTargets = MAX_TARGETS } = {}) {
  return async function random(ctx) {
    const c = { ...ctx, donors: donors ?? ctx.donors, cap: cap ?? ctx.cap }, lists = [];
    for (const target of targetsOf(c, ctx.maxTargets ?? maxTargets)) { try { lists.push(randomTarget(c, target).edits); } catch (e) { if (ctx.strict) throw e; } }
    return interleave(lists);
  };
}
/** the proposer: async (ctx) -> edits[] */
export default makeRandom();
