#!/usr/bin/env node
// watch-node.mjs: a listener that serves watch links and NOTHING ELSE, and a way to make a link to a video file on this computer. This is what to put a tunnel or a public address in front of:
// unlike serve.mjs it has no page, no relay, no bridges, no OpenCode and no mail, so the only thing anyone who reaches it can ever get is a video whose link they hold (watch-serve.mjs).
//   node app/watch-node.mjs                                    listen on 127.0.0.1:8895 (--port N, --host H: the address is yours to widen, nothing here does it)
//   node app/watch-node.mjs --live                            the same, and also carry SEALED live streams at /live/* (see live-node.mjs)
//   node app/watch-node.mjs --share /path/to/video.mp4 [--title "Holiday"] [--days 1] [--base https://your-public-address]
//                                                              keep a copy of the file for a link (the original is only read), make a link, print it, then listen
// The kept copy and the links are the same ones serve.mjs and the page use (~/.foldbase, or FOLDBASE_HOME): see prepare-held.mjs and watch-links.mjs. Stopping this stops every link it serves.
import fs from 'node:fs'; import http from 'node:http'; import path from 'node:path'; import { randomBytes } from 'node:crypto'; import { pathToFileURL } from 'node:url';
import { makeWatchPublic } from './watch-serve.mjs'; import { makeLiveRelay } from './live-relay.mjs'; import { createLink, WATCH } from './watch-links.mjs'; import { heldDir, heldPath, saveIndex, uploadKey } from './prepare-held.mjs'; import { sha256File } from './prepare-queue.mjs';

const VIDEO = /\.(mp4|m4v|mov|mkv|webm|avi)$/i;   // regex-ok: file extension
/** a server that answers /w/* and nothing else: every other address is "not found", whatever is asked */
export function makeWatchOnlyServer({ env = process.env, live = false } = {}) {
  const handle = makeWatchPublic({ env }), relay = live ? makeLiveRelay() : null;      // live: also carry sealed live streams at /live/* (live-relay.mjs: sealed bytes only, in memory), so one tunnel serves both
  return http.createServer((req, res) => {
    let u; try { u = new URL(req.url, 'http://x'); decodeURIComponent(u.pathname); } catch { res.writeHead(400, { 'content-type': 'text/plain' }); return res.end('bad address'); }
    const none = () => { res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' }); res.end('not found'); };
    if (relay && u.pathname.startsWith('/live/')) return relay.handle(req, res, u).then((done) => { if (!done) none(); }, () => { if (!res.headersSent) res.writeHead(500); res.end(); });
    if (!u.pathname.startsWith('/w/')) return none();
    handle(req, res, u).then((done) => { if (!done) none(); }, () => { if (!res.headersSent) { res.writeHead(500, { 'content-type': 'text/plain' }); } res.end(); });
  });
}
/** keep a copy of a video file for links (hashed as it is copied; an identical copy already kept is reused) and return its sha256 */
export async function keepFile(file, { env = process.env } = {}) {
  const st = fs.statSync(file); if (!st.isFile()) throw new Error('that is not a file'); if (!VIDEO.test(file)) throw new Error('the name does not look like a video');
  const sha = await sha256File(file); if (!heldPath(sha, { env })) { const dir = heldDir(env); fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); const part = path.join(dir, randomBytes(12).toString('hex') + '.part'), final = path.join(dir, `${sha}${path.extname(file).toLowerCase()}`); try { fs.copyFileSync(file, part); fs.chmodSync(part, 0o600); fs.renameSync(part, final); } finally { fs.rmSync(part, { force: true }); } }
  saveIndex(env, uploadKey(path.basename(file), st.size, Math.round(st.mtimeMs)), sha); return sha;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; }, port = Number(opt('--port', 8895)), host = opt('--host', '127.0.0.1');
  const base = (opt('--base', process.env.EODB_PUBLIC_ORIGIN || '') || '').replace(/\/+$/, '');   // regex-ok: a trailing slash on an address
  const file = opt('--share', null);
  if (file) {
    try {
      const sha = await keepFile(path.resolve(file)), days = Number(opt('--days', WATCH.days)); if (!(days > 0)) throw new Error('--days is a number of days');
      const l = createLink(process.env, { sha256: sha, title: opt('--title', path.basename(file, path.extname(file))), days }); console.log(`link ${base ? `${base}/w/${l.token}` : `/w/${l.token}`}   (opens until ${l.expires})`);
    } catch (e) { console.error(`watch-node: ${e.message}`); process.exit(2); }
  }
  const live = args.includes('--live'), server = makeWatchOnlyServer({ live }); server.listen(port, host, () => console.log(`watch links on http://${host}:${server.address().port} (only /w/<token>${live ? ' and sealed live streams at /live/' : ''}; nothing else is served)`));
  process.on('SIGINT', () => { server.close(); process.exit(0); });
}
