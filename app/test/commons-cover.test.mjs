// Cover traffic, falsified: fixed cadence, fixed sizes, real work folded in, NUL baseline when there is nowhere to send.
// Falsifiers: any size pads to a bucket (never its real length); a tick with recent real work sends no cover; an idle tick sends cover; no routes means no cover;
// the same inputs give the same tick (deterministic without live randomness); buckets are the only sizes that go out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bucketFor, padTo, nextTick, shouldCover, BUCKETS } from '../commons-cover.mjs';

test('1. every size pads up to a bucket, never its real length; too big is refused, not leaked', () => {
  assert.equal(bucketFor(0), 1024);
  assert.equal(bucketFor(100), 1024);
  assert.equal(bucketFor(1024), 1024);
  assert.equal(bucketFor(1025), 16384);
  assert.equal(bucketFor(10 * 1024 * 1024), null, 'over the largest bucket: split it, do not send its size');
  assert.deepEqual([...BUCKETS].sort((a, b) => a - b), BUCKETS, 'buckets ascend');
  const p = padTo(new Uint8Array([1, 2, 3]), 1024);
  assert.equal(p.length, 1024); assert.deepEqual([...p.slice(0, 3)], [1, 2, 3]); assert.ok(p.slice(3).every((b) => b === 0), 'zero-filled, not random (random padding would be a distinguisher)');
  assert.equal(padTo(new Uint8Array(2000), 1024), null, 'does not fit: refused, not truncated');
});

test('2. cover only on cadence without real work; nowhere to send means silence (NUL baseline)', () => {
  const base = { lastRealAt: 0, lastTickAt: 0, baseMs: 60000, jitterMs: 0, rand: () => 0 };
  assert.deepEqual(shouldCover({ ...base, now: 59999, hasRoutes: true }), { cover: false, why: 'not-yet' });
  assert.deepEqual(shouldCover({ ...base, now: 60000, hasRoutes: true }), { cover: true, why: 'cadence' });
  assert.deepEqual(shouldCover({ ...base, now: 999999, lastRealAt: 999000, lastTickAt: 0, hasRoutes: true }), { cover: false, why: 'real-work-went' }, 'real work went since the tick: no cover needed');
  assert.deepEqual(shouldCover({ ...base, now: 999999, hasRoutes: false }), { cover: false, why: 'nowhere-to-send' });
});

test('3. ticks slip by jitter but stay deterministic without live randomness (tests stable, live varied)', () => {
  assert.equal(nextTick(0, 60000, 5000, () => 0), 60000);
  assert.equal(nextTick(0, 60000, 5000, () => 0.9999), 60000 + 5000);
  assert.equal(nextTick(1000, 60000, 5000, () => 0.5), 61000 + 2500);
  assert.ok(nextTick(0, 60000, 5000) >= 60000 && nextTick(0, 60000, 5000) <= 65000, 'default rand slips within the window');
});
