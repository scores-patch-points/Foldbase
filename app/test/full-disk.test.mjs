// full-disk.test.mjs: what is called saved opens at the next start, also after the disk was full, and entries whose key is gone are never shown as an empty store (tools/upstream/full-disk/README.md).
// The IndexedDB here is made up, with the behaviour measured on Android: a write that fails closes every connection and leaves the log torn; later writes are answered and read back;
// if the log is still torn at the next start, all of IndexedDB is gone; once two buffers of 4 MB have been written, the torn log is no longer used.
// What would show it wrong: "saved" said of what the next start cannot open; a new key beside entries it cannot open; a mending when nothing failed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as NEW from '../vendor/pharos/browser-store.mjs';
import * as OLD from '../../tools/upstream/full-disk/fixtures/browser-store-before-full-disk.mjs';

const err = (name) => Object.assign(new Error(name), { name }), tick = () => new Promise((r) => setImmediate(r)), te = new TextEncoder(), td = new TextDecoder();
const BUFFER = 4 * 1024 * 1024;
function phone() {
  const P = { full: false, torn: false, after: false, mem: 0, rounds: 0, written: 0, dbs: new Map(), conns: new Set(), local: new Map() };
  const later = (r, fn) => setImmediate(() => { try { r.result = fn(); r.onsuccess && r.onsuccess({ target: r }); } catch (e) { r.error = e; r.onerror && r.onerror({ target: r }); } });
  const fail = () => { P.torn = true; for (const c of [...P.conns]) { c.shut = true; P.conns.delete(c); setImmediate(() => c.onclose && c.onclose()); } };
  const commit = (n) => {   // LevelDB: a write that finds the buffer full moves on to a new log, and waits for the buffer before it to be in a file
    if (P.full) { fail(); throw err('AbortError'); }
    if (P.mem > BUFFER) { P.mem = 0; if (++P.rounds >= 2) { P.torn = false; P.after = false; } }
    P.mem += n; P.written += n; if (P.torn) P.after = true;
  };
  const size = (v) => (v && v.ct ? v.ct.length + 60 : v && v.byteLength) || 60, keyOf = (k) => JSON.stringify(k);
  P.indexedDB = {
    databases: async () => [...P.dbs.keys()].map((name) => ({ name })),
    deleteDatabase(name) { const r = {}; later(r, () => { commit(60); P.dbs.delete(name); }); return r; },
    open(name) {
      const r = {}; setImmediate(() => {
        const made = !P.dbs.has(name), db = P.dbs.get(name) || new Map();
        const c = { shut: false, createObjectStore: (n, o = {}) => db.set(n, { path: o.keyPath, rows: new Map() }), close() { c.shut = true; P.conns.delete(c); },
          transaction(sn, mode) {
            if (c.shut) throw err('InvalidStateError');
            const t = {}, { path, rows } = db.get(sn), work = new Map(rows); let open = 0, bytes = 0;
            const op = (fn) => { const q = {}; open++; setImmediate(() => { try { q.result = fn(); q.onsuccess && q.onsuccess(); } catch (e) { t.dead = e; q.error = e; q.onerror && q.onerror(); } setImmediate(done); }); return q; };
            const done = () => { if (--open) return; if (t.dead) return t.onabort && t.onabort(); try { if (mode === 'readwrite' && bytes) { commit(bytes); rows.clear(); for (const [k, v] of work) rows.set(k, v); } } catch (e) { t.error = e; return t.onabort && t.onabort(); } t.oncomplete && t.oncomplete(); };
            const put = (v, k) => { bytes += size(v.record || v); work.set(keyOf(path ? path.map((p) => v[p]) : k), { k: path ? path.map((p) => v[p]) : k, v }); };
            t.objectStore = () => ({ get: (k) => op(() => (work.get(keyOf(k)) || {}).v), put: (v, k) => op(() => put(v, k)), add: (v, k) => op(() => { if (work.has(keyOf(path.map((p) => v[p])))) throw err('ConstraintError'); put(v, k); }),
              delete: (k) => op(() => { bytes += 60; work.delete(keyOf(k)); }), clear: () => op(() => { bytes += 60; work.clear(); }), getAllKeys: () => op(() => [...work.values()].map((x) => x.k)), getAll: ({ lower }) => op(() => [...work.values()].filter((x) => x.k[0] === lower[0] && x.k[1] >= lower[1]).map((x) => x.v)) });
            return t;
          } };
        try { if (made) { r.result = c; r.onupgradeneeded && r.onupgradeneeded(); commit(60); P.dbs.set(name, db); } P.conns.add(c); r.result = c; r.onsuccess && r.onsuccess(); } catch (e) { r.error = e; r.onerror && r.onerror(); }
      }); return r;
    } };
  const dir = () => { const kids = new Map(); const at = async (n, create, make) => { await tick(); if (!kids.has(n)) { if (!create) throw err('NotFoundError'); kids.set(n, make()); } return kids.get(n); };
    return { kind: 'directory', kids, getDirectoryHandle: (n, { create } = {}) => at(n, create, dir), getFileHandle: (n, { create } = {}) => at(n, create, file), async removeEntry(n) { await tick(); if (!kids.delete(n)) throw err('NotFoundError'); }, async* entries() { yield* [...kids]; } }; };
  const file = () => { let bytes = new Uint8Array(0); return { kind: 'file', async createWritable() { const parts = []; return { async write(b) { if (P.full) throw err('QuotaExceededError'); parts.push(b); }, async close() { await tick(); bytes = Uint8Array.from(parts.flatMap((b) => [...b])); } }; }, async getFile() { return { size: bytes.length, arrayBuffer: async () => bytes.slice().buffer }; } }; };
  P.root = dir();
  P.localStorage = { getItem: (k) => P.local.get(k) ?? null, setItem: (k, v) => P.local.set(k, v), removeItem: (k) => P.local.delete(k) };
  /** the program ends and starts again */
  P.restart = () => { for (const c of P.conns) c.shut = true; P.conns.clear(); if (P.torn && P.after) { P.dbs.clear(); P.torn = false; } P.after = false; P.mem = 0; P.rounds = 0; };
  return P;
}
async function on(P, fn) {
  const put = { navigator: { storage: { getDirectory: async () => P.root } }, indexedDB: P.indexedDB, localStorage: P.localStorage, IDBKeyRange: { bound: (lower, upper) => ({ lower, upper }) } };
  const had = Object.keys(put).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  for (const k of Object.keys(put)) Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: put[k] });
  try { return await fn(); } finally { for (const [k, d] of had) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
}
let n = 0; const fresh = () => import(`../vendor/pharos/browser-store.mjs?start=${++n}`);   // a page load of its own: nothing kept in the module
const open = async (S, kind) => S.openBrowserStore({ name: 'Work', backend: S[`${kind}Backend`]('eodb-log-Work') });
const add = async (s, t) => { s.append('w1', te.encode(t)); await s.flush(); }, text = (s) => s.list().map((x) => td.decode(s.read(x, 0))).join('');

// first, so that no other test's mending (it comes some seconds after a failure) is counted here
test('where nothing failed nothing is mended: a save costs what it did', async () => {
  const cost = async (S) => { const P = phone(); await on(P, async () => { const s = await open(S, 'opfs'); await add(s, 'one '); await s.putSecret('x', te.encode('x')); s.close(); }); return P.written; };
  assert.equal(await cost(await fresh()), await cost(OLD));
});

for (const kind of ['opfs', 'idb']) {
  /** the disk fills, the first save fails, there is room again, the save is said to have worked; then a new start */
  const story = async (S, P) => { P.full = true; await assert.rejects(async () => add(await open(S, kind), 'one ')); P.full = false; const s = await open(S, kind); await add(s, 'one '); assert.equal(s.report().unpersisted, 0); s.close(); P.restart(); };
  test(`${kind}: a save after the disk was full opens at the next start`, async () => {
    const P = phone(); await on(P, async () => { await story(await fresh(), P); const s = await open(await fresh(), kind); assert.equal(text(s), 'one '); assert.deepEqual(s.report().damaged, []); s.close(); assert.ok(![...P.dbs.keys()].includes('pharos-mend')); });
  });
  test(`${kind}: the control says saved and loses it`, async () => {
    const P = phone(); await on(P, async () => { await story(OLD, P); assert.notEqual(text(await open(OLD, kind)), 'one '); });
  });
  test(`${kind}: a store that was here before keeps what it had, also when the page was loaded again in between`, async () => {
    const P = phone(); await on(P, async () => {
      const a = await open(await fresh(), kind); await add(a, 'one '); P.full = true; await assert.rejects(a.putSecret('x', te.encode('x'))); await new Promise((r) => setTimeout(r, 20));
      await assert.rejects(add(a, 'two '), undefined, 'still full: not called saved'); assert.equal(a.report().unpersisted, 1); await new Promise((r) => setTimeout(r, 50)); a.close();   // its own try in the background has failed too, so the page is really gone
      P.full = false; P.restart(); const b = await open(await fresh(), kind); assert.equal(text(b), 'one '); await add(b, 'two '); await b.putSecret('x', te.encode('y')); b.close();
      P.restart(); const c = await open(await fresh(), kind); assert.equal(text(c), 'one two '); assert.equal(td.decode(await c.getSecret('x')), 'y'); c.close();
    });
  });
}
const said = (e) => e.code === 'NO_KEY';
test('entries whose key is gone are said to be unreadable, under a password too, and are left as they are', async () => {
  const b = NEW.memoryBackend(); const s = await NEW.openBrowserStore({ name: 'Work', backend: b }); await add(s, 'one '); s.close();
  const [id] = b.streamsSync(), before = b.chunksSync(id)[0].record; for (const k of await b.metaKeys()) await b.deleteMeta(k);
  assert.equal(await NEW.keyLost(b), true); await assert.rejects(NEW.openBrowserStore({ name: 'Work', backend: b }), said); await assert.rejects(NEW.openBrowserStore({ name: 'Work', backend: b, passphrase: 'p', iterations: 1 }), said);
  assert.deepEqual(await b.metaKeys(), []); assert.deepEqual(b.streamsSync(), [id]); assert.equal(b.chunksSync(id)[0].record, before);
  const c = await OLD.openBrowserStore({ name: 'Work', backend: b }); assert.equal(c.report().keymode, 'device'); assert.deepEqual(c.list(), [], 'the control makes a new key and shows an empty store');
});
test('empty files left by a first save that failed are not entries: a new store is made', async () => {
  const b = NEW.memoryBackend(); await b.putChunk('left', 1, { iv: new Uint8Array(0), ct: new Uint8Array(0) });
  assert.equal(await NEW.keyLost(b), false); const s = await NEW.openBrowserStore({ name: 'Work', backend: b }); await add(s, 'one '); assert.deepEqual(s.report().damaged, []); assert.equal(text(s), 'one ');
});
test('a store the version before this one saved opens unchanged, with and without a password', async () => {
  for (const extra of [{}, { passphrase: 'p', iterations: 1 }]) { const b = NEW.memoryBackend(); const s = await OLD.openBrowserStore({ name: 'Work', backend: b, ...extra }); await add(s, 'one '); assert.equal(text(await NEW.openBrowserStore({ name: 'Work', backend: b, ...extra })), 'one '); }
});
