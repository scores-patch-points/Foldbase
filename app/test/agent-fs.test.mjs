// agent-fs.test.mjs: the OPFS workspace, against a fake that follows the same handle API (a browser is not needed to check the
// rules: a folder is made when written into, a file is text, a missing one says which, and listing is folders first).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { opfsFs } from '../agent-fs.mjs';

/** the smallest thing that behaves like OPFS: directories of entries, files with text */
function fakeOPFS() {
  const dir = () => ({ kind: 'directory', kids: new Map() });
  const root = dir();
  const folder = async (h, name, create) => {
    if (!h.kids.has(name)) { if (!create) { const e = new Error('not found'); e.name = 'NotFoundError'; throw e; } h.kids.set(name, dir()); }
    const got = h.kids.get(name); if (got.kind !== 'directory') throw new Error(name + ' is a file'); return got;
  };
  const file = async (h, name, create) => {
    if (!h.kids.has(name)) { if (!create) { const e = new Error('not found'); e.name = 'NotFoundError'; throw e; } h.kids.set(name, { kind: 'file', text: '' }); }
    const got = h.kids.get(name); if (got.kind !== 'file') throw new Error(name + ' is a folder'); return got;
  };
  const dirHandle = (h) => ({
    kind: 'directory',
    async getDirectoryHandle(name, { create } = {}) { return dirHandle(await folder(h, name, create)); },
    async getFileHandle(name, { create } = {}) {
      const f = await file(h, name, create);
      return {
        kind: 'file',
        async getFile() { return { size: f.text.length, text: async () => f.text }; },
        async createWritable() { return { write: async (t) => { f.text = String(t); }, close: async () => {} }; },
      };
    },
    async removeEntry(name) { if (!h.kids.delete(name)) throw new Error('not found'); },
    async *entries() { for (const [k, v] of h.kids) yield [k, v.kind === 'directory' ? dirHandle(v) : { kind: 'file', getFile: async () => ({ size: v.text.length }) }]; },
  });
  Object.defineProperty(globalThis, 'navigator', { value: { storage: { getDirectory: async () => dirHandle(root), estimate: async () => ({ usage: 12, quota: 1000 }) } }, configurable: true });
  return root;
}

test('a file written is a file read, and a folder is made on the way', async () => {
  const root = fakeOPFS();
  const fs = await opfsFs('work');
  await fs.write('src/a.txt', 'hello');
  assert.equal(await fs.read('src/a.txt'), 'hello');
  assert.ok(root.kids.get('work').kids.get('src'), 'the folder was made for it');
});

test('listing puts folders first, sizes files, and writes no ghost entries', async () => {
  fakeOPFS();
  const fs = await opfsFs('work');
  await fs.write('b.txt', '12345');
  await fs.write('z/c.txt', '1');
  const items = await fs.list('');
  assert.deepEqual(items.map((e) => [e.name, e.dir]), [['z', true], ['b.txt', false]]);
  assert.equal(items[1].size, 5);
});

test('a missing file says so; a folder is not a file; a file is removed when asked', async () => {
  fakeOPFS();
  const fs = await opfsFs('work');
  await assert.rejects(() => fs.read('nope.txt'), /not found/);
  await fs.write('a/b.txt', 'x');
  await assert.rejects(() => fs.read('a'), /folder/);                       // the browser says a folder is not a file
  await assert.rejects(() => fs.read('a/'), /names a folder, not a file/);   // and so does the adapter, by the name alone
  await fs.remove('a/b.txt');
  await assert.rejects(() => fs.read('a/b.txt'), /not found/);
});

test('with no OPFS in the browser the error says what is missing, not that something failed', async () => {
  Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });   // a browser that has no OPFS
  await assert.rejects(() => opfsFs(), /origin-private file system/);
});
