// shred.mjs: true deletion as far as this device can take it, and the inventory of what remains.
//
// A tombstone is a witness, not an eraser: crypto-shredding destroys the content, but the log keeps naming it.
// shredFile withdraws every live name and tombstones (tomb+) this device's own (so nothing serves the file again), destroys the local keys and forgets
// the bytes (so nothing here opens it again), and returns the audit of what is left behind. Re-running is harmless.
//
// The audit answers the only honest question about deletion: what still names this file? Every file entry that
// still carries the hash (they stay - the log forgets nothing), every retract that names one (who, when, why),
// local key/copy state, and how many epochs could still open retained relay copies. Relay copies stay readable
// to whoever kept the epoch keys; rotate + pruneEpochs finishes that half. Kind knowledge lives here, not in
// the engine: the ratchet (engine-ratchet.test.mjs) forbids the engine naming more kinds.
import { deadSet } from './history.mjs';

const liveFileEntries = (view) => {
  const dead = deadSet(view || []), out = [];
  for (const e of view || []) {
    if (e.op !== 'file+' || !e.body || typeof e.body.hash !== 'string' || dead.has(e.id)) continue;
    out.push(e);
  }
  return out;
};

const tsOf = (e) => (typeof e.ts === 'number' && !Number.isNaN(e.ts) ? new Date(e.ts).toISOString() : null);

/** tombstone every live name for this hash, destroy the local keys and forget the bytes, and report what remains. */
// `mine(e)`: true for a view entry this device wrote. Only those get tomb+; another writer's item with the same bytes is only withdrawn, so their bytes stay and a restore brings it back.
export async function shredFile(space, hash, { mine = () => false } = {}) {
  const view = space.viewAll();
  let tombstoned = 0;
  for (const e of liveFileEntries(view).filter((e) => e.body.hash === hash)) {
    space.append('retract', { of: e.id });
    if (!mine(e)) continue;
    space.append('tomb+', { of: e.id, kind: 'file' });   // the bin's "delete forever": every device's sweep destroys what a tomb+ names, so a peer that holds the bytes lets them go too
    tombstoned++;
  }
  const erased = await space.blobs.erase(hash);
  await space.sweepTombstones();
  await space.settle();
  return { hash, tombstoned, erased, audit: shredAudit(space, hash) };
}

/** what shredding leaves (or would leave): the entries that still name the hash, the retracts that name them,
 *  local key/copy state, and how many epochs could still open retained relay copies. Read-only. */
export function shredAudit(space, hash) {
  const view = space.viewAll(), dead = deadSet(view);
  const byId = new Map(view.map((e) => [e.id, e]));
  const refs = [], tombstones = [];
  for (const e of view) {
    if (e.op !== 'file+' || !e.body || typeof e.body.hash !== 'string' || e.body.hash !== hash) continue;
    refs.push({ id: e.id, name: e.body.name || null, size: Number(e.body.size) || 0, type: e.body.type || null, by: e.writer, at: tsOf(e), retracted: dead.has(e.id) });
  }
  for (const e of view) {
    if (e.op !== 'retract' || !Array.isArray(e.of)) continue;
    for (const id of e.of) {
      const t = byId.get(id);
      if (t && t.op === 'file+' && t.body && t.body.hash === hash) tombstones.push({ id: e.id, by: e.writer, at: tsOf(e), why: (e.body && e.body.why) || null });
    }
  }
  let epochs = 1;
  try { epochs = space.keyRing().depth; } catch (err) { /* unshared: one epoch */ }
  const held = space.blobs.has(hash);
  const erasedHere = refs.length > 0 && tombstones.length > 0 && !held;
  return { hash, refs, tombstones, local: { held, erased: erasedHere }, epochsRetained: epochs };
}
