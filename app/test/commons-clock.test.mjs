// The difference clock: time passes only when something makes a difference.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { differenceClock, MIN_REUSE } from '../commons-clock.mjs';

// kind `a` recurs every 3 events; the events between are one-off kinds that never recur, so they make no gaps
const run = (n) => { const c = differenceClock(); let x = 0; for (let i = 0; i < n; i++) { c.tick(['a']); c.tick([`x${x++}`]); c.tick([`x${x++}`]); } return c; };

test('1. no rate is claimed before there is evidence of one: nothing fades', () => {
  const c = run(MIN_REUSE);                       // MIN_REUSE appearances of `a` make MIN_REUSE - 1 gaps: not enough
  assert.equal(c.known, false); assert.equal(c.halfLife, null); assert.equal(c.maxReuse, null);
  assert.equal(c.weight({ tick: 0 }), 1); assert.equal(c.alive({ tick: 0 }), true);
});

test('2. the half-life is the median gap between differences on the same kind; a mark halves each half-life', () => {
  const c = run(MIN_REUSE + 3);
  assert.equal(c.known, true); assert.equal(c.halfLife, 3); assert.equal(c.maxReuse, 3);
  const m = { tick: c.ticks - 3 };                // laid three differences ago = one half-life
  assert.equal(c.age(m), 3); assert.ok(Math.abs(c.weight(m) - 0.5) < 1e-12);
});

test('3. a mark older than the longest gap ever seen is forgotten; a difference itself never is', () => {
  const c = run(MIN_REUSE + 3);
  assert.equal(c.alive({ tick: c.ticks - 3 }), true);
  assert.equal(c.alive({ tick: c.ticks - 4 }), false);
  assert.equal(c.alive({ tick: c.ticks - 40, difference: true }), true);
});

test('4. one event that touches several kinds is ONE tick', () => {
  const c = differenceClock(); c.tick(['a', 'b', 'c']); assert.equal(c.ticks, 1);
});

test('5. the gap memory is bounded', () => {
  const c = differenceClock({ maxGaps: 8 }); for (let i = 0; i < 100; i++) c.tick(['a']);
  assert.equal(c.gaps, 8);
});
