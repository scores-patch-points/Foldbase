import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { swap, own, holding } from '../../tools/elinor-publish.mjs';
const play = (held, steps) => { const h = new Map(held.map((a) => [a.id, a.name])); for (const [what, id, name] of steps) { if (what === 'delete') h.delete(id); else { assert.ok(![...h.values()].includes(name), `${name} is taken`); h.set(id, name); } } return Object.fromEntries([...h].map(([id, n]) => [n, id])); };
const now = { id: 1, name: 'elinor-files.tar' }, next = { id: 2, name: 'elinor-files-next.tar' }, before = { id: 3, name: 'elinor-files-before.tar' };
test('the new files take the name and the last are kept as the one before', () => { assert.deepEqual(play([now, next, before], swap([now, next, before])), { 'elinor-files-before.tar': 1, 'elinor-files.tar': 2 }); });
test('the first time there is nothing to keep', () => { assert.deepEqual(play([next], swap([next])), { 'elinor-files.tar': 2 }); });
test('going back gives the one before its name again', () => { const held = [{ id: 1, name: before.name }, { id: 2, name: now.name }]; assert.deepEqual(play(held, swap(held, before.name, next.name)), { 'elinor-files.tar': 1, 'elinor-files-next.tar': 2 }); });
test('nothing is touched where the new files are not there', () => { assert.throws(() => swap([now, before])); });
test('a file with this computer\'s home or address in it is found, whatever its case; others are not', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pub-')); try { const w = own({ home: '/Users/somebody', mail: ['some.body@example.org'] }); fs.writeFileSync(path.join(d, 'a'), 'x\0/Users/Somebody/y'); fs.writeFileSync(path.join(d, 'b'), 'mail Some.Body@example.org'); fs.writeFileSync(path.join(d, 'c'), 'somebody said so'); assert.deepEqual(holding(d, w).map((f) => path.basename(f)).sort(), ['a', 'b']); } finally { fs.rmSync(d, { recursive: true }); }
});
