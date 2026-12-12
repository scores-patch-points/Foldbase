// True deletion is crypto-shredding, and the log still witnesses it. What is proved here: after shred, nothing on
// this device opens the file again (keys destroyed, copies forgotten, re-adding refused); the tombstone propagates
// so nobody else serves it either; and the audit names exactly what remains — because a tombstone is a witness,
// not an eraser, and the leak must be inventoried, not imagined.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, sha } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], closers = [];
const open = async (extra = {}) => { const sp = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(sp); return sp; };
test.after(async () => { for (const sp of opened) sp.close(); for (const c of closers) await c(); });
const bytesOf = (length, seed) => { const out = new Uint8Array(length); for (let i = 0; i < length; i++) out[i] = (i * 31 + (i >> 11) + seed) & 255; return out; };
const rounds = async (...spaces) => { for (let i = 0; i < 3; i++) for (const sp of spaces) await sp.syncOnce(); };
const gapOf = async (p) => { try { await p; return 'opened'; } catch (e) { return e.gap || e.code || String(e.message || e); } };

test('shred destroys locally: no copy, no key, no re-adding, no opening', async () => {
  const A = await open();
  const bytes = bytesOf(50000, 1);
  const hash = sha(bytes); A.blobs.put(hash, bytes, 'video/mp4');
  A.append('file+', { ws: 'w1', hash, name: 'gone.mp4', size: bytes.length, type: 'video/mp4' });
  const r = await A.shred(hash);
  assert.equal(r.tombstoned, 1);
  assert.equal(r.erased.shredded, true, JSON.stringify(r.erased));
  assert.ok(!A.blobs.has(hash), 'the memory copy is gone');
  assert.equal(A.blobs.put(hash, bytes, 'video/mp4'), false, 'erased hashes refuse re-adding: the forgetfulness persists');
  assert.equal(await gapOf(A.openRemoteFile(hash)), 'deleted', 'opening reports deletion, not absence');
});

test('the tombstone propagates: a peer that never held it cannot be served it either', async () => {
  const r = await startRelay(); closers.push(() => r.close());
  const A = await open(), link = await A.share({ routes: [`relay:${r.url}`] });
  const bytes = bytesOf(60000, 2);
  const hash = sha(bytes); A.blobs.put(hash, bytes, 'video/mp4');
  A.append('file+', { ws: 'w1', hash, name: 'gone2.mp4', size: bytes.length, type: 'video/mp4' });
  const Bee = await open({ join: link });
  await rounds(A, Bee);
  await A.shred(hash);
  await rounds(A, Bee);
  assert.equal(await gapOf(Bee.openRemoteFile(hash)), 'deleted');
  assert.ok(!Bee.blobs.has(hash));
});

test('shredding twice is harmless, and shredding the unknown names what is missing', async () => {
  const A = await open();
  const bytes = bytesOf(1000, 3);
  const hash = sha(bytes); A.blobs.put(hash, bytes, 'text/plain');
  A.append('file+', { ws: 'w1', hash, name: 'twice.txt', size: bytes.length, type: 'text/plain' });
  assert.equal((await A.shred(hash)).tombstoned, 1);
  const again = await A.shred(hash);
  assert.equal(again.tombstoned, 0, 'nothing left to tombstone');
  assert.equal(again.audit.tombstones.length, 1, 'but the witness is still there');
  await assert.rejects(() => A.shred(''), /needs the content hash/);
});

test('shredAudit inventories the leak: the record remains, and says exactly what', async () => {
  const A = await open();
  const bytes = bytesOf(20000, 4);
  const hash = sha(bytes); A.blobs.put(hash, bytes, 'video/mp4');
  A.append('file+', { ws: 'w1', hash, name: 'leak.mp4', size: bytes.length, type: 'video/mp4' });
  const before = A.shredAudit(hash);
  assert.equal(before.refs.length, 1);
  assert.equal(before.tombstones.length, 0);
  assert.equal(before.local.held, true);
  assert.equal(before.local.erased, false);
  await A.shred(hash);
  const after = A.shredAudit(hash);
  assert.equal(after.refs.length, 1, 'the file entry is still in the log');
  assert.equal(after.refs[0].name, 'leak.mp4');
  assert.equal(after.refs[0].size, bytes.length, 'sizes survive shredding');
  assert.equal(after.refs[0].retracted, true);
  assert.equal(after.tombstones.length, 1, 'the retract names who and when');
  assert.ok(after.tombstones[0].by, 'a witness with a writer');
  assert.ok(after.tombstones[0].at, 'and a time');
  assert.equal(after.local.held, false);
  assert.equal(after.local.erased, true, 'keys destroyed locally');
  assert.equal(after.epochsRetained, 1, 'one epoch could still open retained relay copies');
});

test('after rotation, the audit counts the epochs that could still open relay copies', async () => {
  const r = await startRelay(); closers.push(() => r.close());
  const A = await open(), link = await A.share({ routes: [`relay:${r.url}`] });
  const bytes = bytesOf(30000, 5);
  const hash = sha(bytes); A.blobs.put(hash, bytes, 'video/mp4');
  A.append('file+', { ws: 'w1', hash, name: 'epoch.mp4', size: bytes.length, type: 'video/mp4' });
  const Bee = await open({ join: link });
  await rounds(A, Bee);
  await A.rotateKeys();
  await rounds(A, Bee);
  const audit = A.shredAudit(hash);
  assert.equal(audit.epochsRetained, 2, 'two epochs could open it: rotate then prune to finish');
  await A.pruneEpochs();
  assert.equal(A.shredAudit(hash).epochsRetained, 1);
});
