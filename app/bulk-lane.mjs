// bulk-lane.mjs: THE LARGE-FILE LANE. A space has two ways for bytes to travel.
//   the small lane  records, notes, ordinary files, and the index that says what a file is and where its pieces are: to every place and device, as always (engine.mjs routes)
//   this lane       the pieces of large files: only to storage the person owns (bulk-places.mjs), with no limit on how much
// They share no code path: a piece of this lane is never put in the space's file store, so no route, commons, pulse, redundancy pass or connected device is ever offered one, and it is never held in memory
// with the space. Every number is in limits.mjs LANES.
//
// WHAT THE LOG HOLDS, for a file of any size: one `file+` with `big: { v, step, k, fp, at }`, and one `keep=` for each further copy. Not a list of pieces: a piece's name follows from the file and its number, so the
// index of a 2 TB file is as small as that of a 30 MB one. `at` is where it lives, [{ id, kind, label }], and holds no address and no sign-in.
// KEYS. Each file's key is made from a random key `k`, which is content that can be deleted for good (engine.mjs contentKey): it is not in the log, and travels as a sealed key object on the small lane. A large file has
// one of its own; small files share one (LANES.filesPerKey), so that a photo library does not put a key object for each photo on a relay. A change of the space's key does not touch the pieces: nothing is sent again.
// A PIECE is sealed under the file's key and bound to the file and its number, so whoever keeps it can read, swap or reorder nothing. Its bytes are the same at every place, so a second copy is moved as it is.
//
// YIELDING. One piece at a time. Before each: wait for the small lane to be idle; keep to a share of the time; stop on a connection the person pays for by use, until they say otherwise. A small change made here stops a
// piece that still has long to go (once for each piece, so that a person who types all day does not stop a file for ever).
//
// COPIES. A file that is not wholly at any place is "not stored yet"; at one, "one copy"; the word backed up is never used of either. Two places of one company are one copy (repack.mjs operatorOf), and so are two folders of one computer: an outside drive or a folder a cloud keeps in step
// may well be a second one, but nothing here can tell, and it is better to count too few.
//
// NOT MEASURED against any real service: this has run against stand-ins only (test/bulk-lane.test.mjs, test/bulk-places.test.mjs).
import { LANES } from './limits.mjs';
import { makeLineShare } from './hyphae/line-share.mjs'; import { beatsShuffleNull } from './commons-dmd.mjs';
import * as SEAL from './keys/seg-figure/sealed.mjs';
import { KINDS, isKind, openPlace } from './bulk-places.mjs';
import { operatorOf } from './repack.mjs';
import { deadSet } from './history.mjs';

const te = new TextEncoder(), td = new TextDecoder();
const HEX64 = /^[0-9a-f]{64}$/, ID = /^[rbd]:[0-9a-f]{8,16}$/;   // regex-ok: a hash, a place's id
const hex = (u) => [...new Uint8Array(u)].map((b) => b.toString(16).padStart(2, '0')).join('');
const digest = async (x) => new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', typeof x === 'string' ? te.encode(x) : x));
const random = (n) => hex(globalThis.crypto.getRandomValues(new Uint8Array(n)));
const whole = (n) => Number.isSafeInteger(n);

/** what an entry says of a large file, or null when it says nothing that can be used: anyone who can write here wrote it, so a size or a piece count that could not be is not believed */
export function bigOf(body) {
  const b = body && body.big; if (!b || b.v !== 1 || !HEX64.test(body.hash) || !HEX64.test(b.k)) return null;
  if (!whole(body.size) || body.size < 1 || !whole(b.step) || b.step < 65536 || b.step > 16 * 1024 * 1024) return null;
  const pieces = Math.ceil(body.size / b.step); return pieces > LANES.mostPieces ? null : { pieces, step: b.step, k: b.k };
}
export const placeOf = (p) => (p && ID.test(p.id) && isKind(p.kind) ? { id: p.id, kind: p.kind, label: String(p.label || KINDS[p.kind]).slice(0, 80), ...(typeof p.on === 'string' && ID.test(p.on) ? { on: p.on } : {}) } : null);   // `on`: the device a folder was picked on

/** which lane a file goes by: 'small' when the shared network may carry it, 'big' when it is over the size, or when the space has used the room files have there. `used`: bytes of files this space already has in the small lane */
export const laneFor = (size, used = 0) => (size > LANES.sharedFile || (size > 0 && used + size > LANES.sharedSpace) ? 'big' : 'small');

/** the large files a log names, kept up as it grows: an added entry costs that entry, a deletion reads the log again */
export function bigIndex(view, { dead: isDead = true } = {}) {
  let n = 0, last = null, files = new Map(), byPrint = new Map(), small = 0, smalls = new Map();
  const add = (e) => {
    const b = e.body; if (!b) return;
    if (e.op === 'file+') {
      const g = bigOf(b);
      if (!g) { if (!b.big && typeof b.hash === 'string' && !smalls.has(b.hash)) { const s = whole(b.size) && b.size > 0 ? b.size : 0; smalls.set(b.hash, s); small += s; } return; }
      const f = files.get(b.hash); if (f) return;   // the first word on a file stands
      const made = { hash: b.hash, eid: e.id, name: String(b.name || ''), type: String(b.type || ''), size: b.size, ws: b.ws, by: e.writer, ...g, places: new Map() };
      for (const p of (Array.isArray(b.big.at) ? b.big.at : []).slice(0, 16)) { const x = placeOf(p); if (x) made.places.set(x.id, x); }
      files.set(b.hash, made); if (typeof b.big.fp === 'string') byPrint.set(b.big.fp, b.hash);
    } else if (e.op === 'keep=' && files.has(b.hash)) {
      const f = files.get(b.hash);
      for (const p of (Array.isArray(b.at) ? b.at : []).slice(0, 16)) { const x = placeOf(p); if (x) f.places.set(x.id, x); }
      for (const id of Array.isArray(b.left) ? b.left : []) f.places.delete(id);
    }
  };
  const read = () => {
    const v = view();
    if (n && (v.length < n || v[n - 1] !== last)) n = 0;
    for (let i = n; i < v.length; i++) if (v[i].op === 'retract' || v[i].op === 'tomb+') { n = 0; break; }
    if (n === v.length && n) return;
    if (!n) { files = new Map(); byPrint = new Map(); smalls = new Map(); small = 0; const dead = isDead ? deadSet(v) : new Set(); for (const e of v) if (!dead.has(e.id)) add(e); }
    else for (let i = n; i < v.length; i++) add(v[i]);
    n = v.length; last = v[n - 1];
  };
  return { get files() { read(); return files; }, get byPrint() { read(); return byPrint; }, get smallBytes() { read(); return small; } };
}

export const amount = (n) => { const u = ['bytes', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1024 && i < 4) { n /= 1024; i++; } return `${i && n < 10 ? n.toFixed(1) : Math.round(n)} ${u[i]}`; };
export const list = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** how many copies these places are: folders on one computer are one, and so are two accounts at one company */
export const copiesOf = (at) => new Set(at.map((p) => (p.kind === 'device' || p.kind === 'folder' ? p.on || p.id : p.kind === 'server' || p.kind === 'webdav' || p.kind === 's3' || p.kind === 'azure' ? p.id : operatorOf(`${p.kind}:`) || p.kind))).size;

/**
 * the lane of one space. Everything it needs is handed in, so that it can be run without one:
 *   view()                 the log, as the engine shapes it
 *   append(op, body)       write an entry
 *   keys                   { make(id) -> 32 bytes, get(id) -> 32 bytes or null }
 *   secrets                { get(name) -> bytes, put(name, bytes) }   this device's own, sealed
 *   own()                  [{ id, kind, label, config }]: the space's routes that are the person's own storage
 *   device                 { id, label, folder }: this device as a place; `folder` null where there is nowhere to keep one
 *   quiet()                is the small lane idle?
 *   net()                  { metered, slow }: what is known of the connection
 *   line                   how much of the connection this lane may use (hyphae/line-share.mjs); the engine tells it how long its small requests take
 */
export function makeBulkLane({ view, append, keys, secrets, own = () => [], device = { id: '', label: 'This device', folder: null }, quiet = () => true, net = connection, line = makeLineShare({ beats: beatsShuffleNull }), open = openPlace, changed = () => {}, limits = {},
  sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); }), now = () => Date.now() }) {
  const L = { ...LANES, ...limits }, index = bigIndex(view), jobs = new Map(), opened = new Map(), listeners = new Set([changed]);
  let mine = null, running = null, shut = false, anyNet = false, pause = 0, flying = null;
  const tell = () => { for (const f of listeners) { try { f(); } catch (e) { /* a listener must not stop a file */ } } };
  const loadJson = async (name, or) => { try { const b = await secrets.get(name); return b ? JSON.parse(td.decode(b)) : or; } catch (e) { return or; } };
  const saveJson = (name, v) => secrets.put(name, te.encode(JSON.stringify(v)));

  // ---- places: the person's own storage this device can reach -----------------------------------------------------------------
  const loaded = (async () => { mine = await loadJson('big-places', []); anyNet = !!(await loadJson('big-any-net', false)); journal = await loadJson('big-jobs', {}); group = await loadJson('big-key', null); })();
  let journal = {}, group = null;
  /** every place a large file can go from here: { id, kind, label } */
  const known = () => {
    const out = new Map();
    for (const p of [...own(), ...(mine || []), ...(device.folder && device.id ? [{ id: device.id, kind: 'device', label: device.label, on: device.id }] : [])]) if (!out.has(p.id)) out.set(p.id, p);
    return out;
  };
  const adapter = (id) => {
    const p = known().get(id); if (!p) return null;
    const sig = JSON.stringify(p.config || null), had = opened.get(id); if (had && had.sig === sig) return had.at;
    const at = open(p.kind, p.config, p.kind === 'device' ? { folder: device.folder } : {});   // the private folder is this device's alone: no other place may be given it
    opened.set(id, { sig, at }); return at;
  };
  const tagOf = async (placeId, hash) => hex(await digest(`foldbase-big-name/1|${placeId}|${hash}`)).slice(0, 32);   // another name at each place, so two of them cannot be matched by it
  /** storage the person has just signed in to. Its sign-in stays on this device. Where a file already lives at a place of this kind, one piece is asked for: if this is that account, it is that place and not a new one.
   *  `as`: the id of a place whose sign-in stopped working, to be given a new one. */
  async function addPlace({ kind, label = KINDS[kind], config, as = null }) {
    await loaded; if (!isKind(kind) || kind === 'device') throw new Error('that is not a place for large files');
    const at = open(kind, config, {}), seen = new Set(known().keys()); let id = null;
    if (at.free) await at.free();   // a server that does not take large files says so now, not at the first piece
    for (const f of index.files.values()) for (const p of f.places.values()) if (!id && !as && p.kind === kind && !seen.has(p.id) && !(kind === 'folder' && p.on === device.id && known().has(p.id))) { seen.add(p.id); try { if (await at.get(await tagOf(p.id, f.hash), 0)) { id = p.id; label = p.label; } } catch (e) { /* not this one */ } }
    if (as) {
      const p = mine.find((x) => x.id === as && x.kind === kind); if (!p) throw new Error('that place is not on this device');
      const f = [...index.files.values()].find((x) => x.places.has(as)); if (f && !await at.get(await tagOf(as, f.hash), 0)) throw new Error('That is another place: your files are not in it.');
      p.config = config; opened.delete(as); await saveJson('big-places', mine); await lane.carryOn(); tell(); return as;
    }
    for (const probes of also) for (const { place: p, name, i } of probes()) if (!id && p.kind === kind && !seen.has(p.id)) { seen.add(p.id); try { if (await at.get(await tagOf(p.id, name), i)) { id = p.id; label = p.label; } } catch (e) { /* not this one */ } }
    const same = mine.find((p) => p.kind === kind && JSON.stringify(p.config) === JSON.stringify(config)); if (same) return same.id;
    id ||= `b:${random(8)}`; mine = [...mine, { id, kind, label, config, ...(kind === 'folder' && device.id ? { on: device.id } : {}) }]; await saveJson('big-places', mine); tell(); kick(); return id;
  }
  async function forgetPlace(id) { await loaded; mine = mine.filter((p) => p.id !== id); opened.delete(id); await saveJson('big-places', mine); tell(); }

  // ---- keys ---------------------------------------------------------------------------------------------------------------------
  const fileKey = async (k, hash) => { const raw = await keys.get(k); return raw ? digest(`foldbase-big-key/1|${hex(raw)}|${hash}`) : null; };
  async function keyFor(size) {
    if (size >= L.ownKey) { const k = random(32); await keys.make(k); return k; }
    if (!group || group.n >= L.filesPerKey) { const k = random(32); await keys.make(k); group = { k, n: 0 }; }
    group.n++; await saveJson('big-key', group); return group.k;
  }
  const bound = (hash, i) => `big|${hash}|${i}`;

  // ---- the queue ----------------------------------------------------------------------------------------------------------------
  const save = () => { const keep = {}; for (const j of jobs.values()) if (j.kind === 'copy' || j.woven) keep[j.id] = { id: j.id, kind: j.kind, hash: j.hash, to: j.to, done: j.done, last: j.last || null }; journal = keep; return saveJson('big-jobs', keep); };
  const stop = (say, how = {}) => Object.assign(new Error(say), { say, ...how });
  const plain = (e, label) => (e.status === 507 ? `${label} is full.` : e.code === 'needs-permission' ? `Press Continue to let Foldbase use ${label} again.` : e.status === 401 || e.status === 403 || e.code === 'signed-out' ? `Sign in to ${label} again to carry on.` : `${label} is not answering. It will carry on by itself.`);
  /** wait for our turn: small things first, then our share of the time, and not at all on a connection the person pays for by use */
  async function turn() {
    const n = net() || {}; if (n.metered && !anyNet) throw stop('Waiting for Wi-Fi.', { wait: 60_000, metered: true });
    if (pause) { const p = pause; pause = 0; await sleep(p); }
    for (const until = now() + L.quietWait; (reading > 0 || !quiet()) && now() < until && !shut;) await sleep(25);
    if (shut) throw stop('closed');
  }
  const rest = (took, size) => { const n = net() || {}, s = n.slow || took > L.slowPiece ? L.slowShare : L.share; pause = line.ended(took, s, size); };
  let typical = 0, reading = 0;   // reading: pieces a person is waiting for, of a file that is open. What is asked for goes first: a file is not there until it is read, and then only the part that is
  // one piece at a time in all: large files and big folders (big-folder.mjs) take turns
  let after = Promise.resolve(); const send = (...a) => { const mine = after.then(() => sendNow(...a)); after = mine.catch(() => {}); return mine; };
  async function sendNow(at, tag, i, bytes) {
    for (let again = false; ; again = true) {
      const ctl = new AbortController(), t0 = now(); flying = again ? null : { ctl, t0 }; line.began(); let over = false;
      try { await at.put(tag, i, bytes, { signal: ctl.signal }); const took = now() - t0; typical = typical ? typical * 0.7 + took * 0.3 : took; rest(took, bytes.length); over = true; return; }
      catch (e) { if (!over) { line.ended(0, L.share); over = true; } if (!ctl.signal.aborted || shut) throw e; flying = null; await turn(); }   // stopped for a small change: that has gone, and this goes again, to the end
      finally { flying = null; }
    }
  }
  /** what a big folder needs of this lane (big-folder.mjs): the same places, the same turns, the same names that no two places share. `name` stands where a file's hash does. */
  const also = [];
  const gear = {
    loaded, stop, plain, places: known, probes: also, busy: () => shut,
    async put(placeId, name, i, bytes) { await turn(); const at = adapter(placeId); if (!at) throw stop('Connect it again to carry on.', { needsPlace: true }); await send(at, await tagOf(placeId, name), i, bytes); },
    nameAt: (placeId, name) => tagOf(placeId, name),
    async ask(placeId, call, name, ...a) { const at = adapter(placeId); if (!at) throw stop('It is not connected on this device.', { needsPlace: true }); return call === 'free' ? (at.free ? at.free() : null) : at[call](await tagOf(placeId, name), ...a); },
  };
  /** a small change was made here (engine.mjs): what is under way makes way for it, if it still has long to go */
  function small() { if (flying && typical - (now() - flying.t0) > L.worthStopping) flying.ctl.abort(); }

  /** one piece of a job, sealed: cut from the file here, or taken as it is from a place that has it */
  async function pieceFor(job, f, i) {
    if (job.kind === 'copy') { const key = await fileKey(f.k, f.hash); if (!key) throw stop('The key of this file is not on this device yet.', { wait: L.retry[2] }); const b = await fetchPiece(f, i, job.to, key, true); if (!b) throw stop('None of the places that have it can be reached from here.', { wait: L.retry[2] }); return b; }
    if (!job.file) throw stop('Choose the file again to carry on.', { needsFile: true });
    let plainBytes; try { plainBytes = new Uint8Array(await job.file.slice(i * f.step, Math.min(f.size, (i + 1) * f.step)).arrayBuffer()); } catch (e) { throw stop('The original could not be read. Choose the file again to carry on.', { needsFile: true }); }
    if (plainBytes.length !== Math.min(f.step, f.size - i * f.step)) throw stop('The original changed while it was being copied. Add it again.', { over: true });
    job.last = { i, h: hex(await digest(plainBytes)) };
    return SEAL.seal(plainBytes, job.key, bound(f.hash, i));
  }
  async function work(job) {
    const f = job.about, at = adapter(job.to), label = job.label;
    if (!at) throw stop(`Sign in to ${label} to carry on.`, { needsPlace: true });
    if (job.kind === 'up' && !(job.key ||= await fileKey(f.k, f.hash))) throw stop('The key of this file is not on this device yet.', { wait: L.retry[2] });
    const tag = await tagOf(job.to, f.hash);
    for (let i = job.done; i < f.pieces; i++) {
      await turn(); if (job.cancelled) return;
      if (job.woven && !index.files.has(f.hash)) throw stop('It is in the Trash.', { wait: 60_000 });   // put back, it goes on; deleted for good, it is cancelled (erase)
      const sealed = await pieceFor(job, f, i); if (job.cancelled) return;
      await send(at, tag, i, sealed); job.done = i + 1; job.tries = 0; job.why = '';
      if (job.done % L.journalEvery === 0 && f.pieces > 1) await save();
      tell();
    }
    // DONE ONLY WHEN IT IS THERE: the place is asked for the pieces it has, what it does not list is sent again, and the first, the middle and the last are read back and opened. Not every piece is read back: that would be the whole file again
    const have = f.pieces > 1 ? await at.have(tag) : null;
    if (have) { let next = 0; for (const [a, b] of [...have, [f.pieces, f.pieces]]) { for (; next < a; next++) { await turn(); await send(at, tag, next, await pieceFor(job, f, next)); } next = b + 1; } }
    for (const i of new Set([0, f.pieces >> 1, f.pieces - 1])) {
      const b = await at.get(tag, i), key = job.key || await fileKey(f.k, f.hash), ok = b && (!key || await SEAL.open(b, key, bound(f.hash, i)).catch(() => null));
      if (!ok) { job.done = Math.min(job.done, i); throw stop(`${label} did not give back what was put there. Trying again.`, { wait: L.retry[1] }); }
    }
    if (job.cancelled) return;
    const place = placeOf(known().get(job.to) || { id: job.to, kind: job.placeKind, label });
    if (job.woven) await append('keep=', { hash: f.hash, nodes: [...new Set([...(index.files.get(f.hash)?.places.keys() || []), job.to])], at: [place] });
    else { await append('file+', job.entry([place])); job.woven = true; }
    jobs.delete(job.id); await save(); job.finish({ hash: f.hash }); tell();
  }
  // smallest first, as in the small lane, so that one long file does not keep the others waiting
  const next = () => { let best = null; const t = now(); for (const j of jobs.values()) if (!j.cancelled && !j.held && j.until <= t && (!best || j.about.size < best.about.size)) best = j; return best; };
  function kick() {
    if (running || shut) return running;
    running = (async () => {
      await loaded;
      for (let j; !shut && (j = next());) {
        j.moving = true; tell();
        try { await work(j); }
        catch (e) {
          if (shut) return;
          j.tries = (j.tries || 0) + 1; j.why = e.say || plain(e, j.label); j.metered = !!e.metered; j.signIn = !!e.needsPlace || e.status === 401 || e.status === 403 || e.code === 'signed-out';
          if (e.needsFile || e.needsPlace || e.over || e.status === 401 || e.status === 403 || e.code === 'signed-out' || e.code === 'needs-permission') j.held = true;   // until the person does something
          else j.until = now() + (e.wait || (e.status === 507 ? L.retry.at(-1) : L.retry[Math.min(j.tries, L.retry.length) - 1]));
          if (e.over) j.over = true;
        } finally { j.moving = false; tell(); }
      }
    })().finally(() => {
      running = null; if (shut) return;
      const waiting = [...jobs.values()].filter((j) => !j.held && !j.cancelled); if (waiting.length) { const t = setTimeout(kick, Math.max(50, Math.min(...waiting.map((j) => j.until)) - now())); t.unref?.(); }
    });
    return running;
  }
  function enqueue(j) {
    const p = known().get(j.to) || {}; let finish; const done = new Promise((r) => { finish = r; });
    const job = { done: 0, until: 0, why: '', placeKind: p.kind, label: p.label || 'that place', ...j, id: `${j.hash}|${j.to}`, finish, finished: done };
    jobs.set(job.id, job); kick(); return job;
  }

  /** the same file, met again: its size and its first and last 64 KB. Not a proof that two files are one, only enough to find what was begun or is already here */
  async function print(file) {
    const n = 65536, part = async (a, b) => hex(await digest(new Uint8Array(await file.slice(a, b).arrayBuffer())));
    return hex(await digest(`${file.name}|${file.size}|${await part(0, n)}|${await part(Math.max(0, file.size - n), file.size)}`)).slice(0, 32);
  }
  const lane = {
    gear, limits: L, laneFor: (size) => laneFor(size, index.smallBytes), smallBytes: () => index.smallBytes,
    /** a large file, or null: { hash, name, type, size, pieces, places } */
    info: (hash) => index.files.get(hash) || null,
    has: (hash) => index.files.has(hash),
    files: () => [...index.files.values()],
    /** all of them, by hash: for whoever asks about many, since each question looks at the log's length first */
    all: () => index.files,
    places: () => [...known().values()].map(({ id, kind, label }) => ({ id, kind, label })),
    ready: loaded, addPlace, forgetPlace, small,
    /**
     * add a large file at a place. `file` is a File, or anything with { name, size, type, slice(a, b).arrayBuffer() }: only one piece of it is ever in memory. Resolves once it has a place in the queue, to
     * { hash, same? , finished }. A file of several pieces is in the log at once, so that other devices see it; a small one when it is there, in one entry.
     */
    async add(file, { ws, to, entry = {} }) {
      await loaded; if (!known().has(to)) throw new Error('choose where it should live');
      const fp = await print(file), had = index.byPrint.get(fp), f = had && index.files.get(had);
      if (f) {
        const begun = [...jobs.values()].find((j) => j.kind === 'up' && j.hash === had), left = journal[`${had}|${begun ? begun.to : to}`] || Object.values(journal).find((x) => x.hash === had && x.kind === 'up');
        if (f.places.size && !begun && !left) return { hash: had, same: true, finished: Promise.resolve({ hash: had }) };
        const j = begun || enqueue({ kind: 'up', hash: had, to: left ? left.to : to, about: f, woven: true, held: true, done: left ? left.done : 0, last: left ? left.last : null });
        const p = j.last && new Uint8Array(await file.slice(j.last.i * f.step, Math.min(f.size, (j.last.i + 1) * f.step)).arrayBuffer());
        if (p && hex(await digest(p)) !== j.last.h) j.done = 0;   // not what was sent before: from the beginning, under the same key
        Object.assign(j, { file, held: false, until: 0, why: '' }); kick(); return { hash: had, resumed: j.done, finished: j.finished };
      }
      if (!file.size) throw new Error('this file is empty');
      const hash = random(32), step = L.piece, pieces = Math.ceil(file.size / step), k = await keyFor(file.size);
      const body = (at) => ({ ...entry, ws, hash, name: file.name, size: file.size, type: file.type || '', big: { v: 1, step, k, fp, at } });
      const about = { hash, name: file.name, type: file.type || '', size: file.size, step, pieces, k, places: new Map() };
      if (pieces > 1) await append('file+', body([]));
      const j = enqueue({ kind: 'up', hash, to, about, file, woven: pieces > 1, entry: body }); if (j.woven) await save();
      return { hash, finished: j.finished };
    },
    /** one more copy, at another place, through this device. The pieces are moved as they are, so not even the file's key is needed */
    async copy(hash, to) {
      await loaded; const f = index.files.get(hash); if (!f) throw new Error('there is no such file here');
      if (!f.places.size) throw new Error('it is still being stored for the first time'); if (f.places.has(to)) return { finished: Promise.resolve({ hash }) };
      if (!known().has(to)) throw new Error('choose where the copy should live');
      const j = jobs.get(`${hash}|${to}`) || enqueue({ kind: 'copy', hash, to, about: f, woven: true, done: journal[`${hash}|${to}`]?.done || 0 }); await save(); return { finished: j.finished };
    },
    /** keep it on this device as well: on its disk, never in memory */
    keepHere: (hash) => { if (!device.folder) throw new Error('This browser has nowhere to keep it.'); return lane.copy(hash, device.id); },
    /** take one copy away. The last one goes only when the file is deleted: with none, nothing would be left */
    async leave(hash, id) {
      const f = index.files.get(hash); if (!f || !f.places.has(id)) return false; if (f.places.size < 2) throw new Error('This is the only copy. Add another first, or delete the file.');
      const at = adapter(id); if (!at) throw new Error(`Sign in to ${f.places.get(id).label} first.`);
      await append('keep=', { hash, nodes: [...f.places.keys()].filter((x) => x !== id), left: [id] }); await at.drop(await tagOf(id, hash), f.pieces); return true;
    },
    /** stop storing it. What was sent is taken away; the entry is for the caller to withdraw */
    async cancel(hash) { for (const j of [...jobs.values()]) if (j.hash === hash) { j.cancelled = true; jobs.delete(j.id); j.finish({ hash, cancelled: true }); if (flying) flying.ctl.abort(); try { await adapter(j.to)?.drop(await tagOf(j.to, hash), j.done + 1); } catch (e) { /* its key goes with the entry */ } } await save(); tell(); },
    /** the files of these entries (ids) were deleted for good: their pieces are taken from every place this device can reach. -> [{ hash, name, state }] with state 'removed' | 'unreachable' | 'failed'.
     *  Typed gap: a place out of reach now is not asked again later; what it holds cannot be opened once the file's own key is destroyed (a file under LANES.ownKey shares its key, and is only as gone as its pieces are) */
    async erase(ids) {
      await loaded; const out = [], want = new Set(ids), alive = index.files, files = [...bigIndex(view, { dead: false }).files.values()].filter((f) => want.has(f.eid) && !alive.has(f.hash));
      for (const f of files) { await lane.cancel(f.hash); for (const p of f.places.values()) { let state = 'removed'; try { const at = adapter(p.id); if (!at) state = 'unreachable'; else await at.drop(await tagOf(p.id, f.hash), f.pieces); } catch (e) { state = 'failed'; } out.push({ hash: f.hash, name: p.label, state }); } }
      return out;
    },
    /** go on with a job the person has just made possible, or over any connection when they say so */
    async carryOn({ anyConnection } = {}) { if (anyConnection !== undefined) { anyNet = !!anyConnection; await saveJson('big-any-net', anyNet); } for (const j of jobs.values()) if (!j.over && (j.kind === 'copy' || j.file)) { j.held = false; j.until = 0; } kick(); },
    /** what is under way: [{ hash, name, to, done (0 to 1), moving, why, needsFile, held, signIn }] */
    jobs: () => [...jobs.values()].map((j) => ({ hash: j.hash, name: j.about.name, size: j.about.size, to: j.label, done: j.done / j.about.pieces, moving: !!j.moving, why: j.why, metered: !!j.metered, copy: j.kind === 'copy', held: !!j.held, needsFile: j.kind === 'up' && !j.file, place: j.to, signIn: !!j.signIn })),
    /** where a file stands, in words a person reads: { state, copies, line, action } where state is 'storing' | 'elsewhere' | 'one' | 'more' and action is 'second-copy' where there is one */
    standing(hash) {
      const f = index.files.get(hash); if (!f) return null;
      const at = [...f.places.values()], name = (p) => (p.id === device.id ? 'this device' : p.label), j = [...jobs.values()].find((x) => x.hash === hash);
      const copies = copiesOf(at);
      const going = j ? `${Math.floor(100 * j.done / f.pieces)}% copied to ${j.label}.${j.why ? ` ${j.why}` : ''}` : '';
      if (!copies) return j ? { state: 'storing', copies, line: `Not stored yet. ${going} Keep the original until this finishes.` } : { state: 'elsewhere', copies, line: 'Not stored yet. The device that added it has not finished copying it.' };
      const said = `${copies === 1 ? `One copy, ${at.length < 2 ? 'in one place' : at.every((p) => p.on) ? 'on one computer' : 'at one company'}: ` : `${copies} copies: `}${list(at.map(name))}.`;
      return copies === 1 ? { state: 'one', copies, line: `${said}${j ? ` ${going}` : ' If that is lost, so is the file.'}`, ...(j ? {} : { action: 'second-copy' }) } : { state: 'more', copies, line: `${said}${j ? ` ${going}` : ''}` };
    },
    /** read a file from where it lives: { name, type, size, read(from, to) }. Only the pieces that cover what is asked are fetched; the last few stay in memory. Throws with `gap` 'no-copy' or 'no-key', in words */
    async open(hash) {
      await loaded; const f = index.files.get(hash); if (!f) return null;
      const gap = (g, why) => Object.assign(new Error(why), { gap: g });
      if (!f.places.size) throw gap('no-copy', 'It is not stored yet: the device that added it has not finished copying it.');
      if (![...f.places.keys()].some((id) => known().has(id))) throw gap('no-copy', whereItIs(f));
      const key = await fileKey(f.k, hash); if (!key) throw gap('no-key', 'Its key has not reached this device yet.');
      const cache = new Map();
      const piece = (i) => {
        let p = cache.get(i); if (p) { cache.delete(i); cache.set(i, p); return p; }
        reading++; small(); p = fetchPiece(f, i, null, key).finally(() => { reading--; }).then((b) => { if (!b) throw gap('no-copy', whereItIs(f)); return b; });
        cache.set(i, p); p.catch(() => cache.delete(i)); if (cache.size > L.heldPieces) cache.delete(cache.keys().next().value); return p;
      };
      return { name: f.name, type: f.type, size: f.size, pieces: f.pieces, async read(from, to) {
        const a = Math.max(0, from), b = Math.min(f.size, to); if (b <= a) return new Uint8Array(0);
        const out = new Uint8Array(b - a);
        for (let i = Math.floor(a / f.step); i * f.step < b; i++) { const bytes = await piece(i), start = i * f.step; out.set(bytes.subarray(Math.max(0, a - start), Math.min(bytes.length, b - start)), Math.max(0, start - a)); }
        return out;
      } };
    },
    /** one piece of a file exactly as a place holds it: { at, bytes, plain } (`plain`: the same piece opened, null where its key is not here), or null where the place does not have it.
     *  The last piece, as it is the smallest: these are up to LANES.piece long, and may come over a phone's connection */
    async look(hash, id) {
      await loaded; const f = index.files.get(hash), at = adapter(id); if (!f || !at) return null;
      const i = f.pieces - 1, tag = await tagOf(id, hash), bytes = await at.get(tag, i); if (!bytes) return null;
      const key = await fileKey(f.k, hash); return { at: `${tag}/${i}`, bytes, plain: key && await SEAL.open(bytes, key, bound(hash, i)) };
    },
    onChange(f) { listeners.add(f); return () => listeners.delete(f); },
    /** how much of the connection large files take just now, and whether they give way */
    line: () => line.how(),
    async close() { shut = true; if (flying) flying.ctl.abort(); try { await running; } catch (e) { /* closing */ } },
  };
  const whereItIs = (f) => { const away = [...f.places.values()].filter((p) => !known().has(p.id)), folders = away.filter((p) => p.kind === 'folder'), clouds = away.filter((p) => p.kind !== 'device' && p.kind !== 'folder'); return clouds.length ? `It lives in ${list(clouds.map((p) => p.label))}. Sign in there on this device to open it.` : folders.length ? `It lives in ${list(folders.map((p) => p.label))} on another computer. If a cloud keeps that folder in step, choose the same folder on this device; otherwise add a copy somewhere else, from there.` : away.length ? `It is kept only on ${list(away.map((p) => p.label))}. Add a copy somewhere else, from there, to open it here.` : `${list([...f.places.values()].map((p) => p.label))} is not answering.`; };
  const speed = new Map();   // place -> how long a piece takes from it, lately
  /** a piece, opened with its key (or as the place holds it, with `raw`: opened all the same, so that only what is truly locked is ever passed on). This device first, then whichever has been quickest; one that fails, or gives what does not open, is passed over */
  async function fetchPiece(f, i, not, key, raw = false) {
    const ids = [...f.places.keys()].filter((id) => id !== not && known().has(id)).sort((a, b) => (b === device.id) - (a === device.id) || (speed.get(a) ?? 0) - (speed.get(b) ?? 0));
    for (const id of ids) {
      const t0 = now(); let b = null;
      try { const held = await adapter(id).get(await tagOf(id, f.hash), i); b = held && await SEAL.open(held, key, bound(f.hash, i)); if (b && b.length !== Math.min(f.step, f.size - i * f.step)) b = null; if (b && raw) b = held; } catch (e) { b = null; }
      speed.set(id, (speed.get(id) ?? now() - t0) * 0.7 + (b ? now() - t0 : 15_000) * 0.3); if (b) return b;
    }
    return null;
  }
  // what was under way when this device last closed: a copy goes on by itself, a file being added waits for the person to choose it again (a page cannot keep hold of a file)
  loaded.then(() => { if (shut) return; for (const x of Object.values(journal)) { const f = index.files.get(x.hash); if (!f || jobs.has(x.id) || f.places.has(x.to)) continue; enqueue({ kind: x.kind, hash: x.hash, to: x.to, about: f, woven: true, done: x.done, last: x.last, ...(x.kind === 'up' ? { held: true, why: 'Choose the file again to carry on.' } : {}) }); } tell(); }, () => {});
  return lane;
}

/** what this browser says of its connection. Safari, Firefox and Node say nothing: there, only how long pieces take is known (LANES.slowPiece) */
export function connection(c = globalThis.navigator && globalThis.navigator.connection) { return c ? { metered: !!c.saveData || c.type === 'cellular', slow: ['slow-2g', '2g', '3g'].includes(c.effectiveType) } : {}; }
