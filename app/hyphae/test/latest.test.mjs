// What counts as latest is said by the kind (hyphae/latest.mjs). Tested on small descriptors of our own, so that nothing here names a Foldbase file.
// What would show it wrong: a rule that is guessed when it cannot be derived; `at` handed out by derivation; a declared rule that is not one of the three accepted; an address function asked with a body it cannot read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { latestRuleOf, latestRules, LATEST_RULES } from '../latest.mjs';
import { kindTable } from '../kinds.mjs';

const same = { op: 'a=', kind: 'a', cell: 'DEF·Figure', addr: (b) => `a:${b.id}` };
const fresh = { op: 'b+', kind: 'b', cell: 'INS·Figure', addr: (b, n) => `b:${b.id}:${n()}` };

test('1. a kind whose address is the same every time has a referent with a history (descent); one with a fresh address every time has none (all)', () => {
  assert.deepEqual(latestRuleOf(same), { rule: 'descent', how: 'derived: the same address every time' });
  assert.deepEqual(latestRuleOf(fresh), { rule: 'all', how: 'derived: a fresh address for every entry' });
});

test('2. a declared rule wins over a derived one, and only the three rules are accepted', () => {
  assert.deepEqual(latestRuleOf({ ...same, latest: 'at' }), { rule: 'at', how: 'declared' }, 'at is only ever declared');
  assert.deepEqual(latestRuleOf({ ...fresh, latest: 'descent' }), { rule: 'descent', how: 'declared' });
  assert.deepEqual(latestRuleOf({ ...same, latest: 'newest' }), { gap: 'unknown_latest_rule', rule: 'newest' }, 'not guessed for');
  assert.deepEqual([...LATEST_RULES], ['descent', 'at', 'all']);
});

test('3. `at` is never derived: no descriptor without a declaration comes out as it', () => {
  for (const d of [same, fresh, { op: 'c=', kind: 'c', cell: 'DEF·Figure', addr: () => 'c' }]) assert.notEqual(latestRuleOf(d).rule, 'at');
});

test('4. an address that needs a real body, or is not a string, is a typed gap and not a guess', () => {
  const needsBody = { op: 'd=', kind: 'd', cell: 'DEF·Figure', addr: (b) => `d:${b.rows.map((r) => r.id).join()}` };
  const notString = { op: 'e=', kind: 'e', cell: 'DEF·Figure', addr: () => 7 };
  assert.equal(latestRuleOf(needsBody).gap, 'underivable');
  assert.equal(latestRuleOf(notString).gap, 'underivable');
  assert.equal(latestRuleOf(null).gap, 'underivable');
  assert.equal(latestRuleOf({ op: 'x', kind: 'x' }).gap, 'underivable', 'no address function');
});

test('5. a whole table: every kind gets an answer, keyed by its operation', () => {
  const t = kindTable([same, fresh]);
  const r = latestRules(t);
  assert.deepEqual([...r.keys()].sort(), ['a=', 'b+']);
  assert.equal(r.get('a=').rule, 'descent'); assert.equal(r.get('b+').rule, 'all');
});
