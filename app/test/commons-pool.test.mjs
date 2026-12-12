// Pool balances from the log alone, NUL baseline, proportional fair shares.
// Falsifiers: explicit keeps split bytes by named holders; no keep= means everywhere (default pooling); a retracted keep falls back; empty log and unnamed devices are zero, not assumed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poolBalances } from '../commons-pool.mjs';

const file = (id, hash, size) => ({ id, kind: 'file+', body: { hash, size } });
const keep = (id, hash, nodes) => ({ id, kind: 'keep=', body: { hash, nodes } });
const retract = (id, of) => ({ id, kind: 'retract', body: {}, of });

test('1. explicit keeps split by named holders; no keep= means everywhere; shares are proportional', () => {
  const L = [file('f1', 'h1', 100), keep('k1', 'h1', ['m1', 'm2']), file('f2', 'h2', 200), keep('k2', 'h2', ['m2', 'm3']), file('f3', 'h3', 300)];
  const { balances: b, totalBytes, totalFiles } = poolBalances(L, ['m1', 'm2', 'm3']);
  assert.equal(totalFiles, 3);
  assert.equal(totalBytes, 100 * 2 + 200 * 2 + 300 * 3, 'copies, not files');
  assert.deepEqual([b.m1.bytes, b.m2.bytes, b.m3.bytes], [100 + 300, 100 + 200 + 300, 200 + 300]);
  assert.deepEqual([b.m1.files.length, b.m2.files.length, b.m3.files.length], [2, 3, 2]);
  assert.ok(Math.abs(b.m1.share + b.m2.share + b.m3.share - 1) < 1e-12, 'shares sum to what is held');
  assert.ok(b.m2.share > b.m3.share && b.m3.share > b.m1.share, 'proportional to bytes held');
});

test('2. a retracted keep falls back; a retracted file holds nothing', () => {
  const L = [file('f1', 'h1', 100), keep('k1', 'h1', ['m1']), retract('r1', ['k1'])];
  const { balances: b } = poolBalances(L, ['m1', 'm2']);
  assert.deepEqual([b.m1.bytes, b.m2.bytes], [100, 100], 'the withdrawn keep leaves the default (everywhere)');
  const L2 = [file('f1', 'h1', 100), retract('r2', ['f1'])];
  const { balances: b2, totalFiles } = poolBalances(L2, ['m1']);
  assert.equal(totalFiles, 0); assert.equal(b2.m1.bytes, 0, 'a withdrawn file holds nothing');
});

test('3. NUL baseline: empty log is zero; an unnamed device is zero, not assumed', () => {
  const { balances: b, totalBytes } = poolBalances([], ['m1']);
  assert.equal(totalBytes, 0); assert.equal(b.m1.bytes, 0); assert.equal(b.m1.share, 0);
  const L = [file('f1', 'h1', 50), keep('k1', 'h1', ['m1'])];
  const { balances: b2 } = poolBalances(L, ['m1', 'm9']);
  assert.equal(b2.m9.bytes, 0, 'm9 holds nothing: not named, not assumed');
  assert.equal(b2.m9.share, 0);
});
