// store-choice.test.mjs: a store is opened where it is kept, and a failed read is never an empty store (tools/upstream/store-choice/README.md).
// What would show it wrong: two calls at once disagreeing; a device that holds data in one place being given the other; an error read as "nothing here".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as NEW from '../vendor/pharos/browser-store.mjs';
import * as OLD from '../../tools/upstream/store-choice/fixtures/browser-store-before-store-choice.mjs';

const err = (name) => Object.assign(new Error(name), { name }), tick = () => new Promise((r) => setImmediate(r));
/** the parts of the browser's file storage that the store uses. `fault(op, name)` may name an error to throw */
function files(fault = () => null) {
  const dir = () => {
    const kids = new Map();
    const at = async (op, name, create, make) => { await tick(); const f = fault(op, name); if (f) throw err(f); if (!kids.has(name)) { if (!create) throw err('NotFoundError'); kids.set(name, make()); } return kids.get(name); };
    return { kind: 'directory', kids, getDirectoryHandle: (n, { create } = {}) => at('dir', n, create, dir), getFileHandle: (n, { create } = {}) => at('file', n, create, file),
      async removeEntry(n) { await tick(); if (!kids.delete(n)) throw err('NotFoundError'); }, async* entries() { yield* kids; } };
  };
  const file = () => { let bytes = new Uint8Array(0); return { kind: 'file', async createWritable() { const parts = []; return { async write(b) { parts.push(...b); }, async close() { await tick(); bytes = Uint8Array.from(parts); } }; }, async getFile() { await tick(); return { arrayBuffer: async () => bytes.slice().buffer }; } }; };
  return dir();
}
async function on(root, dbs, fn) {
  const had = ['navigator', 'indexedDB'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { storage: { getDirectory: async () => root } } });
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: { databases: async () => dbs.map((name) => ({ name })) } });
  try { return await fn(); } finally { for (const [k, d] of had) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
}
const kinds = (S, n) => Promise.all(Array.from({ length: n }, () => S.autoBackend('eodb-log-Work'))).then((a) => a.map((x) => x.kind));

test('twelve at once are all given the same place (the control disagrees with itself)', async () => {
  assert.deepEqual(new Set(await on(files(), [], () => kinds(NEW, 12))), new Set(['opfs']));
  assert.ok((await on(files(), [], () => kinds(OLD, 12))).includes('idb'), 'the fault this patch is for');
  const root = files(); await on(root, [], () => kinds(NEW, 3)); assert.equal((await root.getDirectoryHandle('pharos-probe')).kids.size, 0, 'nothing is left behind');
});

test('a store is opened where it is, whatever the probe says', async () => {
  const noProbe = (op, name) => (name.startsWith('probe') ? 'UnknownError' : null);
  const root = files(noProbe); await root.getDirectoryHandle('pharos-eodb-log-Work', { create: true });
  assert.deepEqual(await on(root, [], () => kinds(NEW, 1)), ['opfs'], 'its folder is here'); assert.deepEqual(await on(root, [], () => kinds(OLD, 1)), ['idb'], 'the control');
  assert.deepEqual(await on(files(() => 'UnknownError'), ['eodb-log-Work-meta'], () => kinds(NEW, 1)), ['opfs'], 'its keys are here and the folder cannot be read just now');
  assert.deepEqual(await on(files(), ['eodb-log-Work'], () => kinds(NEW, 1)), ['idb'], 'it has been in IndexedDB since it was made');
  assert.deepEqual(await on(files(() => 'SecurityError'), [], () => kinds(NEW, 1)), ['idb'], 'a new one where files are refused (a private window)');
});

test('a stream that cannot be read is an error, one that is not there is empty, and a chunk is not written over because it could not be seen', async () => {
  let fault = null; const root = files((op, name) => (fault && !name.startsWith('pharos-') ? fault : null));
  await on(root, [], async () => {
    const s = NEW.opfsBackend('eodb-log-Work'), rec = (b) => ({ iv: new Uint8Array(12), ct: new Uint8Array([b]) });
    assert.deepEqual(await s.chunks('a'), []);
    await s.putChunk('a', 1, rec(7)); assert.equal((await s.chunks('a'))[0].record.ct[0], 7);
    fault = 'UnknownError'; await assert.rejects(s.chunks('a'), { name: 'UnknownError' }); await assert.rejects(s.putChunk('a', 1, rec(9)), { name: 'UnknownError' });
    assert.deepEqual(await OLD.opfsBackend('eodb-log-Work').chunks('a'), [], 'the control says the store is empty');
    fault = null; assert.equal((await s.chunks('a'))[0].record.ct[0], 7);
  });
});
