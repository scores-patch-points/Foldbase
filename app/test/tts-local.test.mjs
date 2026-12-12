// tts-local.test.mjs: the open voices, with the engine faked — dispatch, lookup, refusal, and a real WAV header.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { speakLocal, wavBytes } from '../tts-local.mjs';

const made = [];
const fakeSherpa = () => ({
  OfflineTts: class {
    constructor(cfg) { this.cfg = cfg; made.push(cfg); }
    generate({ generationConfig }) { made.push(generationConfig); return { samples: new Float32Array([0, 0.5, -0.5, 0.25]), sampleRate: 22050 }; }
  },
  GenerationConfig: class { constructor(o) { Object.assign(this, o); } },
});
const fakePhon = (map) => ({ phonemize: (text, lang) => { made.push(['phon', text, lang]); return map; } });
const deps = () => ({ sherpa: fakeSherpa(), phonemize: fakePhon([[1, 2], [3]]) });

const fixture = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-local-'));
  const k = path.join(dir, 'kokoro');
  fs.mkdirSync(k, { recursive: true });
  for (const f of ['model.onnx', 'voices.bin', 'tokens.txt']) fs.writeFileSync(path.join(k, f), 'x');
  const p = path.join(dir, 'piper-lessac');
  fs.mkdirSync(p, { recursive: true });
  for (const f of ['lessac.onnx', 'tokens.txt']) fs.writeFileSync(path.join(p, f), 'x');
  fs.writeFileSync(path.join(dir, 'voices.json'), JSON.stringify({
    kokoro: { model: path.join(k, 'model.onnx'), voices: path.join(k, 'voices.bin'), tokens: path.join(k, 'tokens.txt'), defaultSid: 6 },
    piper: { default: 'lessac', voices: { lessac: { model: path.join(p, 'lessac.onnx'), tokens: path.join(p, 'tokens.txt') } } },
  }));
  return dir;
};

test('kokoro builds the kokoro config with the sid, and returns wav bytes', async () => {
  made.length = 0;
  const r = await speakLocal({ provider: 'kokoro', voice: '6', text: 'hello', dir: fixture(), deps: deps() });
  assert.equal(r.format, 'wav');
  assert.equal(r.sampleRate, 22050);
  assert.equal(String(r.audio.slice(0, 4)), '82,73,70,70', 'RIFF');
  assert.equal(String(r.audio.slice(8, 12)), '87,65,86,69', 'WAVE');
  const cfg = made.find((m) => m.model && m.model.kokoro);
  assert.ok(cfg, 'the kokoro model was configured');
  assert.equal(made.find((m) => Array.isArray(m) && m[0] === 'phon')[1], 'hello');
  const gen = made.find((m) => m && m.sid === 6);
  assert.ok(gen, 'the sid reached the generation');
});

test('piper looks the voice up by name, defaulting when unnamed', async () => {
  made.length = 0;
  const dir = fixture();
  await speakLocal({ provider: 'piper', voice: '', text: 'hi', dir, deps: deps() });
  const cfg = made.find((m) => m.model && m.model.vits);
  assert.ok(cfg.model.vits.model.endsWith('lessac.onnx'), 'the default voice');
  await assert.rejects(() => speakLocal({ provider: 'piper', voice: 'nope', text: 'hi', dir, deps: deps() }), /installed voices are lessac/);
});

test('without installed voices, or files, or words, it refuses with the installer', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-empty-'));
  await assert.rejects(() => speakLocal({ provider: 'kokoro', text: 'hi', dir, deps: deps() }), /install.mjs/);
  const dir2 = fixture();
  fs.unlinkSync(path.join(dir2, 'kokoro', 'model.onnx'));
  await assert.rejects(() => speakLocal({ provider: 'kokoro', text: 'hi', dir: dir2, deps: deps() }), /not installed/);
  await assert.rejects(() => speakLocal({ provider: 'kokoro', text: '   ', dir: fixture(), deps: deps() }), /nothing to read/);
  await assert.rejects(() => speakLocal({ provider: 'nope', text: 'hi', dir: fixture(), deps: deps() }), /no local voice called/);
});

test('the wav header describes the samples: mono 16-bit at the engine rate', () => {
  const w = wavBytes(new Float32Array([0, 1, -1]), 16000);
  const v = new DataView(w.buffer);
  assert.equal(v.getUint32(24, true), 16000);
  assert.equal(v.getUint16(34, true), 16);
  assert.equal(v.getUint32(40, true), 6);
  assert.equal(v.getInt16(44 + 2, true), 32767);
  assert.equal(v.getInt16(44 + 4, true), -32768);
});
