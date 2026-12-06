// serve.mjs: the app and its blind relay on ONE origin, so a single HTTPS tunnel (ngrok, tailscale serve, …)
// reaches both. Serves the static page and speaks the same three calls as relay.mjs (list / get / create-only put),
// on the same host:port. The relay stores sealed bytes and never reads them. It ALSO proxies an OpenCode server at
// /oc/* so a phone driving the app reaches opencode through this one origin (server holds the password; no CORS issue).
//
//   node app/serve.mjs [port]          -> http://0.0.0.0:<port>   (page + relay + opencode proxy)
//   EODB_OPENCODE_URL=http://127.0.0.1:4096 EODB_OPENCODE_PASSWORD=pw node app/serve.mjs 8852
//   ngrok http <port>                  -> https://<host>.ngrok.app (all of it, over HTTPS)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildExtension } from '../extension/package.mjs';
import { smtpSend, imapFetch } from './mail.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const MAX = 8 * 1024 * 1024;
const store = new Map();
let extensionZip = null;
const OC_URL = process.env.EODB_OPENCODE_URL || 'http://127.0.0.1:4096';
const OC_USER = process.env.EODB_OPENCODE_USERNAME || 'opencode';
const OC_PASS = process.env.EODB_OPENCODE_PASSWORD || '';
// email: the server holds the app password; the browser only ever names "fetch" or "send".
const MAIL = {
  host: process.env.EODB_MAIL_HOST || 'smtp.gmail.com',
  imapHost: process.env.EODB_MAIL_IMAP_HOST || 'imap.gmail.com',
  user: process.env.EODB_MAIL_USER || '',
  pass: process.env.EODB_MAIL_PASS || '',
  from: process.env.EODB_MAIL_FROM || process.env.EODB_MAIL_USER || '',
};
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, PUT, OPTIONS',
  'access-control-allow-headers': '*',
  'access-control-max-age': '600',
};
const MIME = { '.html': 'text/html; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.map': 'application/json' };
const send = (res, code, body, type = 'text/plain') => { res.writeHead(code, { ...CORS, 'content-type': type }); res.end(body); };

/* The OpenCode and mail bridges act with THIS machine's credentials, so they answer only a request from this machine, addressed to this
   machine, and not sent by another web page. EODB_BRIDGE_OPEN=1 lifts that (for a tunnel you control); then anyone who can reach it can use them. */
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);
function bridgeAllowed(req) {
  if (process.env.EODB_BRIDGE_OPEN === '1') return true;
  const peer = String(req.socket.remoteAddress || '').replace('::ffff:', ''), host = String(req.headers.host || ''), origin = req.headers.origin;
  if (!['127.0.0.1', '::1'].includes(peer) || req.headers['x-forwarded-for']) return false;
  try { if (!LOCAL.has(new URL(`http://${host}`).hostname)) return false; return !origin || new URL(origin).host === host; } catch { return false; }
}
const refuse = (res) => { res.writeHead(403, { 'content-type': 'text/plain' }); res.end('this bridge answers only this computer'); };

/** proxy /oc/* to the OpenCode server, injecting Basic auth and streaming (SSE) responses through unchanged. */
function proxyOc(req, res, target) {
  const headers = { ...req.headers, host: new URL(OC_URL).host };
  if (OC_PASS) headers.authorization = 'Basic ' + Buffer.from(`${OC_USER}:${OC_PASS}`).toString('base64');
  delete headers['content-length'];
  const preq = http.request(target, { method: req.method, headers }, (pres) => {
    const back = Object.fromEntries(Object.entries(pres.headers).filter(([k]) => !k.startsWith('access-control-')));
    res.writeHead(pres.statusCode || 502, { ...back, connection: 'close' });
    pres.pipe(res);
  });
  preq.on('error', () => { if (!res.headersSent) send(res, 502, 'opencode unreachable'); });
  req.pipe(preq);
}

/** /mail/send + /mail/fetch: the server's own email bridge (app-password auth lives in env, never in the browser). */
function mail(req, res, u) {
  if (!MAIL.user || !MAIL.pass) return send(res, 503, 'email not configured (set EODB_MAIL_USER / EODB_MAIL_PASS)', 'application/json');
  if (u.pathname === '/mail/fetch' && req.method === 'GET') {
    const folder = (u.searchParams.get('folder') || 'INBOX');
    const limit = Number(u.searchParams.get('limit') || '20');
    return imapFetch({ host: MAIL.imapHost, user: MAIL.user, pass: MAIL.pass, folder, limit })
      .then(({ messages }) => send(res, 200, JSON.stringify({ messages }), 'application/json'))
      .catch((e) => send(res, 502, JSON.stringify({ error: String(e && e.message || e) }), 'application/json'));
  }
  if (u.pathname === '/mail/send' && req.method === 'POST') {
    const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
      let p = {}; try { p = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { /* bad json */ }
      if (!p.to || (!p.subject && !p.body)) return send(res, 400, JSON.stringify({ error: 'need to, subject/body' }), 'application/json');
      smtpSend({ host: MAIL.host, user: MAIL.user, pass: MAIL.pass, from: MAIL.from, to: p.to, subject: p.subject, body: p.body })
        .then((r) => send(res, 200, JSON.stringify({ sent: r.accepted }), 'application/json'))
        .catch((e) => send(res, 502, JSON.stringify({ error: String(e && e.message || e) }), 'application/json'));
    });
    return;
  }
  return send(res, 405, JSON.stringify({ error: 'method' }), 'application/json');
}

/** /pair/<id>: a one-time pairing drop, collected once within ten minutes (the same contract as the hosted relay). */
const pairs = new Map(), PAIR_MAX = 4096, PAIR_MS = 10 * 60 * 1000;
function pair(req, res, id) {
  for (const [k, v] of pairs) if (v.expires < Date.now()) pairs.delete(k);
  if (req.method === 'GET') { const v = pairs.get(id); pairs.delete(id); return v ? send(res, 200, v.body, 'application/octet-stream') : send(res, 404, 'gone'); }
  if (req.method !== 'PUT') return send(res, 405, '');
  const chunks = []; let n = 0, dead = false;
  req.on('data', (c) => { n += c.length; if (n > PAIR_MAX) { dead = true; send(res, 413, 'too large'); req.destroy(); } else chunks.push(c); });
  req.on('end', () => { if (dead) return; if (pairs.has(id)) return send(res, 409, 'taken'); pairs.set(id, { body: Buffer.concat(chunks), expires: Date.now() + PAIR_MS }); send(res, 201, 'created'); });
}

const server = http.createServer((req, res) => {
  let u; try { u = new URL(req.url, 'http://x'); decodeURIComponent(u.pathname); } catch { return send(res, 400, 'bad address'); }
  const bridge = u.pathname.startsWith('/oc/') || u.pathname.startsWith('/mail/');
  if (bridge && !bridgeAllowed(req)) return refuse(res);
  if (req.method === 'OPTIONS') return send(res, 204, '');
  if (u.pathname === '/health') return send(res, 200, 'ok');
  if (u.pathname.startsWith('/oc/')) return proxyOc(req, res, OC_URL.replace(/\/+$/, '') + u.pathname.slice(3) + u.search);
  if (u.pathname === '/mail/send' || u.pathname === '/mail/fetch') return mail(req, res, u);
  if (u.pathname === '/extension.zip') {   // build + serve the downloadable extension, once
    if (!extensionZip) { const r = buildExtension(path.join(dir, '..', 'extension', 'dist')); extensionZip = fs.readFileSync(r.file); }
    res.writeHead(200, { ...CORS, 'content-type': 'application/zip', 'content-length': extensionZip.length, 'content-disposition': 'attachment; filename="eodb-extension.zip"' });
    return res.end(extensionZip);
  }
  const pr = /^\/pair\/([0-9a-f]{32})$/.exec(u.pathname);   // regex-ok: id format
  if (pr) return pair(req, res, pr[1]);
  if (u.pathname === '/o') return req.method === 'GET' ? send(res, 200, JSON.stringify([...store.keys()]), 'application/json') : send(res, 405, '');
  const m = /^\/o\/(.+)$/.exec(u.pathname);
  if (m) {
    const name = decodeURIComponent(m[1]);
    if (req.method === 'GET') { const b = store.get(name); return b ? send(res, 200, b, 'application/octet-stream') : send(res, 404, 'no such object'); }
    if (req.method === 'PUT') {
      const chunks = []; let n = 0, dead = false;
      req.on('data', (c) => { n += c.length; if (n > MAX) { dead = true; send(res, 413, 'too large'); req.destroy(); } else chunks.push(c); });
      req.on('end', () => { if (dead) return; const body = Buffer.concat(chunks), have = store.get(name); if (have) return Buffer.compare(have, body) === 0 ? send(res, 200, 'same') : send(res, 409, 'exists with different bytes'); store.set(name, body); send(res, 201, 'created'); });
      return;
    }
    return send(res, 405, '');
  }
  // static
  const p = u.pathname === '/' ? '/index.html' : u.pathname;
  const f = path.normalize(path.join(dir, decodeURIComponent(p)));
  if (!f.startsWith(dir + path.sep) || f.startsWith(path.join(dir, 'mailbox') + path.sep)) return send(res, 403, 'forbidden');
  fs.readFile(f, (err, data) => { if (err) return send(res, 404, 'not found'); send(res, 200, data, MIME[path.extname(f).toLowerCase()] || 'application/octet-stream'); });
});

export { server };

if (process.argv[1] && process.argv[1].endsWith('serve.mjs')) {
  const port = Number(process.argv[2] || 8852);
  const host = process.env.EODB_HOST || '127.0.0.1';   // this computer only, unless asked: EODB_HOST=0.0.0.0 opens it to the network
  server.listen(port, host, () => console.log(`eodb (page + blind relay + opencode proxy) on http://${host}:${port} — tunnel this one port for HTTPS`));
}
