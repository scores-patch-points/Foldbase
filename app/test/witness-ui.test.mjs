// witness-ui.mjs: the words for what the Witness found. The same lint network-ui.test.mjs applies to its own copy (no technical words; nothing that promises anonymity, safety or security), and what the
// builders show and do not show: nothing when all is well, a line when a device's newest changes are gone, no claim when the pass could not ask every place, and other people's devices only as asked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COPY, lines, witnessHtml, allWords } from '../witness-ui.mjs';
import { JARGON } from '../network-ui.mjs';

const rx = (bad) => new RegExp(`\\b${bad.replace(' ', '\\s+')}\\b`, 'i');   // regex-ok: a lint of our own fixed copy, not a reading of anyone's words
const PROMISES = ['anonymous', 'anonymity', 'safe', 'safely', 'safety', 'secure', 'security', 'untraceable', 'private'];
const ok = { judged: true, why: null, at: 1, lost: [], healed: [], read: {}, heads: {} };
const gone = (writer, from = 'head') => ({ writer, seq: 4, listed: 3, from });

test('1. every sentence a person can read avoids the technical words, and promises nothing about anonymity, safety or security', () => {
  const words = allWords(); assert.ok(words.length >= 10, `there is copy to check: ${words.length}`);
  for (const s of words) {
    for (const bad of JARGON) assert.ok(!rx(bad).test(s), `"${bad}" in: ${s}`);
    for (const bad of PROMISES) assert.ok(!rx(bad).test(s), `a promise ("${bad}") in: ${s}`);
    assert.ok(s.trim().length > 0 && !/undefined|\[object|NaN/.test(s), s);   // regex-ok: same
  }
});

test('2. the checker can fail: a technical word, and a promise, are each found', () => {
  assert.ok(JARGON.some((bad) => rx(bad).test('The piece of the log is gone from the route.')), 'a technical word is found');
  assert.ok(PROMISES.some((bad) => rx(bad).test('Your changes are safe here.')), 'a promise is found'); assert.ok(!PROMISES.some((bad) => rx(bad).test('Your changes are locked on this device.')), 'and "locked" is not one');
});

test('3. nothing to say when all is well; a line when a device\'s newest changes are gone, and how this device knows; and no claim when it could not ask every place', () => {
  assert.deepEqual(lines(ok), [], 'positive control first: a state with nothing wrong is empty'); assert.equal(witnessHtml(ok), '');
  const l = lines({ ...ok, lost: [gone('dev.t1')] }); assert.equal(l.length, 1); assert.equal(l[0].kind, 'lost'); assert.equal(l[0].text, COPY.oneGone(COPY.another), 'a device it does not know by name is "another device"'); assert.equal(l[0].how, COPY.fromHead);
  assert.equal(lines({ ...ok, lost: [gone('dev.t1', 'read')] })[0].how, COPY.fromRead, 'and one it had read is said differently');
  assert.equal(lines({ ...ok, lost: [gone('dev.t1')] }, { nameOf: () => 'Maria\'s phone' })[0].text, COPY.oneGone('Maria\'s phone'), 'with a name, the name');
  assert.equal(lines({ ...ok, lost: [gone('a.t1'), gone('b.t1')] })[0].text, COPY.manyGone(2));
  const off = { ...ok, judged: false, why: 'a place did not answer', lost: [gone('dev.t1')] };
  assert.deepEqual(lines(off).map((x) => x.kind), ['unchecked'], 'a pass that could not ask every place claims no loss, whatever the list says'); assert.ok(!lines(off).some((x) => x.kind === 'lost'));
  assert.deepEqual(lines({ ...ok, judged: false, why: 'no pass has asked the places yet', at: null }), [], 'before any pass there is nothing to say at all');
  assert.deepEqual(lines(null), []);
});

test('4. other people\'s devices are listed only as asked, and a healed place is told in plain numbers', () => {
  const state = { ...ok, lost: [gone('mine.t1'), gone('theirs.t1')] };
  const mineOnly = lines(state, { show: (w) => w.startsWith('mine.') }); assert.equal(mineOnly.length, 1); assert.equal(mineOnly[0].text, COPY.oneGone(COPY.another), 'one device left after the filter, so the one-device sentence');
  assert.deepEqual(lines(state, { show: () => false }), [], 'none shown: nothing said');
  const healed = lines({ ...ok, healed: [{ uri: 'relay:x', place: 'Home server', copied: 3, refused: 0 }, { uri: 'relay:y', place: 'Old drive', copied: 0, refused: 1 }] });
  assert.deepEqual(healed.map((x) => x.text), [COPY.healed('Home server', 3), COPY.refused('Old drive')]); assert.equal(COPY.healed('P', 1), 'P was missing one thing and has it again.');
});

test('5. the card is escaped, and its warning appears only for a loss', () => {
  const html = witnessHtml({ ...ok, lost: [gone('dev.t1')] }, { nameOf: () => '<b>x</b> & "y"' });
  assert.ok(html.includes('wwarn') && html.includes(COPY.title), 'a loss is a warning'); assert.ok(!html.includes('<b>x</b>') && html.includes('&lt;b&gt;x&lt;/b&gt; &amp; &quot;y&quot;'), 'what a device is called is data, and is escaped');
  const calm = witnessHtml({ ...ok, healed: [{ uri: 'u', place: 'Home', copied: 1, refused: 0 }] }); assert.ok(calm.length > 0 && !calm.includes('wwarn'), 'a topped-up place is told, and is not a warning');
});
