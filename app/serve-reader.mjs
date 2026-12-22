#!/usr/bin/env node
// serve-reader.mjs: serve a page that uses this chat together with the real reader, on this computer only.
//   APP=<folder of the page> node serve-reader.mjs      then open http://127.0.0.1:4850
// The chat is The Fold's own: it is started by the-fold/bin/fold.mjs, the program that starts it everywhere, and ./reader/ is passed through to it, so the page
// and the chat share one origin. Nothing here answers beside it. It is set to local only. Its log is this instance's one log, a pharos (instance-log.mjs): the chat
// and the reader are both handed it. That log only grows, so what is told to the chat stays there. ASK_FORGET=1 puts it in this run's temporary folder instead,
// which is removed when the run ends.
// It is the same chat as The Fold's own screen: the same files, from the same GitHub copy, behaving as that copy's chat/settings.mjs says. Only what is
// this page's own is set here: local only, the voice only when asked, and the log.
//   THE_FOLD=<checkout of scores-patch-points/the-fold; left out: the one beside the app's repository>  PORT=4850  FOLDBASE_HOME=<the instance's folder>  ASK_FORGET=1  ASK_MOUTH=<model>
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { logDir, makeLogDir } from './instance-log.mjs';

const APP = path.resolve(process.env.APP || process.cwd());
const PORT = Number(process.env.PORT || 4850), DOOR = Number(process.env.READER_PORT || PORT + 11);
const LOOKED = [process.env.THE_FOLD, path.resolve(APP, '..', '..', 'the-fold'), path.resolve(APP, '..', 'the-fold')].filter(Boolean).map((d) => path.resolve(d));
const FOLD = LOOKED.find((d) => fs.existsSync(path.join(d, 'bin', 'fold.mjs')) && fs.existsSync(path.join(d, 'chat', 'server.mjs')));
if (!FOLD) {
  console.error('cannot start: no copy of The Fold with its chat in ' + LOOKED.join(' or '));
  console.error('get it: git clone https://github.com/scores-patch-points/the-fold.git && node the-fold/bin/sync.mjs (or set THE_FOLD)');
  process.exit(1);
}

const RUN = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-reader-'));
const forget = process.env.ASK_FORGET === '1';
const LOG = makeLogDir(forget ? path.join(RUN, 'log') : logDir());
const env = { ...process.env, FOLD_PORT: String(DOOR), FOLD_MOUTH_ASKED: '1', ...(process.env.ASK_MOUTH ? { FOLD_MOUTH: process.env.ASK_MOUTH } : {}), CHAT_PHAROS_DIR: LOG, PHAROS: LOG, PHAROS_CHATTER: path.join(LOG, 'chatter') };
const door = spawn(process.execPath, [path.join(FOLD, 'bin', 'fold.mjs')], { stdio: ['ignore', 'ignore', 'inherit'], env });
const end = () => { door.kill(); fs.rmSync(RUN, { recursive: true, force: true }); process.exit(0); };
process.on('SIGINT', end); process.on('SIGTERM', end); door.on('exit', end);
const toDoor = (p, opts) => fetch('http://127.0.0.1:' + DOOR + p, opts);
// wait as long as the chat is alive: how long it takes to load is the machine's, not a number to pick here. If it dies, door's exit ends this run
process.on('exit', () => door.kill());
for (;;) { try { if ((await toDoor('/api/state')).ok) break; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 500)); }
await toDoor('/api/privacy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'local' }) });   // nothing the chat is told goes out

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' };
const PASS = new Set(['/api/state', '/api/chat', '/api/new']);
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1:' + PORT);
  if (url.pathname.startsWith('/reader/')) {
    const p = url.pathname.slice('/reader'.length), host = req.headers.host, from = req.headers.origin;
    // only this page may speak to the reader: another site open in the same browser is refused
    if (!PASS.has(p) || !['127.0.0.1:' + PORT, 'localhost:' + PORT].includes(host) || (from && from !== 'http://' + host)) { res.writeHead(403); return res.end(); }
    let body = ''; for await (const c of req) { body += c; if (body.length > 40000) { res.writeHead(413); return res.end(); } }
    if (req.method === 'POST' && !String(req.headers['content-type']).includes('application/json')) { res.writeHead(415); return res.end(); }
    try { const r = await toDoor(p, { method: req.method, headers: { 'content-type': 'application/json' }, body: req.method === 'POST' ? body : undefined }); res.writeHead(r.status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); return res.end(await r.text()); }
    catch { res.writeHead(502); return res.end(); }
  }
  const file = path.join(APP, path.normalize(decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)));
  if (!file.startsWith(APP + path.sep) || file.startsWith(LOG + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, '127.0.0.1', () => console.log('The page with the chat: http://127.0.0.1:' + PORT + (forget ? ' (log kept for this run only)' : ' (log: ' + LOG + ')')));
