#!/usr/bin/env node
// serve-reader.mjs: serve a page that uses this chat together with the real reader, on this computer only.
//   APP=<folder of the page> node serve-reader.mjs      then open http://127.0.0.1:4850
// The chat is The Fold's own: it is started by the-fold/bin/fold.mjs, the program that starts it everywhere, and ./reader/ is passed through to it, so the page
// and the chat share one origin. Nothing here answers beside it. It is set to local only. Its log goes in a folder made for this run and removed when the run
// ends, unless ASK_RECORD=1, when it records where The Fold records (~/.pharos): that log only grows, so what is told to the chat stays there.
//   THE_FOLD=<checkout>  ZENODOTUS=<checkout>  KHORA_PRIORS_DIR=<dir with the English codec>  PORT=4850  ASK_RECORD=1
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const APP = path.resolve(process.env.APP || process.cwd());
const near = (...p) => path.join(os.homedir(), ...p);
const BESIDE = near('Downloads', 'workspace', 'chat-today');
const FOLD = process.env.THE_FOLD || path.join(BESIDE, 'the-fold');
const Z = process.env.ZENODOTUS || path.join(BESIDE, 'zenodotus-reader');
const PRIORS = process.env.KHORA_PRIORS_DIR || near('nexus', 'priors-data', 'janus');
const PORT = Number(process.env.PORT || 4850), DOOR = Number(process.env.READER_PORT || PORT + 11);
const PINS = { Zenodotus: Z, janus: path.join(BESIDE, 'janus'), penelope: process.env.PENELOPE || [path.join(BESIDE, 'penelope-reader'), path.join(BESIDE, 'penelope')].find((p) => fs.existsSync(p)), pharos: path.join(BESIDE, 'pharos'), khora: path.join(BESIDE, 'khora') };
for (const [what, at] of [['The Fold (set THE_FOLD)', path.join(FOLD, 'bin', 'fold.mjs')], ['the reader (set ZENODOTUS)', path.join(Z, 'native', 'chat', 'server.mjs')], ['the English codec (set KHORA_PRIORS_DIR)', PRIORS], ...Object.entries(PINS)])
  if (!fs.existsSync(at)) { console.error('cannot start: missing ' + what + ': ' + at); process.exit(1); }

// the table the voice's gate reads (Panini tables/support-aux.json); without it the chat answers in its own words and its trace says why
const AUX = process.env.FOLD_SUPPORT_AUX || [near('Downloads', 'workspace', 'merge-2026-12-06', 'Panini', 'tables', 'support-aux.json'), path.join(BESIDE, 'Panini', 'tables', 'support-aux.json')].find((p) => fs.existsSync(p));
const RUN = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-reader-'));
// The Fold finds its engine beside a folder it is pointed at: this one holds links to the checkouts above
for (const [name, at] of Object.entries(PINS)) fs.symlinkSync(at, path.join(RUN, name));
fs.mkdirSync(path.join(RUN, 'base'));
const record = process.env.ASK_RECORD === '1';
const env = { ...process.env, FOLD_PORT: String(DOOR), FOLD_PINS_FROM: path.join(RUN, 'base'), KHORA_PRIORS_DIR: PRIORS, ...(process.env.FOLD_MOUTH ? {} : { FOLD_MOUTH: process.env.ASK_MOUTH || 'gemma2:2b' }), FOLD_MOUTH_ASKED: '1', ...(AUX ? { FOLD_SUPPORT_AUX: AUX } : {}), ...(record ? {} : { CHAT_PHAROS_DIR: path.join(RUN, 'log'), PHAROS: path.join(RUN, 'gate') }) };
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
  if (!file.startsWith(APP + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, '127.0.0.1', () => console.log('The page with the chat: http://127.0.0.1:' + PORT + (record ? ' (recording to the real log)' : ' (log kept for this run only)')));
