// The McCauley rule: never attached without an escape plan. Falsifiers: a sole copy on a reclaimed host is moved before it is gone; a redundant copy needs
// no move (only unlisting); nothing fits means honestly uncovered, never silent; empty holdings or no reclaim moves nothing; the planner is instant (the 30-second budget is all for copying).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapePlan } from '../commons-escape.mjs';

test('1. a file held only on the reclaimed host is moved to the first candidate that fits', () => {
  const holdings = { h1: { size: 100, holders: ['r1'] }, h2: { size: 200, holders: ['r1', 'r2'] } };
  const r = escapePlan(holdings, { host: 'r1', reason: 'owner needs it back' }, [{ host: 'r2', free: 50 }, { host: 'r3', free: 500 }]);
  assert.deepEqual(r.moves, [{ file: 'h1', size: 100, from: 'r1', to: 'r3' }], 'h1 moves (r2 too small); h2 already redundant, no copy');
  assert.deepEqual(r.unlist, [{ file: 'h2', from: 'r1' }], 'h2 only unlisted');
  assert.deepEqual(r.uncovered, []);
  assert.equal(r.audit.host, 'r1');
});

test('2. nothing fits means honestly uncovered, never silent; nothing recorded means nothing moves', () => {
  const holdings = { h1: { size: 1000, holders: ['r1'] } };
  const r = escapePlan(holdings, { host: 'r1' }, [{ host: 'r2', free: 10 }]);
  assert.equal(r.moves.length, 0);
  assert.deepEqual(r.uncovered, [{ file: 'h1', size: 1000, reason: 'no candidate fits' }]);
  assert.deepEqual(escapePlan({}, { host: 'r1' }, [{ host: 'r2', free: 99 }]).moves, []);
  assert.deepEqual(escapePlan({ h1: { size: 5, holders: ['r9'] } }, { host: 'r1' }, [{ host: 'r2', free: 99 }]).moves, [], 'reclaim names a host that holds nothing');
  assert.deepEqual(escapePlan({ h1: { size: 5, holders: ['r1'] } }, null, [{ host: 'r2', free: 99 }]).moves, [], 'no reclaim, no moves');
});

test('3. the planner is instant: a thousand files plan in well under the escape window (the budget is all for copying)', () => {
  const holdings = {};
  for (let i = 0; i < 1000; i++) holdings[`h${i}`] = { size: 1000 + (i % 7), holders: i % 3 === 0 ? ['r1'] : ['r1', 'r2'] };
  const cands = [{ host: 'r2', free: 1e9 }, { host: 'r3', free: 1e9 }];
  const t0 = Date.now();
  const r = escapePlan(holdings, { host: 'r1' }, cands);
  const ms = Date.now() - t0;
  assert.ok(ms < 1000, `1000 files planned in ${ms}ms (the 30-second budget is for bytes, not decisions)`);
  assert.equal(r.moves.length + r.unlist.length, 1000, 'every file accounted for: moved or already safe');
  assert.equal(r.uncovered.length, 0);
});
