// Large files are kept as pieces, each once (pieced.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openSpace, sha } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { cut, gearFor, PIECE_MAX } from '../pieced.mjs';
import { forever } from '../history.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], closers = [];
const open = async (extra = {}) => { const back = extra.back || { backend: B.memoryBackend(), blobBackend: B.memoryBackend() }; delete extra.back; const sp = await openSpace({ name: 'eodb', ...back, cells, autosync: false, syncMs: 3_600_000, ...extra }); sp.back = back; opened.push(sp); return sp; };
test.after(async () => { for (const sp of opened) sp.close(); for (const c of closers) await c(); });
const rounds = async (...s) => { for (let i = 0; i < 3; i++) for (const sp of s) await sp.syncOnce(); };
const add = (sp, name, bytes, extra = {}) => { const hash = sha(bytes); sp.blobs.put(hash, bytes, 'application/octet-stream', { again: true }); const e = sp.append('file+', { ws: 'w1', hash, name, size: bytes.length, type: 'application/octet-stream', ...extra }); return { hash, id: e.id, name, bytes }; };
const same = (a, b) => Buffer.from(a).equals(Buffer.from(b));
const stored = (sp) => sp.blobs.all().reduce((n, [, v]) => n + v.bytes.length, 0);
const edit = (b, at = 1_000_000) => Buffer.concat([b.subarray(0, at), Buffer.from('put in here'), b.subarray(at)]);
async function pair(extra = { holdEverything: true }) {
  const relay = await startRelay(); closers.push(() => relay.close());
  const A = await open(), link = await A.share({ routes: [`relay:${relay.url}`] });
  return { relay, A, Bee: await open({ join: link, ...extra }) };
}

test('the cut follows the content, and only who has the key cuts the same', () => {
  const file = crypto.randomBytes(4_000_000), a = cut(file, gearFor('one')), b = cut(edit(file), gearFor('one'));
  assert.equal(a.reduce((s, n) => s + n, 0), file.length);
  assert.ok(a.every((n) => n <= PIECE_MAX));
  assert.ok(b.filter((n) => !a.includes(n)).length <= 2, 'bytes put in move only the cut they are in');
  assert.notDeepEqual(cut(file, gearFor('two')), a);
});

test('an edited copy costs only what changed, here, on the way and on the other device', async () => {
  const { A, Bee, relay } = await pair();
  const v1 = crypto.randomBytes(5_000_000), v2 = edit(v1);
  const one = add(A, 'a.bin', v1); await rounds(A, Bee);
  const at1 = stored(A), there1 = [...relay.files.values()].reduce((n, v) => n + (v.length || v.size || 0), 0);
  const two = add(A, 'a2.bin', v2); await rounds(A, Bee);
  assert.ok(stored(A) - at1 < 2 * PIECE_MAX, `here: ${stored(A) - at1}`);
  for (const f of [one, two]) { assert.ok(same(Bee.blobs.get(f.hash).bytes, f.bytes)); assert.ok(same(A.blobs.get(f.hash).bytes, f.bytes)); }
  assert.ok(A.viewAll().find((e) => e.id === two.id).body.parts[two.hash].length > 1);
  assert.ok((await A.verifyEpoch()).failed.length === 0);
});

test('a part of a file is read without the rest, and without keeping it', async () => {
  const { A, Bee } = await pair({});
  const file = crypto.randomBytes(5_000_000), hash = sha(file);
  const place = () => A.nodes().find((n) => n.kind === 'place').id;
  add(A, 'far.bin', file); A.append('keep=', { hash, nodes: [place()] });
  await rounds(A, Bee);
  assert.equal(Bee.blobs.has(hash), false, 'not fetched');
  const f = await Bee.openRemoteFile(hash);
  assert.equal(f.size, file.length);
  assert.ok(same(await f.read(2_000_000, 2_000_100), file.subarray(2_000_000, 2_000_100)));
  assert.equal(stored(Bee), 0, 'nothing kept');
  assert.equal(await Bee.fetchFile(hash), true);
  assert.ok(same(Bee.blobs.get(hash).bytes, file));
});

test('two devices edit the same file at once: both stay', async () => {
  const { A, Bee } = await pair();
  const v1 = crypto.randomBytes(3_000_000), first = add(A, 'w.bin', v1); await rounds(A, Bee);
  const a = edit(v1, 500_000), b = edit(v1, 2_500_000);
  for (const [sp, bytes] of [[A, a], [Bee, b]]) { add(sp, 'w.bin', bytes, { prev: first.id }); sp.append('retract', { of: first.id }); }
  await rounds(A, Bee);
  await A.fetchFile(sha(b));   // the maker's device takes another's file when it is asked for
  for (const sp of [A, Bee]) for (const x of [v1, a, b]) assert.ok(same(sp.blobs.get(sha(x)).bytes, x), 'both edits and the version before');
});

test('delete for good takes the pieces only that file had, on every device and place, and no shared one', async () => {
  const { A, Bee } = await pair();
  const v1 = crypto.randomBytes(5_000_000), v2 = Buffer.concat([v1.subarray(0, 2_500_000), crypto.randomBytes(2_500_000)]);
  const one = add(A, 'one.bin', v1), two = add(A, 'two.bin', v2); await rounds(A, Bee);
  const piecesOf = (f) => A.viewAll().find((e) => e.id === f.id).body.parts[f.hash].map((p) => p[0]);
  const only = piecesOf(one).filter((p) => !piecesOf(two).includes(p)), shared = piecesOf(one).filter((p) => piecesOf(two).includes(p));
  assert.ok(only.length && shared.length);
  A.append('retract', { of: one.id }); await A.sweepTombstones();
  assert.ok(only.every((p) => A.blobs.has(p)), 'in the bin, or a version: still there');
  A.append('tomb+', { of: one.id, kind: 'file' }); await A.sweepTombstones(); await A.deleteAtPlaces([one.id]); await rounds(A, Bee);
  for (const sp of [A, Bee]) {
    await sp.sweepTombstones();
    assert.ok(only.every((p) => !sp.blobs.has(p)), 'its own pieces are gone');
    assert.ok(shared.every((p) => sp.blobs.has(p)), 'what the other file has stays');
    assert.equal(sp.blobs.has(one.hash), false);
    assert.ok(same(sp.blobs.get(two.hash).bytes, v2));
  }
  // after a restart too
  await A.settle(); A.close(); const again = await open({ back: A.back });
  assert.ok(only.every((p) => !again.blobs.has(p)));
  assert.ok(same(again.blobs.get(two.hash).bytes, v2));
});

test('a restart keeps pieced files; a file from before (kept whole, no recipe) stays whole', async () => {
  const A = await open(), file = crypto.randomBytes(2_000_000), f = add(A, 'r.bin', file);
  await A.settle(); A.close();
  const again = await open({ back: A.back });
  assert.ok(same(again.blobs.get(f.hash).bytes, file));
  const old = crypto.randomBytes(1_000_000), h = sha(old);
  again.append('file+', { ws: 'w1', hash: h, name: 'old', size: old.length });   // an entry with no recipe
  again.blobs.put(h, old, '');
  assert.equal(again.blobs.all().filter(([x]) => x === h).length, 1);
});

test('delete forever takes a file\'s earlier versions with it, but not one another file grew from', () => {
  const L = [
    { id: 'v1', op: 'file+', body: { hash: 'a', name: 'n' } },
    { id: 'v2', op: 'file+', body: { hash: 'b', name: 'n', prev: 'v1' } },
    { id: 'r1', op: 'retract', body: { of: 'v1' } },
    { id: 'r2', op: 'retract', body: { of: 'v2' } },
  ];
  assert.deepEqual(forever({ eid: 'v2', kind: 'file' }, L).tombstones.map((t) => t.body.of), ['v2', 'v1']);
  L.push({ id: 'v3', op: 'file+', body: { hash: 'c', name: 'n', prev: 'v1' } });
  assert.deepEqual(forever({ eid: 'v2', kind: 'file' }, L).tombstones.map((t) => t.body.of), ['v2']);
});
