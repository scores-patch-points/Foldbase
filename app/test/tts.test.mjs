// tts.test.mjs: the voice seam — what is sent, with what key, and what is refused before anything leaves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speak, speakSpeechify, speakable, PROVIDERS, MAX_CHARS } from '../tts.mjs';
const q = String.fromCharCode(96);
const seen = [];
const endpoint = (queue) => async (url, init) => {
  seen.push({ url, auth: (init.headers || {}).authorization || null, body: JSON.parse(init.body) });
  const next = queue.shift();
  if (typeof next === 'function') return next();
  return next;
};
const okAudio = (bytes, type) => ({ ok: true, status: 200, headers: { get: (k) => (k === 'content-type' ? type : null) }, arrayBuffer: async () => new Uint8Array(bytes || [1, 2, 3]) });
const fail = (status, body) => ({ ok: false, status, headers: { get: () => null }, json: async () => body });
test('words are cleaned for reading, and a long answer is cut', () => {
  const fence = q + q + q;
  assert.equal(speakable('hello'), 'hello');
  assert.match(speakable('run ' + fence + 'rm -rf /' + fence + ' now'), /code omitted/);
  assert.ok(!speakable('# Title ' + q + 'code' + q).includes('#'));
  assert.ok(speakable('x'.repeat(MAX_CHARS + 100)).length <= MAX_CHARS);
  assert.equal(speakable('   '), '');
});
test('speak posts provider, voice and cleaned words, key only when given', async () => {
  seen.length = 0;
  const f = endpoint([okAudio()]);
  const r = await speak({ provider: 'kokoro', voice: '6', text: 'hi there', base: 'http://127.0.0.1:1/tts', fetchImpl: f });
  assert.equal(r.format, 'wav');
  assert.deepEqual(r.audio, new Uint8Array([1, 2, 3]));
  assert.equal(seen[0].url, 'http://127.0.0.1:1/tts/speak');
  assert.deepEqual(seen[0].body, { provider: 'kokoro', voice: '6', text: 'hi there' });
  assert.equal(seen[0].auth, null);
  const g = endpoint([okAudio([9], 'audio/mpeg')]);
  await speak({ provider: 'speechify', voice: 'george', text: 'hi', base: 'https://pocket.example/tts', key: 'k', fetchImpl: g });
  assert.equal(seen[1].auth, 'Bearer k');
});
test('a plain remote address, unknown voice or no words are refused before a request', async () => {
  let asked = 0;
  const f = async () => { asked++; return okAudio(); };
  await assert.rejects(() => speak({ provider: 'kokoro', text: 'x', base: 'http://10.0.0.5:1/tts', fetchImpl: f }), /not encrypted/);
  await assert.rejects(() => speak({ provider: 'nope', text: 'x', fetchImpl: f }), /no voice called/);
  await assert.rejects(() => speak({ provider: 'kokoro', text: '   ', fetchImpl: f }), /nothing to read/);
  assert.equal(asked, 0, 'nothing left this computer');
});
test('a refusing endpoint is repeated plainly, not as a status', async () => {
  const f = endpoint([fail(503, { error: 'no local voices: install one' })]);
  await assert.rejects(() => speak({ provider: 'piper', text: 'x', fetchImpl: f }), /no local voices/);
  const g = endpoint([fail(500, {})]);
  await assert.rejects(() => speak({ provider: 'piper', text: 'x', fetchImpl: g }), /HTTP 500/);
});
test('speechify posts the key as Bearer, and refuses without a key before a request', async () => {
  seen.length = 0;
  const b64 = Buffer.from('MP3BYTES').toString('base64');
  const f = endpoint([{ ok: true, status: 200, json: async () => ({ audio_data: b64, billing: {} }) }]);
  const r = await speakSpeechify({ text: 'hello there', voice: 'george', key: 'sk-x', base: 'https://api.speechify.ai', fetchImpl: f });
  assert.equal(r.format, 'mp3');
  assert.deepEqual(r.audio, new Uint8Array(Buffer.from('MP3BYTES')));
  assert.equal(seen[0].url, 'https://api.speechify.ai/v1/audio/speech');
  assert.equal(seen[0].auth, 'Bearer sk-x');
  assert.deepEqual(seen[0].body, { input: 'hello there', voice_id: 'george', audio_format: 'mp3' });
  await assert.rejects(() => speakSpeechify({ text: 'x', voice: 'george', key: '', fetchImpl: f }), /no Speechify key/);
  assert.equal(seen.length, 1);
});
test('speechify without audio, refusing, or plain says so', async () => {
  const f = endpoint([{ ok: true, status: 200, json: async () => ({}) }]);
  await assert.rejects(() => speakSpeechify({ text: 'x', key: 'k', fetchImpl: f }), /without audio/);
  const g = endpoint([fail(401, { message: 'bad key' })]);
  await assert.rejects(() => speakSpeechify({ text: 'x', key: 'k', fetchImpl: g }), /401.*bad key/);
  await assert.rejects(() => speakSpeechify({ text: 'x', key: 'k', base: 'http://10.0.0.5:1', fetchImpl: g }), /not encrypted/);
});
test('the providers on offer are named', () => {
  assert.deepEqual(Object.keys(PROVIDERS).sort(), ['kokoro', 'piper', 'speechify']);
  assert.equal(PROVIDERS.speechify.cloud, true);
  assert.equal(PROVIDERS.kokoro.cloud, false);
});
