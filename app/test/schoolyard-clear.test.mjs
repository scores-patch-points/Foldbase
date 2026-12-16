import test from 'node:test';
import assert from 'node:assert/strict';
import { clears } from '../schoolyard/clear.mjs';

test('existing is not being established', () => {
  assert.equal(clears(0, 1), 'established');
  assert.equal(clears(1, 2), 'established');
  assert.equal(clears(1, 1), 'below_ground');   // the name was already there: a fake save must not count it
  assert.equal(clears(0, 0), 'no_presence');
  assert.equal(clears(2, 1), 'below_ground');
});
test('no verdict without a ground', () => { assert.throws(() => clears(undefined, 1), /no_ground/); });
