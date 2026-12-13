// Per-peer stigmergic backoff: private reluctance, no shared verdict, evaporates by good behavior.
// Falsifiers: failures raise and successes lower; prefer orders eager-first without dropping; two instances are independent; forgetting restores eagerness.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePeerReluctance, observeVerified, CAP } from '../commons-peer.mjs';

test('1. failures raise reluctance and successes lower it; a stranger is eager', () => {
  const r = makePeerReluctance();
  assert.equal(r.level('nobody'), 0, 'control: unknown peer is eager, not suspect');
  assert.equal(r.observe('b', false), 1);
  assert.equal(r.observe('b', false), 2);
  assert.equal(r.observe('b', false), 3);
  assert.equal(r.level('b'), 3, 'three failures');
  assert.equal(r.level('c'), 0, 'control: a peer with no failures stays eager');
  assert.equal(r.observe('b', true), 2);
  assert.equal(r.observe('b', true), 1);
  assert.equal(r.observe('b', true), 0, 'three successes evaporate three failures');
  assert.equal(r.level('b'), 0);
});

test('2. reluctance is bounded, and prefer orders eager-first without dropping anyone', () => {
  const r = makePeerReluctance();
  for (let i = 0; i < CAP + 5; i++) r.observe('b', false);
  assert.equal(r.level('b'), CAP, 'capped, not runaway');
  assert.deepEqual(r.prefer(['b', 'c', 'a']), ['c', 'a', 'b'], 'eager first, ties keep order');
  assert.deepEqual(r.prefer(['b']), ['b'], 'even the most reluctant is still dialled last, never refused');
});

test('3. two instances are independent, and forgetting restores eagerness', () => {
  const a = makePeerReluctance(), g = makePeerReluctance();
  a.observe('b', false); a.observe('b', false);
  assert.equal(a.level('b'), 2, 'control: A saw B fail');
  assert.equal(g.level('b'), 0, "G did not: no verdict was shared, G's own traces say nothing");
  a.forget('b');
  assert.equal(a.level('b'), 0, 'forgetting is safe: unknown is eager');
  a.observe('b', false); g.observe('b', true);
  assert.equal(a.level('b'), 1); assert.equal(g.level('b'), 0, 'each moves only on what it saw');
});

test('4. verifyAccess folds into reluctance by writer: bad-sig and unauthorized raise it, counted lowers it, unsigned/expired do not punish', () => {
  const r = makePeerReluctance();
  const entries = [{ id: 'g1', by: 'good' }, { id: 'b1', by: 'bad' }, { id: 'b2', by: 'bad' }, { id: 'n1', by: 'newbie' }, { id: 'x1', by: 'expired' }];
  observeVerified(r, { entries, counted: new Set(['g1']), uncounted: [{ id: 'b1', why: 'bad signature' }, { id: 'b2', why: 'signer not authorized' }, { id: 'n1', why: 'unsigned' }, { id: 'x1', why: 'capability expired' }] });
  assert.equal(r.level('good'), 0, 'counted entries reinforce (stay eager)');
  assert.equal(r.level('bad'), 2, 'forgery + unauthorized speaking raise it');
  assert.equal(r.level('newbie'), 0, 'unsigned is not punished: a new device is not a suspect');
  assert.equal(r.level('expired'), 0, 'expired is not punished: lapsed, not malicious');
  observeVerified(r, { entries: [{ id: 'b3', by: 'bad' }], counted: new Set(['b3']), uncounted: [] });
  assert.equal(r.level('bad'), 1, 'good behavior evaporates the cold trail');
});</atem:igual>
</atem:invoke>
</atem:function_calls>/>
