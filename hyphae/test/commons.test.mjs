// The Cartographer (commons.mjs): the commons is derived, private to the account that derives it, and one hop wide.
// M1's gate: the commons lists exactly the accounts that share a pocket with this one.
// What would show it wrong: a friend of a friend appearing; an account that is only in a pocket I am not in appearing; one person's two devices counted as two
// people; a device I revoked still bringing its pockets into my view; a device nobody claims turned into an account; a device two accounts both claim counted for one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usePure, generateKey } from '../../app/vendor/pharos/identity-pure.mjs';
import * as A from '../account.mjs';
import { commons, overlap, accountOf } from '../commons.mjs';

usePure();
const key = () => generateKey();
const join = (log, sponsor, node) => A.add(log, sponsor, { node: node.pub, proof: A.consent(A.fold(log).acct, sponsor.pub, node) });

/** a person with `n` nodes: their keys, their records and their folded state */
function person(n) {
  const keys = Array.from({ length: n }, key), log = [A.found(keys[0])];
  for (let i = 1; i < n; i++) log.push(join(log, keys[0], keys[i]));
  return { keys, log, get state() { return A.fold(this.log); }, get acct() { return A.fold(this.log).acct; } };
}
const pub = (p, i = 0) => p.keys[i].pub;

test('1. THE GATE: the commons lists exactly the accounts that share a pocket with this one, and stops there', () => {
  const alice = person(2), bob = person(1), carol = person(1), dan = person(1);
  const states = [alice, bob, carol, dan].map((p) => p.state);
  const pockets = [
    { id: 'P1', nodes: [pub(alice, 0), pub(bob)] },
    { id: 'P2', nodes: [pub(alice, 1), pub(carol)] },
    { id: 'P3', nodes: [pub(bob), pub(carol), pub(dan)] },      // alice is not in it
  ];
  const view = commons(alice.acct, states, pockets);
  assert.deepEqual([...view.accounts.keys()].sort(), [bob.acct, carol.acct].sort());
  assert.deepEqual(view.pockets, ['P1', 'P2']);
  assert.deepEqual(overlap(view, bob.acct), ['P1']);
  assert.deepEqual(overlap(view, dan.acct), [], 'a friend of a friend is reached only by an invitation through a shared pocket');
  assert.deepEqual(view.unclaimed, []);
  // the same pockets, read by someone else, give a different view: nothing is shared between views and nothing is stored
  const bobs = commons(bob.acct, states, pockets);
  assert.deepEqual([...bobs.accounts.keys()].sort(), [alice.acct, carol.acct, dan.acct].sort());
  assert.deepEqual(overlap(bobs, carol.acct), ['P3']);
});

test('2. a pocket that holds none of my nodes is not part of my view, even if it is handed in', () => {
  const alice = person(1), bob = person(1), carol = person(1);
  const view = commons(alice.acct, [alice, bob, carol].map((p) => p.state), [{ id: 'P', nodes: [pub(bob), pub(carol)] }]);
  assert.equal(view.accounts.size, 0); assert.deepEqual(view.pockets, []); assert.deepEqual(view.unclaimed, []);
});

test('3. one person\'s two devices in one pocket are one account, and are not me', () => {
  const alice = person(1), bob = person(2);
  const view = commons(alice.acct, [alice, bob].map((p) => p.state), [{ id: 'P', nodes: [pub(alice), pub(bob, 0), pub(bob, 1), pub(bob, 0)] }]);
  assert.deepEqual([...view.accounts.keys()], [bob.acct]);
  assert.deepEqual(view.accounts.get(bob.acct).pockets, ['P']);
});

test('4. a device I revoked no longer brings its pockets into my view, and its pocket sees a node nobody claims', () => {
  const alice = person(2), bob = person(1), carol = person(1);
  const pockets = [{ id: 'P1', nodes: [pub(alice, 0), pub(bob)] }, { id: 'P2', nodes: [pub(alice, 1), pub(carol)] }];
  assert.deepEqual([...commons(alice.acct, [alice, bob, carol].map((p) => p.state), pockets).accounts.keys()].sort(), [bob.acct, carol.acct].sort());
  alice.log.push(A.revoke(alice.log, alice.keys[0], pub(alice, 1)));
  const mine = commons(alice.acct, [alice, bob, carol].map((p) => p.state), pockets);
  assert.deepEqual([...mine.accounts.keys()], [bob.acct], 'carol was reached only through the revoked device');
  const carols = commons(carol.acct, [alice, bob, carol].map((p) => p.state), pockets);
  assert.deepEqual(carols.unclaimed, [{ pocket: 'P2', node: pub(alice, 1) }], 'the revoked key is just a node no account claims');
  assert.equal(carols.accounts.size, 0);
});

test('5. a node no account claims is reported, never given an account of its own', () => {
  const alice = person(1), old = key();
  const view = commons(alice.acct, [alice.state], [{ id: 'P', nodes: [pub(alice), old.pub] }]);
  assert.equal(view.accounts.size, 0);
  assert.deepEqual(view.unclaimed, [{ pocket: 'P', node: old.pub }]);
});

test('6. a node that two accounts both list as active counts for neither', () => {
  const alice = person(1), bob = person(1), shared = key();
  alice.log.push(join(alice.log, alice.keys[0], shared)); bob.log.push(join(bob.log, bob.keys[0], shared));
  const states = [alice, bob].map((p) => p.state);
  assert.deepEqual(accountOf(states, shared.pub), { contested: [alice.acct, bob.acct].sort() });
  const view = commons(alice.acct, states, [{ id: 'P', nodes: [pub(alice), shared.pub] }]);
  assert.equal(view.accounts.size, 0);
  assert.deepEqual(view.contested, [{ pocket: 'P', node: shared.pub, accounts: [alice.acct, bob.acct].sort() }]);
});

test('7. an account cannot derive a commons without its own record', () => {
  const alice = person(1), bob = person(1);
  assert.throws(() => commons(alice.acct, [bob.state], []), /its own record/);
});
