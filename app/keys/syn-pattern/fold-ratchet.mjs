// fold-ratchet.mjs: a shared ratchet whose state is a FOLD of the log (PQ-FOLD-2026-12-22.md, F1). Each entry id moves the state: S' = HMAC(S, "step" || id), in one CANONICAL order: a topological
// order over each entry's parents, concurrent entries taken by smallest id. Two devices holding the same entries therefore hold the same state, whatever order the entries arrived in, with no message between them.
// A CHECKPOINT folds a prefix that can no longer be overtaken and lets the earlier state be erased by the caller; a device handed only a checkpoint derives every later key and holds nothing from before it.
//
// Pure: entries are { id, parents } and nothing here knows what an entry means (`fromEntries` maps the log's real entries to that shape). NOT wired to the engine, to a device's own erasure of earlier checkpoints, or to sealing a message. Symmetric
// only (HMAC and HKDF over SHA-256), so a recorded copy is not opened by a quantum computer. The caller zeroes a state it no longer wants; this module never keeps one.
//
// What a checkpoint needs, and why: an entry that arrives LATER and is concurrent with the prefix could sort before it by id and change the state it was folded into. So a prefix may be checkpointed only when
// it is closed (every parent of a member is a member or already applied) and every other known entry descends from every tip of it; that every FUTURE entry will too is the caller's guarantee (every member has
// acknowledged the prefix), and is not something a pure function can see.
import { hmac, hkdf, concat } from '../kdf.mjs';
import { refsOf } from '../entry-refs.mjs';
const te = new TextEncoder();
const NS = 'foldbase-fold-ratchet/1';
export class FoldError extends Error { constructor(code, message) { super(message); this.code = code; } }
const bad = (code, message) => new FoldError(code, message);

function check(s, entries, applied) {
  if (!(s instanceof Uint8Array) || s.length !== 32) throw bad('BAD_STATE', 'A fold state is 32 bytes.');
  const ids = new Set();
  for (const e of entries) {
    if (!e || typeof e.id !== 'string' || !e.id || !Array.isArray(e.parents) || e.parents.some((p) => typeof p !== 'string')) throw bad('BAD_ENTRY', 'An entry is { id: non-empty string, parents: [string] }.');
    if (ids.has(e.id) || applied.has(e.id)) throw bad('DUPLICATE', `Entry ${e.id} is present twice, or is already inside the checkpoint.`);
    ids.add(e.id);
  }
  for (const e of entries) for (const p of e.parents) if (!ids.has(p) && !applied.has(p)) throw bad('MISSING_PARENT', `Entry ${e.id} names a parent ${p} that is neither here nor in the checkpoint: fetch it first.`);
  return ids;
}
/** the canonical order of `entries` (ids): parents first, concurrent entries by smallest id */
function orderOf(entries, ids) {
  const left = new Map(entries.map((e) => [e.id, new Set(e.parents.filter((p) => ids.has(p)))]));
  const kids = new Map(entries.map((e) => [e.id, []])); for (const e of entries) for (const p of left.get(e.id)) kids.get(p).push(e.id);
  const ready = [...left].filter(([, v]) => v.size === 0).map(([k]) => k).sort(), out = [];
  while (ready.length) {
    const id = ready.shift(); out.push(id);
    for (const k of kids.get(id)) { const w = left.get(k); w.delete(id); if (w.size === 0) { ready.push(k); ready.sort(); } }
  }
  if (out.length !== entries.length) throw bad('CYCLE', 'The entries name each other as parents in a loop; a log cannot do that.');
  return out;
}
/** fold `entries` into state `s`: -> { s, order }. `applied` is the set of ids a checkpoint has already folded in. */
export async function foldState(s, entries, { applied = new Set() } = {}) {
  const ids = check(s, entries, applied), order = orderOf(entries, ids);
  let cur = s; for (const id of order) cur = await hmac(cur, concat(te.encode(`${NS}/step`), te.encode(id)));
  return { s: cur, order };
}
const ancestorsOf = (id, byId) => { const seen = new Set(), todo = [...byId.get(id).parents]; while (todo.length) { const p = todo.pop(); if (seen.has(p) || !byId.has(p)) continue; seen.add(p); todo.push(...byId.get(p).parents); } return seen; };
/** fold only the `stable` ids into a checkpoint: -> { s, applied }. Refuses a prefix that is not closed (NOT_CLOSED) or that another known entry could still sort before (NOT_STABLE). */
export async function checkpoint(s, entries, stable, { applied = new Set() } = {}) {
  const ids = check(s, entries, applied), byId = new Map(entries.map((e) => [e.id, e]));
  for (const id of stable) if (!ids.has(id)) throw bad('UNKNOWN_ID', `Stable id ${id} is not among the entries.`);
  for (const id of stable) for (const p of byId.get(id).parents) if (!stable.has(p) && !applied.has(p)) throw bad('NOT_CLOSED', `Entry ${id} is stable but its parent ${p} is not: a checkpoint holds whole prefixes.`);
  const tips = [...stable].filter((id) => ![...stable].some((o) => byId.get(o).parents.includes(id)));
  for (const e of entries) if (!stable.has(e.id)) { const up = ancestorsOf(e.id, byId); for (const t of tips) if (!up.has(t)) throw bad('NOT_STABLE', `Entry ${e.id} does not descend from ${t}: it could still sort before the prefix and change the state.`); }
  const { s: folded } = await foldState(s, entries.filter((e) => stable.has(e.id)), { applied });
  return { s: folded, applied: new Set([...applied, ...stable]) };
}
/** the log's real entries ({ id, of, seen, ... }) as the { id, parents } this module folds: nothing else of an entry is read */
export const fromEntries = (entries) => entries.map((e) => ({ id: e.id, parents: refsOf(e) }));
/** the message key a state gives; a different label is a different key */
export const messageKey = (s, label = 'msg') => hkdf(s, new Uint8Array(0), te.encode(`${NS}/${label}`));
