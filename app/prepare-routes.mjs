// prepare-routes.mjs: /prepare/*: how the page hands a freshly imported video to the Node body on the same computer so it can be prepared in the background, and how the owner steers that.
// The page holds the video bytes and never a path (its file picker hands it handles), and a page cannot run the tools; so the page SENDS the file here, once, over this computer's own loopback.
// serve.mjs puts these routes behind the same key as the mail and OpenCode bridges (the pairing cookie), the same host check and the same refusal of another web page: this file does no authentication of its own.
//   GET    /prepare/status                       { available, ingest, off?, why?, process, queue:{queued,running,...}, uploading }
//   GET    /prepare/settings                     { ingest, tools, available, why?, off?, excluded: <count>, held: { count, bytes, days } }       (works when preparing is off or has no tools: it is where it is turned back on)
//   PUT    /prepare/settings                     body { ingest?: true|false, tools?: "<folder>"|null }  -> the same. Turning it off stops what is running and drops what waits; what is prepared stays.
//   GET    /prepare/skip?sha=<hex> | ?name=&size=&mtime=      { excluded }   is this video left out
//   PUT    /prepare/skip?...                     leave this video out: it is stopped if running, and its prepared data and kept copy are removed  -> { excluded: true, freed }
//   DELETE /prepare/skip?...                     take it back in (it is sent and prepared again by the next import)  -> { excluded: false }
//   GET    /prepare/have?name=&size=&mtime=      { known, sha256?, state?, held?, excluded? }  has this exact file been received before (so it is not sent again)
//   GET    /prepare/video?sha=<64 hex>           { state: none|partial|ready, readySegments, process, waiting?, failed?, why? }
//   DELETE /prepare/video?sha=<64 hex>           { freed }   remove prepared data and the kept copy for it (it can be made again)
//   GET    /prepare/held                         { count, bytes, days }   the copies this device keeps (see prepare-held.mjs)
//   DELETE /prepare/held                         { freed }   remove every kept copy that is not waiting to be prepared
//   POST   /prepare/upload                       the file as the body; headers x-fb-name (percent-encoded), x-fb-size, x-fb-mtime  ->  { state: already|queued|excluded|kept, sha256 }
//                                                with x-fb-purpose: share the copy is kept for a watch link whether or not preparing is on, and is not refused for being left out: 'kept' means kept and not being prepared
//   POST   /prepare/link, GET /prepare/links, DELETE /prepare/link?token=   links that show one kept video on any device (watch-routes.mjs, watch-serve.mjs)
// The upload is streamed to a part file under <home>/held/ while it is hashed (nothing is held in memory), refused early if the disk has less than UPLOAD.freeFactor times its size free (after the oldest kept copies
// have been removed to make room), checked against the size the page declared, and renamed to <sha256>.<ext> only when whole. The copy is KEPT (prepare-held.mjs): preparing reads it and so can a player, so one import
// is one upload and one copy. One upload at a time (a second is told to wait), and a client that goes away leaves nothing behind.
// Preparing is on unless the owner turned it off (prepare-settings.mjs) and needs its tools; when it is not, /prepare/status says why and upload, have and video answer 503. Nothing here writes to the log or leaves the device.
import fs from 'node:fs'; import path from 'node:path'; import { createHash, randomBytes } from 'node:crypto'; import { Transform } from 'node:stream'; import { pipeline } from 'node:stream/promises';
import { homeDir, status, remove, PREPARE_VERSION } from './prepare.mjs';
import { PrepareQueue, canPrepareFiles } from './prepare-queue.mjs';
import { readSettings, writeSettings, setSkipped, isSkipped, fileKey } from './prepare-settings.mjs';
import { makeLinkRoutes } from './watch-routes.mjs';
import { heldDir, heldSummary, heldPath, listHeld, dropHeld, pruneHeld, clearHeld, loadIndex, saveIndex, uploadKey } from './prepare-held.mjs';

export const UPLOAD = Object.freeze({ freeFactor: 2 });      // typed gap: how much free disk a video needs before it is received (twice its size)
const VIDEO = /\.(mp4|m4v|mov|mkv|webm|avi)$/i;   // regex-ok: file extension
const HASH = /^[0-9a-f]{64}$/;   // regex-ok: a sha256 is not language
const num = (v) => (/^\d+$/.test(String(v ?? '')) ? Number(v) : NaN);   // regex-ok: digits, not language
const readJson = (req, limit = 4096) => new Promise((resolve) => { const b = []; let n = 0, big = false; req.on('data', (d) => { n += d.length; if (n > limit) big = true; else b.push(d); }); req.on('end', () => { if (big) return resolve({ error: 'too big' }); try { resolve({ value: JSON.parse(Buffer.concat(b).toString('utf8') || '{}') }); } catch { resolve({ error: 'not JSON' }); } }); req.on('error', () => resolve({ error: 'read failed' })); });

export function makePrepareRoutes({ env = process.env, queue = null, statfs = (d) => fs.promises.statfs(d) } = {}) {
  let q = queue, uploading = false; const home = homeDir(env), held = heldDir(env);
  const queueOf = () => (q ||= new PrepareQueue({ env }));
  const linkRoute = makeLinkRoutes({ env });
  const state = (sha) => { const s = status(sha, { env }), v = q && s.state !== 'ready' ? q.verdictOf(sha) : null; return { state: s.state, readySegments: s.readySegments, process: s.process, ...(q && q.has(sha) ? { waiting: true } : {}), ...(v ? { failed: true, why: v.error } : {}) }; };
  const wanted = (sha) => !!(q && q.has(sha));      // a kept copy that is waiting to be prepared, or being prepared, is never removed
  const view = () => { const s = readSettings(home), c = canPrepareFiles(env); return { ingest: s.ingest && !s.damaged, ...(s.damaged ? { damaged: s.damaged } : {}), tools: s.tools, available: c.ok, ...(c.ok ? {} : { why: c.why }), ...(c.off ? { off: true } : {}), excluded: Object.keys(s.skipped).length, held: heldSummary(env), process: PREPARE_VERSION }; };
  /** copies kept from before (an earlier run stopped, or it was turned off) that were never prepared are picked up again */
  const resumeHeld = () => {
    if (!canPrepareFiles(env).ok) return 0; const s = readSettings(home); let n = 0;
    for (const h of listHeld(env)) { if (isSkipped(s, { sha256: h.sha256 }) || status(h.sha256, { env }).state === 'ready' || wanted(h.sha256) || q?.verdictOf(h.sha256)) continue; if (queueOf().enqueue(h.file, { sha256: h.sha256 })) n++; }
    return n;
  };
  // sweep part files that an earlier crashed run left (a part file is only ever the one being received now, and none is being received when this starts)
  try { for (const f of fs.readdirSync(held)) if (f.endsWith('.part')) fs.rmSync(path.join(held, f), { force: true }); } catch { /* no folder yet */ }
  try { resumeHeld(); } catch { /* nothing to pick up */ }
  const target = (u) => {      // a video named by its hash, or by the name, size and time the page knows it by
    const sha = (u.searchParams.get('sha') || '').toLowerCase(), name = u.searchParams.get('name'); if (sha) return HASH.test(sha) ? { sha } : null;
    if (name == null || !(num(u.searchParams.get('size')) >= 0)) return null; const key = fileKey(name, u.searchParams.get('size'), u.searchParams.get('mtime') || '0'); return { key, sha: loadIndex(env)[key] || null };
  };

  /** returns true when it answered; `say(res, code, body, headers)` is serve.mjs's own JSON answer */
  return async function route(req, res, u, say) {
    const p = u.pathname; if (!p.startsWith('/prepare/')) return false; const can = canPrepareFiles(env);
    if (p === '/prepare/status' && req.method === 'GET') { say(res, 200, { available: can.ok, ingest: !can.off, ...(can.ok ? {} : { why: can.why }), ...(can.off ? { off: true } : {}), process: PREPARE_VERSION, queue: q ? q.summary() : { queued: 0, running: false }, uploading }); return true; }
    if (p === '/prepare/settings') {
      if (req.method === 'GET') { say(res, 200, view()); return true; }
      if (req.method !== 'PUT') { say(res, 405, { error: 'method' }); return true; }
      const b = await readJson(req); if (b.error || !b.value || typeof b.value !== 'object' || Array.isArray(b.value)) { say(res, 400, { error: b.error || 'a JSON object is expected' }); return true; }
      const patch = {}, v = b.value;
      if ('ingest' in v) { if (typeof v.ingest !== 'boolean') { say(res, 400, { error: 'ingest is true or false' }); return true; } patch.ingest = v.ingest; }
      if ('tools' in v) { if (v.tools !== null) { let ok = false; try { ok = typeof v.tools === 'string' && v.tools.length > 0 && fs.statSync(v.tools).isDirectory(); } catch { /* not there */ } if (!ok) { say(res, 400, { error: 'that folder is not here' }); return true; } } patch.tools = v.tools; }
      if (!Object.keys(patch).length) { say(res, 400, { error: 'nothing to set: ingest or tools' }); return true; }
      writeSettings(home, patch, 'set from the page'); if (patch.ingest === false) q?.stopAll(); else resumeHeld(); say(res, 200, view()); return true;
    }
    if (p === '/prepare/skip') {
      const t = target(u); if (!t) { say(res, 400, { error: 'name a video by sha, or by name, size and mtime' }); return true; } const keys = [t.key, t.sha].filter(Boolean), s = readSettings(home);
      if (req.method === 'GET') { say(res, 200, { excluded: isSkipped(s, { sha256: t.sha, key: t.key }) }); return true; }
      if (req.method === 'PUT') {      // order matters: say it first, so the running one and the next in line see it; then stop it; then remove what was made
        setSkipped(home, keys, true); let freed = 0; if (t.sha) { q?.cancel(t.sha); freed = remove(t.sha, { env }) + dropHeld(t.sha, { env }); } say(res, 200, { excluded: true, freed }); return true; }
      if (req.method === 'DELETE') { setSkipped(home, keys, false); if (t.sha) q?.forget(t.sha); say(res, 200, { excluded: false }); return true; }
      say(res, 405, { error: 'method' }); return true;
    }
    if (p === '/prepare/link' || p === '/prepare/links') return linkRoute(req, res, u, say);      // a link to show one kept video anywhere: works whether or not preparing is on (watch-routes.mjs)
    if (p === '/prepare/held') {
      if (req.method === 'GET') { say(res, 200, heldSummary(env)); return true; }
      if (req.method === 'DELETE') { say(res, 200, { freed: clearHeld(env, { keep: wanted }) }); return true; }
      say(res, 405, { error: 'method' }); return true;
    }
    if (p === '/prepare/have' && req.method === 'GET') {      // what was received is true whether or not preparing is on

      const t = target(u); if (!t) { say(res, 200, { known: false }); return true; } const out = t.sha ? { known: true, sha256: t.sha, ...state(t.sha), held: !!heldPath(t.sha, { env, touch: false }) } : { known: false };
      if (isSkipped(readSettings(home), { sha256: t.sha, key: t.key })) out.excluded = true; say(res, 200, out); return true;
    }
    const share = req.headers['x-fb-purpose'] === 'share';
    if (!can.ok && !(p === '/prepare/upload' && share)) { say(res, 503, { available: false, ...(can.off ? { off: true } : {}), why: can.why }); return true; }
    if (p === '/prepare/video') {
      const sha = (u.searchParams.get('sha') || '').toLowerCase(); if (!HASH.test(sha)) { say(res, 400, { error: 'sha must be 64 hex characters' }); return true; }
      if (req.method === 'GET') { say(res, 200, state(sha)); return true; }
      if (req.method === 'DELETE') { q?.cancel(sha); q?.forget(sha); say(res, 200, { freed: remove(sha, { env }) + dropHeld(sha, { env }) }); return true; }
      say(res, 405, { error: 'method' }); return true;
    }
    if (p === '/prepare/upload') {
      if (req.method !== 'POST') { say(res, 405, { error: 'method' }); return true; }
      let name = ''; try { name = decodeURIComponent(String(req.headers['x-fb-name'] || '')); } catch { name = ''; }
      const size = num(req.headers['x-fb-size']), mtime = String(req.headers['x-fb-mtime'] || '');
      if (!VIDEO.test(name)) { say(res, 415, { error: 'the name does not look like a video' }); return true; }
      if (!(size >= 1)) { say(res, 400, { error: 'x-fb-size is required' }); return true; }
      const key = uploadKey(name, size, mtime); if (!share && isSkipped(readSettings(home), { key, sha256: loadIndex(env)[key] })) { say(res, 200, { state: 'excluded' }, { connection: 'close' }); return true; }      // left out: the body is not read
      if (uploading) { say(res, 429, { error: 'another video is being received', retryAfter: 5 }, { 'retry-after': '5' }); return true; }
      uploading = true; let part = null;
      try {
        fs.mkdirSync(held, { recursive: true, mode: 0o700 }); const freeOf = async () => { try { const s = await statfs(held); return Number(s.bavail) * Number(s.bsize); } catch { return Infinity; } };      // the size of the disk is not known: go on
        const needed = size * UPLOAD.freeFactor; pruneHeld(env, { keep: wanted }); let free = await freeOf();      // copies nobody asked for in a week go whenever something arrives; then how much room there is
        if (free < needed) { pruneHeld(env, { needBytes: needed - free, keep: wanted }); free = await freeOf(); }      // then the oldest copies go before a new video is refused: they are a convenience, the new one is the point
        if (free < needed) { say(res, 507, { error: 'not enough free disk to prepare this video', needed, free }); return true; }
        part = path.join(held, randomBytes(12).toString('hex') + '.part'); const h = createHash('sha256'); let n = 0, over = false;
        const tap = new Transform({ transform(chunk, _e, cb) { n += chunk.length; if (n > size) { over = true; return cb(new Error('more bytes than declared')); } h.update(chunk); cb(null, chunk); } });
        try { await pipeline(req, tap, fs.createWriteStream(part, { mode: 0o600 })); } catch (e) { fs.rmSync(part, { force: true }); part = null; if (over) say(res, 400, { error: 'the file is larger than the size declared' }); return true; }      // a client that went away: nothing is left, nobody to answer
        if (n !== size) { fs.rmSync(part, { force: true }); part = null; say(res, 400, { error: 'the size received is not the size declared', received: n, declared: size }); return true; }
        const sha = h.digest('hex'); saveIndex(env, key, sha);
        const out = isSkipped(readSettings(home), { sha256: sha, key }); if (out && !share) { fs.rmSync(part, { force: true }); part = null; say(res, 200, { state: 'excluded', sha256: sha }); return true; }
        let final = heldPath(sha, { env });      // the same bytes are already kept (under this name or another): that copy is the copy
        if (final) { fs.rmSync(part, { force: true }); part = null; } else { final = path.join(held, `${sha}${path.extname(name).toLowerCase()}`); fs.renameSync(part, final); part = null; }
        if (status(sha, { env }).state === 'ready') { say(res, 200, { state: 'already', sha256: sha }); return true; }
        if (!can.ok || out) { say(res, 200, { state: 'kept', sha256: sha }); return true; }      // kept for a link; preparing is off, has no tools, or the video is left out
        queueOf().enqueue(final, { sha256: sha }); say(res, 202, { state: 'queued', sha256: sha }); return true;
      } finally { uploading = false; if (part) fs.rmSync(part, { force: true }); }
    }
    say(res, 404, { error: 'not found' }); return true;
  };
}
