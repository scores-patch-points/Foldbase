// words.mjs: word-level transcript with waveform-refined edges and clean cut points.
//   whisper (-ojf) gives per-token times and confidences: a coarse first guess. The WAVEFORM decides the edges: each word's start/end moves to the nearest real
//   silence-to-voice / voice-to-silence transition (10 ms frames, thresholds taken from this file's own floor and speech level, as lib/snap.mjs does).
//   Every word carries the silence around it, and a clean cut point (the quietest frame inside that silence) before and after it, so an in/out never lands in a word.
//   words.json: { meta, words: [{ w, t0, t1, p, sb, sa, cb, ca, wt0, wt1, refined }] }   w = as heard (never rewritten); wt0/wt1 = whisper's own times, kept for audit.
import fs from "node:fs";
const FR = 0.01, PAD = 0.15, MINQ = 0.06;
export function wavSamples(buf) { // 16-bit PCM mono wav -> Float32Array (finds the data chunk; ffmpeg may add a LIST chunk)
  let p = 12; while (p + 8 <= buf.length) { const id = buf.toString("ascii", p, p + 4), sz = buf.readUInt32LE(p + 4); if (id === "data") { const n = Math.floor(Math.min(sz, buf.length - p - 8) / 2), out = new Float32Array(n); for (let i = 0; i < n; i++) out[i] = buf.readInt16LE(p + 8 + i * 2) / 32768; return out; } p += 8 + sz + (sz & 1); }
  throw new Error("no data chunk in wav");
}
export function dbFrames(x, rate = 16000) { const per = Math.round(rate * FR), out = []; for (let i = 0; i + per <= x.length; i += per) { let s = 0; for (let j = 0; j < per; j++) s += x[i + j] * x[i + j]; out.push(10 * Math.log10(s / per + 1e-12)); } return out; }
const smooth = (a) => a.map((_, i) => { let s = 0, c = 0; for (let k = i - 1; k <= i + 1; k++) if (a[k] != null) { s += a[k]; c++; } return s / c; });
export function levels(db) { const s = [...db].sort((a, b) => a - b), floor = s[Math.floor(s.length * 0.05)], speech = s[Math.floor(s.length * 0.9)]; return { floor, speech, thr: Math.min(floor + 8, speech - 12), contrast: speech - floor }; }
export function wordsFromWhisper(j) { // group tokens into words: a token that starts with a space begins one; punctuation attaches and adds no time
  const W = []; for (const seg of j.transcription || []) for (const t of seg.tokens || []) { const x = t.text; if (!x || /^\[.*\]$/.test(x.trim())) continue; const start = /^\s/.test(x) || !W.length; const punct = /^[\s]*[.,!?;:"')\]}…-]+$/.test(x);
    if (start && !(punct && W.length)) W.push({ w: x.trim(), t0: t.offsets.from / 1000, t1: t.offsets.to / 1000, p: t.p }); else { const c = W[W.length - 1]; c.w += x.trim(); if (!punct) { c.t1 = t.offsets.to / 1000; c.p = Math.min(c.p, t.p); } } }
  return W.filter((w) => w.w);
}
export function refineWords(words, db, { minQuiet = MINQ, pad = PAD } = {}) {
  const D = smooth(db), L = levels(D), n = D.length, at = (t) => Math.max(0, Math.min(n - 1, Math.round(t / FR)));
  const out = words.map((w) => ({ ...w, wt0: w.t0, wt1: w.t1, refined: false, sb: 0, sa: 0, cb: null, ca: null }));
  if (L.contrast >= 12) {
    const V = D.map((v) => v > L.thr);
    const onset = (t) => { let best = null; for (let i = Math.max(1, at(t - pad)); i <= at(t + pad); i++) if (V[i] && !V[i - 1]) { const d = Math.abs(i - at(t)); if (!best || d < best.d) best = { i, d }; } return best ? best.i * FR : null; };
    const offset = (t) => { let best = null; for (let i = Math.max(1, at(t - pad)); i <= Math.min(n - 1, at(t + pad)); i++) if (!V[i] && V[i - 1]) { const d = Math.abs(i - at(t)); if (!best || d < best.d) best = { i, d }; } return best ? best.i * FR : null; };
    out.forEach((w) => { const a = onset(w.t0), b = offset(w.t1); if (a != null) { w.t0 = +a.toFixed(3); w.refined = true; } if (b != null) { w.t1 = +b.toFixed(3); w.refined = true; } if (w.t1 <= w.t0) { w.t0 = w.wt0; w.t1 = w.wt1; w.refined = false; } });
    for (let i = 1; i < out.length; i++) if (out[i].t0 < out[i - 1].t1) { const m = +((out[i].t0 + out[i - 1].t1) / 2).toFixed(3); out[i].t0 = out[i - 1].t1 = m; } // never overlap
    const valley = (a, b) => { const i0 = at(a), i1 = at(b); let run = 0, best = null; for (let i = i0; i <= i1; i++) if (!V[i]) { run++; if (best == null || D[i] < D[best]) best = i; } return run * FR >= minQuiet ? { t: +(best * FR).toFixed(3), len: +(run * FR).toFixed(3) } : null; };
    out.forEach((w, i) => { const prevEnd = i ? out[i - 1].t1 : Math.max(0, w.t0 - 0.4), nextStart = i < out.length - 1 ? out[i + 1].t0 : w.t1 + 0.4;
      const b = valley(prevEnd, w.t0), a = valley(w.t1, nextStart); if (b) { w.cb = b.t; w.sb = b.len; } if (a) { w.ca = a.t; w.sa = a.len; } });
  }
  return { words: out, meta: { method: "whisper-token-times + waveform edges", floor_db: +L.floor.toFixed(1), speech_db: +L.speech.toFixed(1), threshold_db: +L.thr.toFixed(1), contrast_db: +L.contrast.toFixed(1), waveform_used: L.contrast >= 12, frame_s: FR, min_quiet_s: minQuiet, pad_s: pad } };
}
/** clean in/out for a requested range: the first word whose midpoint falls inside, and the last. in = the clean cut before the first word, out = the clean cut before the next word (or after the last).
 *  If no silence is wide enough there, clean:false and the caller must not cut: it would clip a word. */
export function cutRange(words, t0, t1) {
  const idx = words.map((w, i) => [w, i]).filter(([w]) => (w.t0 + w.t1) / 2 >= t0 && (w.t0 + w.t1) / 2 <= t1).map(([, i]) => i); if (!idx.length) return { clean: false, reason: "no words in range" };
  const f = words[idx[0]], l = words[idx.at(-1)], nx = words[idx.at(-1) + 1]; const tin = f.cb, tout = nx?.cb ?? l.ca;
  return { in: tin ?? f.t0, out: tout ?? l.t1, clean_in: tin != null, clean_out: tout != null, clean: tin != null && tout != null, first: f.w, last: l.w, words: idx.length, text: idx.map((i) => words[i].w).join(" "), ...(tin == null ? { warn_in: "no silence before the first word; cutting at its edge would clip it" } : {}), ...(tout == null ? { warn_out: "no silence after the last word; cutting at its edge would clip it" } : {}) };
}
export const readWords = (V, dir, path) => { const f = path.join(dir, "words.json"); return V.exists(f) ? JSON.parse(V.read(f, "utf8")) : null; };
import path from "node:path"; import os from "node:os"; import { spawnSync } from "node:child_process";
/** transcribe + refine a source file into words (used by `slate retime`; ingest does the same inline). Needs ffmpeg and whisper.cpp; returns {words, meta, whisper}. */
export function buildWords(src, caps, { lang = "en" } = {}) {
  if (!caps.whisper) throw new Error("whisper.cpp or its model not found (see `slate doctor`)"); const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "slate-words-")), wav = path.join(tmp, "a.wav");
  try { const f = spawnSync(caps.ffmpeg, ["-v", "error", "-y", "-i", src, "-vn", "-ac", "1", "-ar", "16000", wav], { encoding: "utf8" }); if (f.status !== 0) throw new Error("ffmpeg: " + String(f.stderr).slice(0, 160));
    const w = spawnSync(caps.whisper.bin, ["-m", caps.whisper.model, "-f", wav, "-ojf", "-of", path.join(tmp, "w"), "-l", lang, "-np"], { encoding: "utf8", maxBuffer: 1 << 28 }); if (w.status !== 0) throw new Error("whisper: " + String(w.stderr).slice(0, 160));
    const j = JSON.parse(fs.readFileSync(path.join(tmp, "w.json"), "utf8")); const r = refineWords(wordsFromWhisper(j), dbFrames(wavSamples(fs.readFileSync(wav))));
    return { ...r, whisper: { model: path.basename(caps.whisper.model), lang } }; } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
