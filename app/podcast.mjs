// podcast.mjs: what playing a podcast needs to work out: where a person is in an episode when several of their devices say so, what comes next, chapters, and sealing an episode kept on this device. No page and no network here: podcast-ui.js plays.
import { sha256 } from './vendor/pharos/core.mjs';

const te = new TextEncoder();
/** a name for an episode that says nothing of its feed or its address (an episode's own id can be a secret address): the same on each of the person's devices */
export const episodeId = (key) => [...sha256(te.encode('foldbase-episode/1\n' + key))].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
const EPISODE = /^[0-9a-f]{24}$/;   // regex-ok: an episode's id, as made above
const whole = (n) => (Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0);

/* ---- where a person is ---- */
// A place: { t, len, from, at, done }. `t` seconds in; `from` and `at` when that stretch of listening began and was last at `t` (ms). A jump by the person begins a new stretch.
/** the place several devices' places come to. The latest stretch counts, so going back on purpose holds; but where stretches ran at the same time, the one furthest in counts, so a device left playing or paused behind never pulls another back. The order they come in does not matter */
export function placeOf(places) {
  const all = places.filter(Boolean); if (!all.length) return null;
  const far = (p) => (p.done ? Infinity : p.t);
  const last = all.reduce((a, b) => (b.at > a.at || (b.at === a.at && far(b) > far(a)) ? b : a));
  return all.filter((p) => p.at >= last.from && p.from <= last.at).reduce((a, b) => (far(b) > far(a) ? b : a), last);
}
/** the time a stretch begins, or a list changes: now, and always after what this device has seen, so that a slow clock cannot make a later doing look earlier */
export const after = (seen, now = Date.now()) => Math.max(now, whole(seen) + 1);
/** where to start: a few seconds before the place, or the beginning when it was heard to the end */
export const startAt = (p) => (!p || p.done || (p.len && p.t > p.len - 5) ? 0 : p.t);

/* ---- what a device tells the person's others, sealed to them (kinds.mjs `play=`) ---- */
export const sayPlace = (id, p) => JSON.stringify({ k: 'p', id, t: whole(p.t), len: whole(p.len), from: whole(p.from), at: whole(p.at), ...(p.done ? { done: 1 } : {}) });
export const sayNext = (next) => JSON.stringify({ k: 'q', q: next.q.slice(0, 200), at: whole(next.at) });
/** one thing said, held to its shape, or null. It comes from a log others may write in */
export function heard(text) {
  let v; try { v = JSON.parse(text); } catch { return null; }
  if (!v || typeof v !== 'object') return null;
  if (v.k === 'q') return Array.isArray(v.q) ? { k: 'q', q: [...new Set(v.q.filter((x) => typeof x === 'string' && EPISODE.test(x)))].slice(0, 200), at: whole(v.at) } : null;
  if (v.k !== 'p' || typeof v.id !== 'string' || !EPISODE.test(v.id)) return null;
  return { k: 'p', id: v.id, t: whole(v.t), len: whole(v.len), from: Math.min(whole(v.from), whole(v.at)), at: whole(v.at), done: !!v.done };
}
/** everything said -> { places: Map id -> [place], next: { q, at } } */
export function gather(texts) {
  const places = new Map(); let next = { q: [], at: 0 };
  for (const v of texts.map(heard)) {
    if (!v) continue;
    if (v.k === 'q') { if (v.at > next.at) next = { q: v.q, at: v.at }; } else (places.get(v.id) || places.set(v.id, []).get(v.id)).push(v);
  }
  return { places, next };
}

/* ---- what comes next: a list of episode ids ---- */
export const added = (q, id) => (q.includes(id) ? q : [...q, id]);
export const without = (q, id) => q.filter((x) => x !== id);
/** `id` moved past the shown one before (-1) or after (1) it; `shown` are those this device can name, the others keep their places beside their neighbour */
export function moved(q, id, by, shown = q) {
  const see = q.filter((x) => shown.includes(x)), to = see[see.indexOf(id) + by]; if (!q.includes(id) || to === undefined) return q;
  const out = without(q, id), at = out.indexOf(to); out.splice(by > 0 ? at + 1 : at, 0, id); return out;
}

/* ---- words and chapters ---- */
export const clock = (s) => { const n = whole(s), h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), two = (x) => String(x).padStart(2, '0'); return (h ? h + ':' + two(m) : m) + ':' + two(n % 60); };
/** the time as a screen reader should say it */
export const spoken = (s) => { const n = whole(s), h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), of = (x, w) => (x ? x + ' ' + w + (x === 1 ? '' : 's') : ''); return [of(h, 'hour'), of(m, 'minute'), of(n % 60, 'second')].filter(Boolean).join(' ') || '0 seconds'; };
/** a file of chapters (Podcasting 2.0 JSON) as [{ t, title }] */
export function chaptersIn(text) {
  let v; try { v = JSON.parse(text); } catch { return []; }
  return tidyChapters((Array.isArray(v && v.chapters) ? v.chapters : []).filter((c) => c && c.toc !== false).map((c) => ({ t: Number(c.startTime), title: typeof c.title === 'string' ? c.title.trim() : '' })));
}
export const tidyChapters = (list) => (list || []).filter((c) => c && Number.isFinite(c.t) && c.t >= 0 && c.title).sort((a, b) => a.t - b.t).slice(0, 300);
export const chapterAt = (chapters, t) => { let at = -1; for (let i = 0; i < chapters.length && chapters[i].t <= t + 0.25; i++) at = i; return at; };

/* ---- an episode kept on this device: sealed in pieces, under a key in this device's sealed settings ---- */
const PIECE = 1024 * 1024, IV = 12, TAG = 16;
export const newKey = () => [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
const keyOf = (hex, use) => globalThis.crypto.subtle.importKey('raw', Uint8Array.from(hex.match(/../g), (x) => parseInt(x, 16)), 'AES-GCM', false, [use]);   // regex-ok: hex
const bound = (id, i, last) => te.encode(`foldbase-kept/1|${id}|${i}|${last ? 'last' : 'more'}`);   // a piece moved, or an end cut off, does not open
/** the sound in `stream` as a sealed Blob; `on(bytes)` says how much has come */
export async function sealSound(stream, { key, id, on = () => {}, signal }) {
  const k = await keyOf(key, 'encrypt'), out = [], held = new Uint8Array(PIECE); let n = 0, i = 0, came = 0;
  const put = async (last) => { const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV)); out.push(new Blob([iv, await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bound(id, i++, last) }, k, held.slice(0, n))])); n = 0; };
  const reader = stream.getReader();
  try {
    for (;;) {
      signal?.throwIfAborted(); const { done, value } = await reader.read(); if (done) break;
      for (let at = 0; at < value.length;) { if (n === PIECE) await put(false); const take = Math.min(PIECE - n, value.length - at); held.set(value.subarray(at, at + take), n); n += take; at += take; }
      came += value.length; on(came);
    }
  } catch (e) { reader.cancel().catch(() => {}); throw e; }
  if (!came) throw new Error('Nothing came.');
  await put(true); return new Blob(out);
}
/** a sealed sound, opened */
export async function openSound(blob, { key, id, type = 'audio/mpeg' }) {
  const k = await keyOf(key, 'decrypt'), out = [], step = IV + PIECE + TAG;
  for (let at = 0, i = 0; at < blob.size; at += step, i++) {
    const b = new Uint8Array(await blob.slice(at, at + step).arrayBuffer());
    out.push(new Blob([await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, IV), additionalData: bound(id, i, at + step >= blob.size) }, k, b.subarray(IV))]));
  }
  return new Blob(out, { type });
}
