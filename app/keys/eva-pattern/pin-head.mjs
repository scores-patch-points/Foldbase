// pin-head.mjs: a history pinned by hash (PQ-FOLD-2026-12-22.md, F2). An entry's id is SHA-256 of the whole canonical entry, `of` and `seen` included (vendor/pharos/core.mjs entryId), so the log is a hash DAG and the
// ids of its TIPS (entries nothing else cites) fix everything beneath them. A device or witness that has recorded those ids can refuse any history that does not contain them. To make one that does, an adversary needs a
// second preimage of SHA-256, which a quantum computer does not give (Grover: 2^128). It does NOT need a signature check, and an adversary who could forge every signature is refused all the same.
//
// What this does not do (typed gaps): it covers a PREFIX. Entries added on top of a pinned history pass, so the future needs its own authentication (a post-quantum signature, `pq-sign.mjs`, F3). It protects only if the
// pin was recorded BEFORE the adversary could forge: a pin taken from the adversary's history pins the adversary's history. Not wired: the real `head=` entry is `{ writer, seq, epoch }` (witness.mjs), a piece number that detects a
// deleted piece but commits to no content; carrying a pin in it, and a device keeping what it pinned, are not built. Pure: the id function is passed in, so this file imports no core.
const te = new TextEncoder();
const NS = 'foldbase-pin-head/1';
export class PinError extends Error { constructor(code, message) { super(message); this.code = code; } }
const bad = (code, message) => new PinError(code, message);
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const commitOf = async (tips) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(`${NS}\n${tips.join('\n')}`))));
const refsOf = (e) => [...(e.of || []), ...(e.seen || [])];

/** pin a history this device holds COMPLETE: -> { tips: [ids nothing else cites, sorted], commit }. Refuses an entry whose id is not its content's, a duplicate, or a citation of an entry not held. */
export async function pinOf(entries, { idOf }) {
  const ids = new Set();
  for (const e of entries) {
    if (!e || typeof e.id !== 'string') throw bad('BAD_ENTRY', 'An entry has a string id.');
    if (ids.has(e.id)) throw bad('DUPLICATE', `Entry ${e.id} is present twice.`);
    if (idOf(e) !== e.id) throw bad('MISMATCH', `Entry ${e.id} is not what its id says.`);
    ids.add(e.id);
  }
  const cited = new Set();
  for (const e of entries) for (const r of refsOf(e)) { if (!ids.has(r)) throw bad('MISSING_PARENT', `Entry ${e.id} cites ${r}, which is not held: pin only a history held whole.`); cited.add(r); }
  const tips = [...ids].filter((id) => !cited.has(id)).sort();
  return { tips, commit: await commitOf(tips) };
}
/** check a history against a pin: -> { ok, missingTips, mismatched, unverified }. By default `complete` is true: every id any held entry cites must be held, so a swapped ancestor is refused. `complete: false`
 *  lets a device that holds only part of the ancestry pass, and then names exactly what it could not verify. */
export async function checkPin(pin, entries, { idOf, complete = true }) {
  if (!pin || !Array.isArray(pin.tips) || pin.tips.some((t) => typeof t !== 'string') || typeof pin.commit !== 'string' || pin.commit !== await commitOf([...pin.tips].sort())) throw bad('BAD_PIN', 'The pin is not whole: its tips do not match its commitment.');
  const held = new Set(entries.map((e) => e.id)), mismatched = entries.filter((e) => idOf(e) !== e.id).map((e) => e.id);
  const missingTips = pin.tips.filter((t) => !held.has(t));
  const unverified = [...new Set(entries.flatMap(refsOf).filter((r) => !held.has(r)))].sort();
  return { ok: missingTips.length === 0 && mismatched.length === 0 && (!complete || unverified.length === 0), missingTips, mismatched, unverified };
}
