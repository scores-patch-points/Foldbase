// Remote drive, falsified without a network: asks validate, tells match, only paired nodes are answered, and strangers,
// self-asks, malformed bodies and already-answered asks are all refused. The pairing rule itself is pair.mjs paired;
// here it is injected, so this file proves the gating, not the pairing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OPS, askBody, tellBody, isAsk, isTell, asksToAnswer, tellFor, answerAsks } from '../remote-drive.mjs';

const P1 = 'a'.repeat(64), P2 = 'b'.repeat(64), P3 = 'c'.repeat(64);
const ID = '0123456789abcdef';
const pairedWith = (bodies, a, b) => (a === P1 && b === P2) || (a === P2 && b === P1);
const ask = (over = {}) => askBody({ id: ID, from: P1, to: P2, op: 'where', params: {}, ...over });
const tell = (over = {}) => tellBody({ req: ID, from: P2, to: P1, result: { sel: 'docs' }, ...over });

test('1. asks validate: good ones pass, everything else is null-shaped (never throws)', () => {
  assert.equal(isAsk(ask()), true);
  for (const bad of [null, {}, [], { ...ask(), id: 'xyz' }, { ...ask(), id: 'A'.repeat(16) }, { ...ask(), from: 'nope' }, { ...ask(), to: P1 }, { ...ask(), op: 'tap' }, { ...ask(), op: 'where', params: null }, { ...ask(), params: [] }, { ...ask(), from: P1, to: P1 }]) assert.equal(isAsk(bad), false);
  assert.equal(isTell(tell()), true);
  for (const bad of [null, {}, { ...tell(), req: '' }, { ...tell(), from: P1, to: P1 }, { ...tell(), result: null }]) assert.equal(isTell(bad), false);
  assert.deepEqual(OPS, ['where'], 'v1 has one background op; foreground ops are absent on purpose');
});

test('2. only paired nodes are answered: strangers, self-asks and the unpaired are refused', () => {
  const good = ask();
  assert.deepEqual(asksToAnswer([good], [], P2, null, { paired: pairedWith }), [good]);
  assert.deepEqual(asksToAnswer([ask({ from: P3 })], [], P2, null, { paired: pairedWith }), [], 'stranger refused');
  assert.deepEqual(asksToAnswer([ask({ from: P2, to: P2 })], [], P2, null, { paired: pairedWith }), [], 'self-ask refused (and malformed: from===to)');
  assert.deepEqual(asksToAnswer([good], [], P3, null, { paired: pairedWith }), [], 'addressed elsewhere');
  assert.deepEqual(asksToAnswer([good], [tell()], P2, null, { paired: pairedWith }), [], 'already answered');
  assert.deepEqual(asksToAnswer([good, ask({ id: 'f'.repeat(16) })], [], P2, null, { paired: pairedWith }).map((a) => a.id), [ID, 'f'.repeat(16)], 'log order kept');
});

test('3. tells match by ask id and host; anything else is null', () => {
  assert.deepEqual(tellFor([tell()], ID, P2), tell());
  assert.equal(tellFor([tell()], 'nope', P2), null);
  assert.equal(tellFor([tell({ from: P3 })], ID, P2), null, 'another node\u2019s tell is not the host\u2019s');
  assert.equal(tellFor([], ID, P2), null);
});

test('4. answering writes one where-tell per unanswered ask, and nothing else', () => {
  const state = { sel: 'docs', view: null };
  const got = answerAsks({ asks: [ask()], tells: [], me: P2, state, paired: pairedWith });
  assert.equal(got.length, 1);
  assert.deepEqual([got[0].req, got[0].from, got[0].to], [ID, P2, P1]);
  assert.deepEqual(got[0].result, state);
  assert.deepEqual(answerAsks({ asks: [ask(), ask({ id: 'f'.repeat(16) })], tells: [], me: P2, state, paired: pairedWith }).map((t) => t.req), [ID, 'f'.repeat(16)]);
  assert.deepEqual(answerAsks({ asks: [ask({ from: P3 })], tells: [], me: P2, state, paired: pairedWith }), [], 'a stranger gets no tell');
  assert.deepEqual(answerAsks({ asks: [ask()], tells: [tell()], me: P2, state, paired: pairedWith }), [], 'an answered ask gets no second tell');
});
