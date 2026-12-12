// tts-local.mjs: the open voices, spoken on this machine. Node only — sherpa-onnx is a native addon, so the page never
// imports this; serve.mjs loads it lazily, and only when a local voice is asked for.
//
// Nothing here is fetched: voices live in app/vendor/tts/models (installed by vendor/tts/install.mjs, gitignored like the
// OpenCode binary), the engine in app/vendor/tts/node_modules (installed the same way). Asking without them answers plainly
// with the installer command, not with a download.
//
// The engine is loaded through createRequire from the install dir, not a static import: the path does not exist until someone
// installs it, so there is nothing static to resolve. The packager's static walk sees only relative source imports.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { speakable } from './tts.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const defaultDir = () => path.join(HERE, 'vendor', 'tts');
const manifestOf = (dir) => path.join(dir, 'voices.json');

/** 44-byte PCM16 mono WAV around float samples: no temp files, no dependency */
export function wavBytes(samples, sampleRate) {
  const n = samples.length, data = new Uint8Array(44 + n * 2), v = new DataView(data.buffer);
  const wstr = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  wstr(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); wstr(8, 'WAVE'); wstr(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  wstr(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) { const s = Math.max(-1, Math.min(1, samples[i])); v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return data;
}

const engines = new Map();
/** the native engine, from the install dir (or injected fakes in a test) */
async function engine(dir, deps) {
  if (deps) return deps;
  if (engines.has(dir)) return engines.get(dir);
  const need = createRequire(path.join(dir, 'package.json'));
  let sherpa, phonemize;
  try { sherpa = need('sherpa-onnx-node'); phonemize = need('piper-phonemize-node'); }
  catch (e) { throw new Error('no local voice engine: node app/vendor/tts/install.mjs --from <voices> installs sherpa-onnx where serve.mjs looks for it'); }
  const e = { sherpa, phonemize };
  engines.set(dir, e);
  return e;
}

function readManifest(dir) {
  let m;
  try { m = JSON.parse(fs.readFileSync(manifestOf(dir), 'utf8')); } catch { m = null; }
  if (!m || typeof m !== 'object') throw new Error('no local voices: node app/vendor/tts/install.mjs puts them where serve.mjs looks');
  return m;
}

const exists = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };

/**
 * speak with an open model on this machine. {provider:'kokoro'|'piper', voice, text, dir?, deps?}
 * -> {audio: Uint8Array (wav), format: 'wav', sampleRate}. deps injects {sherpa, phonemize} in a test.
 */
export async function speakLocal({ provider = 'kokoro', voice = '', text = '', dir = defaultDir(), deps = null } = {}) {
  const said = speakable(text);
  if (!said) throw new Error('there is nothing to read aloud');
  const p = String(provider || 'kokoro');
  if (p !== 'kokoro' && p !== 'piper') throw new Error('there is no local voice called ' + p + ': kokoro and piper run here, anything else goes over /tts as Speechify');
  const m = readManifest(dir);
  const { sherpa, phonemize } = await engine(dir, deps);
  let cfg, sid = 0;
  if (p === 'kokoro') {
    const k = m.kokoro || {};
    if (!k.model || !k.voices || !k.tokens || !exists(k.model)) throw new Error('kokoro is not installed: node app/vendor/tts/install.mjs --from <kokoro voices>');
    sid = Number(voice) || k.defaultSid || 0;
    cfg = { model: { kokoro: { model: k.model, voices: k.voices, tokens: k.tokens }, debug: false, numThreads: 2, provider: 'cpu' }, maxNumSentences: 1 };
  } else {
    const ids = (m.piper && m.piper.voices && Object.keys(m.piper.voices)) || [];
    const name = String(voice || '') || (m.piper && m.piper.default) || '';
    const v = m.piper && m.piper.voices && m.piper.voices[name];
    if (!v || !v.model || !v.tokens || !exists(v.model)) throw new Error('piper voice ' + (name || '(default)') + ' is not installed' + (ids.length ? ': installed voices are ' + ids.join(', ') : ': node app/vendor/tts/install.mjs --from <piper voice>'));
    cfg = { model: { vits: { model: v.model, tokens: v.tokens }, debug: false, numThreads: 2, provider: 'cpu' }, maxNumSentences: 1 };
  }
  const tts = new sherpa.OfflineTts(cfg);
  const lang = tts.lang || 'en-us';
  const codepoints = phonemize.phonemize(said, lang).filter((s) => s.length > 0);
  if (!codepoints.length) throw new Error('nothing pronounceable in that text');
  const generationConfig = new sherpa.GenerationConfig({ phonemeCodepoints: codepoints, sid, speed: 1.0, ...(p === 'kokoro' ? { silenceScale: 0.2 } : {}) });
  const out = tts.generate({ text: said, generationConfig });
  if (!out || !out.samples || !out.samples.length) throw new Error('the voice produced no audio');
  return { audio: wavBytes(out.samples, out.sampleRate || 24000), format: 'wav', sampleRate: out.sampleRate || 24000 };
}
