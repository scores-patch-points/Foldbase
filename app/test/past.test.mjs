// The past of files and folders: seen from the log, and gone back to by adding, never removing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileVersions, filesAt, folderAt, folderVersions, folderRestore, levels, deadSet } from '../history.mjs';

let L, n;
const add = (op, body, writer = 'a') => { const e = { id: `e${++n}`, seq: n, ts: n * 10_000, writer, op, body }; L.push(e); return e.id; };
const fresh = () => { L = []; n = 0; };
const names = (s) => s.files.map((f) => `${s.folders.get(f.folder)?.name || ''}/${f.body.name}=${f.body.hash}`).sort();
const run = (ops) => { for (const o of ops) add(o.op, o.body); };

test('a file\'s versions, oldest first, without one deleted for good', () => {
  fresh();
  const a = add('file+', { hash: 'h1', name: 'x', size: 1 }), b = add('file+', { hash: 'h2', name: 'x', size: 2, prev: a }); add('retract', { of: a });
  const c = add('file+', { hash: 'h3', name: 'x', size: 3, prev: b }); add('retract', { of: b });
  assert.deepEqual(fileVersions(L, c).map((v) => v.hash), ['h1', 'h2', 'h3']);
  assert.equal(levels(fileVersions(L, c), n * 10_000).hour[0].hash, 'h3');
  add('tomb+', { of: a });
  assert.deepEqual(fileVersions(L, c).map((v) => v.hash), ['h2', 'h3']);
});

test('a folder as it was, and back to it: changed, deleted and moved files come back; new ones stay; nothing is removed', () => {
  fresh();
  add('folder+', { id: 'f', sec: 'files', name: 'Trip' }); add('folder+', { id: 'g', sec: 'files', name: 'Out' });
  const a = add('file+', { hash: 'a1', name: 'a' }); add('in=', { ref: 'a1', sec: 'files', folder: 'f' });
  const b = add('file+', { hash: 'b1', name: 'b' }); add('in=', { ref: 'b1', sec: 'files', folder: 'f' });
  add('file+', { hash: 'c1', name: 'c' }); const last = n; add('in=', { ref: 'c1', sec: 'files', folder: 'f' }); const then = n;
  assert.ok(last < then);
  add('file+', { hash: 'a2', name: 'a', prev: a }); add('in=', { ref: 'a2', sec: 'files', folder: 'f' }); add('retract', { of: a });
  add('retract', { of: b });
  add('in=', { ref: 'c1', sec: 'files', folder: 'g' });
  add('file+', { hash: 'd1', name: 'd' }); add('in=', { ref: 'd1', sec: 'files', folder: 'f' });
  add('folder=', { id: 'f', name: 'Renamed' });
  assert.deepEqual(names(folderAt(L, 'f', then)), ['Trip/a=a1', 'Trip/b=b1', 'Trip/c=c1']);
  assert.ok(folderVersions(L, 'f').some((v) => v.seq === then));
  const before = L.length, dead = deadSet(L).size;
  run(folderRestore(L, 'f', then));
  assert.deepEqual(names(folderAt(L, 'f')), ['Trip/a=a1', 'Trip/b=b1', 'Trip/c=c1', 'Trip/d=d1']);
  assert.ok(L.length > before); assert.equal(L.filter((e) => e.op === 'tomb+').length, 0);
  const a3 = filesAt(L).files.find((f) => f.body.name === 'a');
  assert.deepEqual(fileVersions(L, a3.eid).map((v) => v.hash), ['a1', 'a2', 'a1'], 'what was there before the restore is still a version');
  assert.equal(folderRestore(L, 'f', then).filter((o) => o.op !== 'in=').length, 0, 'again adds no version');
  assert.ok(deadSet(L).size > dead);
});

test('a deleted folder comes back with what was in it', () => {
  fresh();
  const f = add('folder+', { id: 'f', sec: 'files', name: 'Trip' }); add('folder+', { id: 's', sec: 'files', name: 'Sub', parent: 'f' });
  add('file+', { hash: 'a1', name: 'a' }); add('in=', { ref: 'a1', sec: 'files', folder: 's' }); const then = n;
  add('retract', { of: f }); add('retract', { of: 'e2' });
  run(folderRestore(L, '', then));
  assert.deepEqual(names(folderAt(L, 'f')), ['Sub/a=a1']);
  assert.equal(folderRestore(L, '', then).length, 0);
});

test('two devices go on from one version: both files stay, each with the shared past', () => {
  fresh();
  const a = add('file+', { hash: 'a1', name: 'a' }, 'x');
  const b = add('file+', { hash: 'a2', name: 'a', prev: a }, 'x'), c = add('file+', { hash: 'a3', name: 'a', prev: a }, 'y');
  add('retract', { of: a }, 'x'); add('retract', { of: a }, 'y');
  assert.deepEqual(filesAt(L).files.map((f) => f.body.hash).sort(), ['a2', 'a3']);
  assert.deepEqual([b, c].map((id) => fileVersions(L, id)[0].hash), ['a1', 'a1']);
});
