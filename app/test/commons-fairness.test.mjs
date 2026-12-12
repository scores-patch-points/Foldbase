// Fairness machines figure out themselves: negotiated rates, cross-resource balance, equity health, conservation.
// Falsifiers: outliers cannot move the median rate; bounds clip; borrow-compute-must-offer-storage holds at the rate;
// health names the worst; books balance to zero (non-capitalist); every answer carries its audit trail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { negotiateRate, assess, DEFAULT_RATE } from '../commons-fairness.mjs';
import { poolBalances } from '../commons-pool.mjs';

test('1. the rate is the median of reports, bounded, with a fallback — and every input is echoed for audit', () => {
  const r = negotiateRate([{ device: 'a', rate: 10 }, { device: 'b', rate: 12 }, { device: 'c', rate: 1000 }]);
  assert.equal(r.rate, 12, 'median, not mean: the outlier does not drag it');
  assert.equal(r.method, 'median'); assert.equal(r.n, 3);
  assert.deepEqual(r.inputs.map((i) => i.rate).sort((a, b) => a - b), [10, 12, 1000], 'audit: inputs echoed');
  const hi = negotiateRate([{ device: 'a', rate: 5000 }], { max: 100 });
  assert.equal(hi.rate, 100); assert.equal(hi.bounded, true, 'clipped: no gouging');
  assert.equal(hi.bounds.max, 100);
  const lo = negotiateRate([{ device: 'a', rate: 0.01 }], { min: 1 });
  assert.equal(lo.rate, 1, 'floored: no starving');
  const none = negotiateRate([]);
  assert.equal(none.rate, DEFAULT_RATE); assert.equal(none.method, 'fallback');
});

test('2. two machines running the same rule on the same reports converge (stigmergic negotiation, no central decider)', () => {
  const reports = [{ device: 'x', rate: 8, load: 0.7 }, { device: 'y', rate: 14, load: 0.2 }];
  const a = negotiateRate([...reports].reverse()), b = negotiateRate(reports);
  assert.equal(a.rate, b.rate, 'order-independent: deterministic convergence');
});

test('3. borrow compute, offer storage: debt in one resource is paid in the other at the rate', () => {
  const rate = 10;
  const ok = assess([{ device: 'a', storageGiven: 120, storageUsed: 0, computeGiven: 0, computeUsed: 10 }], { rate });
  assert.equal(ok.perDevice[0].balance, 120 - 100, '120 bytes offered against 10 units borrowed at 10/1');
  assert.equal(ok.perDevice[0].fair, true);
  const bad = assess([{ device: 'b', storageGiven: 0, storageUsed: 0, computeGiven: 0, computeUsed: 10 }], { rate });
  assert.equal(bad.perDevice[0].balance, -100);
  assert.equal(bad.perDevice[0].fair, false, 'borrowed compute with no storage offered is not fair');
});

test('4. health names the worst, and the books balance to zero (nothing extracted: not capitalist)', () => {
  const r = assess([
    { device: 'a', storageGiven: 100, computeGiven: 5, computeUsed: 5 },
    { device: 'b', computeUsed: 5 },
  ], { rate: 10, tolerance: 0 });
  assert.equal(r.equitable, false, 'b borrows compute and offers nothing');
  assert.equal(r.worst.device, 'b');
  assert.equal(r.conserved, 100 + 0 - 50, 'what is given equals what is taken, moved not made');
  const even = assess([{ device: 'a', storageGiven: 50, computeUsed: 5 }, { device: 'b', storageGiven: 50, computeUsed: 5 }], { rate: 10 });
  assert.equal(even.equitable, true);
  assert.equal(even.conserved, 0, 'balanced: zero-sum');
});

test('5. storage balances from the log feed fairness directly (pool + fairness compose)', () => {
  const entries = [{ id: 'f1', kind: 'file+', body: { hash: 'h1', size: 100 } }, { id: 'k1', kind: 'keep=', body: { hash: 'h1', nodes: ['a', 'b'] } }];
  const { balances } = poolBalances(entries, ['a', 'b']);
  const r = assess([{ device: 'a', storageGiven: balances.a.bytes, computeUsed: 10 }, { device: 'b', storageGiven: balances.b.bytes }], { rate: 10 });
  assert.equal(r.perDevice.find((d) => d.device === 'a').balance, 100 - 100, 'a holds 100 and borrowed 10 units at 10/1: even');
  assert.equal(r.equitable, true);
});
