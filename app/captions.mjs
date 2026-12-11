// captions.mjs: a video's transcript as CUES and as an append-only LAYER LOG, for the player's captions, a side-by-side transcript pane, and editing. Pure functions: no I/O, no DOM, so a page and a Node body can both use it.
//
// Layers (owner's rule: recursive and revisable; a revision is a new entry that supersedes the old one, nothing is erased):
//   "heard"  the machine words as they came out of the recogniser (word, start s, end s), cut into cues here
//   "edited" a person's text for one cue, a log entry saying who, when, and AGAINST which heard text it was made
//   a "revert" entry brings back the heard text for a cue (it is an entry too: the edit it undoes stays in the log)
// The best text of a cue is the latest edit made against the heard text that is there NOW. If the machine words are made again and a cue's heard text changed, the old edits are kept and
// reported as stale, never applied silently and never dropped.
// Word times are machine times and drift. An edit changes the text of a cue and nothing else: the cue keeps its times.
// No pattern matching on the text (repo rule 8): cues are cut by TIMING and LENGTH only. The pause that ends a cue is not typed: it is the natural break in this video's own gaps between words (a jump of at least CAPTIONS.breakRatio between
// neighbouring sorted gaps); with no clear break there is no pause rule. Typed gaps: maxChars, maxSeconds, breakRatio.
export const CAPTIONS = Object.freeze({ maxChars: 84, maxSeconds: 7, breakRatio: 2, minWordsForPauses: 8 });
export class CaptionsError extends Error { constructor(m) { super(m); this.name = 'CaptionsError'; } }

/** the gap (seconds) above which two words belong to different cues, from the material; null when the gaps show no clear break */
export function pauseThreshold(words, d = CAPTIONS) {
  if (words.length < d.minWordsForPauses) return null;
  const gaps = []; for (let i = 0; i + 1 < words.length; i++) gaps.push(Math.max(0, words[i + 1].t0 - words[i].t1)); gaps.sort((a, b) => a - b);
  const eps = Math.max(0.01, gaps.find((g) => g > 0) ?? 0.01); let best = 0, at = -1;
  for (let k = 0; k + 1 < gaps.length; k++) { const r = (gaps[k + 1] + eps) / (gaps[k] + eps); if (r > best) { best = r; at = k; } }
  return best >= d.breakRatio ? (gaps[at] + gaps[at + 1]) / 2 : null;
}
/** cues from words: a new cue when a pause (the video's own natural break), the length or the duration says so. A cue's id is its start in milliseconds. */
export function cuesFromWords(words, d = CAPTIONS) {
  const clean = (words || []).filter((w) => w && typeof w.w === 'string' && Number.isFinite(w.t0) && Number.isFinite(w.t1)).sort((a, b) => a.t0 - b.t0), gap = pauseThreshold(clean, d), cues = []; let cur = null;
  const text = (ws) => ws.map((w) => w.w).join(' ');
  for (let i = 0; i < clean.length; i++) {
    const w = clean[i], prev = clean[i - 1];
    if (cur && ((gap != null && w.t0 - prev.t1 >= gap) || text([...cur.words, w]).length > d.maxChars || w.t1 - cur.words[0].t0 > d.maxSeconds)) { cues.push(cur); cur = null; }
    if (!cur) cur = { words: [] }; cur.words.push(w);
  }
  if (cur) cues.push(cur);
  return cues.map((c) => ({ id: String(Math.round(c.words[0].t0 * 1000)), start: c.words[0].t0, end: c.words[c.words.length - 1].t1, words: c.words, heard: text(c.words) }));
}
/** a small content key of a cue's heard text (not security: it only tells an edit which machine words it was made against) */
export function heardKey(text) { let h = 0x811c9dc5; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); }

const need = (o, ks) => { for (const k of ks) if (o[k] == null) throw new CaptionsError(`missing ${k}`); };
const activeEntry = (log, cue) => { let a = null; for (const e of log) if (e.cue === cue.id && e.against === heardKey(cue.heard)) a = e; return a; };
/** the text this cue shows now: the latest entry made against the current heard text (an edit, or a revert that brings the heard text back) */
export function bestText(cue, log = []) { const a = activeEntry(log, cue); return a && a.kind === 'edit' ? a.text : cue.heard; }
/** every cue with its best text, which layer it came from, how many entries it has and how many are stale (made against heard text that is no longer there) */
export function fold(cues, log = []) {
  return cues.map((c) => { const mine = log.filter((e) => e.cue === c.id), a = activeEntry(log, c), key = heardKey(c.heard);
    return { ...c, text: a && a.kind === 'edit' ? a.text : c.heard, layer: a && a.kind === 'edit' ? 'edited' : 'heard', entries: mine.length, stale: mine.filter((e) => e.against !== key).length }; });
}
export const asHeard = (cues) => cues.map((c) => ({ ...c, text: c.heard, layer: 'heard' }));
/** a new log with one more entry: a person's text for a cue. Same text as now: the log comes back unchanged (no duplicate entries). `at` is passed in so this stays pure. */
export function edit(log, cue, text, { by, at } = {}) {
  need({ by, at }, ['by', 'at']); const t = String(text).trim(); if (t === bestText(cue, log)) return log;
  const prev = activeEntry(log, cue); return [...log, { v: 1, id: `${at}#${log.length}`, kind: 'edit', cue: cue.id, against: heardKey(cue.heard), text: t, by, at, supersedes: prev ? prev.id : null }];
}
/** a new log in which the cue shows the machine words again; the edit stays in the log */
export function revert(log, cue, { by, at } = {}) {
  need({ by, at }, ['by', 'at']); const prev = activeEntry(log, cue); if (!prev || prev.kind !== 'edit') return log;
  return [...log, { v: 1, id: `${at}#${log.length}`, kind: 'revert', cue: cue.id, against: heardKey(cue.heard), by, at, supersedes: prev.id }];
}
export const serializeLog = (log) => log.map((e) => JSON.stringify(e)).join('\n') + (log.length ? '\n' : '');
export function parseLog(text) {
  const out = []; let n = 0;
  for (const line of String(text).split('\n')) { n++; if (!line.trim()) continue; let e; try { e = JSON.parse(line); } catch { throw new CaptionsError(`line ${n} is not JSON`); }
    if (e.v !== 1 || !['edit', 'revert'].includes(e.kind) || typeof e.cue !== 'string' || typeof e.against !== 'string' || (e.kind === 'edit' && typeof e.text !== 'string')) throw new CaptionsError(`line ${n} is not a caption entry`); out.push(e); }
  return out;
}

// ---------- reading it back: WebVTT for the native <track>, and where the playhead is ----------
const tc = (s) => { const ms = Math.round(s * 1000), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, sec = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`; };
const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');   // regex-ok: markup characters, not language
const wrap = (t, max = CAPTIONS.maxChars / 2) => { if (t.length <= max) return t; const mid = t.length / 2; let at = -1, bd = Infinity; for (let i = 0; i < t.length; i++) if (t[i] === ' ' && Math.abs(i - mid) < bd) { bd = Math.abs(i - mid); at = i; } return at < 0 ? t : t.slice(0, at) + '\n' + t.slice(at + 1); };
/** WebVTT of folded cues: layer 'best' shows edits, 'heard' shows the machine words (the two tracks a player offers) */
export function toVtt(cues, log = [], layer = 'best') {
  const body = fold(cues, layer === 'heard' ? [] : log).filter((c) => c.text.trim()).map((c) => `${tc(c.start)} --> ${tc(c.end)}\n${esc(wrap(c.text))}`);
  return 'WEBVTT\n\n' + body.join('\n\n') + (body.length ? '\n' : '');
}
/** the cue the playhead is in: the latest cue that has started; `inside` is false in the silence after it */
export function cueAt(cues, t) { let lo = 0, hi = cues.length - 1, at = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (cues[m].start <= t) { at = m; lo = m + 1; } else hi = m - 1; } return { index: at, inside: at >= 0 && t < cues[at].end }; }
/** the word the playhead is on inside a cue (the latest word that has started), or -1 */
export function wordAt(cue, t) { let at = -1; for (let i = 0; i < cue.words.length; i++) if (cue.words[i].t0 <= t) at = i; return at; }
