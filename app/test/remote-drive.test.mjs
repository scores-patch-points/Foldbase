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
  for (const bad of [null, {}, [], { ...ask(), id: 'xyz' }, { ...ask(), id: 'A'.repeat(16) }, { ...ask(), from: 'nope' }, { ...ask(), to: P1 }, { ...ask(), op: 'tap' }, { ...ask(), op: 'where', params: null }, { ...ask(), params: [] }, { ...ask(), from: P1, to: P1 }, { ...ask(), op: 'run' }, { ...ask(), op: 'run', params: { cap: '' } }, { ...ask(), op: 'run', params: { cap: 'x'.repeat(65) } }]) assert.equal(isAsk(bad), false);
  assert.equal(isAsk(ask({ op: 'run', params: { cap: 'temp', params: {} } })), true);
  assert.equal(isTell(tell()), true);
  for (const bad of [null, {}, { ...tell(), req: '' }, { ...tell(), from: P1, to: P1 }, { ...tell(), result: null }]) assert.equal(isTell(bad), false);
  assert.deepEqual(OPS, ['where', 'caps', 'run'], 'background ops only; foreground ops are absent on purpose');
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

test('4. answering writes one where-tell per unanswered ask, and nothing else', async () => {
  const state = { sel: 'docs', view: null };
  const got = await answerAsks({ asks: [ask()], tells: [], me: P2, state, paired: pairedWith });
  assert.equal(got.length, 1);
  assert.deepEqual([got[0].req, got[0].from, got[0].to], [ID, P2, P1]);
  assert.deepEqual(got[0].result, state);
  assert.deepEqual((await answerAsks({ asks: [ask(), ask({ id: 'f'.repeat(16) })], tells: [], me: P2, state, paired: pairedWith })).map((t) => t.req), [ID, 'f'.repeat(16)]);
  assert.deepEqual(await answerAsks({ asks: [ask({ from: P3 })], tells: [], me: P2, state, paired: pairedWith }), [], 'a stranger gets no tell');
  assert.deepEqual(await answerAsks({ asks: [ask()], tells: [tell()], me: P2, state, paired: pairedWith }), [], 'an answered ask gets no second tell');
});

test('5. caps lists the pool; run carries another computer\u2019s value back, or an honest error', async () => {
  const caps = { temp: async () => 21.5, boom: async () => { throw new Error('sensor unplugged'); }, big: async () => 'x'.repeat(70000) };
  const css = await answerAsks({ asks: [ask({ op: 'caps', params: {} })], tells: [], me: P2, paired: pairedWith, caps });
  assert.deepEqual(css[0].result, { ops: [...OPS], caps: ['temp', 'boom', 'big'] }, 'the pool directory');
  const ok = await answerAsks({ asks: [ask({ op: 'run', params: { cap: 'temp', params: {} } })], tells: [], me: P2, paired: pairedWith, caps });
  assert.deepEqual(ok[0].result, { ok: true, value: 21.5 }, 'another computer\u2019s capability, used from here');
  const no = await answerAsks({ asks: [ask({ op: 'run', params: { cap: 'nope', params: {} } })], tells: [], me: P2, paired: pairedWith, caps });
  assert.deepEqual(no[0].result, { ok: false, error: 'unknown-cap' });
  const bad = await answerAsks({ asks: [ask({ op: 'run', params: { cap: 'boom', params: {} } })], tells: [], me: P2, paired: pairedWith, caps });
  assert.deepEqual(bad[0].result, { ok: false, error: 'sensor unplugged' }, 'a failing capability fails loudly, not silently');
  const big = await answerAsks({ asks: [ask({ op: 'run', params: { cap: 'big', params: {} } })], tells: [], me: P2, paired: pairedWith, caps });
  assert.deepEqual(big[0].result, { ok: false, error: 'too-big' }, 'the log is not a dump truck');
});
