// prepare-page.js: after a video is imported, hand it to this computer's Node body (serve.mjs) so it can be prepared in the background for slow connections and for talking about it.
// A page holds the video's bytes and never a path, and cannot run the tools, so the file is SENT to the same computer's own server over loopback, once. The server hashes it as it arrives, prepares it at the lowest
// priority, and keeps the copy for a few days so a player can use it too (prepare-held.mjs). If the server is not paired with this browser, has no tools, or the owner turned this off, nothing happens and nothing is shown:
// the answer says why in `why` for a screen to use. Nothing here throws.
//
//   EODB_PREPARE.available()        -> { ok, why?, off? }          off: the owner turned it off in Settings (a screen shows nothing about that, only the switch)
//   EODB_PREPARE.send(file, opts)   -> { state: 'already' | 'queued' | 'excluded' | 'off' | 'skipped' | 'unavailable' | 'unpaired' | 'no-room' | 'cancelled' | 'failed', sha256?, why? }
//                                      opts: { onProgress(fraction 0..1), signal }.  'excluded': this video was left out by the owner, nothing was sent
//   EODB_PREPARE.video(sha256)      -> { state: 'none' | 'partial' | 'ready', readySegments, waiting?, failed?, why? }
//   EODB_PREPARE.remove(sha256)     -> { freed }                  its prepared data and its kept copy
// The owner's switches (a video is named by its sha256, or by { name, size, lastModified } before it has been sent):
//   EODB_PREPARE.settings()         -> { ingest, tools, available, why?, off?, excluded, held: { count, bytes, days } }
//   EODB_PREPARE.setIngest(true|false)  -> the same; false stops what is running and what waits, what is prepared stays
//   EODB_PREPARE.setTools(folder|null)  -> the same; the folder with Slate's helpers, when no environment variable names them
//   EODB_PREPARE.exclude(video)     -> { excluded: true, freed }  leave this video out: stopped if running, its prepared data and kept copy removed, never sent again
//   EODB_PREPARE.include(video)     -> { excluded: false }        take it back in (send it again to prepare it)
//   EODB_PREPARE.excluded(video)    -> { excluded }
//   EODB_PREPARE.held()             -> { count, bytes, days }     EODB_PREPARE.clearHeld() -> { freed }   the copies kept so far, and removing them all (not the ones waiting to be prepared)
// A link that shows one video on any device (watch-routes.mjs, watch-serve.mjs; the visitor needs only the link: no app, no account, no script on the page):
//   EODB_PREPARE.share(file, opts)  -> { state: 'kept' | 'queued' | 'already' | 'unavailable' | 'unpaired' | 'no-room' | 'cancelled' | 'failed', sha256? }   keep a copy on this computer for a link, whether or not preparing is on
//   EODB_PREPARE.link(video, { title }) -> { token, path, url?, expires, state, reach: 'public' | 'network' | 'local', bases: [{ url, how }], fix? } | { error: 'not-held', why }   video: sha256, or { name, size, lastModified }
//                                      `url` is only present when the server knows an address others can use; `reach` says where the link opens from, and `fix` how to widen that (never done for the owner)
//   EODB_PREPARE.links()            -> { links: [{ token, path, url?, sha256, title, created, expires, views, revoked?, state: 'live' | 'expired' | 'revoked' }], reach, bases, fix? }
//   EODB_PREPARE.revokeLink(token)  -> { revoked: true, link }    the link stops opening at once; its record stays
// Videos are sent one at a time (a folder of fifty is a line, not fifty uploads), a file already received is not sent again, and a busy server is waited for.
// Same origin only: the key the server gave this browser (its pairing cookie) travels with the request; a page on another origin gets nothing.
'use strict';

const PP_VIDEO = /\.(mp4|m4v|mov|mkv|webm|avi)$/i;   // regex-ok: file extension
let PP_LINE = Promise.resolve();   // one video at a time
let PP_SEEN = null;               // { at, value }: the answer to "available" is kept for a short while
const PP_KEEP_MS = 30000, PP_RETRIES = 40;

const ppJson = async (r) => { try { return await r.json(); } catch (e) { return {}; } };
const ppWait = (ms, signal) => new Promise((res) => { const t = setTimeout(res, ms); if (signal) signal.addEventListener('abort', () => { clearTimeout(t); res(); }, { once: true }); });

/** a video named for the server: by its sha256, or by what the page knew it by before it was sent */
const ppVideo = (v) => (typeof v === 'string' ? 'sha=' + encodeURIComponent(v) : `name=${encodeURIComponent((v && v.name) || '')}&size=${(v && v.size) || 0}&mtime=${(v && (v.lastModified || v.mtime)) || 0}`);
/** send a video to be KEPT for a watch link (and prepared too if preparing is on): it works whether or not preparing is on, and a video the owner left out of preparing can still be shared */
async function ppShare(file, opts) {
  if (opts.signal && opts.signal.aborted) return { state: 'cancelled' };
  try { const r = await fetch(`/prepare/have?name=${encodeURIComponent(file.name)}&size=${file.size}&mtime=${file.lastModified || 0}`, { credentials: 'same-origin' }); if (r.status === 401) return { state: 'unpaired', why: 'unpaired' }; if (r.status === 404) return { state: 'unavailable', why: 'not here' }; const j = await ppJson(r); if (j.known && j.held) return { state: j.state === 'ready' ? 'already' : 'kept', sha256: j.sha256 }; } catch (e) { return { state: 'unavailable', why: 'no server' }; }
  for (let i = 0; i < PP_RETRIES; i++) {
    const r = await ppUpload(file, opts);
    if (r.status === 200 || r.status === 202) return { state: r.body.state === 'already' || r.body.state === 'kept' ? r.body.state : 'queued', ...(r.body.sha256 ? { sha256: r.body.sha256 } : {}) };
    if (r.status === -1) return { state: 'cancelled' };
    if (r.status === 429) { await ppWait(Math.min(30, Number(r.retry) || 5) * 1000, opts.signal); if (opts.signal && opts.signal.aborted) return { state: 'cancelled' }; continue; }
    if (r.status === 401) return { state: 'unpaired', why: 'unpaired' };
    if (r.status === 507) return { state: 'no-room', why: 'not enough free disk' };
    if (r.status === 503 || r.status === 404) return { state: 'unavailable', why: (r.body && r.body.why) || 'not here' };
    return { state: 'failed', why: (r.body && r.body.error) || `status ${r.status}` };
  }
  return { state: 'failed', why: 'the server stayed busy' };
}

/** one call to the server that never throws: the answer's own JSON, or { error } (with unpaired: true when the browser has not been paired) */
async function ppCall(method, url, body) {
  try {
    const r = await fetch(url, { method, credentials: 'same-origin', ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) }); const j = await ppJson(r);
    if (r.status === 401) return { error: 'unpaired', unpaired: true }; return r.ok ? j : { ...j, error: j.error || j.why || `status ${r.status}` };
  } catch (e) { return { error: 'no server' }; }
}

async function ppAvailable() {
  if (PP_SEEN && Date.now() - PP_SEEN.at < PP_KEEP_MS) return PP_SEEN.value;
  let value;
  try {
    const r = await fetch('/prepare/status', { credentials: 'same-origin' });
    if (r.status === 401) value = { ok: false, why: 'unpaired', unpaired: true };
    else if (!r.ok) value = { ok: false, why: 'not here' };
    else { const j = await ppJson(r); value = j.available ? { ok: true } : { ok: false, why: j.why || 'off', ...(j.off ? { off: true } : {}) }; }
  } catch (e) { value = { ok: false, why: 'no server' }; }
  PP_SEEN = { at: Date.now(), value }; return value;
}

/** one upload with progress; resolves { status, body } and never rejects (a lost connection is status 0, a cancel is status -1) */
function ppUpload(file, opts) {
  return new Promise((resolve) => {
    const x = new XMLHttpRequest(); x.open('POST', '/prepare/upload'); x.withCredentials = true;
    if (opts.share) x.setRequestHeader('x-fb-purpose', 'share');
    x.setRequestHeader('x-fb-name', encodeURIComponent(file.name)); x.setRequestHeader('x-fb-size', String(file.size)); x.setRequestHeader('x-fb-mtime', String(file.lastModified || 0));
    if (x.upload) x.upload.onprogress = (e) => { if (opts.onProgress && e.lengthComputable) { try { opts.onProgress(Math.min(1, e.loaded / e.total)); } catch (err) { /* a progress callback must not stop the upload */ } } };
    x.onload = () => { let body = {}; try { body = JSON.parse(x.responseText || '{}'); } catch (e) { /* not JSON */ } resolve({ status: x.status, body, retry: x.getResponseHeader ? x.getResponseHeader('retry-after') : null }); };
    x.onerror = () => resolve({ status: 0, body: {} }); x.onabort = () => resolve({ status: -1, body: {} });
    if (opts.signal) { if (opts.signal.aborted) return resolve({ status: -1, body: {} }); opts.signal.addEventListener('abort', () => x.abort(), { once: true }); }
    x.send(file);
  });
}

async function ppSend(file, opts) {
  if (!file || !PP_VIDEO.test(file.name || '') || !(file.size > 0)) return { state: 'skipped', why: 'not a video file' };
  if (opts.share) return ppShare(file, opts);
  const a = await ppAvailable(); if (!a.ok) return a.off ? { state: 'off', why: a.why } : { state: a.unpaired ? 'unpaired' : 'unavailable', why: a.why };
  if (opts.signal && opts.signal.aborted) return { state: 'cancelled' };
  try { const r = await fetch(`/prepare/have?name=${encodeURIComponent(file.name)}&size=${file.size}&mtime=${file.lastModified || 0}`, { credentials: 'same-origin' }); const j = await ppJson(r); if (j.excluded) return { state: 'excluded', ...(j.sha256 ? { sha256: j.sha256 } : {}) }; if (j.known && j.state === 'ready') return { state: 'already', sha256: j.sha256 }; if (j.known && j.waiting) return { state: 'queued', sha256: j.sha256 }; if (j.known && j.failed) return { state: 'failed', why: j.why || 'it could not be prepared', sha256: j.sha256 }; } catch (e) { /* ask failed: send it */ }
  for (let i = 0; i < PP_RETRIES; i++) {
    const r = await ppUpload(file, opts);
    if (r.status === 200 || r.status === 202) return { state: r.body.state === 'already' || r.body.state === 'excluded' ? r.body.state : 'queued', ...(r.body.sha256 ? { sha256: r.body.sha256 } : {}) };
    if (r.status === -1) return { state: 'cancelled' };
    if (r.status === 429) { await ppWait(Math.min(30, Number(r.retry) || 5) * 1000, opts.signal); if (opts.signal && opts.signal.aborted) return { state: 'cancelled' }; continue; }
    if (r.status === 401) { PP_SEEN = null; return { state: 'unpaired', why: 'unpaired' }; }
    if (r.status === 507) return { state: 'no-room', why: 'not enough free disk' };
    if (r.status === 503 || r.status === 404) { PP_SEEN = null; return r.body && r.body.off ? { state: 'off', why: r.body.why } : { state: 'unavailable', why: (r.body && r.body.why) || 'not here' }; }
    return { state: 'failed', why: (r.body && r.body.error) || `status ${r.status}` };
  }
  return { state: 'failed', why: 'the server stayed busy' };
}

const EODB_PREPARE = {
  available: ppAvailable,
  /** videos go one at a time, in the order they were handed over */
  send(file, opts = {}) { const run = () => ppSend(file, opts).catch((e) => ({ state: 'failed', why: String((e && e.message) || e) })); const p = PP_LINE.then(run, run); PP_LINE = p.then(() => undefined, () => undefined); return p; },
  async video(sha) { try { const r = await fetch('/prepare/video?sha=' + encodeURIComponent(sha), { credentials: 'same-origin' }); return r.ok ? await ppJson(r) : { state: 'none', readySegments: 0 }; } catch (e) { return { state: 'none', readySegments: 0 }; } },
  async remove(sha) { try { const r = await fetch('/prepare/video?sha=' + encodeURIComponent(sha), { method: 'DELETE', credentials: 'same-origin' }); return r.ok ? await ppJson(r) : { freed: 0 }; } catch (e) { return { freed: 0 }; } },
  forget() { PP_SEEN = null; },
  async settings() { return ppCall('GET', '/prepare/settings'); },
  async setIngest(on) { PP_SEEN = null; return ppCall('PUT', '/prepare/settings', { ingest: !!on }); },
  async setTools(folder) { PP_SEEN = null; return ppCall('PUT', '/prepare/settings', { tools: folder || null }); },
  async exclude(video) { return ppCall('PUT', '/prepare/skip?' + ppVideo(video)); },
  async include(video) { return ppCall('DELETE', '/prepare/skip?' + ppVideo(video)); },
  async excluded(video) { const r = await ppCall('GET', '/prepare/skip?' + ppVideo(video)); return r.error ? { excluded: false, ...r } : r; },
  /** keep a copy of this video on this computer so a link can show it (see link): { state: 'kept' | 'queued' | 'already' | ..., sha256? } */
  share(file, opts = {}) { return EODB_PREPARE.send(file, { ...opts, share: true }); },
  /** a link that shows one kept video on any device: video is its sha256 or { name, size, lastModified }; -> { token, path, url?, expires, state, reach, bases, fix? } or { error } */
  async link(video, opts = {}) { const v = typeof video === 'string' ? { sha256: video } : { name: video && video.name, size: video && video.size, mtime: (video && (video.lastModified || video.mtime)) || 0 }; return ppCall('POST', '/prepare/link', { ...v, ...(opts.title ? { title: opts.title } : {}) }); },
  async links() { return ppCall('GET', '/prepare/links'); },
  async revokeLink(token) { return ppCall('DELETE', '/prepare/link?token=' + encodeURIComponent(token)); },
  async held() { return ppCall('GET', '/prepare/held'); },
  async clearHeld() { return ppCall('DELETE', '/prepare/held'); },
};
