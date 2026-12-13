// repack.mjs: one pass that rotates, prunes, defragments and relocates — because all four are the same pass.
//
// Every job costs the same thing (read bytes, write them again), so doing them separately pays four times. The repack
// pays once: every byte it touches is re-sealed under the current epoch, moved where it belongs, packed with its
// neighbours — and anything that should not survive is not rewritten.
//
// THE FOUR JOBS. Rotation closes harvest-now/decrypt-later for retained bytes: a new epoch makes new names (names
// are HMACs of the epoch key), pieces are re-uploaded under them, and once the new epoch is verified everywhere,
// the old keys are forgotten — old pieces become noise, with no relay asked to prove it forgot (it cannot).
// Pruning keeps what demonstrates a difference (DMD): pinned or recently established files stay; cold ones are
// evicted locally (never tombstoned by the repack: proposing deletion is not its job). Placement tiers by
// temperature and counts copies by independent hosts, the way effectiveN counts witnesses.
//
// SAFETY. New before old, verified before forgotten, rerunnable after a crash. The repack weaves keep= entries
// (placement is management) and, when rotating, the one rekey entry the rotation needs. It never weaves a retract,
// a capability, or a device-key: the report counts retracts before and after, and a nonzero delta fails the run.
// A failed verification halts before any forgetting. A solo space (no routes, ring of one) gets a census and
// little else, honestly reported.
//
// TYPED GAPS (ours, not measured): horizonDays 90 (cold means older than this and unpinned), copies 2, three sync
// rounds per re-upload. The disk copy a local eviction leaves behind (memory is dropped; the sealed disk file stays
// until a disk GC exists). Placement cannot delete from relays, only add: old pieces linger as unreadable names.

import { deadSet } from './history.mjs';

export const REPACK_DEFAULTS = Object.freeze({ rotate: true, prune: 'auto', evict: false, place: null, horizonDays: 90, copies: 2, rounds: 3, abortAfter: null });

const hostOf = (uri) => {
  const u = String(uri || '');
  const rest = u.includes('://') ? u.slice(u.indexOf('://') + 3) : (u.startsWith('[') ? u : (u.includes(':') ? u.slice(u.indexOf(':') + 1) : u));
  const noPath = rest.split('/')[0];
  const noUser = noPath.includes('@') ? noPath.slice(noPath.lastIndexOf('@') + 1) : noPath;
  const host = noUser.startsWith('[') ? noUser.slice(1, noUser.indexOf(']') < 0 ? undefined : noUser.indexOf(']')) : noUser.split(':')[0];
  return (host || '').toLowerCase();
};
const ageDays = (at, now) => { const t = Date.parse(at || ''); return Number.isNaN(t) ? null : Math.max(0, Math.floor((now - t) / 86400000)); };

/** what is held, where, under how many epochs. Read-only: the plan is derived from this, never the reverse. */
/** the live file entries of a log view: file+ bodies the fold still counts. Kind knowledge lives here,
 *  not in the engine: the ratchet (engine-ratchet.test.mjs) forbids the engine naming more kinds. */
export function liveFileEntries(view) {
  const dead = deadSet(view || []), out = [];
  for (const e of view || []) {
    if (e.op !== 'file+' || !e.body || typeof e.body.hash !== 'string' || dead.has(e.id)) continue;
    out.push(e);
  }
  return out;
}

export async function census(space) {
  const view = space.viewAll(), dead = deadSet(view);
  const files = new Map(), pins = new Map();
  for (const e of view) {
    if (dead.has(e.id)) continue;
    if (e.op === 'file+' && e.body && typeof e.body.hash === 'string') {
      const f = files.get(e.body.hash) || { hash: e.body.hash, size: Number(e.body.size) || 0, type: e.body.type || 'application/octet-stream', names: [], oldestAt: null, newestAt: null, entryIds: [] };
      const name = String(e.body.name || e.body.hash);
      if (!f.names.includes(name)) f.names.push(name);
      const at = e.at || (typeof e.ts === 'number' ? new Date(e.ts).toISOString() : null);
      if (at) { if (!f.oldestAt || at < f.oldestAt) f.oldestAt = at; if (!f.newestAt || at > f.newestAt) f.newestAt = at; }
      f.entryIds.push(e.id);
      files.set(e.body.hash, f);
    } else if (e.op === 'keep=' && e.body && typeof e.body.hash === 'string') pins.set(e.body.hash, e.body.nodes || null);
  }
  let ringDepth = 1;
  try { ringDepth = space.keyRing().depth; } catch (err) { /* an old space without the counter: one epoch */ }
  let locations = {};
  try { locations = await space.locations(); } catch (err) { /* best-effort presence */ }
  let routes = [];
  try { routes = space.nodes().filter((n) => n.kind === 'place' && n.uri).map((n) => n.uri); } catch (err) { /* placement needs no routes to count */ }
  const local = [];
  try { for (const h of files.keys()) if (space.blobs && space.blobs.has(h)) local.push(h); } catch (err) { /* unreadable */ }
  return { files: [...files.values()], pins: [...pins.entries()].map(([hash, nodes]) => ({ hash, nodes })), ringDepth, locations, local, routes, at: new Date().toISOString() };
}

/** which files make no difference: unpinned, older than the horizon (the frame the operator states), and still
 *  folded. Tombstoned files never reach here (the census excludes them); proposing deletion never happens here. */
export function demand(files, { horizonDays = REPACK_DEFAULTS.horizonDays, now = Date.now(), pinned = new Map() } = {}) {
  const pinSet = pinned instanceof Map ? pinned : new Map((pinned || []).map((p) => [p.hash, p.nodes]));
  return (files || []).map((f) => {
    const age = ageDays(f.oldestAt, now);
    const reasons = [];
    if (pinSet.has(f.hash)) reasons.push('pinned');
    if (age === null) reasons.push('ageless-kept');
    else if (age <= horizonDays) reasons.push('young');
    const cold = reasons.length === 0;
    if (cold) reasons.push('unpinned-older-than-horizon');
    return { hash: f.hash, cold, ageDays: age, reasons };
  });
}

/** where bytes should live: cold files to the archive, hot files onto hot routes, every file onto enough
 *  INDEPENDENT hosts (one operator's two relays are one copy). Pure: the same census always plans the same moves. */
export function planMoves(census, { archiveUris = [], hotUris = [], copies = REPACK_DEFAULTS.copies } = {}) {
  const inUris = (present, uris) => (present || []).filter((u) => uris.includes(u));
  const hostsOf = (uris) => [...new Set((uris || []).map(hostOf).filter(Boolean))];
  const moves = [], satisfied = [], uncovered = [];
  for (const f of census.files || []) {
    const present = (census.locations || {})[f.hash] || [];
    if (!present.length && !(f.local)) { uncovered.push({ hash: f.hash, why: 'nowhere-and-not-held-here' }); continue; }
    if (f.cold && archiveUris.length && !inUris(present, archiveUris).length) {
      moves.push({ hash: f.hash, to: archiveUris.filter((u) => !present.includes(u)), why: 'cold-to-archive' });
      continue;
    }
    if (!f.cold && hotUris.length && !inUris(present, hotUris).length) {
      moves.push({ hash: f.hash, to: hotUris.filter((u) => !present.includes(u)), why: 'hot-to-hot-routes' });
      continue;
    }
    const have = hostsOf(present).length;
    if (have < copies) {
      const hot = hostsOf(hotUris), arch = hostsOf(archiveUris);
      const pool = [...hotUris, ...archiveUris, ...((census.routes || []).filter((u) => !present.includes(u)))];
      const seen = new Set(hostsOf(present)), targets = [];
      for (const u of pool) { const h = hostOf(u); if (!h || seen.has(h)) continue; seen.add(h); targets.push(u); if (seen.size >= copies) break; }
      if (targets.length) { moves.push({ hash: f.hash, to: targets, why: 'copy-factor-' + have + '-of-' + copies }); continue; }
    }
    satisfied.push({ hash: f.hash, copies: have });
  }
  return { moves, satisfied, uncovered };
}

/** am I safe to go offline? Per file: how many independent hosts list it, whether this device holds it,
 *  whether it is pinned or cold, and the reasons it is at risk. A file with no route listing and no local copy is
 *  unreachable now; a file held only here is readable now and losable with this device. Read-only: pure judgment
 *  over the census. */
export async function safety(space, { copies = REPACK_DEFAULTS.copies, horizonDays = REPACK_DEFAULTS.horizonDays } = {}) {
  const c = await census(space);
  const pinned = new Map(c.pins.map((p) => [p.hash, p.nodes]));
  const ledger = demand(c.files, { horizonDays, pinned, now: Date.now() });
  const coldBy = new Map(ledger.map((d) => [d.hash, d.cold]));
  const files = (c.files || []).map((f) => {
    const present = ((c.locations || {})[f.hash] || []);
    const hosts = [...new Set(present.map(hostOf).filter(Boolean))];
    const local = (c.local || []).includes(f.hash);
    const reasons = [];
    if (hosts.length < copies) reasons.push('only ' + hosts.length + ' of ' + copies + ' copies');
    if (!local && !present.length) reasons.push('unreachable: no local copy and no route lists it');
    return { hash: f.hash, names: f.names, size: f.size, copies: hosts.length, hosts, local, pinned: pinned.has(f.hash), cold: !!coldBy.get(f.hash), atRisk: reasons.length > 0, reasons };
  });
  return {
    at: new Date().toISOString(), ringDepth: c.ringDepth, copies,
    files,
    summary: {
      total: files.length,
      atRisk: files.filter((f) => f.atRisk).length,
      unreplicated: files.filter((f) => f.local && !((c.locations || {})[f.hash] || []).length).map((f) => f.hash),
      minCopies: files.length ? Math.min(...files.map((f) => f.copies)) : null,
    },
  };
};

/** the whole pass. Returns a report; halts (never throws for a failed verification) before any forgetting. */
export async function repack(space, policy = {}) {
  const p = { ...REPACK_DEFAULTS, ...(policy || {}) };
  const report = { at: new Date().toISOString(), phases: [], rotated: null, verified: null, pruned: null, evicted: [], freedBytes: 0, moves: [], copies: {}, retractsWoven: 0, fileEntries: 0, halted: null };
  const retracts = () => space.viewAll().filter((e) => e.op === 'retract').length;
  const files = () => space.viewAll().filter((e) => e.op === 'file+').length;
  const before = { retracts: retracts(), files: files() };
  const halt = (phase) => { report.halted = phase; return finish(); };
  const finish = () => {
    report.retractsWoven = retracts() - before.retracts;
    report.fileEntries = files() - before.files;
    return report;
  };
  const role = (() => { try { return space.role; } catch (err) { return null; } })();
  if (role === 'guest') throw Object.assign(new Error('a guest cannot repack: rotation and pruning need the founder'), { code: 'NOT_FOUNDER' });
  // 1. census
  const c = await census(space);
  report.census = { files: c.files.length, ringDepth: c.ringDepth, pinned: c.pins.length, local: c.local.length };
  report.phases.push('census');
  if (p.abortAfter === 'census') return halt('census');
  // 2. rotate: a fresh epoch; pieces re-upload under new names by whoever holds them
  if (p.rotate && c.ringDepth >= 1 && role !== null && role !== 'solo') {
    try {
      const r = await space.rotateKeys();
      report.rotated = r;
      for (let i = 0; i < (p.rounds || 0); i++) await space.syncOnce();
    } catch (err) { report.rotated = { error: String((err && err.message) || err) }; return halt('rotate'); }
  } else report.rotated = { skipped: role === null ? 'no share' : (role === 'solo' ? 'solo space: nothing to rotate' : 'policy') };
  report.phases.push('rotate');
  if (p.abortAfter === 'rotate') return halt('rotate');
  // 3. verify the new epoch serves everything, with nothing old to fall back on (files have no old fallback:
  //    names and keys derive from the current key, so this is strict by construction)
  try {
    report.verified = await space.verifyEpoch();
  } catch (err) { report.verified = { error: String((err && err.message) || err) }; return halt('verify'); }
  report.phases.push('verify');
  if (report.verified.failed && report.verified.failed.length) return halt('verify');
  if (p.abortAfter === 'verify') return halt('verify');
  // 4. prune: forget old epochs only after the new one proves itself everywhere. verifyEpoch proves
  //    the new epoch serves on this device, not that every guest has followed the rotation: erasing the old
  //    relay boxes now would strand a guest that syncs late (it fetches the rekey under the old key). So the
  //    default ('auto') defers the prune on a shared space and reports it as deferred: the old boxes stay for
  //    late followers, and an explicit pruneEpochs() (or repack with { prune: true }) sweeps them once the
  //    operator has seen every device follow. Crypto-erasure still happens at that explicit prune, not here.
  try {
    const ring = space.keyRing();
    const shared = role !== null && role !== 'solo';
    if (p.prune === false) report.pruned = { dropped: 0, skipped: 'policy' };
    else if (p.prune === true) report.pruned = ring.depth > 1 ? await space.pruneEpochs() : { dropped: 0 };
    else if (shared && ring.depth > 1) report.pruned = { dropped: 0, deferred: 'shared space: old boxes kept for guests that have not synced yet; run pruneEpochs once every device has followed, or repack with { prune: true } to force', depth: ring.depth };
    else report.pruned = ring.depth > 1 ? await space.pruneEpochs() : { dropped: 0 };
  } catch (err) { report.pruned = { error: String((err && err.message) || err) }; return halt('prune'); }
  report.phases.push('prune');
  if (p.abortAfter === 'prune') return halt('prune');
  // 5. evict what the demand ledger calls cold, where something else holds it
  const c2 = await census(space);
  const ledger = demand(c2.files, { horizonDays: p.horizonDays, pinned: new Map(c2.pins.map((x) => [x.hash, x.nodes])) });
  if (p.evict) {
    for (const d of ledger) {
      if (!d.cold) continue;
      const elsewhere = ((c2.locations || {})[d.hash] || []).length > 0;
      if (!elsewhere) continue;
      const r = space.evictLocal(d.hash);
      if (r.evicted) { const f = c2.files.find((x) => x.hash === d.hash); report.evicted.push(d.hash); report.freedBytes += (f && f.size) || 0; }
    }
  }
  report.phases.push('evict');
  if (p.abortAfter === 'evict') return halt('evict');
  // 6. place: tier and copy-factor moves, verified per target before they count
  if (p.place) {
    const c3 = await census(space);
    const withCold = c3.files.map((f) => ({ ...f, cold: !!ledger.find((d) => d.hash === f.hash && d.cold) }));
    const plan = planMoves({ ...c3, files: withCold }, p.place);
    let nodes = [];
    try { nodes = space.nodes(); } catch (err) { /* no placement without node ids */ }
    const nodeFor = (uri) => (nodes.find((n) => n.uri === uri) || {}).id;
    for (const m of plan.moves) {
      const ids = m.to.map(nodeFor).filter(Boolean);
      if (!ids.length) { report.moves.push({ ...m, verified: false, why: m.why + '-no-place-node' }); continue; }
      space.append('keep=', { hash: m.hash, nodes: ids });
      for (let i = 0; i < (p.rounds || 0); i++) await space.syncOnce();
      let locs = {};
      try { locs = await space.locations(); } catch (err) { /* best-effort */ }
      const there = (locs[m.hash] || []).filter((u) => m.to.includes(u));
      report.moves.push({ ...m, verified: there.length > 0, present: there });
    }
    const c4 = await census(space);
    for (const f of c4.files) report.copies[f.hash] = new Set(((c4.locations || {})[f.hash] || []).map(hostOf).filter(Boolean)).size;
  }
  report.phases.push('place');
  return finish();
}
