// place-delete.mjs: a file deleted for good is taken away from every place that lets a device take it away, and what could not be is said.
//
// WHAT IS REMOVED. Only the bytes of a hash every entry naming which has a tombstone that counts here (the same rule by which the engine destroys its own copy), and the text read out of such a file. A file that
// is only in the recycle bin, or whose bytes another live entry still names, is left alone. At a place, a file is one object at its name or a list of pieces, and the key that opens them is in a record beside them
// (keys/seg-figure/file-record.mjs): the pieces go first, then the name, and the record last, so a delete that is cut off still has what it needs to find the pieces and is finished later. Where a place keeps a
// file's objects whatever it is asked (a relay), the record still goes: what is left there no longer opens. Names here are the space's own; the place's carrier puts them into its names (net.mjs).
// WHEN. At once, for the screen (`report`), and then behind every sync pass for each place as it is visited (`at`), so a place that was out of reach is cleared the first time any device with the tombstone reaches
// it. Under an earlier key of the space the same file has another name: those are looked for too, where the place has no box per key.
// WHAT A PLACE CAN SAY. removed | not-there | not-allowed (it has no delete, or refuses one for files: a relay removes only key objects) | unreachable | failed (it answered and still has it).
//
// WHAT THIS IS NOT. It is a request to a place, checked by listing the place again. It says nothing about copies someone already took, a place's own backups or trash, or a device that never hears of the tombstone.
import * as N from './net.mjs';
import { sha256 } from './vendor/pharos/core.mjs';
import { unreachable } from './route-memory.mjs';
import { piecesOf } from './hyphae/bulk.mjs';

const te = new TextEncoder();
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const TOMB = 'tomb+';

/** the space's name for a file's bytes under one key of it: the engine's own (engine.mjs blobName), for any of the keys. A place holds them under its own name for that (net.mjs sealedBlobNames). */
export async function blobNameUnder(keyHex, hash) {
  const k = await globalThis.crypto.subtle.importKey('raw', sha256(te.encode(`eodb-blob-name/1|${keyHex}`)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return 'blob/' + hex(new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', k, te.encode(`blob|${hash}`))));
}

/**
 * The hashes whose bytes are deleted for good, by this view of the log: hash -> the ids of the tombstoned entries that named it. A tombstone counts when its entry is verified, or this device wrote it
 * (`own(id)`): one that merely arrived removes nothing from a place. `bulk` and `kinds` are the space's own (hyphae/bulk.mjs, hyphae/kinds.mjs).
 */
export function deadHashes(view, { bulk, kinds, own = () => false }) {
  const gone = bulk.tombTargets(view.filter((e) => e.op !== TOMB || e.ok || own(e.id)));
  const out = new Map(); if (!gone.size) return out;
  const held = new Map(), from = new Map();
  for (const e of view) {
    for (const hash of [bulk.named(e), ...bulk.sealed(e)]) if (hash) (held.get(hash) || held.set(hash, []).get(hash)).push(e.id);
    const d = e.body && kinds.descriptor(e.op), p = d && d.bulk && d.bulk.placedWith && d.bulk.placedWith(e.body);
    if (p) (from.get(p.hash) || from.set(p.hash, new Set()).get(p.hash)).add(p.from);
  }
  // whoever holds a file holds its pieces (pieced.mjs): a piece goes only when every one of them is tombstoned
  for (const [whole, pieces] of piecesOf(view)) { const ids = held.get(whole); if (ids) for (const p of pieces) (held.get(p) || held.set(p, []).get(p)).push(...ids); }
  for (const [hash, ids] of held) if (ids.every((id) => gone.has(id))) out.set(hash, ids);
  // text read out of a file goes with the file, unless something else names the same text, or it was read out of a file that stays
  for (const [hash, files] of from) if (!held.has(hash) && [...files].every((f) => out.has(f))) out.set(hash, [...files].flatMap((f) => out.get(f)));
  return out;
}

const refusesDeletes = (e) => !!e && (e.status === 405 || e.status === 501);
const noAnswer = (e) => !!e && (e.backoff || unreachable(e));

/**
 * `view()` -> the log as the space reads it; `bulk`, `kinds` -> its tables; `own(id)` -> this device wrote that entry; `keys()` -> the space's keys, the current one first; `baseOf(uri)` -> the place's carrier before its
 * names are sealed, or null where each key has a box of its own; `label(uri)` -> what the place is called; `off()` -> this device removes nothing (a mirror, a closed space); `records` -> where files' keys are kept
 * (file-record.mjs: names, forReading, remove), or null where every file is under the key made from the space's.
 */
export function makeReaper({ view, bulk, kinds, own, keys, baseOf = () => null, label = (uri) => uri, off = () => false, records = null }) {
  const names = new Map(), fixed = new Set();   // `key hash` -> the name;  places that have said they do not remove files: not asked again while the app is open
  let seen = { is: null, dead: new Map() };
  // read again only when the log has grown or a tombstone has been verified since: this is asked at every pass
  const dead = () => { const v = view(); let tombs = 0; for (const e of v) if (e.op === TOMB && e.ok) tombs++; const is = `${v.length} ${tombs}`; if (seen.is !== is) seen = { is, dead: deadHashes(v, { bulk, kinds, own }) }; return seen.dead; };
  const nameOf = async (k, hash) => { const id = `${k} ${hash}`; if (!names.has(id)) names.set(id, await blobNameUnder(k, hash)); return names.get(id); };
  const recordListed = (k, hash, listed) => !!records && records.names(k, hash).some((n) => listed.has(n));
  const keysFor = async (carrier, k, hash, listed) => (records ? records.forReading(carrier, k, hash, listed) : { key: await N.importKey(await N.deriveFileKeyHex(k, hash)), ring: null });

  /** remove, through one carrier and under one key, whatever it lists of `hashes`: the files and their records. Resolves to how many files it held; throws what the place threw. */
  async function clear(carrier, keyHex, hashes, listed) {
    const found = [], recorded = new Set();
    for (const hash of hashes) {
      const name = await nameOf(keyHex, hash); if (listed.has(name)) found.push({ hash, name });
      if (recordListed(keyHex, hash, listed)) recorded.add(hash);
    }
    if (!found.length && !recorded.size) return 0;
    if (typeof carrier.del !== 'function') throw Object.assign(new Error('this place has no delete'), { status: 405 });
    let refused = null;
    for (const { hash, name } of found) {
      const head = await carrier.get(name);
      let pieces = [];
      if (head) { const k = await keysFor(carrier, keyHex, hash, listed); pieces = await N.piecesOf(k.key, name, head, k.ring); }
      try { for (const p of pieces) await carrier.del(p); await carrier.del(name); }
      catch (e) { if (!refusesDeletes(e)) throw e; refused = e; }   // it keeps files: the record below can still go
    }
    for (const hash of recorded) await records.remove(carrier, keyHex, hash);   // last: until the file's own objects are gone, this is what finds their pieces
    if (refused) throw refused;
    if (!found.length) return 0;
    const after = new Set(await carrier.list());
    if (found.some((f) => after.has(f.name))) throw Object.assign(new Error('it said yes and still has it'), { kept: true });
    return found.length;
  }

  async function one(r, hashes) {
    const row = { uri: r.uri, name: label(r.uri), state: 'not-there' };
    try {
      const ring = await keys(); if (!ring.length) return row;
      let found = await clear(r.raw, ring[0], hashes, new Set(await r.raw.list()));
      const base = baseOf(r.uri);
      if (base) for (const k of ring.slice(1)) { const c = N.sealedBlobNames(base, N.nameSealer(k)); found += await clear(c, k, hashes, new Set(await c.list())); }
      if (found) row.state = 'removed';
    } catch (e) {
      row.state = refusesDeletes(e) ? 'not-allowed' : noAnswer(e) ? 'unreachable' : 'failed';
      if (row.state === 'not-allowed') fixed.add(r.uri);
    }
    return row;
  }

  const places = (routes) => (routes || []).filter((r) => r && r.raw && !r.direct && !r.live && !String(r.uri).startsWith('file:'));
  return {
    /** behind a sync pass, for one route it is visiting. `listed`: the names it just said it holds, under the current key. Costs nothing unless one of them is of a file deleted for good. */
    async at(r, listed) {
      if (off() || !places([r]).length) return null;
      const all = dead(); if (!all.size) return null;
      const ring = await keys(); if (!ring.length) return null;
      let any = false;   // a place that keeps files is not asked again for one, and is still asked to let a file's record go
      for (const hash of all.keys()) if ((!fixed.has(r.uri) && listed.has(await nameOf(ring[0], hash))) || recordListed(ring[0], hash, listed)) { any = true; break; }
      return any ? one(r, [...all.keys()]) : null;
    },
    /** now, for the entries just deleted for good: { files, places: [{ uri, name, state }] }. `files` is how many hashes those entries took with them; with none, no place is asked. */
    async report(routes, ids) {
      const want = new Set(ids || []), hashes = [...dead()].filter(([, by]) => by.some((id) => want.has(id))).map(([hash]) => hash);
      if (off() || !hashes.length) return { files: 0, places: [] };
      return { files: hashes.length, places: await Promise.all(places(routes).map((r) => one(r, hashes))) };
    },
  };
}

// a mail account's delete is a move to that account's trash (mailstore.mjs)
const TRASHES = new Set(['outlook', 'jmap', 'gmail']);
/** what the screen says after a delete for good: one line per place that held it, then the one thing that is true wherever it was. Nothing at all when there was nothing at any place. */
export function deleteLines(result) {
  const out = [], places = (result && result.places) || [];
  if (!result || !result.files || !places.length) return out;
  for (const p of places) {
    if (p.state === 'removed') out.push(TRASHES.has(String(p.uri).split(':')[0]) ? `Moved to the trash at ${p.name}.` : `Removed from ${p.name}.`);
    else if (p.state === 'not-allowed') out.push(`${p.name} does not let files be removed. Its copy stays, locked.`);
    else if (p.state === 'unreachable') out.push(`${p.name} could not be reached. It is removed there when this device reaches it.`);
    else if (p.state === 'failed') out.push(`${p.name} did not remove it. It will be tried again.`);
  }
  out.push('A copy someone already took stays sealed.');
  return out;
}
