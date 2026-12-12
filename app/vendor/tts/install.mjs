#!/usr/bin/env node
// install.mjs: put open voices where serve.mjs looks for them when the page asks to be read aloud (app/vendor/tts/).
//
//   node app/vendor/tts/install.mjs --from /path/to/voices          a folder holding voice packs (unzipped k2-fsa release tarballs)
//   node app/vendor/tts/install.mjs --from https://…/kokoro-en-v0_19.tar.bz2
//   node app/vendor/tts/install.mjs --check                         engine and voices present, and which
//
// A voice pack is a folder as the k2-fsa tts-model releases unpack: kokoro packs hold model.onnx + voices.bin + tokens.txt,
// piper packs hold <name>.onnx + tokens.txt. Two known-good ones (both proven on this machine):
//   kokoro-en-v0_19 (82M params, the quality default): https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-en-v0_19.tar.bz2
//   vits-piper-en_US-lessac-medium (small, fast):       https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-en_US-lessac-medium.tar.bz2
//
// Nothing is fetched unless named, and the engine (sherpa-onnx, native) installs beside the voices, not in the app's own
// dependencies: the app ships with no npm dependencies, and a voice is a machine-local install like the OpenCode binary.
// Voices are ~60-320 MB each and gitignored for the same reason. What is installed is smoke-tested — one sentence spoken through
// the real engine — and refused if it produces no audio. Nothing here checks a signature, so take voices from a source you trust.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_DEPS = ['sherpa-onnx-node@2.0.4', 'piper-phonemize-node@1.6.1'];

const args = process.argv.slice(2);
const opt = (name, fallback = '') => {
  const at = args.lastIndexOf('--' + name);
  if (at < 0) return fallback;
  const v = args[at + 1];
  return v && !v.startsWith('--') ? v : '';
};
const has = (name) => args.includes('--' + name);
const say = (s) => console.log(s);

const TO = path.resolve(opt('to', HERE));
const MODELS = path.join(TO, 'models');
const MANIFEST = path.join(TO, 'voices.json');

const exists = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };
const enginePresent = () => exists(path.join(TO, 'node_modules', 'sherpa-onnx-node', 'package.json'));

function ensureEngine() {
  if (enginePresent()) return true;
  say('installing the speech engine beside the voices (not in the app dependencies)…');
  const r = spawnSync('npm', ['install', '--prefix', TO, '--no-audit', '--no-fund', ...ENGINE_DEPS], { stdio: 'inherit' });
  if (r.status !== 0 || !enginePresent()) throw new Error('the engine did not install: npm failed above');
  return true;
}

function engineVersions() {
  try {
    const need = createRequire(path.join(TO, 'package.json'));
    return ENGINE_DEPS.map((d) => d.split('@')[0]).map((n) => n + '@' + need(n + '/package.json').version).join(', ');
  } catch { return 'missing'; }
}

/** walk a tree for voice packs: kokoro (model.onnx + voices.bin + tokens.txt), piper (<name>.onnx + tokens.txt) */
function findPacks(root) {
  const packs = [];
  const walk = (dir) => {
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    const names = new Set(ents.filter((e) => e.isFile()).map((e) => e.name));
    const onnx = [...names].filter((n) => n.endsWith('.onnx'));
    if (names.has('model.onnx') && names.has('voices.bin') && names.has('tokens.txt')) packs.push({ kind: 'kokoro', dir, id: path.basename(dir) });
    else if (onnx.length && names.has('tokens.txt')) {
      for (const o of onnx) {
        const base = o.slice(0, -'.onnx'.length);
        const id = opt('as', '') || base.replace(/^[a-z]{2}_[A-Z]{2}-/, '');
        packs.push({ kind: 'piper', dir, id, onnx: o });
      }
    } else for (const e of ents) if (e.isDirectory()) walk(path.join(dir, e.name));
  };
  walk(root);
  return packs;
}

const copyDir = (src, dst) => {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else if (e.isFile()) fs.copyFileSync(s, d);
  }
};

function adoptPacks(root) {
  const packs = findPacks(root);
  if (!packs.length) throw new Error('no voice packs in ' + root + ': a kokoro pack holds model.onnx + voices.bin + tokens.txt, a piper pack <name>.onnx + tokens.txt');
  let manifest = { kokoro: null, piper: { default: '', voices: {} } };
  try { const old = JSON.parse(fs.readFileSync(MANIFEST, 'utf8')); if (old && typeof old === 'object') { manifest.kokoro = old.kokoro || null; if (old.piper && typeof old.piper === 'object') manifest.piper = { default: old.piper.default || '', voices: { ...(old.piper.voices || {}) } }; } } catch { /* first voice */ }
  for (const p of packs) {
    if (p.kind === 'kokoro') {
      const dst = path.join(MODELS, 'kokoro-' + p.id.replace(/^kokoro-/, ''));
      copyDir(p.dir, dst);
      manifest.kokoro = { model: path.join(dst, 'model.onnx'), voices: path.join(dst, 'voices.bin'), tokens: path.join(dst, 'tokens.txt'), defaultSid: 6 };
    } else {
      const dst = path.join(MODELS, 'piper-' + p.id);
      copyDir(p.dir, dst);
      manifest.piper.voices[p.id] = { model: path.join(dst, p.onnx), tokens: path.join(dst, 'tokens.txt') };
      if (!manifest.piper.default) manifest.piper.default = p.id;
    }
  }
  if (opt('as', '') && manifest.piper.voices[opt('as', '')]) manifest.piper.default = opt('as', '');
  fs.mkdirSync(MODELS, { recursive: true });
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
  return manifest;
}

function download(url) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-voices-'));
  const file = path.join(tmp, path.basename(new URL(url).pathname) || 'voices.tar');
  say('fetching ' + url);
  const r = spawnSync('curl', ['-sL', '--fail', '-o', file, url], { stdio: 'inherit' });
  if (r.status !== 0 || !exists(file)) throw new Error('download failed: ' + url);
  const out = path.join(tmp, 'unpacked');
  fs.mkdirSync(out, { recursive: true });
  const e = spawnSync('tar', ['xf', file, '-C', out], { stdio: 'inherit' });
  if (e.status !== 0) throw new Error('not an unpackable tarball: ' + url);
  return out;
}

/** one sentence through the real engine: a voice that produces no audio is refused, and nothing is left behind */
async function smoke(manifest) {
  const need = createRequire(path.join(TO, 'package.json'));
  const sherpa = need('sherpa-onnx-node'), phonemize = need('piper-phonemize-node');
  const checks = [];
  if (manifest.kokoro) checks.push(['kokoro', { model: { kokoro: manifest.kokoro }, debug: false, numThreads: 1, provider: 'cpu' }, manifest.kokoro.defaultSid || 0]);
  const firstPiper = manifest.piper && Object.values(manifest.piper.voices)[0];
  if (firstPiper) checks.push(['piper', { model: { vits: { model: firstPiper.model, tokens: firstPiper.tokens } }, debug: false, numThreads: 1, provider: 'cpu' }, 0]);
  if (!checks.length) throw new Error('nothing to smoke-test');
  for (const [name, cfg, sid] of checks) {
    const tts = new sherpa.OfflineTts({ ...cfg, maxNumSentences: 1 });
    const codepoints = phonemize.phonemize('testing the voice', tts.lang || 'en-us').filter((s) => s.length > 0);
    const out = tts.generate({ text: 'testing the voice', generationConfig: new sherpa.GenerationConfig({ phonemeCodepoints: codepoints, sid, speed: 1.0, ...(name === 'kokoro' ? { silenceScale: 0.2 } : {}) }) });
    if (!out || !out.samples || !out.samples.length) throw new Error(name + ' produced no audio: refusing it');
    say(name + ': spoke ' + (out.samples.length / (out.sampleRate || 24000)).toFixed(1) + 's in the smoke test');
  }
}

function describe() {
  let m = null;
  try { m = JSON.parse(fs.readFileSync(MANIFEST, 'utf8')); } catch { /* none */ }
  const ok = (p) => (p && exists(p) ? 'ok' : 'MISSING');
  say('engine: ' + engineVersions());
  if (!m) { say('voices: none'); return false; }
  if (m.kokoro) say('kokoro: ' + ok(m.kokoro.model) + ' (sid ' + (m.kokoro.defaultSid || 0) + ')');
  else say('kokoro: none');
  const ids = (m.piper && m.piper.voices && Object.keys(m.piper.voices)) || [];
  say('piper: ' + (ids.length ? ids.map((id) => id + ':' + ok(m.piper.voices[id].model)).join(', ') : 'none'));
  return !!(m.kokoro || ids.length);
}

try {
  if (has('check')) {
    const good = describe() && engineVersions() !== 'missing';
    say(good ? 'a usable voice is installed' : 'no usable voice: install one with --from (see top of this file)');
    process.exit(good ? 0 : 1);
  }
  const from = opt('from', '');
  if (!from) throw new Error('name a source: --from /path/to/voices, --from https://…tar.bz2, or --check');
  ensureEngine();
  const src = /^https?:\/\//.test(from) ? download(from) : path.resolve(from);
  if (!exists(src)) throw new Error('no such folder: ' + from);
  const manifest = adoptPacks(src);
  await smoke(manifest);
  say('installed under ' + TO);
  describe();
} catch (e) { console.error('not installed: ' + (e && e.message || e)); process.exit(1); }
