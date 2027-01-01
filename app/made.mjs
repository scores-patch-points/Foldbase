// made.mjs: files Foldbase makes itself, kept as how they are made and not as bytes (Proteus's virtual file). The `vfile+` entry says what makes the file
// (projector), of what (recipe), how large it was and its sha256. To read it, the log is taken back to what the entry's writer had seen and the file is made again.
// What comes out is compared with the sha256, and the answer is an entry too (`vfile-check+`), of the file it checked.
//
//   identical    every byte is as it was
//   differs      made, but other bytes: another browser draws letters otherwise, or this version of Foldbase writes the format otherwise
//   unavailable  not made: something it was made of was deleted for good, or is not on this device
//
// Not kept this way, on purpose: what a person added (it has no recipe), a file a person edited (were it kept as changes to the one before, deleting that one
// would take it too), and the words read out of a file (helpers with no browser use them and cannot read a PDF themselves).
import { ancestors } from './syncmap.mjs';
import { deadSet } from './history.mjs';

/** the log as the writer of an entry had seen it. all: every entry held, those a screen is not shown included: what was seen is a chain, and it may pass through one of them.
 *  What a writer wrote before an entry of its own it had seen too, whether or not each link between is held here */
export function logAt(log, entry, all = log) {
  const byId = new Map([...log, ...all].map((e) => [e.id, e])), past = new Set();
  for (let from = [...(entry.seen || []), ...(entry.of || [])], n = -1; n !== past.size;) {
    n = past.size; for (const id of ancestors(byId, from)) past.add(id);
    const upTo = new Map([[entry.writer, entry.seq]]); for (const id of past) { const e = byId.get(id); if (!(upTo.get(e.writer) >= e.seq)) upTo.set(e.writer, e.seq); }
    from = [...past]; for (const e of byId.values()) if (!past.has(e.id) && e.id !== entry.id && e.seq < upTo.get(e.writer)) from.push(e.id);
  }
  past.delete(entry.id);
  return log.filter((e) => past.has(e.id));
}

const same = (b) => JSON.stringify([b.projector, b.recipe, b.sha256]);
/** the made files, newest first; one made twice with nothing changed in between is one */
export function madeFiles(log) {
  const dead = deadSet(log), seen = new Set(), out = [];
  for (let i = log.length - 1; i >= 0; i--) { const e = log[i]; if (e.op !== 'vfile+' || dead.has(e.id) || !e.body || !e.body.sha256) continue; const k = same(e.body); if (seen.has(k)) continue; seen.add(k); out.push(e); }
  return out;
}

/** make one again. makers: { projector: async (body, log) => bytes }. space: { view, append, sha, nodeId, mirror } */
export async function makeAgain(space, id, makers) {
  const log = space.view(), e = log.find((x) => x.id === id && x.op === 'vfile+'); if (!e) throw new Error('There is no such file.');
  let bytes = null, result = 'unavailable', why;
  try { const make = Object.hasOwn(makers, e.body.projector) ? makers[e.body.projector] : null; if (!make) throw new Error(`this Foldbase does not know "${e.body.projector}"`); bytes = await make(e.body, logAt(log, e, space.viewAll ? space.viewAll() : log)); result = space.sha(bytes) === e.body.sha256 ? 'identical' : 'differs'; } catch (x) { why = String((x && x.message) || x); }
  const was = log.filter((x) => x.op === 'vfile-check+' && x.body.file === id && x.body.by === space.nodeId).at(-1);   // said again only when the answer is another
  if (!space.mirror && (!was || was.body.result !== result)) space.append('vfile-check+', { file: id, by: space.nodeId, result, expected: e.body.sha256, found: bytes ? space.sha(bytes) : null, ...(why ? { why } : {}) }, was ? [id, was.id] : [id]);
  return { name: e.body.name, bytes, result, why };
}

/** what an app keeps: one line of entries for each thing it saves, so a save writes only what is new. -> [[key, value or null]] */
export function changedKeeps(had, now) {
  const out = []; for (const [k, v] of Object.entries(now)) if (had[k] !== v) out.push([k, v]); for (const k of Object.keys(had)) if (!Object.hasOwn(now, k)) out.push([k, null]); return out;
}
