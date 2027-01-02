// browser-store: a pharos STORE (the seam in core.mjs) that persists encrypted, over any backend. Portable: WebCrypto and plain JS only.
// Everything is encrypted at rest by default, with no setup and no plaintext mode (there is no option that turns it off).
//
//   const store = await openBrowserStore({ name, backend, passphrase? });   // backend: idbBackend() in a browser, memoryBackend() in tests
//   const h = pharos.open(name, { writer, store });                         // an ordinary pharos handle
//   await store.flush();    await store.refresh();    store.report();
//
// How it works: the working copy is in memory, so the seam stays synchronous (list/stat/read/append). An append is queued and persisted as one
// encrypted CHUNK (AES-256-GCM, random 96-bit IV, authenticated with the store name, the opaque stream id and the chunk's sequence number, so
// chunks cannot be moved, swapped or replayed). Persisting is asynchronous and never silent: report().unpersisted counts what is not saved yet,
// flush() rejects with the real error, and the data stays in memory for the next flush. Stream names are stored as opaque ids (HMAC), and the real
// name travels inside each encrypted chunk, so writer names are not in the clear either.
//
// Keys: by default a random device key that cannot be exported, kept next to the data. That does NOT protect against reading the files: on
// 2026-12-14 (exploratory, one run) its raw bytes were read from Chromium's IndexedDB files, so a copy of the profile opens the store. Nor against
// someone using the unlocked profile or a compromised page. addPassphrase() moves a store from the device key to a passphrase. With a passphrase, the keys come from PBKDF2 and are
// not stored at all, so the data is unreadable without it. Not hidden: how many chunks there are, their sizes and timing.
// Two tabs: each writes only its own streams (give each tab its own writer id); a chunk is create-only, so two stores writing the SAME stream
// fail loudly instead of overwriting. refresh() reads other stores' chunks; listen() wires it to cross-tab notifications.
import { PharosError } from './core.mjs';

const te = new TextEncoder(), td = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;
const hex = (u8) => [...new Uint8Array(u8)].map((b) => b.toString(16).padStart(2, '0')).join('');
const concat = (parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const fail = (code, msg) => new PharosError(code, msg);

// ---- backends --------------------------------------------------------------------------------------------------
/** in-memory backend with fault injection, for tests. Same async contract as idbBackend. */
export function memoryBackend() {
  const chunks = new Map(), meta = {}; let failPut = null, failLeft = 0;
  const sorted = (s) => [...(chunks.get(s) || new Map()).values()].sort((a, b) => a.seq - b.seq);
  return {
    async streams() { return [...chunks.keys()]; },
    async chunks(stream, fromSeq = 1) { return sorted(stream).filter((c) => c.seq >= fromSeq); },
    kind: 'memory',
    async putChunk(stream, seq, record, { replace = false } = {}) { if (failPut && failLeft-- > 0) throw failPut; const m = chunks.get(stream) || chunks.set(stream, new Map()).get(stream); if (m.has(seq) && !replace) throw fail('EXISTS', `chunk ${seq} of this stream already exists`); m.set(seq, { seq, record }); },
    async getMeta(k) { return meta[k]; },
    async getOrCreateMeta(k, make) { if (!(k in meta)) meta[k] = await make(); return meta[k]; },
    async putMeta(k, v) { meta[k] = v; },
    // what a change of key needs (addPassphrase): removing a whole stream and a meta entry, and listing the meta entries
    async deleteStream(stream) { chunks.delete(stream); },
    async deleteMeta(k) { delete meta[k]; },
    async metaKeys() { return Object.keys(meta); },
    // test hooks
    streamsSync: () => [...chunks.keys()], chunksSync: sorted, metaSync: () => meta, failNextPut(e, times = 1) { failPut = e; failLeft = times; }, dropChunk(stream, seq) { chunks.get(stream).delete(seq); },
  };
}

/** true when IndexedDB is actually reachable (private browsing and some browsers hide or refuse it). */
export function idbAvailable() { try { return typeof indexedDB !== 'undefined' && !!indexedDB; } catch (e) { return false; } }

// ---- IndexedDB after a write that failed (a full disk) ----
// Chromium keeps an origin's IndexedDB in one LevelDB. A write that fails part way leaves half a record at the end of its log, and the next opening goes
// on writing after it: those writes are answered "done" and read back, and at the next start the log does not check out and the whole of the origin's
// IndexedDB is thrown away, the keys of every store with it (measured, tools/upstream/full-disk/README.md). What mends it is for LevelDB to move on to
// a new log, which it does when more than its 4 MB buffer has been written. So after such a failure nothing is written, by either backend, until that is done.
const DOUBT = 'pharos-idb-doubt'; let doubt = false, asked = null, mending = null;
const locally = (fn) => { try { return fn(globalThis.localStorage); } catch (e) { return null; } };
const doubtFile = async (fn) => { try { return await fn(await navigator.storage.getDirectory()); } catch (e) { return null; } };
/** a write failed part way. Said in two places as well, so that a reload or a new start still knows (as far as a full disk lets it) */
const inDoubt = () => { doubt = true; mendSoon(); locally((l) => l.setItem(DOUBT, '1')); return doubtFile((d) => d.getFileHandle(DOUBT, { create: true })); };
const doubted = async () => doubt || !!locally((l) => l.getItem(DOUBT)) || !!await (asked ||= doubtFile((d) => d.getFileHandle(DOUBT)));
async function mend() {
  const ask = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const o = indexedDB.open('pharos-mend', 1); o.onupgradeneeded = () => o.result.createObjectStore('b'); const d = await ask(o);
  const write = (fn) => new Promise((res, rej) => { const t = d.transaction('b', 'readwrite'); fn(t.objectStore('b')); t.oncomplete = () => res(); t.onabort = () => rej(t.error || new Error('the device could not write')); });
  try {
    for (let n = 0; n < 2; n++) await write((b) => { for (let i = 0; i < 144; i++) b.put(new Uint8Array(32000), i); });   // 4.6 MB each, in records small enough to go through the log
    await write((b) => b.clear());   // this write waits until the first buffer is in a file of its own, and the old log is let go
  } finally { d.close(); }
  await ask(indexedDB.deleteDatabase('pharos-mend')).catch(() => {});
  doubt = false; asked = Promise.resolve(null); locally((l) => l.removeItem(DOUBT)); await doubtFile((r) => r.removeEntry(DOUBT));
}
/** before a write: IndexedDB is sound, or is made so; rejects while it cannot be */
async function sound() {
  if (!idbAvailable() || !await doubted()) return;
  const run = async () => { if (await doubted()) await mend(); };
  mending ||= (typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request('pharos-mend', run) : run()).finally(() => { mending = null; });
  return mending;
}

/** in a while, whether or not anything is written, and again until there is room: what was saved before the disk was full depends on it too */
let mendTimer = null;
function mendSoon(ms = 3000) { if (mendTimer) return; mendTimer = setTimeout(() => { mendTimer = null; sound().catch(() => mendSoon(30000)); }, ms); if (mendTimer.unref) mendTimer.unref(); }

/** IndexedDB backend (browser). One database per store name: chunks keyed [stream, seq] (add-only, so a second writer is an error), plus meta. */
export function idbBackend(dbName = 'pharos') {
  const open = () => new Promise((res, rej) => { if (!idbAvailable()) return rej(fail('NO_IDB', 'IndexedDB is not available in this browser context')); const r = indexedDB.open(dbName, 1); r.onupgradeneeded = () => { r.result.createObjectStore('chunks', { keyPath: ['stream', 'seq'] }); r.result.createObjectStore('meta'); }; r.onsuccess = () => { const d = r.result; d.onclose = () => { dbp = null; inDoubt(); }; res(d); }; r.onerror = () => { dbp = null; inDoubt(); rej(r.error); }; });   // closed by the browser, not by us: a write failed, here or beside us
  let dbp = null; const db = () => (dbp ||= open());
  const once = async (store, mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(store, mode); let out; Promise.resolve(fn(t.objectStore(store), t)).then((v) => { out = v; }).catch(rej); t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }); };
  const tx = async (store, mode, fn) => {
    if (mode === 'readwrite') await sound();
    try { return await once(store, mode, fn); } catch (e) {
      if (!e || e.name !== 'InvalidStateError') { if (mode === 'readwrite' && (!e || e.name === 'AbortError' || e.name === 'UnknownError')) await inDoubt(); throw e; }   // not a quota or a clash: those write nothing
      // the connection was closed under us: once more, on a new one
      dbp = null; await inDoubt(); if (mode === 'readwrite') await sound(); return once(store, mode, fn);
    }
  };
  const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return {
    async streams() { return tx('chunks', 'readonly', async (s) => { const all = await req(s.getAllKeys()); return [...new Set(all.map((k) => k[0]))]; }); },
    async chunks(stream, fromSeq = 1) { return tx('chunks', 'readonly', async (s) => (await req(s.getAll(IDBKeyRange.bound([stream, fromSeq], [stream, Infinity])))).map((r) => ({ seq: r.seq, record: r.record }))); },
    kind: 'idb', sound,
    async putChunk(stream, seq, record, { replace = false } = {}) { try { await tx('chunks', 'readwrite', (s) => req(replace ? s.put({ stream, seq, record }) : s.add({ stream, seq, record }))); } catch (e) { if (e && e.name === 'ConstraintError') throw fail('EXISTS', `chunk ${seq} of this stream already exists`); throw e; } },
    async getMeta(k) { return tx('meta', 'readonly', (s) => req(s.get(k))); },
    async getOrCreateMeta(k, make) { const made = await make(); return tx('meta', 'readwrite', async (s) => { const have = await req(s.get(k)); if (have !== undefined) return have; await req(s.put(made, k)); return made; }); },
    async putMeta(k, v) { return tx('meta', 'readwrite', (s) => req(s.put(v, k))); },
    async deleteStream(stream) { return tx('chunks', 'readwrite', (s) => req(s.delete(IDBKeyRange.bound([stream, -Infinity], [stream, Infinity])))); },
    async deleteMeta(k) { return tx('meta', 'readwrite', (s) => req(s.delete(k))); },
    async metaKeys() { return tx('meta', 'readonly', (s) => req(s.getAllKeys())); },
  };
}


/** true if this device can use the Origin Private File System from the page (a real write is probed: private modes and some browsers refuse) */
export async function opfsAvailable() {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.getDirectory) return false;
    const root = await navigator.storage.getDirectory(); const d = await root.getDirectoryHandle('pharos-probe', { create: true });
    // a file of its own for each probe: with one name for all, two tabs (or two calls) at once took the file from under each other, and the loser said "not here"
    const name = `probe-${hex(globalThis.crypto.getRandomValues(new Uint8Array(8)))}`;
    const f = await d.getFileHandle(name, { create: true }); if (!f.createWritable) return false;
    const w = await f.createWritable(); await w.write(new Uint8Array([1, 2, 3])); await w.close();
    const back = new Uint8Array(await (await f.getFile()).arrayBuffer()); await d.removeEntry(name).catch(() => {});
    return back.length === 3 && back[2] === 3;
  } catch (e) { return false; }
}

/**
 * OPFS backend: each chunk is one file, <store>/<stream id>/<seq>, holding iv + ciphertext. Key material (a non-extractable CryptoKey cannot be
 * written to a file) stays in IndexedDB, in a separate small database. A per-stream Web Lock makes "create only if absent" atomic across tabs.
 * A crash mid-write can leave one torn file: it fails authentication, is reported as damaged, and the store replaces it on the next save.
 */
export function opfsBackend(dbName = 'pharos') {
  const metaDb = idbBackend(`${dbName}-meta`);
  const locked = (key, fn) => (typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request(`pharos:${dbName}:${key}`, fn) : fn());
  let rootp = null; const root = () => (rootp ||= navigator.storage.getDirectory().then((r) => r.getDirectoryHandle(`pharos-${dbName}`, { create: true })));
  const streamDir = async (stream, create) => (await root()).getDirectoryHandle(stream, { create });
  const readFile = async (h) => { const b = new Uint8Array(await (await h.getFile()).arrayBuffer()); return { iv: b.slice(0, 12), ct: b.slice(12) }; };
  return {
    kind: 'opfs', sound,
    async streams() { const out = []; for await (const [name, h] of (await root()).entries()) if (h.kind === 'directory') out.push(name); return out; },
    async chunks(stream, fromSeq = 1) {
      let dir; try { dir = await streamDir(stream, false); } catch (e) { if (gone(e)) return []; throw e; }   // a failed read is said, never shown as an empty store
      const out = []; for await (const [name, h] of dir.entries()) { const seq = Number(name); if (h.kind === 'file' && Number.isInteger(seq) && seq >= fromSeq) out.push({ seq, record: await readFile(h) }); }
      return out.sort((a, b) => a.seq - b.seq);
    },
    async putChunk(stream, seq, record, { replace = false } = {}) {
      await sound();   // the key of these files is in IndexedDB
      return locked(stream, async () => {
        const dir = await streamDir(stream, true);
        let exists = true; try { await dir.getFileHandle(String(seq)); } catch (e) { if (!gone(e)) throw e; exists = false; }
        if (exists && !replace) throw fail('EXISTS', `chunk ${seq} of this stream already exists`);
        const f = await dir.getFileHandle(String(seq), { create: true }); const w = await f.createWritable();
        await w.write(concat([record.iv, record.ct])); await w.close();
      });
    },
    async deleteStream(stream) { return locked(stream, async () => { try { await (await root()).removeEntry(stream, { recursive: true }); } catch (e) { if (!e || e.name !== 'NotFoundError') throw e; } }); },
    getMeta: (k) => metaDb.getMeta(k), getOrCreateMeta: (k, make) => metaDb.getOrCreateMeta(k, make), putMeta: (k, v) => metaDb.putMeta(k, v),
    deleteMeta: (k) => metaDb.deleteMeta(k), metaKeys: () => metaDb.metaKeys(),
  };
}

const gone = (e) => !!e && e.name === 'NotFoundError';   // not there, as against could not be read
/** does this device already hold `dbName` in OPFS? In IndexedDB? (false where that cannot be asked) */
async function opfsHolds(dbName) { try { await (await navigator.storage.getDirectory()).getDirectoryHandle(`pharos-${dbName}`); return true; } catch (e) { return idbHolds(`${dbName}-meta`); } }   // or its keys are here, which only an OPFS store keeps apart
async function idbHolds(dbName) { try { return (await indexedDB.databases()).some((d) => d.name === dbName); } catch (e) { return false; } }

/**
 * where `dbName` is kept: where it already is, and for a new one the best this device offers (OPFS when it works, otherwise IndexedDB).
 * One failed probe never opens the other, empty place instead of the one that holds the data. Returns { backend, kind }.
 */
export async function autoBackend(dbName = 'pharos') {
  // OPFS keeps its key material in a small IndexedDB database, so it needs IndexedDB too.
  if (idbAvailable() && (await opfsHolds(dbName) || (!await idbHolds(dbName) && await opfsAvailable()))) return { backend: opfsBackend(dbName), kind: 'opfs' };
  if (idbAvailable()) return { backend: idbBackend(dbName), kind: 'idb' };
  return { backend: memoryBackend(), kind: 'memory' };
}

/** ask the browser not to evict this origin's storage; true if granted (it may prompt, so call it from a user action or at first write) */
export async function requestPersistence() { try { return !!(navigator.storage && navigator.storage.persist && await navigator.storage.persist()); } catch (e) { return false; } }

// ---- keys ------------------------------------------------------------------------------------------------------
const AES = { name: 'AES-GCM', length: 256 };
async function deriveFromPassphrase(passphrase, salt, iterations) {
  const base = await subtle().importKey('raw', te.encode(passphrase), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, 512));
  return { aes: await subtle().importKey('raw', bits.slice(0, 32), AES, false, ['encrypt', 'decrypt']), mac: await subtle().importKey('raw', bits.slice(32), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']) };
}
async function newDeviceKeys() { return { aes: await subtle().generateKey(AES, false, ['encrypt', 'decrypt']), mac: await subtle().generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign']) }; }
const aad = (name, stream, seq) => te.encode(`pharos-store/1|${name}|${stream}|${seq}`);
async function seal(key, name, stream, seq, plain) { const iv = globalThis.crypto.getRandomValues(new Uint8Array(12)); const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aad(name, stream, seq) }, key, plain)); return { iv, ct }; }
async function unseal(key, name, stream, seq, rec) { return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: rec.iv, additionalData: aad(name, stream, seq) }, key, rec.ct)); }
const streamId = async (mac, name, stream) => hex(new Uint8Array(await subtle().sign('HMAC', mac, te.encode(`pharos-store/1|${name}|${stream}`))).slice(0, 16));

// ---- a change of key (addPassphrase) -----------------------------------------------------------------------------------------------------------
// Every tab of one store takes this lock: shared to write under the device key, exclusive to change the key, so no tab writes under the old key
// while the new one is put in place. Where there are no Web Locks (node), one process has one tab and the in-store turn (inTurn) is enough.
const keyLock = (name, mode, fn) => (typeof navigator !== 'undefined' && navigator.locks && navigator.locks.request ? navigator.locks.request(`pharos-key:${name}`, { mode }, fn) : fn());
const REKEY_OPS = ['deleteStream', 'deleteMeta', 'metaKeys'];
/**
 * A change of key that stopped part way (a closed tab, a crash) is finished if it got past its one switch (keymode = passphrase), and undone if it
 * did not. Neither needs a key: finishing moves what was staged into place and removes the device key and the old copies; undoing removes what
 * was staged. Safe to run again after any stop of its own.
 */
async function settleRekey(backend) {
  const r = await backend.getMeta('rekey'); if (!r) return;
  if (await backend.getMeta('keymode') === 'passphrase') {
    for (const k of r.staged) { const v = await backend.getMeta(`rekey:${k}`); if (v !== undefined) { await backend.putMeta(k, v); await backend.deleteMeta(`rekey:${k}`); } }
    await backend.deleteMeta('devicekeys');
    for (const id of r.old) await backend.deleteStream(id);
  } else {
    for (const id of r.new) await backend.deleteStream(id);
    for (const k of r.staged) await backend.deleteMeta(`rekey:${k}`);
  }
  await backend.deleteMeta('rekey');
}

/**
 * true if this place holds entries and not the key they were made with (the browser lost it): they cannot be opened, and a new key would make the
 * place look empty. Keys are always made before the first entry, so the entries are looked at first. A file with nothing in it is not an entry.
 */
export async function keyLost(backend) {
  if (await backend.getMeta('keymode') !== undefined) return false;
  const held = (await keyless(backend)).held;
  return held && await backend.getMeta('keymode') === undefined && await backend.getMeta('devicekeys') === undefined;
}
async function keyless(backend) {
  const empty = []; for (const id of await backend.streams()) { if ((await backend.chunks(id)).some((c) => c.record.ct.length)) return { held: true, empty }; empty.push(id); }
  return { held: false, empty };
}

// ---- the store -------------------------------------------------------------------------------------------------
export async function openBrowserStore({ name = 'pharos', backend, passphrase, iterations = 600000, encrypt, unsafePlaintext } = {}) {
  if (encrypt === false || unsafePlaintext) throw fail('NO_PLAINTEXT', 'persisted stores are always encrypted: there is no plaintext mode');
  if (!backend) throw fail('NO_BACKEND', 'openBrowserStore needs a backend (idbBackend() in a browser)');
  const canRekey = REKEY_OPS.every((k) => typeof backend[k] === 'function');
  if (canRekey && await backend.getMeta('rekey') !== undefined) await keyLock(name, 'exclusive', () => settleRekey(backend));
  let mode = await backend.getMeta('keymode');
  let keys;
  if (mode === undefined) {
    if (await keyLost(backend)) throw fail('NO_KEY', 'The key to what is saved here is gone from this device, so it cannot be read. Nothing was changed');
    // what a first save on a full disk left: files with nothing in them, under names the new key does not make. Under the lock, as no tab writes before there is a key
    if (canRekey) await keyLock(name, 'exclusive', async () => { if (await backend.getMeta('keymode') === undefined) for (const id of (await keyless(backend)).empty) await backend.deleteStream(id); });
    if (passphrase) {
      const salt = globalThis.crypto.getRandomValues(new Uint8Array(16)); keys = await deriveFromPassphrase(passphrase, salt, iterations);
      const check = await seal(keys.aes, name, '_check', 0, te.encode('pharos-ok'));
      await backend.getOrCreateMeta('keymode', async () => 'passphrase'); await backend.getOrCreateMeta('salt', async () => salt); await backend.getOrCreateMeta('iterations', async () => iterations); await backend.getOrCreateMeta('check', async () => check);
    } else { keys = await backend.getOrCreateMeta('devicekeys', newDeviceKeys); await backend.getOrCreateMeta('keymode', async () => 'device'); }
  } else if (mode === 'passphrase') {
    if (!passphrase) throw fail('NEEDS_PASSPHRASE', 'this store needs a passphrase');
    keys = await deriveFromPassphrase(passphrase, await backend.getMeta('salt'), await backend.getMeta('iterations'));
    try { await unseal(keys.aes, name, '_check', 0, await backend.getMeta('check')); } catch (err) { throw fail('WRONG_PASSPHRASE', 'wrong passphrase'); }
  } else { keys = await backend.getMeta('devicekeys'); if (!keys) throw fail('NO_KEY', 'the device key for this store is missing: the data cannot be read'); }
  if (mode === undefined) mode = passphrase ? 'passphrase' : 'device';

  const streams = new Map();   // stream name -> { bytes: Uint8Array, id, nextSeq, known: Set<seq> , chunks: number }
  const queue = new Map();     // stream name -> [Uint8Array] not yet persisted
  const damaged = [], gaps = []; let lastError = null, flushing = null, scheduled = false; const watchers = new Set();
  // A change of key (addPassphrase). `retired`: another tab gave this store a password, so this tab's key is the old one and it writes nothing more.
  // `rekeying`: this tab is giving it one (secrets wait for it; secrets already being written are let finish first). `unfinished`: the switch was
  // made but removing the old copies stopped, so the staged copy of a secret is the one to read until the next open finishes it (settleRekey).
  let retired = false, rekeying = null, unfinished = false; const rekeyWatchers = new Set(), secretWrites = new Set();
  const retire = () => { if (retired) return; retired = true; clearTimeout(retryTimer); for (const w of rekeyWatchers) try { w(); } catch (e) { /* a watcher must not break the store */ } };
  const REKEYED = () => fail('REKEYED', 'this space was given a password in another tab: open it again with the password');
  /** before writing under the device key: no other tab has changed the key. Refused, and the store retired, if one has. */
  const stillMine = async () => { if (retired) throw REKEYED(); if (mode === 'device' && canRekey && await backend.getMeta('keymode') !== 'device') { retire(); throw REKEYED(); } };
  const underDeviceKey = (fn) => (mode === 'device' && canRekey ? keyLock(name, 'shared', fn) : fn());
  // A stream is a buffer with room to spare (`buf`, of which `len` bytes are the stream). An append fills the room and, when it is full, copies once into one twice as large, so the cost of an append does not
  // follow the size of the stream (it used to copy the whole stream into a new array every time: 25% of a write at 4,000 entries). Nothing outside reads `buf` beyond `len`.
  const grab = (n) => { let s = streams.get(n); if (!s) streams.set(n, s = { buf: new Uint8Array(0), len: 0, id: null, nextSeq: 1, seen: new Set(), stamp: 0 }); return s; };
  const fill = (s, bytes) => {
    const need = s.len + bytes.length;
    if (need > s.buf.length) { const bigger = new Uint8Array(Math.max(need, s.buf.length * 2, 1024)); bigger.set(s.buf.subarray(0, s.len)); s.buf = bigger; }
    s.buf.set(bytes, s.len); s.len = need;
  };

  async function ingest(streamIdHex, recs) {
    const bySeq = new Map(); let nameOf = null;
    for (const c of recs) {
      try {
        const plain = await unseal(keys.aes, name, streamIdHex, c.seq, c.record);
        const len = (plain[0] << 8) | plain[1]; const nm = td.decode(plain.subarray(2, 2 + len)); nameOf = nm; bySeq.set(c.seq, { nm, bytes: plain.subarray(2 + len) });
      } catch (err) { damaged.push({ stream: streamIdHex, seq: c.seq, why: 'decrypt failed: tampered, moved, or wrong key' }); }
    }
    for (const [seq, { nm, bytes }] of [...bySeq].sort((a, b) => a[0] - b[0])) {
      const s = grab(nm); s.id = streamIdHex; if (s.seen.has(seq)) continue; s.seen.add(seq); fill(s, bytes); s.stamp++; s.nextSeq = Math.max(s.nextSeq, seq + 1);
    }
    return nameOf;
  }
  async function load(fromScratch) {
    for (const id of await backend.streams()) {
      const known = [...streams.values()].find((s) => s.id === id); const from = known ? Math.max(...known.seen, 0) + 1 : 1;
      const recs = await backend.chunks(id, from); if (!recs.length) continue;
      await ingest(id, recs);
    }
    // gaps: a missing sequence number is reported (its entries may still exist elsewhere), later chunks are still used
    gaps.length = 0;
    for (const s of streams.values()) { if (!s.id) continue; const top = Math.max(...s.seen, 0); const missing = []; for (let i = 1; i <= top; i++) if (!s.seen.has(i)) missing.push(i); if (missing.length) gaps.push({ stream: s.id, missing }); }
  }
  await load(true);
  if (backend.sound) mendSoon();   // a disk that was full last time

  async function persist() {
    for (const [nm, parts] of [...queue]) {
      if (!parts.length) continue;
      const taken = parts.length;                                 // snapshot: appends that arrive while this save is in flight stay queued for the next one
      const s = grab(nm); const id = s.id || (s.id = await streamId(keys.mac, name, nm));
      const body = concat(parts.slice(0, taken)); const nb = te.encode(nm); const plain = concat([new Uint8Array([nb.length >> 8, nb.length & 255]), nb, body]);
      const seq = s.nextSeq;                                   // claim the next number; a clash means another store owns this stream
      const rec = await seal(keys.aes, name, id, seq, plain);
      try { await backend.putChunk(id, seq, rec); }            // create-only: throws EXISTS if another writer got there first
      catch (e) {
        if (!e || e.code !== 'EXISTS') throw e;
        const there = (await backend.chunks(id, seq)).find((c) => c.seq === seq);
        let readable = true; try { await unseal(keys.aes, name, id, seq, there.record); } catch (err) { readable = false; }
        if (readable) throw e;                                 // a real chunk by another writer: refuse, never overwrite
        await backend.putChunk(id, seq, rec, { replace: true }); // an unreadable leftover (a torn write): safe to replace
      }
      s.seen.add(seq); s.nextSeq = seq + 1; queue.set(nm, queue.get(nm).slice(taken));
    }
  }
  let retries = 0, retryTimer = null;
  // a background save that fails is retried with backoff (and stays visible in report() until it succeeds): a transient error heals, a persistent one is never silent
  const schedule = () => { if (scheduled) return; scheduled = true; queueMicrotask(() => { scheduled = false; flush().then(() => { retries = 0; }, () => { clearTimeout(retryTimer); if (retired) return; retryTimer = setTimeout(schedule, Math.min(30000, 200 * 2 ** retries++)); if (retryTimer.unref) retryTimer.unref(); }); }); };
  // every write of chunks, and a change of key, takes its turn here: one at a time, in order
  const inTurn = (fn) => (flushing = (flushing || Promise.resolve()).catch(() => {}).then(fn));
  function flush() {
    const run = async () => { try { await underDeviceKey(async () => { await stillMine(); await persist(); }); lastError = null; } catch (e) { lastError = e; throw (e && e.code === 'EXISTS' ? fail('EXISTS', `another writer already owns this stream (${e.message}); give each tab its own writer id`) : e); } };
    return inTurn(run).then(() => { if (store._announce) store._announce(); });
  }

  /** the change of key itself, in its turn and under the exclusive lock (addPassphrase) */
  async function rekey(pass) {
    if (await backend.getMeta('keymode') !== 'device') { retire(); throw REKEYED(); }   // another tab got there first
    while (secretWrites.size) await Promise.all([...secretWrites].map((p) => p.catch(() => {})));
    await persist(); await load(false);   // what this tab still had queued, and what other tabs wrote
    const salt = globalThis.crypto.getRandomValues(new Uint8Array(16)), next = await deriveFromPassphrase(pass, salt, iterations);
    const old = await backend.streams(), plan = [];
    for (const [nm, s] of streams) {
      if (!s.seen.size) continue;   // nothing of it is saved yet: it is saved under the new key when its turn comes
      const queued = (queue.get(nm) || []).reduce((n, p) => n + p.length, 0), saved = s.buf.slice(0, s.len - queued);   // queued bytes follow under the new key
      plan.push({ s, nm, saved, id: await streamId(next.mac, name, nm) });
    }
    const secrets = [];
    for (const k of await backend.metaKeys()) if (typeof k === 'string' && k.startsWith('secret:')) { const rec = await backend.getMeta(k); if (rec != null) secrets.push([k, rec]); }
    await backend.putMeta('rekey', { v: 1, old, new: plan.map((p) => p.id), staged: ['salt', 'iterations', 'check', ...secrets.map(([k]) => k)] });   // first: a stop anywhere after this is finished or undone
    try {
      for (const p of plan) { const nb = te.encode(p.nm); await backend.putChunk(p.id, 1, await seal(next.aes, name, p.id, 1, concat([new Uint8Array([nb.length >> 8, nb.length & 255]), nb, p.saved])), { replace: true }); }
      for (const [k, rec] of secrets) {
        let plain; try { plain = await unseal(keys.aes, name, k, 0, rec); } catch (err) { throw fail('BAD_SECRET', `secret "${k.slice(7)}" does not open under this device's key, so it cannot be carried over`); }
        await backend.putMeta(`rekey:${k}`, await seal(next.aes, name, k, 0, plain));
      }
      await backend.putMeta('rekey:salt', salt); await backend.putMeta('rekey:iterations', iterations);
      await backend.putMeta('rekey:check', await seal(next.aes, name, '_check', 0, te.encode('pharos-ok')));
      await backend.putMeta('keymode', 'passphrase');   // THE switch: from here the store opens only with the passphrase
    } catch (e) { try { await settleRekey(backend); } catch (err) { /* the next open undoes it */ } throw e; }
    keys = next; mode = 'passphrase'; gaps.length = 0;
    for (const s of streams.values()) { s.id = null; s.seen = new Set(); s.nextSeq = 1; }
    for (const p of plan) { p.s.id = p.id; p.s.seen = new Set([1]); p.s.nextSeq = 2; }
    try { await settleRekey(backend); unfinished = false; } catch (e) { unfinished = true; lastError = e; }
    return { finished: !unfinished };
  }

  const store = {
    id: `browser:${name}`, dir: null,
    ensure() {},
    list() { return [...streams.keys()].sort(); },
    stat(n) { const s = streams.get(n); if (!s) throw new Error(`no stream ${n}`); return { size: s.len, gen: 0, stamp: s.stamp }; },
    read(n, from, to) { const s = streams.get(n); return s.buf.slice(from, to === undefined ? s.len : Math.min(to, s.len)); },   // a copy of the range, never of the spare room
    append(n, bytes) { const s = grab(n); fill(s, bytes); s.stamp++; (queue.get(n) || queue.set(n, []).get(n)).push(new Uint8Array(bytes)); schedule(); },
    /** what the disk itself holds of a stream, still sealed: { kind, id, chunks: [{ seq, record }] }, `id` being the name it has there. null when nothing of it is saved yet. Opens nothing and changes nothing */
    async onDisk(n) { const s = streams.get(n); if (!s || !s.id) return null; return { kind: backend.kind || 'custom', id: s.id, chunks: await backend.chunks(s.id) }; },
    watch(cb) { watchers.add(cb); return () => watchers.delete(cb); },
    flush,
    /** keep a small secret (an account seed, a token) encrypted beside the data, bound to its name; null if absent */
    async putSecret(secretName, bytes) {
      while (rekeying) await rekeying.catch(() => {});
      const k = `secret:${secretName}`;
      const p = underDeviceKey(async () => { await stillMine(); await backend.putMeta(k, await seal(keys.aes, name, k, 0, bytes)); if (unfinished) await backend.deleteMeta(`rekey:${k}`); });
      secretWrites.add(p); try { await p; } finally { secretWrites.delete(p); }
    },
    async getSecret(secretName) { while (rekeying) await rekeying.catch(() => {}); let rec = unfinished ? await backend.getMeta(`rekey:secret:${secretName}`) : undefined; if (rec === undefined) rec = await backend.getMeta(`secret:${secretName}`); if (rec === undefined) return null; try { return await unseal(keys.aes, name, `secret:${secretName}`, 0, rec); } catch (err) { throw fail('BAD_SECRET', `secret "${secretName}" failed to decrypt: tampered, moved, or wrong key`); } },
    /** stop background retries and cross-tab listening */
    close() { clearTimeout(retryTimer); },
    /** read what other stores have written since (their chunks), into memory */
    async refresh() { if (retired || rekeying) return; if (mode === 'device' && canRekey && await backend.getMeta('keymode') !== 'device') return retire(); const before = [...streams.values()].reduce((n, s) => n + s.len, 0); await load(false); if ([...streams.values()].reduce((n, s) => n + s.len, 0) !== before) for (const w of watchers) try { w(); } catch (e) { /* a watcher must not break refresh */ } },
    /** call refresh() whenever another tab announces a write (BroadcastChannel); returns a stop function */
    listen(channelName = `pharos:${name}`) { if (typeof BroadcastChannel === 'undefined') return () => {}; const bc = new BroadcastChannel(channelName); bc.onmessage = () => { store.refresh().catch(() => {}); }; store._announce = () => { try { bc.postMessage(1); } catch (e) { /* closed */ } }; return () => { store._announce = null; bc.close(); }; },
    /**
     * Put a password on a store that has none. Everything is sealed again under keys made from it (PBKDF2, as when a store is made with one), and the
     * device key kept beside the data is deleted with the copies it opens. One switch decides (keymode): a stop before it leaves the store as it was,
     * a stop after it is finished by the next open. Resolves { finished }: false means the password holds but removing the old copies stopped, and the
     * next open removes them. What the device's own storage keeps of deleted records until it compacts is not in this code's reach.
     */
    async addPassphrase(pass) {
      if (typeof pass !== 'string' || !pass) throw fail('NEEDS_PASSPHRASE', 'a passphrase is needed');
      if (mode !== 'device') throw fail('HAS_PASSPHRASE', 'this store already has a passphrase');
      if (!canRekey) throw fail('NO_REKEY', 'this backend cannot remove what it holds, so its key cannot be changed');
      if (retired) throw REKEYED();
      if (rekeying) throw fail('BUSY', 'a passphrase is already being added');
      const job = inTurn(() => keyLock(name, 'exclusive', () => rekey(pass)));
      rekeying = job;
      try { const out = await job; if (store._announce) store._announce(); return out; } finally { rekeying = null; }
    },
    /** called once if another tab gives this store a password: this tab holds the old key, writes nothing more, and should open the store again */
    onRekeyed(cb) { rekeyWatchers.add(cb); return () => rekeyWatchers.delete(cb); },
    report() { const pending = [...queue.values()].reduce((n, parts) => n + parts.length, 0); return { encrypted: true, backend: backend.kind || 'custom', keymode: mode, retired, streams: streams.size, unpersisted: pending, damaged: damaged.slice(), gaps: gaps.slice(), lastError: lastError && String(lastError.message || lastError) }; },
  };
  return store;
}
