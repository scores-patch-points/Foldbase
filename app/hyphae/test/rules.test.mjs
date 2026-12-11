// A pocket's rules list (hyphae/rules.mjs), read from the entries of a log. Pure: no engine, no relay. The engine's side (what a link really gives, and that a modified client cannot get round it) is app/test/rules.test.mjs.
// What would show it wrong: a guest's entry that changes a rule; an entry the log does not vouch for that changes one; an older entry that beats a newer; a clock that beats causal order; two heads picked without saying so;
// a bad value that is read as a rule; a pocket's own rule overwritten by the person's defaults; a table of what a link gives that disagrees with what `arrivalOf` says.
// Every test that says something is NOT so asserts first that the same entry, written the way that does count, IS so (the controls): an earlier set of tests here said "refused" because everything threw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RULES, RULE_NAMES, RULE_KIND, ruleBody, readRules, effectiveRules, copyPlan, linkRights, memberLinks, arrivalOf, waitingDevices, LET_IN, sameLinks, byFounder } from '../rules.mjs';
import { kindTable, HYPHAE_KINDS } from '../kinds.mjs';
import { latestRuleOf } from '../latest.mjs';

let n = 0;
/** a raw entry as the log holds it: `at` is a number of seconds from a fixed start, `seen` the ids it was written after */
const rule = (rule, value, { by = 'f1.t1', at = ++n, seen = [], id = `r${++n}` } = {}) => ({ id, kind: RULE_KIND, by, at: new Date(1_800_000_000_000 + at * 1000).toISOString(), seen, body: { rule, value } });
const other = (id, seen = []) => ({ id, kind: 'ws', by: 'f1.t1', at: new Date(1_800_000_000_000).toISOString(), seen, body: {} });
const retract = (of, { by = 'f1.t1', id = `x${++n}` } = {}) => ({ id, kind: 'retract', by, at: new Date(1_800_000_000_000 + ++n * 1000).toISOString(), seen: [], of: [of], body: { why: 'taken back' } });
const value = (entries, name, o) => (readRules(entries, o)[name] || {}).value;

test('1. the founder\'s newest entry for a rule is the rule; a rule nobody set is absent, and takes its fallback', () => {
  const a = rule('add', 'founder');
  assert.equal(value([a], 'add'), 'founder', 'control: one entry reads back');
  assert.equal(value([a, rule('add', 'approve')], 'add'), 'approve', 'the newer of two is the rule');
  assert.equal(value([rule('add', 'approve'), a], 'add'), 'approve', 'in whatever order the log lists them');
  assert.deepEqual(readRules([a]).newDevice, undefined, 'a rule nobody set is not invented');
  assert.equal(effectiveRules(readRules([a])).newDevice, RULES.newDevice.fallback);
});

test('2. a device let in by a link is not the founder: its entry changes nothing, though it counts in the log, and a newer one from it does not beat the founder\'s older one', () => {
  const f = rule('add', 'founder', { at: 1 }), g = rule('add', 'members', { by: 'guest.ab12cd34.t9', at: 5 });
  assert.equal(value([f], 'add'), 'founder', 'control: the founder\'s entry stands alone');
  assert.equal(value([rule('add', 'members', { by: 'f1.t1', at: 5 })], 'add'), 'members', 'control: the same words from the founder DO change it');
  assert.equal(value([f, g], 'add'), 'founder', 'the guest\'s newer word is skipped');
  assert.equal(value([g], 'add'), undefined, 'and alone it sets nothing');
  assert.equal(byFounder('guest.ab12cd34.t9'), false); assert.equal(byFounder('f1.t1'), true);
});

test('3. an entry the log does not vouch for changes nothing', () => {
  const f = rule('add', 'founder', { at: 1, id: 'vouched' }), u = rule('add', 'members', { at: 5, id: 'unvouched' });
  assert.equal(value([f, u], 'add', { counted: () => true }), 'members', 'control: when the log vouches for both, the newer is the rule');
  assert.equal(value([f, u], 'add', { counted: (e) => e.id === 'vouched' }), 'founder', 'the one nobody vouched for is skipped');
});

test('4. the account\'s defaults accept the person\'s other devices, and still not a guest: `trustedBy` is the caller\'s word on whose entry counts', () => {
  const mine = rule('add', 'members', { by: 'guest.aaaaaaaa.t1' }), mark = (by) => by.startsWith('guest.aaaaaaaa.');
  assert.equal(value([mine], 'add'), undefined, 'control: with the default, a guest is skipped');
  assert.equal(value([mine], 'add', { trustedBy: mark }), 'members', 'a device the person marked as theirs counts when the caller says so');
  assert.equal(value([rule('add', 'members', { by: 'guest.bbbbbbbb.t1' })], 'add', { trustedBy: mark }), undefined, 'a stranger still does not');
});

test('5. a bad value or an unknown rule is not a rule, and the last good one stands', () => {
  const good = rule('add', 'founder', { at: 1 });
  assert.equal(value([good], 'add'), 'founder', 'control');
  for (const bad of [rule('add', 'everyone', { at: 9 }), rule('add', undefined, { at: 9 }), rule('add', { x: 1 }, { at: 9 }), rule('nonsense', 'founder', { at: 9 }), rule('constructor', 'founder', { at: 9 }), rule('__proto__', 'founder', { at: 9 })]) {
    assert.equal(value([good, bad], 'add'), 'founder', JSON.stringify(bad.body));
    assert.deepEqual(Object.keys(readRules([bad])), [], 'and it sets no rule at all: ' + JSON.stringify(bad.body));
  }
  assert.throws(() => ruleBody('add', 'everyone'), { code: 'BAD_RULE_VALUE' }); assert.throws(() => ruleBody('nonsense', 'x'), { code: 'NO_SUCH_RULE' }); assert.throws(() => ruleBody('toString', 'x'), { code: 'NO_SUCH_RULE' });
  assert.deepEqual(ruleBody('add', 'approve'), { rule: 'add', value: 'approve' });
});

test('6. taking an entry back puts the one before it in force again, and only the founder can take one back', () => {
  const a = rule('newDevice', 'read', { at: 1, id: 'a' }), b = rule('newDevice', 'write', { at: 2, id: 'b' });
  assert.equal(value([a, b], 'newDevice'), 'write', 'control: the newer is in force');
  assert.equal(value([a, b, retract('b')], 'newDevice'), 'read', 'taken back by the founder: the earlier is in force again');
  assert.equal(value([a, b, retract('b', { by: 'guest.ab12cd34.t9' })], 'newDevice'), 'write', 'a guest\'s retraction is skipped');
  assert.equal(value([a, b, retract('b'), retract('a')], 'newDevice'), undefined, 'both taken back: nothing is set');
});

test('7. WHAT COUNTS AS LATEST IS DESCENT: an entry that saw the other is later even when its own clock says earlier; with no sight of each other the clock decides, and it is said to be contested', () => {
  const a = rule('add', 'founder', { at: 100, id: 'a' }), b = rule('add', 'approve', { at: 50, id: 'b', seen: ['a'] });
  assert.equal(value([a, b], 'add'), 'approve', 'b was written after seeing a: it is the head, though the clock of b is older');
  assert.equal(readRules([a, b]).add.contested, false);
  const c = rule('add', 'approve', { at: 50, id: 'c' });
  assert.equal(value([a, c], 'add'), 'founder', 'control: with no sight of each other the newer clock wins');
  assert.equal(readRules([a, c]).add.contested, true, 'and two heads are a contested rule: said, not hidden');
  // seen only through an entry of another kind: the whole graph is walked, not just the rule entries
  const mid = other('mid', ['a']), d = rule('add', 'approve', { at: 50, id: 'd', seen: ['mid'] });
  assert.equal(value([a, mid, d], 'add'), 'approve', 'a rule written after something that came after the other rule is still later');
  assert.equal(value([a, d], 'add'), 'founder', 'control: without the entry between them the log says nothing of descent, and the clock decides');
  // the same id and clock: decided by id, the same every time
  const e = rule('add', 'founder', { at: 7, id: 'e1' }), f = rule('add', 'approve', { at: 7, id: 'e2' });
  assert.equal(value([e, f], 'add'), value([f, e], 'add'), 'a tie is broken the same way whatever the order');
});

test('8. two rules do not touch each other', () => {
  const r = readRules([rule('add', 'approve', { at: 2 }), rule('newDevice', 'read', { at: 1 })]);
  assert.deepEqual([r.add.value, r.newDevice.value], ['approve', 'read']);
  assert.deepEqual(RULE_NAMES, ['add', 'newDevice']);
});

test('9. what holds when the list says nothing is the old way of things, and a new pocket starts at the founder-only default', () => {
  const eff = effectiveRules({});
  assert.deepEqual([eff.add, eff.newDevice, eff.set.add, eff.set.newDevice], ['members', 'write', false, false], 'nothing set: a link adds people who can change things at once, as links always did');
  assert.equal(arrivalOf(eff), 'writes', 'and the screen must say so: it is the engine\'s real behaviour');
  assert.deepEqual(copyPlan({}, {}), [{ rule: 'add', value: 'founder' }, { rule: 'newDevice', value: 'write' }], 'a new pocket starts at: only the founder adds, and a new device may change things once let in');
  assert.throws(() => { eff.add = 'founder'; }, TypeError, 'what holds is frozen');
});

test('10. defaults are copied into a new pocket once, and the pocket\'s own rule is never overwritten by them', () => {
  const defaults = readRules([rule('add', 'approve'), rule('newDevice', 'read')]);
  assert.deepEqual(copyPlan(defaults, {}), [{ rule: 'add', value: 'approve' }, { rule: 'newDevice', value: 'read' }], 'control: the person\'s defaults are what is copied');
  const own = readRules([rule('add', 'members')]);
  assert.deepEqual(copyPlan(defaults, own), [{ rule: 'newDevice', value: 'read' }], 'the pocket has its own word for add: it is not in the plan');
  assert.deepEqual(copyPlan(defaults, readRules([rule('add', 'members'), rule('newDevice', 'write')])), [], 'both set: nothing to copy, so a second copy changes nothing');
});

test('11. what a link gives, for every pair of values: only "members may add" with "a new device may change things" gives a link that writes; every other pair gives one that reads', () => {
  const expected = { 'founder/read': 'reads', 'founder/write': 'waits', 'approve/read': 'reads', 'approve/write': 'waits', 'members/read': 'reads', 'members/write': 'writes' };
  for (const add of RULES.add.values) for (const newDevice of RULES.newDevice.values) {
    const eff = effectiveRules(readRules([rule('add', add), rule('newDevice', newDevice)])), key = `${add}/${newDevice}`;
    assert.equal(arrivalOf(eff), expected[key], key);
    assert.deepEqual(linkRights(eff), expected[key] === 'writes' ? ['read', 'write'] : ['read'], key);
    assert.equal(linkRights(eff).includes('grant'), false, 'a link never carries the right to hand rights on to anyone but its own key');
    assert.equal(memberLinks(eff), add !== 'founder', key);
  }
  assert.deepEqual(Object.keys(expected).length, RULES.add.values.length * RULES.newDevice.values.length, 'every pair was asked');
  assert.equal(sameLinks(effectiveRules({}), effectiveRules(readRules([rule('add', 'members')]))), true, 'setting a rule to what it was already doing changes no link');
  assert.equal(sameLinks(effectiveRules({}), effectiveRules(readRules([rule('add', 'founder')]))), false, 'while founder-only does');
});

test('12. who is waiting for the founder: read-only devices, not an assistant, not a server marked always on, not this one; and none until a rule has been set', () => {
  const devs = [{ pub: 'a', mirror: true }, { pub: 'b', mirror: false }, { pub: 'c', mirror: true, assistant: true }, { pub: 'd', mirror: true, alwaysOn: true }, { pub: 'e', mirror: true, self: true }];
  const set = effectiveRules(readRules([rule('add', 'founder')]));
  assert.deepEqual(waitingDevices(devs, set).map((d) => d.pub), ['a'], 'control: with a rule set, the plain read-only device is waiting and the others are not');
  assert.deepEqual(waitingDevices(devs, effectiveRules({})), [], 'no rule set: a read-only device is a mirror, as it always was');
  assert.deepEqual(waitingDevices(devs, effectiveRules(readRules([rule('add', 'founder'), rule('newDevice', 'read')]))), [], 'a new device may only look: nobody is waiting for more');
  assert.deepEqual(waitingDevices(null, set), []);
  assert.deepEqual([...LET_IN], ['read', 'write'], 'and letting one in never gives the right to let others in');
});

test('12b. the person\'s defaults and a log\'s own rules are different referents: a default in the account\'s log never sets a rule there, and a rule is never read as a default', () => {
  const own = rule('add', 'founder', { at: 1 }), dflt = { ...rule('add', 'members', { at: 9 }), body: ruleBody('add', 'members', { asDefault: true }) };
  assert.deepEqual(dflt.body, { rule: 'add', value: 'members', default: true });
  assert.equal(value([own, dflt], 'add'), 'founder', 'the default does not change this log\'s own rule, however new it is');
  assert.equal(value([own, dflt], 'add', { defaults: true }), 'members', 'control: read as defaults it is the default');
  assert.equal(value([own], 'add', { defaults: true }), undefined, 'and a rule is not a default');
  assert.deepEqual(ruleBody('add', 'founder'), { rule: 'add', value: 'founder' }, 'no mark on a rule of the log itself');
  const d = HYPHAE_KINDS.find((k) => k.op === 'rule=');
  assert.notEqual(d.addr(own.body), d.addr(dflt.body), 'two referents'); assert.equal(d.addr(dflt.body), d.addr({ rule: 'add', value: 'x', default: true }));
  assert.equal(d.addr({ rule: 'add', default: 'true' }), d.addr({ rule: 'add' }), 'only `true` itself is the mark');
  const fake = { ...rule('add', 'members', { at: 9 }), body: { rule: 'add', value: 'members', default: 'yes' } };
  assert.equal(value([fake], 'add'), 'members', 'a mark that is not `true` is a rule of the log itself, as the address reads it');
});

test('13. the kind says what latest means (declared, not derived), one referent per rule name', () => {
  const d = HYPHAE_KINDS.find((k) => k.op === 'rule=');
  assert.ok(d, 'the table has it'); assert.equal(d.kind, RULE_KIND);
  assert.deepEqual(latestRuleOf(d), { rule: 'descent', how: 'declared' });
  assert.equal(d.addr({ rule: 'add', value: 'x' }), d.addr({ rule: 'add', value: 'y' }), 'the same rule is the same referent whatever the value');
  assert.notEqual(d.addr({ rule: 'add' }), d.addr({ rule: 'newDevice' }), 'and two rules are two referents');
  const t = kindTable(HYPHAE_KINDS); assert.deepEqual(t.ops['rule='], [RULE_KIND, 'DEF·Figure']);
});
