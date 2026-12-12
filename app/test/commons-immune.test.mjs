// The two clocks of response (commons-immune.mjs). What is attacked: that it fires at all, that it fires on self, that it never stops, that a crowd of
// clones is mistaken for a crowd, that a lagging shelf is called malicious, that anything it says is about a person. What is checked: it reacts, it stops,
// and it does not attack self.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeImmune, fires, compose, effectiveN, contradiction, verifyContradiction, retention, marginalRetention, STARTLE, QUORUM } from '../commons-immune.mjs';

const bad = { id: 'served-invalid', kind: 'shelf', all: [{ fact: 'verified', eq: false }, { fact: 'served', gte: 1 }] };
const slow = { id: 'slow-read', kind: 'shelf', all: [{ fact: 'ms', gte: 900 }] };
const ob = (subject = 's1', facts = { verified: false, served: 2 }, extra = {}) => ({ kind: 'shelf', subject, address: 'op-a', facts, ...extra });
const report = (subject, address, over = {}) => ({ receptor: 'served-invalid', kind: 'shelf', subject, address, witness: address + '/d', claim: 'harm', ...over });
const ACTIONS = new Set(['suspect', 'quarantine', 'quarantine-object']);

test('a startle fires on one bad observation, names only the object, and expires by itself', () => {
  const m = makeImmune({ receptors: [bad] });
  const s = m.startle(ob(), 100);
  assert.equal(s.fire, true); assert.equal(s.subject, 's1'); assert.equal(s.action, 'suspect');
  assert.equal(s.until, 100 + STARTLE.ticks);
  assert.ok(ACTIONS.has(s.action));
  assert.ok(!('device' in s) && !('writer' in s) && !('person' in s), 'it says nothing about who');
});

test('it does not attack self: a subject or an address that is this device is never fired on', () => {
  const m = makeImmune({ receptors: [bad], self: new Set(['s1', 'op-a']) });
  assert.equal(m.startle(ob('s1'), 1).reason, 'self');
  assert.equal(m.startle(ob('s2'), 1).reason, 'self');
});

test('it habituates: the same benign stimulus stops firing after three, and a different receptor still works', () => {
  const m = makeImmune({ receptors: [bad, slow] });
  for (let i = 0; i < 3; i++) m.learn('served-invalid', 's1', 'benign');
  assert.equal(m.startle(ob('s1'), 10).reason, 'habituated');
  assert.equal(m.startle(ob('s1', { ms: 1200 }), 10).fire, true, 'another receptor is not habituated');
});

test('a confirmed harm sensitizes: the same receptor fires again, and says why', () => {
  const m = makeImmune({ receptors: [bad] });
  for (let i = 0; i < 3; i++) m.learn('served-invalid', 's1', 'benign');
  assert.equal(m.startle(ob('s1'), 10).fire, false);
  m.learn('served-invalid', 's1', 'harm'); m.learn('served-invalid', 's1', 'harm');
  const s = m.startle(ob('s2'), 11);
  assert.equal(m.startle(ob('s1'), 11).reason, 'sensitized');
  assert.equal(s.fire, true); assert.equal(s.reason, 'sensitized', 'a receptor primed for the class, not just the instance');
});

test('a weak prior signal dampens the next one: a receptor one step from habituation goes quiet', () => {
  const m = makeImmune({ receptors: [bad, slow] });
  m.learn('served-invalid', 's1', 'benign'); m.learn('served-invalid', 's1', 'benign');   // level 2, one below the line
  assert.equal(m.startle(ob('s1', { ms: 1200 }), 10).fire, true);                          // a different receptor primes the subject
  assert.equal(m.level('served-invalid', 's1'), 2);
  assert.equal(m.startle(ob('s1'), 11).reason, 'habituated', 'prepulse pushed it over');
});

test('a response nobody wrote fires: two typed receptors compose into a third, and it is the one that acts', () => {
  const fast = { id: 'not-verified', all: [{ fact: 'verified', eq: false }] };
  const often = { id: 'at-least-three', all: [{ fact: 'served', gte: 3 }] };
  const invented = compose('invalid-and-frequent', fast, often);
  const m = makeImmune({ receptors: [invented] });
  assert.equal(m.startle(ob('s1', { verified: false, served: 2 }), 1).fire, false);
  const s = m.startle(ob('s1', { verified: false, served: 3 }), 1);
  assert.equal(s.fire, true); assert.equal(s.receptor, 'invalid-and-frequent');
  assert.ok(fires(invented, ob('s1', { verified: false, served: 3 })));
});

test('independence is counted, not headcount: ten reports from one address are one voice', () => {
  const clones = Array.from({ length: 10 }, () => report('s1', 'op-a'));
  const n = effectiveN(clones);
  assert.equal(n.witnesses, 10); assert.equal(n.addresses, 1); assert.equal(n.effective, 1);
  const real = effectiveN([report('s1', 'op-a'), report('s1', 'op-b'), report('s1', 'op-c')]);
  assert.equal(real.effective, 3);
});

test('the immune response needs a quorum of independent witnesses, so a clone army cannot confirm a pathogen', () => {
  const m = makeImmune({ receptors: [bad] });
  const clones = m.immune(Array.from({ length: 10 }, () => report('s1', 'op-a')));
  assert.equal(clones[0].verdict, 'insufficient'); assert.equal(clones[0].gap, 'thin_independence');
  const real = m.immune([report('s1', 'op-a'), report('s1', 'op-b'), report('s1', 'op-c')]);
  assert.equal(real[0].verdict, 'confirmed'); assert.equal(real[0].action, 'quarantine-object');
  assert.ok(m.known('served-invalid|shelf'), 'what was confirmed is remembered');
});

test('a lagging shelf is repaired, never quarantined: a difference is not a harm', () => {
  const m = makeImmune({ receptors: [bad] });
  const out = m.immune([report('s1', 'op-a', { claim: 'difference' }), report('s1', 'op-b', { claim: 'difference' }), report('s1', 'op-c', { claim: 'difference' })]);
  assert.equal(out[0].verdict, 'repair'); assert.equal(out[0].action, undefined);
});

test('a storm is not a verdict: a hundred startles still cannot confirm without independence', () => {
  const m = makeImmune({ receptors: [bad] });
  for (let i = 0; i < 100; i++) m.startle(ob('s1'), i);
  assert.equal(m.immune(Array.from({ length: 100 }, () => report('s1', 'op-a')))[0].verdict, 'insufficient');
});

test('a contradiction is provable and checkable by anyone, with no root and no authority', () => {
  const a = { id: 'aa', writer: 'w', seq: 5, verify: () => true }, b = { id: 'bb', writer: 'w', seq: 5, verify: () => true };
  const p = contradiction(a, b);
  assert.equal(p.kind, 'eodb-contradiction/1');
  assert.equal(verifyContradiction(p, (id) => ({ aa: a, bb: b }[id] || null)), true);
  assert.equal(verifyContradiction({ ...p, seq: 6 }, (id) => ({ aa: a, bb: b }[id] || null)), false, 'a changed proof fails');
  assert.equal(contradiction(a, { ...b, seq: 6 }), null, 'different positions do not contradict');
  assert.equal(contradiction(a, { ...b, verify: () => false }), null, 'a bad signature is not evidence');
});

test('nothing it can say is about a person or a device, and nothing it can say destroys anything', () => {
  const m = makeImmune({ receptors: [bad] });
  const said = [m.startle(ob(), 1), ...m.immune([report('s1', 'op-a'), report('s1', 'op-b'), report('s1', 'op-c')])];
  for (const s of said) {
    if (s.action) assert.ok(ACTIONS.has(s.action), s.action);
    assert.ok(!/revoke|ban|delete|remove-device/i.test(JSON.stringify(s)));
  }
});

test('the incentive runs opposite: reach grows with the root of what is served, risk grows with what is kept, so holding more loses', () => {
  const r = retention({ served: 100, retained: 100 });
  assert.ok(r.utility > 0); assert.equal(r.over, 0); assert.equal(r.best, 100);
  const hoard = retention({ served: 100, retained: 10000 });
  assert.ok(hoard.utility < r.utility, 'more held, less good');
  assert.ok(marginalRetention() < 0, 'the next held record is worth less than nothing');
});

test('a reputation condition matches an address inside the range and nothing else', () => {
  const m = makeImmune({ receptors: [{ id: 'drop', kind: 'route', all: [{ fact: 'host', cidr: ['1.10.16.0/20', '1.19.0.0/16'] }] }] });
  const route = (host) => ({ kind: 'route', subject: 'relay:' + host, address: 'op-a', facts: { host } });
  assert.equal(m.startle(route('1.10.16.5'), 1).fire, true);
  assert.equal(m.startle(route('1.10.31.255'), 1).fire, true, 'the last address of the /20');
  assert.equal(m.startle(route('1.10.32.1'), 1).fire, false, 'one past the range');
  assert.equal(m.startle(route('1.19.200.7'), 1).fire, true);
  assert.equal(m.startle(route('example.com'), 1).fire, false, 'a name is never inside a range');
  assert.equal(m.startle(route('::1'), 1).fire, false, 'IPv6 fails closed');
  assert.equal(m.startle(route('999.1.1.1'), 1).fire, false, 'not an address at all');
  assert.equal(m.startle(route('1.10.16.05'), 1).fire, true, 'leading zeros still parse');
});

test('retire takes a receptor out with everything it learned, and leaves the rest', () => {
  const a = { id: 'a', all: [{ fact: 'x', eq: 1 }] }, b = { id: 'b', all: [{ fact: 'x', eq: 1 }] };
  const m = makeImmune({ receptors: [a, b] });
  const o = (s) => ({ kind: 'k', subject: s, address: 'op', facts: { x: 1 } });
  m.startle(o('s1'), 1);
  for (let i = 0; i < 3; i++) m.learn('a', 's1', 'benign');
  assert.equal(m.startle(o('s1'), 2).reason, 'habituated');
  const r = m.retire(['a']);
  assert.deepEqual(r.retired, ['a']);
  assert.deepEqual(r.repertoire, ['b']);
  assert.equal(m.level('a', 's1'), 0, 'its habituation is gone too');
  assert.equal(m.startle(o('s2'), 3).receptor, 'b', 'the survivor still fires');
});
