// Deleting a file for good by destroying its key: files are stored sealed, a tombstone entry marks the deletion, every copy destroys its key when it
// sees one, a file several items hold lives until all of them are tombstoned, and a file stored before sealing is hidden but honestly not destroyed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, OPS, sha } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [];
const open = async (b, tab = 't1') => { const sp = await openSpace({ name: 'eodb', ...b, cells, tab }); opened.push(sp); return sp; };
test.after(() => { for (const sp of opened) sp.close(); });
const blobsOf = (b) => B.openBrowserStore({ name: 'eodb-blobs', backend: b.blobBackend });
const text = new TextEncoder().encode('the signed contract, every clause of it');

test('a tombstone is a NUL kind of its own', () => {
  assert.deepEqual(OPS['tomb+'], ['tombstone', 'NUL·Figure']);
});

test('a stored file is sealed under its own key: it reloads, and the plaintext is not what is on disk', async () => {
  const b = mk(); let space = await open(b); const h = sha(text);
  assert.equal(space.blobs.put(h, text, 'application/pdf'), true);
  await space.settle(); space.close();
  const raw = await blobsOf(b), names = raw.list();
  assert.deepEqual(names, [`s-${h}.bin`]);
  assert.equal(Buffer.from(raw.read(names[0], 0, raw.stat(names[0]).size)).includes(Buffer.from('signed contract')), false, 'no plaintext on disk');
  assert.equal((await raw.getSecret(`objkey:${h}`)).length, 32, 'its key is kept apart, in the secret area');
  raw.close();
  space = await open(b, 'x');
  assert.deepEqual([...space.blobs.get(h).bytes], [...text]);
  assert.equal(space.blobs.get(h).type, 'application/pdf');
});

test('every file has a key of its own', async () => {
  const b = mk(), space = await open(b), one = new Uint8Array([1]), two = new Uint8Array([2]);
  space.blobs.put(sha(one), one, ''); space.blobs.put(sha(two), two, ''); await space.settle();
  const raw = await blobsOf(b), k1 = await raw.getSecret(`objkey:${sha(one)}`), k2 = await raw.getSecret(`objkey:${sha(two)}`);
  assert.notDeepEqual(k1, k2); raw.close();
});

test('erasing destroys the key: the file is gone now and after a reload, the ciphertext left on disk cannot be read, and it cannot come back', async () => {
  const b = mk(); let space = await open(b); const h = sha(text);
  space.blobs.put(h, text, 'application/pdf'); await space.settle();
  assert.deepEqual(await space.blobs.erase(h), { shredded: true, plainOnDisk: false });
  assert.equal(space.blobs.has(h), false);
  assert.equal(space.blobs.put(h, text, 'application/pdf'), false, 'a deleted file cannot be written back (a relay copy cannot resurrect it)');
  await space.settle(); space.close();
  const raw = await blobsOf(b);
  assert.deepEqual(raw.list(), [`s-${h}.bin`], 'the ciphertext is still there…');
  assert.equal((await raw.getSecret(`objkey:${h}`)).length, 0, '…but its key is gone'); raw.close();
  space = await open(b, 'x');
  assert.equal(space.blobs.has(h), false);
  assert.equal(space.blobs.put(h, text, ''), false, 'still refused after a reload');
});

test('a file stored before sealing is hidden for good but its bytes are honestly reported as still on disk', async () => {
  const b = mk(), h = sha(text), raw = await blobsOf(b);
  raw.append(`b-${h}.bin`, SEAL_PLAIN('text/plain', text)); await raw.flush(); raw.close();
  let space = await open(b);
  assert.deepEqual([...space.blobs.get(h).bytes], [...text], 'an old file still opens');
  assert.deepEqual(await space.blobs.erase(h), { shredded: false, plainOnDisk: true });
  assert.equal(space.blobs.has(h), false); await space.settle(); space.close();
  space = await open(b, 'x');
  assert.equal(space.blobs.has(h), false, 'it does not come back on the next open');
});
function SEAL_PLAIN(type, bytes) { const t = new TextEncoder().encode(type), o = new Uint8Array(1 + t.length + bytes.length); o[0] = t.length; o.set(t, 1); o.set(bytes, 1 + t.length); return o; }

test('a tombstone in the log destroys the file it points at (the sweep runs on any change of the log, so one that arrives by sync does the same)', async () => {
  const b = mk(), space = await open(b), h = sha(text);
  space.blobs.put(h, text, 'application/pdf');
  const file = space.append('file+', { ws: 'w1', hash: h, name: 'contract.pdf', size: text.length, type: 'application/pdf', at: 'Today' });
  await space.settle();
  assert.equal(await space.sweepTombstones(), 0, 'nothing is destroyed without a tombstone');
  assert.equal(space.blobs.has(h), true);
  space.append('tomb+', { of: file.id, kind: 'file' });
  assert.equal(await space.sweepTombstones(), 1);
  assert.equal(space.blobs.has(h), false);
  const raw = await blobsOf(b); assert.equal((await raw.getSecret(`objkey:${h}`)).length, 0); raw.close();
});

test('a file that two items hold lives until both are tombstoned', async () => {
  const b = mk(), space = await open(b), h = sha(text);
  space.blobs.put(h, text, '');
  const a = space.append('file+', { ws: 'w1', hash: h, name: 'a.pdf', size: 1, type: '', at: 'Today' }), c = space.append('file+', { ws: 'w1', hash: h, name: 'copy of a.pdf', size: 1, type: '', at: 'Today' });
  await space.settle();
  space.append('tomb+', { of: a.id, kind: 'file' });
  assert.equal(await space.sweepTombstones(), 0);
  assert.equal(space.blobs.has(h), true, 'the other item still needs it');
  space.append('tomb+', { of: c.id, kind: 'file' });
  assert.equal(await space.sweepTombstones(), 1);
  assert.equal(space.blobs.has(h), false);
});

test('a voice note\'s recording is destroyed with its tombstone too', async () => {
  const b = mk(), space = await open(b), h = sha(text);
  space.blobs.put(h, text, 'audio/ogg');
  space.append('doc+', { id: 'd9', ws: 'w1', title: 'Voice', kind: 'note' });
  const v = space.append('voice+', { doc: 'd9', hash: h, secs: 3, mime: 'audio/ogg' });
  await space.settle();
  space.append('tomb+', { of: v.id, kind: 'voice' });
  assert.equal(await space.sweepTombstones(), 1);
  assert.equal(space.blobs.has(h), false);
});

test('a file that failed to save is tried again by settle, and until it is saved the failure is visible', async () => {
  const b = mk(), space = await open(b), h = sha(text);
  const real = b.blobBackend.putMeta; b.blobBackend.putMeta = async () => { throw new Error('no room for the key'); };
  space.blobs.put(h, text, '');
  await assert.rejects(space.settle(), /no room for the key/);
  assert.ok(space.report().unpersisted > 0);
  b.blobBackend.putMeta = real;
  await space.settle();
  assert.equal(space.report().unpersisted, 0);
});
