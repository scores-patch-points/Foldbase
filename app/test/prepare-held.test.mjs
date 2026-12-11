// the copies this device keeps of imported videos: one copy serves preparing and a player; used ones stay, unused ones age out, the oldest go first when room is needed, and waiting ones are never removed
import { test } from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { HELD, heldDir, listHeld, heldSummary, heldPath, dropHeld, pruneHeld, clearHeld, loadIndex, saveIndex, heldFor, uploadKey } from '../prepare-held.mjs';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fb-held-')), DAY = 86400000, sha = (c) => c.repeat(64);
const put = (env, c, bytes, ageDays = 0, ext = 'mp4') => { const f = path.join(heldDir(env), `${sha(c)}.${ext}`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.alloc(bytes, 1)); const t = new Date(Date.now() - ageDays * DAY); fs.utimesSync(f, t, t); return f; };
test('only files named by a sha256 and an extension are copies; part files and strangers are not listed', () => {
  const env = { FOLDBASE_HOME: tmp() }; put(env, 'a', 10); fs.writeFileSync(path.join(heldDir(env), 'x.part'), 'half'); fs.writeFileSync(path.join(heldDir(env), 'notes.txt'), 'hi'); fs.mkdirSync(path.join(heldDir(env), `${sha('b')}.mp4`));
  assert.deepEqual(listHeld(env).map((h) => h.sha256), [sha('a')]); assert.deepEqual(heldSummary(env), { count: 1, bytes: 10, days: HELD.days }); assert.deepEqual(listHeld({ FOLDBASE_HOME: tmp() }), []);
});
test('asking for a copy returns its real path and counts as use; asking about one that is not here is null', () => {
  const env = { FOLDBASE_HOME: tmp() }, f = put(env, 'a', 10, 6); const before = fs.statSync(f).mtimeMs; assert.equal(heldPath(sha('a').toUpperCase(), { env }), f); assert.ok(fs.statSync(f).mtimeMs > before + 5 * DAY, 'used again: another week');
  const g = put(env, 'c', 10, 6); heldPath(sha('c'), { env, touch: false }); assert.ok(Math.abs(fs.statSync(g).mtimeMs - (Date.now() - 6 * DAY)) < 5000, 'a look that is not a use leaves it as it was'); assert.equal(heldPath(sha('d'), { env }), null);
});
test('a copy unused for HELD.days is removed, one used since is not, and a copy that is wanted is never removed', () => {
  const env = { FOLDBASE_HOME: tmp() }; put(env, 'a', 10, HELD.days + 1); put(env, 'b', 10, HELD.days - 1); put(env, 'c', 10, HELD.days + 3);
  const freed = pruneHeld(env, { keep: (s) => s === sha('c') }); assert.equal(freed, 10); assert.deepEqual(listHeld(env).map((h) => h.sha256).sort(), [sha('b'), sha('c')]);
});
test('when room is needed the oldest go first, but never one that is wanted, and not more than needed', () => {
  const env = { FOLDBASE_HOME: tmp() }; put(env, 'a', 100, 3); put(env, 'b', 100, 2); put(env, 'c', 100, 1); put(env, 'd', 100, 4);
  assert.equal(pruneHeld(env, { needBytes: 150, keep: (s) => s === sha('d') }), 200, 'd is oldest but wanted: a then b go'); assert.deepEqual(listHeld(env).map((h) => h.sha256).sort(), [sha('c'), sha('d')]);
  assert.equal(pruneHeld(env, { needBytes: 1000, keep: () => true }), 0, 'nothing may go when everything is wanted'); assert.equal(listHeld(env).length, 2);
  assert.equal(pruneHeld(env, { needBytes: 0 }), 0, 'no room needed and nothing aged: nothing goes');
});
test('one copy can be dropped, all can be cleared except those wanted, and the count of bytes freed is what was there', () => {
  const env = { FOLDBASE_HOME: tmp() }; put(env, 'a', 30); put(env, 'b', 20, 0, 'mov'); put(env, 'c', 10); assert.equal(dropHeld(sha('a'), { env }), 30); assert.equal(dropHeld(sha('a'), { env }), 0);
  assert.equal(clearHeld(env, { keep: (s) => s === sha('c') }), 20); assert.deepEqual(listHeld(env).map((h) => h.sha256), [sha('c')]);
});
test('a player asks by the name, size and time the page knew the file by, and gets the real path of the copy', () => {
  const env = { FOLDBASE_HOME: tmp() }, f = put(env, 'a', 10); saveIndex(env, uploadKey('Holiday é.mp4', 10, 1700000000000), sha('a')); assert.equal(heldFor(env, { name: 'Holiday é.mp4', size: 10, mtime: 1700000000000 }), f); assert.equal(heldFor(env, { name: 'Holiday é.mp4', size: 11, mtime: 1700000000000 }), null);
  assert.equal(loadIndex(env)['Holiday é.mp4|10|1700000000000'], sha('a')); for (let i = 0; i < 5100; i++) saveIndex(env, `k${i}|1|1`, sha('b')); assert.ok(Object.keys(loadIndex(env)).length <= 5000, 'the index does not grow without end');
});
