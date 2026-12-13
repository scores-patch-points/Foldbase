// transcript.mjs: from a Whisper reading of a recording to words with times, in the page and under node alike.
// The word-grouping and waveform-edge code is borrowed from Slate (lib/words.mjs): whisper's per-token times are a coarse first guess, and the
// waveform decides each word's edges (the nearest real silence-to-voice and voice-to-silence), so a cut made at a word's time never clips it.
// Every word keeps whisper's own times (wt0, wt1) for audit; the words are as heard, never rewritten.
//   { text, words: [{ w, t0, t1, p, wt0, wt1, refined, sb, sa, cb, ca }], meta }
const FR = 0.01, PAD = 0.15, MINQ = 0.06;

/** 16-bit PCM mono wav bytes -> Float32Array (finds the data chunk; ffmpeg may add a LIST chunk) */
export function wavSamples(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), tag = (p) => String.fromCharCode(bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3]);
  let p = 12;
  while (p + 8 <= bytes.length) {
    const id = tag(p), sz = v.getUint32(p + 4, true);
    if (id === 'data') { const n = Math.floor(Math.min(sz, bytes.length - p - 8) / 2), out = new Float32Array(n); for (let i = 0; i < n; i++) out[i] = v.getInt16(p + 8 + i * 2, true) / 32768; return out; }
    p += 8 + sz + (sz & 1);
  }
  throw new Error('no data chunk in wav');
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

/* ---- what the page adds: the same waveform pass, but it hands control back to the page as it works, so a long recording never freezes it ---- */
const now = () => (globalThis.performance && performance.now ? performance.now() : Date.now());
const tick = () => new Promise((r) => setTimeout(r, 0));
/** dbFrames, giving the page a turn whenever it has held it longer than `budgetMs` */
export async function dbFramesAsync(x, rate = 16000, budgetMs = 12) {
  const per = Math.round(rate * FR), out = []; let since = now();
  for (let i = 0; i + per <= x.length; i += per) {
    let s = 0; for (let j = 0; j < per; j++) s += x[i + j] * x[i + j];
    out.push(10 * Math.log10(s / per + 1e-12));
    if (out.length % 256 === 0 && now() - since > budgetMs) { await tick(); since = now(); }
  }
  return out;
}

/**
 * A Whisper reading (whisper.cpp's -ojf JSON) of a recording, and optionally the 16 kHz mono wav it heard, as words with times.
 * Without the wav the times are whisper's own and `meta.waveform_used` is false; the words are the same either way.
 */
export async function transcriptFromWhisper(whisper, wav, { model = '', lang = '' } = {}) {
  const heard = wordsFromWhisper(whisper);
  let r = { words: heard.map((w) => ({ ...w, wt0: w.t0, wt1: w.t1, refined: false, sb: 0, sa: 0, cb: null, ca: null })), meta: { method: 'whisper-token-times', waveform_used: false } };
  if (wav && wav.length) { try { r = refineWords(heard, await dbFramesAsync(wavSamples(wav))); } catch { /* the words stand without the waveform */ } }
  const text = r.words.map((w) => w.w).join(' ').trim();
  return { text, words: r.words, meta: { ...r.meta, engine: 'whisper.cpp', model, lang: lang || whisper?.result?.language || '' } };
}


/** The entry that keeps a transcript with its voice note: each word as [word, from, to] in seconds (to 10 ms), and what produced it. */
export function voiceTranscript(t, { doc, hash }) {
  const r = (x) => Math.round(x * 100) / 100;
  return { doc, hash, text: t.text, model: t.meta.model, lang: t.meta.lang, waveform: !!t.meta.waveform_used, words: t.words.map((w) => [w.w, r(w.t0), r(w.t1)]) };
}

/* A corrected transcript keeps the machine's word times wherever the words stand unchanged, so cuts made at a word's edges stay clean; changed or
 * new words take times interpolated between the words around them, and where there is nothing to interpolate from the times start over at zero.
 * prev is the kept entry ({ words: [[w, t0, t1]], model, lang, waveform }); the answer is the next entry for the same voice note, marked edited. */
export function realignTranscript(prevWords, text) {
  const toks = String(text || '').split(/\s+/).filter(Boolean);
  const old = (prevWords || []).map((w) => (Array.isArray(w) ? { w: String(w[0]), t0: +w[1] || 0, t1: +w[2] || 0 } : { w: String(w.w), t0: +w.t0 || 0, t1: +w.t1 || 0 }));
  if (!toks.length) return [];
  if (!old.length) return toks.map((w) => [w, 0, 0]);
  // longest common subsequence on the words, so a correction in the middle does not steal its neighbours' times
  const n = old.length, m = toks.length;
  if (n * m > 4000000) return toks.map((w, i) => (old[i] && old[i].w === w ? [w, old[i].t0, old[i].t1] : [w, 0, 0]));   // typed gap: a huge transcript aligns by place, not by search
  const dp = new Uint32Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i * (m + 1) + j] = old[i].w === toks[j] ? dp[(i + 1) * (m + 1) + j + 1] + 1 : Math.max(dp[(i + 1) * (m + 1) + j], dp[i * (m + 1) + j + 1]);
  const keep = new Array(m).fill(-1);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (old[i].w === toks[j]) { keep[j] = i; i++; j++; }
    else if (dp[(i + 1) * (m + 1) + j] >= dp[i * (m + 1) + j + 1]) i++;
    else j++;
  }
  const out = new Array(m), anchors = [];
  for (let j = 0; j < m; j++) if (keep[j] >= 0) { out[j] = [toks[j], old[keep[j]].t0, old[keep[j]].t1]; anchors.push(j); }
  // runs of new words split the time between the kept words around them
  let a = 0;
  while (a < m) {
    if (out[a]) { a++; continue; }
    let b = a; while (b < m && !out[b]) b++;
    const lo = a > 0 ? out[a - 1] : null, hi = b < m ? out[b] : null;
    const t0 = lo ? lo[2] : 0, t1 = hi ? hi[1] : (lo ? lo[2] : (old.length ? old[old.length - 1].t1 : 0));
    for (let k = a; k < b; k++) { const f = (k - a + 1) / (b - a + 1), t = +(t0 + (t1 - t0) * f).toFixed(3); out[k] = [toks[k], out[k - 1] ? out[k - 1][2] : t0, t]; }
    a = b;
  }
  return out.map(([w, t0, t1]) => [w, +(+t0).toFixed(3), +(+t1).toFixed(3)]);
}

/** A person's correction of a kept transcript: the same shape as the machine's entry, with edited set, so the fold keeps it the same way. */
export function correctedTranscript(prev, { doc, hash }, text) {
  return { doc, hash, text: String(text || ''), model: prev.model || '', lang: prev.lang || '', waveform: !!prev.waveform, words: realignTranscript(prev.words, text), edited: true };
}
