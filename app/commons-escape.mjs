// commons-escape.mjs: the McCauley rule. "Don't let yourself get attached to anything you are not willing to walk out on in 30 seconds flat if you feel
// the heat around the corner." — Neil McCauley (Heat). Always have an escape plan for data: never hold a file on one host without knowing where it goes next.
//
// When a host is reclaimed (its owner needs it back), files held ONLY there must be copied elsewhere BEFORE they are gone. The plan itself is instant
// (pure, no I/O: the whole 30-second budget is for the copying, never for deciding). Reads already fail over transparently (readLocked/openFile try each
// route); this plans the writes so there is always somewhere to fail over TO.
// NUL baseline: nothing recorded = nothing to move. Only a reclaim naming a host that actually holds files moves anything; a redundant file needs no copy
// (already escaped), only unlisting. Candidates arrive pre-ordered by fairness (commons-fairness) and reluctance (commons-peer); this module fills greedily
// and honestly reports what did not fit, rather than silently dropping it. Every answer carries its audit trail.
export function escapePlan(holdings, reclaim, candidates, reserve = []) {
  const moves = [], unlist = [], uncovered = [];
  const files = holdings || {}, host = reclaim && reclaim.host;
  if (!host || !files) return { moves, unlist, uncovered, audit: { host: host || null, files: 0, reason: 'nothing recorded' } };
  const cands = [...(candidates || [])].filter((c) => c && c.host && c.host !== host);
  const free = new Map(cands.map((c) => [c.host, c.free == null ? Infinity : c.free]));
  const resv = [...(reserve || [])].filter((c) => c && c.host && c.host !== host);
  const rfree = new Map(resv.map((c) => [c.host, c.free == null ? Infinity : c.free]));
  for (const [hash, f] of Object.entries(files)) {
    if (!f || !f.size || !Array.isArray(f.holders) || !f.holders.includes(host)) continue;
    const others = f.holders.filter((h) => h !== host);
    if (others.length) { unlist.push({ file: hash, from: host }); continue; }
    const to = cands.find((c) => (free.get(c.host) || 0) >= f.size);
    if (to) { moves.push({ file: hash, size: f.size, from: host, to: to.host }); free.set(to.host, free.get(to.host) - f.size); continue; }
    const rv = resv.find((c) => (rfree.get(c.host) || 0) >= f.size);
    if (rv) { moves.push({ file: hash, size: f.size, from: host, to: rv.host, via: 'reserve' }); rfree.set(rv.host, rfree.get(rv.host) - f.size); continue; }
    uncovered.push({ file: hash, size: f.size, reason: 'no candidate fits' });
  }
  return { moves, unlist, uncovered, audit: { host, reason: (reclaim && reclaim.reason) || null, files: Object.keys(files).length, candidates: cands.map((c) => c.host), reserve: resv.map((c) => c.host) } };
}
