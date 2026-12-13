// Words with times from a Whisper reading: grouping tokens into words, snapping each word's edges to the real silences of the waveform
// (so a cut at a word's time never clips it), and doing the waveform pass without holding the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wavSamples, dbFrames, wordsFromWhisper, refineWords, transcriptFromWhisper, dbFramesAsync, cutRange, voiceTranscript, realignTranscript, correctedTranscript } from '../transcript.mjs';
import { OPS } from '../engine.mjs';

const RATE = 16000;
/** 16-bit mono wav bytes: silence, with tone bursts at the given [from, to] seconds */
function wav(seconds, bursts) {
  const n = RATE * seconds, pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / RATE, inBurst = bursts.some(([a, b]) => t >= a && t < b);
    pcm[i] = Math.round((inBurst ? 0.5 * Math.sin(2 * Math.PI * 220 * t) : 0.0005 * Math.sin(i)) * 32767);
  }
  const head = new Uint8Array(44), v = new DataView(head.buffer), tag = (p, s) => [...s].forEach((c, k) => head.set([c.charCodeAt(0)], p + k));
  tag(0, 'RIFF'); v.setUint32(4, 36 + pcm.byteLength, true); tag(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); tag(36, 'data'); v.setUint32(40, pcm.byteLength, true);
  const out = new Uint8Array(44 + pcm.byteLength); out.set(head); out.set(new Uint8Array(pcm.buffer), 44); return out;
}
const tok = (text, from, to, p = 0.9) => ({ text, offsets: { from, to }, p });
// whisper hears "Hello" and "world." a little off the real sound (the tone really runs 0.5-1.2 s and 1.7-2.4 s)
const WHISPER = { result: { language: 'en' }, transcription: [{ text: ' Hello world.', tokens: [tok('[_BEG_]', 0, 0), tok(' Hel', 450, 800), tok('lo', 800, 1300), tok(' world', 1650, 2300), tok('.', 2300, 2500), tok('[_TT_300]', 2500, 2500)] }] };
const WAV = wav(3, [[0.5, 1.2], [1.7, 2.4]]);

test('tokens group into words: a leading space starts one, punctuation attaches, non-speech tags are dropped', () => {
  const words = wordsFromWhisper(WHISPER);
  assert.deepEqual(words.map((w) => w.w), ['Hello', 'world.']);
  assert.equal(words[0].t0, 0.45);
  assert.equal(words[0].t1, 1.3);
  assert.equal(words[1].t1, 2.3, 'punctuation adds no time');
  assert.equal(words[0].p, 0.9);
});

test('a wav is read as samples, skipping any chunk before the data', () => {
  const x = wavSamples(WAV);
  assert.equal(x.length, RATE * 3);
  const peak = (from, to) => x.subarray(Math.round(from * RATE), Math.round(to * RATE)).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(peak(0.7, 0.8) > 0.4, 'sound inside a burst');
  assert.ok(peak(0.1, 0.2) < 0.01, 'silence outside it');
  // a LIST chunk between fmt and data, as ffmpeg writes
  const list = new Uint8Array([...'LIST'].map((c) => c.charCodeAt(0)).concat([4, 0, 0, 0, 1, 2, 3, 4]));
  const withList = new Uint8Array(WAV.length + list.length); withList.set(WAV.subarray(0, 36)); withList.set(list, 36); withList.set(WAV.subarray(36), 36 + list.length);
  assert.equal(wavSamples(withList).length, RATE * 3);
  assert.throws(() => wavSamples(new Uint8Array(20)), /no data chunk/);
});

test("the waveform moves each word's edges onto the real sound, and keeps whisper's own times for audit", () => {
  const r = refineWords(wordsFromWhisper(WHISPER), dbFrames(wavSamples(WAV)));
  assert.equal(r.meta.waveform_used, true);
  const [hello, world] = r.words;
  assert.ok(Math.abs(hello.t0 - 0.5) <= 0.03, `start ${hello.t0}`);
  assert.ok(Math.abs(hello.t1 - 1.2) <= 0.03, `end ${hello.t1}`);
  assert.ok(Math.abs(world.t0 - 1.7) <= 0.03, `start ${world.t0}`);
  assert.ok(Math.abs(world.t1 - 2.4) <= 0.03, `end ${world.t1}`);
  assert.equal(hello.refined, true);
  assert.equal(hello.wt0, 0.45);
  assert.equal(hello.wt1, 1.3);
});

test('each word carries a clean cut point inside the silence around it', () => {
  const { words } = refineWords(wordsFromWhisper(WHISPER), dbFrames(wavSamples(WAV)));
  const [hello, world] = words;
  assert.ok(hello.cb < hello.t0 && hello.ca > hello.t1, 'cut points sit outside the word');
  assert.ok(hello.ca > 1.2 && hello.ca < 1.7, `the cut after "Hello" is in the gap, at ${hello.ca}`);
  assert.ok(world.cb > 1.2 && world.cb < 1.7);
});

test('a range of words gives an in and out that never land inside a word', () => {
  const { words } = refineWords(wordsFromWhisper(WHISPER), dbFrames(wavSamples(WAV)));
  const r = cutRange(words, 0.4, 1.3);
  assert.equal(r.clean, true);
  assert.equal(r.text, 'Hello');
  assert.ok(r.out > 1.2 && r.out < 1.7);
  assert.equal(cutRange(words, 5, 6).clean, false);
});

test('a recording with no sound contrast keeps whisper\'s times and says it did not use the waveform', async () => {
  const t = await transcriptFromWhisper(WHISPER, wav(3, []));
  assert.equal(t.meta.waveform_used, false);
  assert.deepEqual(t.words.map((w) => [w.w, w.t0]), [['Hello', 0.45], ['world.', 1.65]]);
});

test('a transcript is the words in order, with what produced them', async () => {
  const t = await transcriptFromWhisper(WHISPER, WAV, { model: 'ggml-base.en.bin' });
  assert.equal(t.text, 'Hello world.');
  assert.equal(t.meta.engine, 'whisper.cpp');
  assert.equal(t.meta.model, 'ggml-base.en.bin');
  assert.equal(t.meta.lang, 'en');
});

test('without the wav the words and text are the same, with whisper\'s own times', async () => {
  const t = await transcriptFromWhisper(WHISPER, null);
  assert.equal(t.text, 'Hello world.');
  assert.equal(t.words[0].refined, false);
});

test('a reading with no speech is an empty transcript, not an error', async () => {
  const t = await transcriptFromWhisper({ transcription: [{ text: ' [BLANK_AUDIO]', tokens: [tok('[_BEG_]', 0, 0), tok(' [BLANK_AUDIO]', 0, 3000)] }] }, null);
  assert.equal(t.text, '');
  assert.deepEqual(t.words, []);
});

test('the waveform pass gives the page turns while it works (a long recording does not freeze it)', async () => {
  const x = wavSamples(wav(60, []));
  let turns = 0; const timer = setInterval(() => turns++, 1);
  const db = await dbFramesAsync(x, RATE, 0);
  clearInterval(timer);
  assert.equal(db.length, 6000);
  assert.ok(turns > 3, `the page ran ${turns} times during the pass`);
  assert.deepEqual(db.slice(0, 50), dbFrames(x).slice(0, 50), 'same numbers as the plain pass');
});

test('a transcript is kept as one entry per voice note, each word with its time, and reading it again replaces it', async () => {
  const t = await transcriptFromWhisper(WHISPER, WAV, { model: 'ggml-small.en.bin' });
  const entry = voiceTranscript(t, { doc: 'd1', hash: 'abc' });
  assert.equal(entry.doc, 'd1');
  assert.equal(entry.hash, 'abc');
  assert.equal(entry.text, 'Hello world.');
  assert.equal(entry.model, 'ggml-small.en.bin');
  assert.equal(entry.waveform, true);
  assert.deepEqual(entry.words.map((w) => w[0]), ['Hello', 'world.']);
  assert.ok(entry.words.every(([, from, to]) => to > from && Math.abs(from * 100 - Math.round(from * 100)) < 1e-9), 'times are in seconds, to 10 ms');
  // a DEF kind: a later reading of the same voice note replaces the earlier one rather than stacking
  assert.deepEqual(OPS['voice-t='], ['voice-transcript', 'DEF·Figure']);
  assert.ok(JSON.stringify(entry).length < 400, 'small: a few bytes a word');
});

test('a corrected transcript keeps the times of the words that stand, and finds times for the rest', () => {
  const prev = [['Hello', 0.5, 1.2], ['cruel', 1.3, 1.7], ['world.', 1.7, 2.4]];
  assert.deepEqual(realignTranscript(prev, 'Hello world.'), [['Hello', 0.5, 1.2], ['world.', 1.7, 2.4]], 'the cut word leaves, its neighbours keep their edges');
  const fixed = realignTranscript(prev, 'Hello brave new world.');
  assert.deepEqual(fixed.map((w) => w[0]), ['Hello', 'brave', 'new', 'world.'], 'the words as corrected');
  assert.equal(fixed[0][1], 0.5, 'Hello starts where it was heard');
  assert.equal(fixed[3][2], 2.4, 'world. ends where it was heard');
  assert.ok(fixed[1][1] <= fixed[1][2] && fixed[1][2] <= fixed[2][1] && fixed[2][1] <= fixed[2][2] && fixed[2][2] <= fixed[3][1], 'new words split the time between their neighbours, in order');
  assert.ok(fixed.every(([, from, to]) => Number.isFinite(from) && Number.isFinite(to) && to >= from), 'every time numeric, none running backwards');
  assert.deepEqual(realignTranscript([], 'Hello world.'), [['Hello', 0, 0], ['world.', 0, 0]], 'with no machine times the words stand without any');
  assert.deepEqual(realignTranscript(prev, ''), [], 'empty says nothing');
});

test('a correction is the same entry shape, marked edited, carrying the machine credit', () => {
  const prev = { words: [['Hello', 0.5, 1.2], ['world.', 1.7, 2.4]], model: 'ggml-small.en.bin', lang: 'en', waveform: true };
  const e = correctedTranscript(prev, { doc: 'd1', hash: 'abc' }, 'Hello brave world.');
  assert.equal(e.doc, 'd1'); assert.equal(e.hash, 'abc');
  assert.equal(e.text, 'Hello brave world.');
  assert.equal(e.edited, true, 'a person changed it');
  assert.equal(e.model, 'ggml-small.en.bin', 'still whisper’s reading underneath');
  assert.deepEqual(e.words.map((w) => w[0]), ['Hello', 'brave', 'world.']);
  assert.equal(e.words[0][1], 0.5); assert.equal(e.words[2][2], 2.4);
});
