// The rules screen (rules-ui.mjs): plain words, every sentence in COPY, no promise the rules do not keep, who may change each rule said on each rule, and nothing claimed that the engine does not do.
// What would show it wrong: a technical word or a promise of safety in what a person reads; a sentence in a screen that is not in COPY (so not linted); a member's screen with a choice on it; a rule row that does not say who may change
// it; a screen that says "cannot change anything" where the engine lets a device change things at once; a name from the log put into the page unescaped; a rule nobody chose shown as if somebody had.
// Every test that says something is absent asserts first that the same builder, given the other input, shows it (the controls).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JARGON } from '../network-ui.mjs';
import { COPY, PROMISES, allWords, rulesHtml, waitingHtml, defaultsHtml, detailOf, labelOf, historyLine } from '../rules-ui.mjs';
import { RULES, RULE_NAMES, effectiveRules, readRules, arrivalOf, linkRights, RULE_KIND } from '../hyphae/rules.mjs';

const found = (list, s) => list.filter((bad) => new RegExp(`\\b${bad.replace(' ', '\\s+')}\\b`, 'i').test(s));   // regex-ok: a lint of our own fixed copy, not a reading of anyone's words
const text = (html) => html.replace(/<[^>]*>/g, '\u0001').split('\u0001').map((t) => t.replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim()).filter(Boolean);   // regex-ok: our own builders' output
const rule = (r, v) => ({ id: `${r}${v}`, kind: RULE_KIND, by: 'f.t', at: '2026-12-10T00:00:00.000Z', seen: [], body: { rule: r, value: v } });
const view = (add, newDevice, { founder = true, set = true, contested = false, waiting = [] } = {}) => {
  const eff = effectiveRules(set ? readRules([rule('add', add), rule('newDevice', newDevice)]) : {});
  return { founder, arrival: arrivalOf(eff), rules: RULE_NAMES.map((r) => ({ rule: r, value: eff[r], set: eff.set[r], contested })), waiting };
};
const pairs = RULES.add.values.flatMap((a) => RULES.newDevice.values.map((n) => [a, n]));

test('1. every sentence is in plain words and promises nothing (and the lint does catch what it should)', () => {
  const words = allWords(); assert.ok(words.length > 30, `there is a lot of copy to check: ${words.length}`);
  assert.deepEqual(found(JARGON, 'Your data is encrypted with an API token.').sort(), ['api', 'encrypted', 'token'].sort(), 'control: the lint finds technical words');
  assert.deepEqual(found(PROMISES, 'This space is safe and secure, and nobody can find you.').sort(), ['safe', 'secure'].sort(), 'control: and promises');
  assert.deepEqual(found(PROMISES, 'Locked until you say so.'), [], 'control: "locked" is the word for protected');
  for (const s of words) { assert.deepEqual(found(JARGON, s), [], `technical word in: ${s}`); assert.deepEqual(found(PROMISES, s), [], `promise in: ${s}`); assert.ok(s.length < 260, `a sentence a person can read: ${s}`); }
});

test('2. nothing a person reads on a screen is outside COPY: the whole of every screen, for every pair of values, as the person who made the space and as a member', () => {
  const ok = new Set(allWords().flatMap((x) => [x, x.toUpperCase()]));   // a heading is shown in capitals, as network-ui.mjs does
  const composite = (t) => { for (const head of [COPY.now, COPY.who, COPY.defaults.start]) if (t.startsWith(`${head}: `)) return ok.has(t.slice(head.length + 2)) || [...RULES.add.values].some((v) => [COPY.values.add[v].label, COPY.values.add[v].you].includes(t.slice(head.length + 2))) || RULE_NAMES.some((r) => RULES[r].values.some((v) => [COPY.values[r][v].label, COPY.values[r][v].you].includes(t.slice(head.length + 2)))); return false; };
  let n = 0;
  for (const [a, d] of pairs) for (const founder of [true, false]) for (const set of [true, false]) {
    for (const t of text(rulesHtml(view(a, d, { founder, set, contested: !set, waiting: [{ pub: 'PUB1', id: 'ID1', name: 'NAME1' }, { pub: 'PUB2', id: 'ID2', name: '' }] })))) {
      if (['NAME1', 'ID1', 'ID2'].includes(t) || !t) continue;   // what the log says about a device is data, not words of ours
      assert.ok(ok.has(t) || composite(t), `not in COPY: "${t}" (${a}/${d}, ${founder ? 'founder' : 'member'}, ${set ? 'set' : 'unset'})`); n++;
    }
  }
  assert.ok(n > 200, `a lot was checked: ${n}`);
  for (const t of text(defaultsHtml({ defaults: { add: 'approve' } }))) assert.ok(ok.has(t) || composite(t), `not in COPY: "${t}"`);
  for (const t of text(waitingHtml([{ pub: 'P', id: 'I', name: 'N' }]))) assert.ok(['N', 'I'].includes(t) || ok.has(t), `not in COPY: "${t}"`);
});

test('3. each rule says who may change it, and only the person who made the space has a choice: a member reads the same list with none', () => {
  const mine = rulesHtml(view('founder', 'write')), theirs = rulesHtml(view('founder', 'write', { founder: false }));
  assert.equal((mine.match(/<select/g) || []).length, 2, 'control: the founder has a choice for each of the two rules'); assert.equal((mine.match(/setRule\('add'/g) || []).length, 1);
  assert.equal((theirs.match(/<select/g) || []).length, 0, 'a member has none'); assert.ok(!/onclick|onchange|<button/.test(theirs), 'and nothing that acts');
  for (const html of [mine, theirs]) assert.equal(text(html).filter((t) => t === `${COPY.who}: ${COPY.whoAnswer}`).length, 2, 'every rule says who may change it: only the person who made the space');
  assert.ok(text(mine).includes(COPY.introYou) && text(theirs).includes(COPY.introMember) && !text(theirs).includes(COPY.introYou), 'each is spoken to in its own voice');
  assert.ok(!text(rulesHtml(view('founder', 'write', { founder: false, waiting: [{ pub: 'P', id: 'I', name: 'N' }] }))).includes('N'), 'and who is waiting is the founder\'s to see and act on');
  assert.ok(text(rulesHtml(view('founder', 'write', { waiting: [{ pub: 'P', id: 'I', name: 'N' }] }))).includes('N'), 'control: the founder sees it');
});

test('4. a rule nobody chose says so, and what really happens; one changed at the same moment from two places says so', () => {
  const chosen = text(rulesHtml(view('founder', 'write'))), unset = text(rulesHtml(view('members', 'write', { set: false })));
  assert.ok(!chosen.includes(COPY.unset), 'control: chosen rules do not say it'); assert.equal(unset.filter((t) => t === COPY.unset).length, 2, 'unset ones do, for each rule');
  assert.ok(unset.includes(COPY.arrival.writes), 'and what happens is that a link changes things straight away, as the engine does with nothing set');
  assert.ok(!chosen.includes(COPY.contested) && text(rulesHtml(view('founder', 'write', { contested: true }))).includes(COPY.contested));
});

test('5. the sentence about what a person who opens a link can do is the engine\'s answer, for every pair, and the limit is always said', () => {
  for (const [a, d] of pairs) {
    const v = view(a, d), t = text(rulesHtml(v)), claim = arrivalOf(effectiveRules(readRules([rule('add', a), rule('newDevice', d)])));
    assert.ok(t.includes(COPY.arrival[claim]), `${a}/${d}: says "${claim}"`);
    for (const other of Object.keys(COPY.arrival).filter((k) => k !== claim)) assert.ok(!t.includes(COPY.arrival[other]), `${a}/${d}: does not also say "${other}"`);
    assert.ok(t.includes(COPY.limit), `${a}/${d}: says that a person who gets a link can look`);
    assert.equal(claim === 'writes', linkRights(effectiveRules(readRules([rule('add', a), rule('newDevice', d)]))).includes('write'), 'and agrees with what a link carries');
  }
  assert.equal(Object.keys(COPY.arrival).length, 3);
});

test('6. no sentence says "cannot change anything" of a pair in which the engine lets a device change things at once', () => {
  for (const add of RULES.add.values) for (const newDevice of RULES.newDevice.values) {
    const eff = effectiveRules(readRules([rule('add', add), rule('newDevice', newDevice)]));
    for (const [r, v] of [['add', add], ['newDevice', newDevice]]) for (const founder of [true, false]) {
      const s = detailOf(r, v, founder); assert.ok(s.length > 10, 'control: there is a sentence');
      if (/cannot change anything/.test(s)) assert.notEqual(arrivalOf(eff), 'writes', `"${s}" is said of ${add}/${newDevice}, where a link changes things at once`);   // regex-ok: our own copy
    }
  }
  assert.ok(RULES.add.values.some((v) => /cannot change anything/.test(detailOf('add', v, true))), 'control: the claim is made somewhere, so the loop above has something to check');
  assert.equal(detailOf('add', 'nonsense', true), '', 'a value that is not in the table has no sentence'); assert.equal(labelOf('nonsense', 'x', true), '');
  assert.ok(!/change/.test(detailOf('add', 'members', false)), 'and "members may add" does not say what the new person can do: the sentence below does');
});

test('7. a name from the log is escaped, and the buttons name the device', () => {
  const html = waitingHtml([{ pub: 'abc"def', id: '<b>x</b>', name: '<img src=x onerror=alert(1)>' }]);
  assert.ok(!html.includes('<img') && !html.includes('<b>x'), 'nothing the log said became markup'); assert.ok(html.includes('&lt;img'));
  assert.ok(html.includes('letInDevice(') && html.includes('removeDevice(') && !html.includes('abc"def'), 'control: the buttons are there, and the device is named with its quotes escaped');
  assert.ok(text(waitingHtml([])).includes(COPY.waiting.none) && !/<button/.test(waitingHtml([])), 'nobody waiting: says so, with nothing to press');
  assert.ok(text(waitingHtml([{ pub: 'P', id: 'I', name: '' }])).includes(COPY.waiting.unnamed), 'a device with no name is called a new device');
  assert.equal(COPY.waiting.removeAsk('Sam').includes('Sam') && COPY.waiting.removeAsk('').includes('this device'), true);
});

test('8. the person\'s defaults: what a new space starts with, an unset one at where a new space starts, and a value that is not in the table is not shown as one', () => {
  const t = text(defaultsHtml({ defaults: { add: 'approve', newDevice: 'read' } })), start = text(defaultsHtml({ defaults: {} }));
  assert.ok(t.includes(`${COPY.defaults.start}: ${COPY.values.add.approve.you}`) && t.includes(`${COPY.defaults.start}: ${COPY.values.newDevice.read.you}`), 'control: what they chose');
  assert.ok(start.includes(`${COPY.defaults.start}: ${COPY.values.add[RULES.add.start].you}`) && start.includes(`${COPY.defaults.start}: ${COPY.values.newDevice[RULES.newDevice.start].you}`), 'nothing chosen: where a new space starts');
  assert.ok(text(defaultsHtml({ defaults: { add: 'everyone' } })).includes(`${COPY.defaults.start}: ${COPY.values.add[RULES.add.start].you}`), 'a value outside the table is where a new space starts');
  assert.equal((defaultsHtml({}).match(/setDefaultRule\(/g) || []).length, 2); assert.ok(t.includes(COPY.defaults.note) && t.includes(COPY.defaults.intro));
  assert.equal(rulesHtml({ founder: true, rules: [{ rule: 'add', value: 'everyone', set: true }, { rule: 'nonsense', value: 'x', set: true }] }).includes('everyone'), false, 'and nor in a rules list');
});

test('9. the change history says what changed in words, and says nothing for what is not a rule', () => {
  const a = historyLine({ rule: 'add', value: 'founder' }), b = historyLine({ rule: 'newDevice', value: 'read', default: true });
  assert.equal(a, 'Rule changed: Who can add people is now "Only the person who made this Foldbase"'); assert.equal(b, 'Rule for new Foldbases changed: What a new device can do is now "Look only"');
  for (const s of [a, b]) { assert.deepEqual(found(JARGON, s), [], s); assert.deepEqual(found(PROMISES, s), [], s); assert.ok(!/rule=|rule-set/.test(s), 'no operation name'); }   // regex-ok: our own copy
  for (const bad of [null, {}, { rule: 'add', value: 'everyone' }, { rule: 'nonsense', value: 'founder' }, { rule: '__proto__', value: 'x' }]) assert.equal(historyLine(bad), '', JSON.stringify(bad));
  for (const r of RULE_NAMES) for (const v of RULES[r].values) assert.ok(historyLine({ rule: r, value: v }).includes(COPY.values[r][v].label), 'every value has its words');
  assert.ok(allWords().includes(COPY.history.is), 'and the words it uses are in the copy the lint reads');
});
