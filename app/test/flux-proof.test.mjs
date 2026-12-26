// flux-proof.mjs: 88 is everything that comes back, read and whole.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makePieces } from '../hyphae/pieces.mjs';
import { makeProof } from '../flux-proof.mjs';
const world = () => { const s = makePieces(), say = (...e) => s.apply(e), T = 1.7e12, at = (n) => say('at', new Date(T + n * 1000).toISOString(), true), made = (n, ...r) => say('made', n, { size: 10 * r.length, hash: '', recipe: r, note: { t: 'f', mtime: 1, mode: 420 } });
  for (let i = 0; i < 6; i++) say('piece', `h${i}`, 1, i * 10, 10); at(1); made('a', 0, 1); made('b', 1, 2); made('same', 3); made('d/c', 4); at(5); made('a', 5); say('gone', 'b'); say('gone', 'd/c'); made('new', 5); return { s, then: T + 2000 }; };

test('only what would change is read, each piece once; it goes on where it was left', async () => {
  const { s, then } = world(), read = [], p = makeProof(s, async (n) => { read.push(n); await new Promise((r) => setTimeout(r, 5)); return true; });
  let x = await p.step('', then, '', 1); assert.deepEqual([x.files, x.bytes, x.away, x.whole], [3, 40, 1, false]); assert.ok(x.read > 0 && x.read < 40); while (!x.whole) { const was = x.read; x = await p.step('', then, '', 1); assert.ok(x.read >= was); }
  assert.deepEqual([x.read, x.done, x.bad], [40, 3, []]); assert.deepEqual(read.sort(), [0, 1, 2, 4], 'what is as it was is not read'); assert.equal((await p.step('', then, 'b')).whole, true); assert.equal(read.length, 4, 'not again');
});
test('a piece that does not come back is never 88, the files are named, and it is tried again when asked again', async () => {
  const { s, then } = world(); let broken = true; const p = makeProof(s, async (n) => { if (n === 1 && broken) throw new Error('EIO'); return !(n === 4 && broken); }); let x = await p.step('', then); assert.deepEqual([x.whole, x.bad, x.done], [false, ['a', 'b', 'd/c'], 0]); assert.ok(x.read < x.bytes);
  assert.equal((await p.step('', then, 'd')).whole, false); broken = false; x = await p.step('', then); assert.deepEqual([x.whole, x.bad], [true, []]);
});
