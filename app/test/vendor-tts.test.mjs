// vendor-tts.test.mjs: the voice installer — nothing fetched unasked, nothing kept unless it speaks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const INSTALL = path.join(HERE, '..', 'vendor', 'tts', 'install.mjs');
const run = (args, to) => spawnSync(process.execPath, [INSTALL, ...args, '--to', to], { encoding: 'utf8' });

/** a stub engine that speaks without sherpa: the installer logic, not the model, is what is checked here */
const stubEngine = (dir) => {
  for (const [name, code] of [
    ['sherpa-onnx-node', 'class OfflineTts { constructor(c) { this.cfg = c; } generate() { return { samples: new Float32Array([0, 0.1, -0.1]), sampleRate: 22050 }; } }; class GenerationConfig { constructor(o) { Object.assign(this, o); } }; module.exports = { OfflineTts, GenerationConfig };'],
    ['piper-phonemize-node', 'module.exports = { phonemize: () => [[1, 2]] };'],
  ]) {
    const d = path.join(dir, 'node_modules', name);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ name, version: '0.0.0', main: 'index.js' }));
    fs.writeFileSync(path.join(d, 'index.js'), code);
  }
};
const fixture = (dir) => {
  const k = path.join(dir, 'kokoro-en-v0_19');
  fs.mkdirSync(k, { recursive: true });
  for (const f of ['model.onnx', 'voices.bin', 'tokens.txt']) fs.writeFileSync(path.join(k, f), 'x');
  const p = path.join(dir, 'vits-piper-en_US-lessac-medium');
  fs.mkdirSync(p, { recursive: true });
  for (const f of ['en_US-lessac-medium.onnx', 'tokens.txt']) fs.writeFileSync(path.join(p, f), 'x');
};

test('--check with nothing installed says so and fails', () => {
  const to = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-none-'));
  const r = run(['--check'], to);
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /no usable voice/);
});

test('--from a folder installs, smoke-tests, and writes the manifest; --check passes after', () => {
  const from = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-from-'));
  const to = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-to-'));
  fixture(from);
  stubEngine(to);
  const r = run(['--from', from], to);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /kokoro: spoke/);
  assert.match(r.stdout, /piper: spoke/);
  const m = JSON.parse(fs.readFileSync(path.join(to, 'voices.json'), 'utf8'));
  assert.ok(m.kokoro.model.endsWith('model.onnx'));
  assert.ok(m.piper.voices['lessac-medium'], 'the id is the voice name without the locale prefix');
  const c = run(['--check'], to);
  assert.equal(c.status, 0, c.stdout + c.stderr);
  assert.match(c.stdout, /usable voice/);
});

test('--from with no packs, or a missing folder, installs nothing', () => {
  const to = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-to-'));
  stubEngine(to);
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-empty-'));
  const r = run(['--from', empty], to);
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /no voice packs/);
  assert.ok(!fs.existsSync(path.join(to, 'voices.json')), 'nothing left behind');
  const r2 = run(['--from', path.join(os.tmpdir(), 'tts-never-there')], to);
  assert.notEqual(r2.status, 0);
});
