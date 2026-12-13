// The commons hangs together: pool balances feed fairness, fairness orders escape candidates, escape moves with reserve fallback — end to end, audited at each step, nothing dropped.
// Falsifier: a reclaim with unfair distribution picks the fairest host with room (not the first listed); the whole chain preserves totals; an empty pool escapes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poolBalances } from '../commons-pool.mjs';
import { negotiateRate, assess } from '../commons-fairness.mjs';
import { escapePlan } from '../commons-escape.mjs';
import { makeReserve } from '../commons-fdic.mjs';

test('pool to fairness to escape: a coherent chain, audited at each link', () => {
  const entries = [
    { id: 'f1', kind: 'file+', body: { hash: 'h1', size: 100 } },
    { id: 'k1', kind: 'keep=', body: { hash: 'h1', nodes: ['a', 'b'] } },
    { id: 'f2', kind: 'file+', body: { hash: 'h2', size: 200 } },
    { id: 'k2', kind: 'keep=', body: { hash: 'h2', nodes: ['b', 'c'] } },
  ];
  const members = ['a', 'b', 'c'];
  const { balances, totalBytes } = poolBalances(entries, members);
  assert.equal(totalBytes, (100 * 2) + (200 * 2));
  assert.deepEqual([balances.a.bytes, balances.b.bytes, balances.c.bytes], [100, 300, 200]);
  const rate = negotiateRate([{ device: 'a', rate: 10 }, { device: 'b', rate: 12 }, { device: 'c', rate: 1000 }]);
  assert.equal(rate.rate, 12);
  const assessed = assess([
    { device: 'a', storageGiven: balances.a.bytes, storageUsed: 0, computeGiven: 0, computeUsed: 0 },
    { device: 'b', storageGiven: balances.b.bytes, storageUsed: 0, computeGiven: 0, computeUsed: 30 },
    { device: 'c', storageGiven: balances.c.bytes, storageUsed: 0, computeGiven: 10, computeUsed: 0 },
  ], { rate: rate.rate });
  assert.equal(assessed.equitable, false, 'b borrowed 30 compute (needs 360 bytes at rate 12) but holds only 300');
  assert.equal(assessed.worst.device, 'b');
  const ordered = [...assessed.perDevice].sort((x, y) => y.balance - x.balance).map((d) => ({ host: d.device, free: 1000 }));
  const p = escapePlan({ h1: { size: 100, holders: ['r0', 'a'] } }, { host: 'r0', reason: 'reclaimed' }, ordered);
  assert.equal(p.unlist.length, 1, 'already redundant: unlist, do not move');
  const p2 = escapePlan({ h9: { size: 50, holders: ['r0'] } }, { host: 'r0' }, ordered);
  assert.equal(p2.moves[0].to, 'c', 'fairest with room first (c gave most, b owes most)');
  assert.ok(p2.audit.host === 'r0' && p2.audit.candidates.includes('c'));
});

test('reserve fills what fairness cannot place honestly, and the whole chain stays audited', () => {
  const reserve = makeReserve();
  reserve.pledge('rx', 'commons', 500);
  const p = escapePlan({ h1: { size: 100, holders: ['r0'] } }, { host: 'r0' }, [], reserve.candidates());
  assert.equal(p.moves.length, 1); assert.equal(p.moves[0].to, 'rx'); assert.equal(p.moves[0].via, 'reserve');
  const d = reserve.draw('rx', 'h1', 100);
  assert.ok(d);
  const audit = reserve.audit();
  assert.equal(audit.pledged.find((x) => x.host === 'rx').used, 100);
  assert.equal(audit.draws.length, 1);
});
