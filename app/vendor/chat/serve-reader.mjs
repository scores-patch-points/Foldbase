#!/usr/bin/env node
// serve-reader.mjs: serve a page that uses this chat together with the real reader, on this computer only.
//   APP=<folder of the page> node serve-reader.mjs      then open http://127.0.0.1:4850
// It starts the core chat (Zenodotus native/chat/server.mjs) in local-only mode and passes ./reader/ through to it, so the page and the reader share one
// origin. The reader keeps a log of what it is told: that log is put in a folder made for this run and removed when the run ends.
//   ZENODOTUS=<checkout>  KHORA_PRIORS_DIR=<dir with the English codec>  PHAROS_HOME=<pharos checkout>  PORT=4850
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const APP = path.resolve(process.env.APP || process.cwd());
const near = (...p) => path.join(os.homedir(), ...p);
const Z = process.env.ZENODOTUS || near('Downloads', 'workspace', 'chat-today', 'zenodotus-reader');
const PRIORS = process.env.KHORA_PRIORS_DIR || near('nexus', 'priors-data', 'janus');
const PHAROS = process.env.PHAROS_HOME || path.join(Z, '..', 'pharos');
const PORT = Number(process.env.PORT || 4850), DOOR = Number(process.env.READER_PORT || PORT + 11);
for (const [what, at] of [['the reader (set ZENODOTUS to a Zenodotus checkout)', path.join(Z, 'native', 'chat', 'server.mjs')], ['the English codec (set KHORA_PRIORS_DIR)', PRIORS], ['pharos (set PHAROS_HOME)', PHAROS]])
  if (!fs.existsSync(at)) { console.error('cannot start: missing ' + what + ': ' + at); process.exit(1); }

const LOG = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-reader-'));
const door = spawn(process.execPath, [path.join(Z, 'native', 'chat', 'server.mjs')], { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, PORT: String(DOOR), CHAT_PHAROS_DIR: LOG, PHAROS: path.join(LOG, 'gate'), KHORA_PRIORS_DIR: PRIORS, PHAROS_HOME: PHAROS, HL_DOOR: 'http://127.0.0.1:1', FOLD_PHRASES: '1' } });
const end = () => { door.kill(); fs.rmSync(LOG, { recursive: true, force: true }); process.exit(0); };
process.on('SIGINT', end); process.on('SIGTERM', end); door.on('exit', end);
const toDoor = (p, opts) => fetch('http://127.0.0.1:' + DOOR + p, opts);
// wait as long as the reader is alive: how long it takes to load is the machine's, not a number to pick here. If it dies, door's exit ends this run
process.on('exit', () => door.kill());
for (;;) { try { await toDoor('/api/state'); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
await toDoor('/api/privacy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'local' }) });   // nothing the reader is told goes out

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
}).listen(PORT, '127.0.0.1', () => console.log('The page with the reader: http://127.0.0.1:' + PORT));
