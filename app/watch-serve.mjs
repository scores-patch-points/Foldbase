// watch-serve.mjs: what a visitor to a watch link gets. /w/<token> is a page with a video on it and nothing else (no script at all, so there is nothing to inject into); /w/<token>/v is the video, with byte ranges so
// seeking and starting at once work on every browser. Anyone with the link can ask: the token is the only key, so everything else about the server (the bridges, the pages, the other videos) stays shut to them.
//   * What is shown is the kept copy (prepare-held.mjs). If it plays everywhere as it is (H.264 video, AAC or MP3 sound, in an MP4 or MOV) it is sent as it is; otherwise a copy that does is made once, at the lowest
//     priority, one at a time, and the page says so and tries again by itself until it is ready.
//   * A made-up, expired or taken-back token all get the same answer, so nobody can tell which links exist. The server's own network rule (EODB_ALLOW_FROM) applies before this is reached.
//   * Nothing is kept by a browser or a proxy (private, no-cache), nothing says where the visitor came from (no-referrer), nothing may frame the page, and the page's policy allows only its own video and style.
import fs from 'node:fs'; import path from 'node:path'; import { spawn } from 'node:child_process'; import { randomBytes } from 'node:crypto';
import { homeDir, toolPaths } from './prepare.mjs'; import { heldPath } from './prepare-held.mjs'; import { resolveLink, noteView } from './watch-links.mjs';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);   // regex-ok: HTML escaping, not language
const RANGE = /^bytes=(\d*)-(\d*)$/;   // regex-ok: HTTP Range header syntax
const copyDir = (env) => path.join(homeDir(env), 'watch', 'copies');
const run = (cmd, args, { timeoutMs = 30000 } = {}) => new Promise((resolve) => { let out = '', err = ''; let p; try { p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return resolve({ code: -1, out, err: String(e.message) }); } const t = setTimeout(() => p.kill('SIGKILL'), timeoutMs); p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err = (err + d).slice(-2000); }); p.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out, err: String(e.message) }); }); p.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }); }); });

/** does this file play as it is on every browser: H.264 (4:2:0, 8 bit) video, AAC or MP3 (or no) sound, in an MP4 or MOV container. info is ffprobe's own answer. */
export function playsAsIs(info) {
  const streams = info?.streams || [], v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic), a = streams.filter((s) => s.codec_type === 'audio');
  const container = String(info?.format?.format_name || '').split(',');
  return !!v && v.codec_name === 'h264' && v.pix_fmt === 'yuv420p' && a.every((s) => s.codec_name === 'aac' || s.codec_name === 'mp3') && (container.includes('mp4') || container.includes('mov'));
}
/** what to show for a kept copy: { ready: file, type } | { working } | { failed: why }. The probe and the conversion each happen once per video, however many visitors ask. */
export function makeShower({ env = process.env, spawnFn = run } = {}) {
  const decided = new Map(), tasks = []; let busy = null;
  const convert = (sha, src) => {      // one at a time, at the lowest priority
    const out = path.join(copyDir(env), `${sha}.mp4`), t = toolPaths(env);
    if (fs.existsSync(out)) return decided.set(sha, { ready: out, type: 'video/mp4' });
    decided.set(sha, { working: true });
    tasks.push(async () => {
      fs.mkdirSync(copyDir(env), { recursive: true, mode: 0o700 }); const part = `${out}.${randomBytes(4).toString('hex')}.part`;
      const nice = fs.existsSync('/usr/bin/nice') ? ['/usr/bin/nice', '-n', '19'] : [];
      const args = ['-nostdin', '-v', 'error', '-i', src, '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-vf', "scale='min(1920,iw)':-2", '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '-f', 'mp4', part];
      const r = await spawnFn(nice[0] || t.ffmpeg, [...nice.slice(1), ...(nice.length ? [t.ffmpeg] : []), ...args], { timeoutMs: 6 * 3600000 });
      if (r.code === 0 && fs.existsSync(part)) { fs.renameSync(part, out); decided.set(sha, { ready: out, type: 'video/mp4' }); } else { fs.rmSync(part, { force: true }); decided.set(sha, { failed: `this video could not be made to play in a browser (${(r.err || 'ffmpeg failed').trim().split('\n').pop().slice(0, 160)})` }); }
    });
    if (!busy) busy = (async () => { while (tasks.length) await tasks.shift()(); })().finally(() => { busy = null; });
  };
  return {
    async show(sha, src) {
      const known = decided.get(sha); if (known && !(known.ready && !fs.existsSync(known.ready))) return known; decided.delete(sha);
      const t = toolPaths(env);
      if (!t.ffprobe || !t.ffmpeg) {      // no way to look inside, or to make it over: an MP4 or MOV is sent as it is (most play), anything else is a named gap, not a guess
        const d = /\.(mp4|m4v|mov)$/i.test(src) ? { ready: src, type: 'video/mp4' } : { failed: 'this video is not in a form every browser plays, and ffmpeg, which would make it over, is not on the computer that has it' };   // regex-ok: file extension
        decided.set(sha, d); return d;
      }
      const p = await spawnFn(t.ffprobe, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', src]); let info = null; try { info = JSON.parse(p.out); } catch { /* not readable */ }
      if (!info) { const d = { failed: 'this does not look like a video' }; decided.set(sha, d); return d; }
      if (playsAsIs(info)) { const d = { ready: src, type: 'video/mp4' }; decided.set(sha, d); return d; }
      convert(sha, src); return decided.get(sha);
    },
    forget(sha) { decided.delete(sha); },
  };
}

const PAGE_HEAD = (nonce) => ({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'content-security-policy': `default-src 'none'; media-src 'self'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` });
const page = (title, body, nonce, refresh = 0) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${refresh ? `<meta http-equiv="refresh" content="${refresh}">` : ''}<meta name="robots" content="noindex,nofollow"><title>${esc(title)}</title><style nonce="${nonce}">html,body{margin:0;height:100%;background:#000;color:#ddd;font:16px/1.4 system-ui,sans-serif}body{display:flex;align-items:center;justify-content:center;text-align:center}video{width:100%;max-height:100vh;background:#000}p{padding:0 24px;max-width:30em}</style></head><body>${body}</body></html>`;
const gone = (res, head = true) => { const nonce = randomBytes(9).toString('base64url'); res.writeHead(404, PAGE_HEAD(nonce)); res.end(head ? page('Not here', '<p>This link does not work any more.</p>', nonce) : undefined); };

/** answer a request for a file with byte ranges: one range at a time (a request for several is answered with the whole file) */
export function sendRanged(req, res, file, type) {
  let st; try { st = fs.statSync(file); } catch { return gone(res, false); }
  const size = st.size, base = { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'private, no-cache', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin' };
  let start = 0, end = size - 1, code = 200; const m = RANGE.exec(String(req.headers.range || ''));
  if (m) {
    if (m[1] === '' && m[2] === '') { res.writeHead(416, { ...base, 'content-range': `bytes */${size}` }); return res.end(); }
    if (m[1] === '') { start = Math.max(0, size - Number(m[2])); } else { start = Number(m[1]); if (m[2] !== '') end = Math.min(size - 1, Number(m[2])); }
    if (!(start < size) || start > end) { res.writeHead(416, { ...base, 'content-range': `bytes */${size}` }); return res.end(); }
    code = 206;
  }
  const len = end - start + 1; res.writeHead(code, { ...base, 'content-length': len, ...(code === 206 ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}) });
  if (req.method === 'HEAD' || len === 0) return res.end();
  const s = fs.createReadStream(file, { start, end, highWaterMark: 256 * 1024 }); s.on('error', () => res.destroy()); res.on('close', () => s.destroy()); s.pipe(res);
}

/** the public handler for /w/*: returns true when it answered */
export function makeWatchPublic({ env = process.env, shower = makeShower({ env }) } = {}) {
  return async function watch(req, res, u) {
    const m = /^\/w\/([^/]+)(\/v)?$/.exec(u.pathname); if (!m) return false;   // regex-ok: a path, not language
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { allow: 'GET, HEAD' }); res.end(); return true; }
    const link = resolveLink(env, m[1]); if (!link) { gone(res, !m[2]); return true; }
    const src = heldPath(link.sha256, { env, touch: true }); const nonce = randomBytes(9).toString('base64url');
    if (!src) { res.writeHead(404, PAGE_HEAD(nonce)); res.end(page('Not here right now', '<p>This video is not on that computer right now. Ask whoever sent you the link.</p>', nonce)); return true; }
    const what = await shower.show(link.sha256, src);
    if (m[2]) { if (what.ready) sendRanged(req, res, what.ready, what.type); else { res.writeHead(what.working ? 503 : 404, { 'retry-after': '5', 'cache-control': 'private, no-store' }); res.end(); } return true; }
    if (req.method === 'GET') noteView(env, link.token);
    const title = link.title || 'Video';
    if (what.ready) { res.writeHead(200, PAGE_HEAD(nonce)); res.end(req.method === 'HEAD' ? undefined : page(title, `<video controls playsinline preload="metadata" src="/w/${esc(link.token)}/v"><p>This browser cannot play video.</p></video>`, nonce)); }
    else if (what.working) { res.writeHead(200, PAGE_HEAD(nonce)); res.end(req.method === 'HEAD' ? undefined : page(title, '<p>Getting this video ready for your screen. This page will show it in a moment.</p>', nonce, 5)); }
    else { res.writeHead(200, PAGE_HEAD(nonce)); res.end(req.method === 'HEAD' ? undefined : page(title, `<p>${esc(what.failed)}</p>`, nonce)); }
    return true;
  };
}
