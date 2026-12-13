// The pair and the ask (pair.mjs): how a node of an account asks for another of its nodes to be removed from a pocket someone else founded, with proof that stays inside the pocket.
// What would show it wrong: a pair that holds with one signature; a pair or an ask that holds after any field is changed; authority that runs both ways, so a lost younger node
// could remove the elder; an ask that counts without a pair under it, or under a different elder; the same key signing both halves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usePure, generateKey, signBytes } from '../../vendor/pharos/identity-pure.mjs';
import * as P from '../pair.mjs';

usePure();
const key = () => generateKey();
const enc = (s) => new TextEncoder().encode(s);
const sign = (k, text) => signBytes(k.priv, enc(text));
const half = (elder, younger) => P.halfPair({ elder: elder.pub, younger: younger.pub, sigYounger: sign(younger, P.pairText(elder.pub, younger.pub)) });
const whole = (elder, younger) => P.completePair(half(elder, younger), sign(elder, P.pairText(elder.pub, younger.pub)));
const askOf = (elder, node) => P.askBody({ elder: elder.pub, node: node.pub, sig: sign(elder, P.askText(elder.pub, node.pub)) });

test('1. a pair holds only when both nodes signed it, and a half is a half', () => {
  const e = key(), y = key();
  assert.equal(P.isHalf(half(e, y)), true);
  assert.equal(P.isPair(half(e, y)), false);
  assert.equal(P.isPair(whole(e, y)), true);
  assert.equal(P.isHalf(whole(e, y)), false);
});

test('2. a pair and an ask fail when any field, or either signature, is changed', () => {
  const e = key(), y = key(), z = key(), p = whole(e, y), a = askOf(e, y);
  for (const bad of [{ ...p, elder: z.pub }, { ...p, younger: z.pub }, { ...p, sigElder: p.sigYounger }, { ...p, sigYounger: p.sigElder }, { ...p, sigElder: 'f'.repeat(128) }, { ...p, sigYounger: null }, { ...p, elder: p.younger }, null, {}]) assert.equal(P.isPair(bad), false);
  for (const bad of [{ ...a, node: z.pub }, { ...a, elder: z.pub }, { ...a, sig: 'f'.repeat(128) }, { ...a, node: a.elder }, null, {}]) assert.equal(P.isAsk(bad), false);
  assert.equal(P.isAsk(a), true);
});

test('3. one key signing both halves is not a pair', () => {
  const e = key(), y = key(), text = P.pairText(e.pub, y.pub);
  assert.equal(P.isPair(P.completePair(P.halfPair({ elder: e.pub, younger: y.pub, sigYounger: sign(e, text) }), sign(e, text))), false, 'the elder signed the younger\'s half');
  assert.equal(P.isPair(P.completePair(P.halfPair({ elder: e.pub, younger: y.pub, sigYounger: sign(y, text) }), sign(y, text))), false, 'the younger signed the elder\'s');
});

test('4. authority runs one way: an ask counts only from an elder that holds a pair over the node it names', () => {
  const e = key(), y = key(), z = key(), w = key();
  const pairs = [whole(e, y), half(e, z)];
  assert.deepEqual(P.asksThatCount(pairs, [askOf(e, y)]), [{ elder: e.pub, node: y.pub }]);
  assert.deepEqual(P.asksThatCount(pairs, [askOf(y, e)]), [], 'the younger cannot ask for the elder');
  assert.deepEqual(P.asksThatCount(pairs, [askOf(e, z)]), [], 'a half is no authority');
  assert.deepEqual(P.asksThatCount(pairs, [askOf(w, y)]), [], 'a stranger cannot ask');
  assert.deepEqual(P.asksThatCount(pairs, [askOf(e, w)]), [], 'nor for a node it holds no pair over');
  assert.deepEqual(P.asksThatCount([], [askOf(e, y)]), []);
});

test('5. a node may have several elders, and asks are counted once per node, in a fixed order', () => {
  const e1 = key(), e2 = key(), y = key(), z = key();
  const pairs = [whole(e1, y), whole(e2, y), whole(e1, z)], asks = [askOf(e2, y), askOf(e1, y), askOf(e1, z)];
  const got = P.asksThatCount(pairs, asks);
  assert.deepEqual(got.map((a) => a.node), [y.pub, z.pub].sort());
  assert.deepEqual(P.asksThatCount(pairs, [...asks].reverse()).map((a) => a.node), got.map((a) => a.node));
  assert.deepEqual([...P.pairs(pairs).get(y.pub)].sort(), [e1.pub, e2.pub].sort());
});

test('6. driving runs both ways between paired nodes, and only there: agreeing to merge is agreeing to be driven', () => {
  const e = key(), y = key(), z = key(), w = key();
  const bodies = [whole(e, y), half(e, z)];
  assert.equal(P.paired(bodies, e.pub, y.pub), true, 'elder drives younger');
  assert.equal(P.paired(bodies, y.pub, e.pub), true, 'younger drives elder');
  assert.equal(P.paired(bodies, e.pub, z.pub), false, 'a half is no merge');
  assert.equal(P.paired(bodies, e.pub, w.pub), false, 'a stranger drives nothing');
  assert.equal(P.paired(bodies, y.pub, z.pub), false, 'a chain through a third node is not a merge');
  assert.equal(P.paired(bodies, e.pub, e.pub), false, 'a node does not drive itself this way');
  assert.equal(P.paired([], e.pub, y.pub), false);
});
