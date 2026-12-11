// transcripts as cues and an append-only layer log: cut by timing and length (never by pattern), edits supersede and never erase, stale edits are kept and reported
import { test } from 'node:test'; import assert from 'node:assert/strict';
import { CAPTIONS, CaptionsError, pauseThreshold, cuesFromWords, heardKey, bestText, fold, asHeard, edit, revert, serializeLog, parseLog, toVtt, cueAt, wordAt } from '../captions.mjs';
const W = (w, t0, t1) => ({ w, t0, t1 });
// the real 12 s clip's transcript (whisper.cpp small.en, Slate's word times): the words run on with no gaps
const REAL = [['Okay,', 0, .28], ["they're", .28, .61], ['still', .61, .84], ['on', .84, .94], ['the', .94, 1.08], ['feet,', 1.08, 1.36], ['you', 1.36, 1.5], ['hear', 1.5, 1.69], ['me?', 1.69, 2], ['Yeah,', 2, 2.28], ['I', 2.28, 2.33], ['said', 2.33, 2.52], ['it', 2.52, 2.62], ['was', 2.62, 2.77], ['fine.', 2.77, 3],
  ['Sam,', 3, 3.58], ['nice', 3.58, 4.05], ['going.', 4.05, 5], ['Thank', 5, 5.45], ['you.', 5.45, 5.99], ['Tell', 5.99, 6], ['him.', 6, 6], ['Why?', 6, 7], ['Because', 7, 7.38], ['Sam', 7.38, 7.54], ['wrote', 7.54, 7.81], ['two', 7.81, 7.97], ['and', 7.97, 8.13], ['a', 8.13, 8.18], ['half', 8.18, 8.4], ['paragraphs', 8.4, 9], ['and', 9, 9.15], ['I', 9.15, 9.25], ['wrote', 9.25, 9.44], ['37', 9.44, 9.73], ['pages.', 9.73, 10], ['Still?', 10, 11]].map((x) => W(...x));
const talk = (...groups) => { let t = 0; const out = []; for (const [n, gap] of groups) { t += gap; for (let i = 0; i < n; i++) { out.push(W(`w${out.length}`, t, t + 0.3)); t += 0.35; } } return out; };
test('the pause that ends a cue is the natural break in this video\'s own gaps, and there is none when the gaps show no break', () => {
  const words = talk([5, 0], [5, 1.2], [5, 1.0], [5, 1.4]); const g = pauseThreshold(words); assert.ok(g > 0.04 && g < 1.0, `threshold ${g}`); assert.equal(cuesFromWords(words).length, 4, 'four stretches of speech, four cues');
  assert.equal(pauseThreshold(REAL.map((w) => ({ ...w }))), null, 'the real transcript runs on with no gaps: no pause rule'); assert.equal(pauseThreshold(talk([3, 0])), null, 'too few words to say');
});
test('with no pause rule, cues are cut by length and duration only, in order, every word kept', () => {
  const cues = cuesFromWords(REAL); assert.ok(cues.length >= 2); for (const c of cues) { assert.ok(c.heard.length <= CAPTIONS.maxChars, c.heard); assert.ok(c.end - c.start <= CAPTIONS.maxSeconds + 1.01); }
  assert.deepEqual(cues.flatMap((c) => c.words.map((w) => w.w)), REAL.map((w) => w.w)); assert.equal(cues[0].id, '0'); assert.equal(cues[0].start, 0);
  const slow = cuesFromWords(Array.from({ length: 30 }, (_, i) => W('a', i * 1, i * 1 + 0.9))); assert.ok(slow.every((c) => c.end - c.start <= CAPTIONS.maxSeconds + 1), 'a long stretch of short words is cut by duration');
  assert.deepEqual(cuesFromWords([]), []); assert.deepEqual(cuesFromWords(null), []); assert.equal(cuesFromWords([{ w: 'x', t0: NaN, t1: 1 }]).length, 0, 'a word without times is not invented a time');
});
test('an edit is a new entry that supersedes, never erases; the same text twice is not a new entry; revert brings the machine words back', () => {
  const [c0, c1] = cuesFromWords(REAL), by = 'me'; let log = [];
  log = edit(log, c0, 'Okay, they are still on their feet. You hear me?', { by, at: '2026-12-11T10:00:00Z' }); assert.equal(log.length, 1); assert.equal(bestText(c0, log), 'Okay, they are still on their feet. You hear me?'); assert.equal(bestText(c1, log), c1.heard, 'other cues untouched');
  assert.equal(edit(log, c0, ' Okay, they are still on their feet. You hear me? ', { by, at: '2026-12-11T10:01:00Z' }), log, 'the same text is no new entry');
  const l2 = edit(log, c0, 'Okay. They are still on their feet.', { by, at: '2026-12-11T10:02:00Z' }); assert.equal(l2.length, 2); assert.equal(l2[1].supersedes, l2[0].id); assert.equal(log.length, 1, 'the earlier log is not mutated');
  const l3 = revert(l2, c0, { by, at: '2026-12-11T10:03:00Z' }); assert.equal(l3.length, 3); assert.equal(bestText(c0, l3), c0.heard); assert.equal(l3[2].supersedes, l2[1].id); assert.equal(l3.filter((e) => e.kind === 'edit').length, 2, 'both edits are still in the log');
  assert.equal(revert(l3, c0, { by, at: 'x' }), l3, 'nothing to revert'); const l4 = edit(l3, c0, 'Back again.', { by, at: '2026-12-11T10:04:00Z' }); assert.equal(bestText(c0, l4), 'Back again.');
  assert.throws(() => edit(log, c0, 'x', {}), CaptionsError);
});
test('edits made against machine words that are no longer there are kept and reported stale, never applied silently', () => {
  const [c0] = cuesFromWords(REAL), log = edit([], c0, 'Edited.', { by: 'me', at: '2026-12-11T10:00:00Z' });
  const remade = { ...c0, heard: c0.heard.replace('Okay', 'Oh, okay'), words: c0.words }; assert.notEqual(heardKey(remade.heard), heardKey(c0.heard));
  const f = fold([remade], log)[0]; assert.equal(f.text, remade.heard, 'the new machine words show'); assert.equal(f.layer, 'heard'); assert.equal(f.stale, 1); assert.equal(f.entries, 1); assert.equal(log.length, 1, 'the stale edit is still in the log');
  const g = fold([c0], log)[0]; assert.equal(g.layer, 'edited'); assert.equal(g.text, 'Edited.'); assert.equal(g.stale, 0); assert.deepEqual(asHeard([c0])[0].text, c0.heard);
});
test('the log round-trips as lines, and a damaged line is a named error, not a silent skip', () => {
  const [c0, c1] = cuesFromWords(REAL); let log = edit([], c0, 'A', { by: 'me', at: 't1' }); log = edit(log, c1, 'B', { by: 'me', at: 't2' }); assert.deepEqual(parseLog(serializeLog(log)), log); assert.equal(serializeLog([]), ''); assert.deepEqual(parseLog(''), []);
  assert.throws(() => parseLog('{"v":1,"kind":"edit"'), /not JSON/); assert.throws(() => parseLog('{"v":2,"kind":"edit","cue":"0","against":"x","text":"t"}'), /not a caption entry/); assert.throws(() => parseLog('{"v":1,"kind":"edit","cue":"0","against":"x"}'), /not a caption entry/);
});
test('WebVTT: timecodes, escaping, two-line wrap, the best layer shows edits and the heard layer never does', () => {
  const cues = cuesFromWords([W('Fish', 1.5, 2), W('&', 2, 2.2), W('<chips>', 2.2, 3.25)]), log = edit([], cues[0], 'Fish and <chips>', { by: 'me', at: 't' });
  const best = toVtt(cues, log); assert.ok(best.startsWith('WEBVTT\n\n')); assert.ok(best.includes('00:00:01.500 --> 00:00:03.250')); assert.ok(best.includes('Fish and &lt;chips&gt;')); assert.ok(!best.includes('<chips>'));
  assert.ok(toVtt(cues, log, 'heard').includes('Fish &amp; &lt;chips&gt;'), 'the heard track ignores edits'); assert.equal(toVtt([]), 'WEBVTT\n\n');
  const long = cuesFromWords([W('alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron', 0, 4)]); assert.equal(toVtt(long).split('\n').filter((l) => l && !l.includes('-->') && l !== 'WEBVTT').length, 2, 'a long cue is wrapped to two lines');
});
test('cueAt and wordAt follow the playhead for the side-by-side pane: latest started cue, whether inside it, the word being said', () => {
  const cues = cuesFromWords(talk([4, 0], [4, 2.0], [4, 1.8], [4, 2.2], [4, 1.9, 0])); assert.ok(cues.length >= 3); assert.deepEqual(cueAt(cues, -1), { index: -1, inside: false }); assert.equal(cueAt(cues, cues[1].start + 0.1).index, 1);
  const gapT = (cues[0].end + cues[1].start) / 2; assert.deepEqual(cueAt(cues, gapT), { index: 0, inside: false }, 'in the silence the previous cue stays the current one'); assert.equal(wordAt(cues[0], cues[0].words[2].t0 + 0.01), 2); assert.equal(wordAt(cues[0], -5), -1);
});
