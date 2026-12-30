#!/usr/bin/env node
// site-server.mjs: a website on a computer of the person's own. One program that holds public pages and nothing else: no key, no password, no private data, no other file (SEG·Ground: apart from everything that is private).
//   node app/site-server.mjs --site <the website's public key> [--datadir ./site-data] [--port 8795] [--front cloudflare|proxy]
//   GET  /  /page.html ...    anyone         PUT /signed-site    a new version of the website. There is no password: it is taken only when it is signed by the website's own key and newer than what is here (site-bundle.mjs)
// It answers on this computer only. What strangers reach is in front of it: a Cloudflare tunnel (hides this computer's address and takes a flood before it gets here) or a web server such as Caddy (deploy/site/README.md).
// A flood that fills the line can only be stopped in front. What is here is for the smaller kind, and none of it ever judges a person: it slows a connection, for minutes, and lets go by itself.
//   DEF·Ground    only GET and HEAD of a page that exists, and the one PUT; short headers, short waits
//   CON·Figure    so many asks from one connection in ten seconds
//   NUL·Pattern   so many answers and bytes at once; past that it turns visits away (503) and stays up
//   SIG·Ground    how busy it is, against what is usual HERE (a slow average of its own past), not against a number typed in alone
//   REC·Ground    while it is far busier than usual each connection gets a quarter; back to all of it as soon as that has passed
//   EVA·Ground    a crowd is not an attack: tightening needs both far more asks than usual AND a few connections making most of them
// TYPED GAPS: every number in LIMITS is hand-set. test/site-server-drill.test.mjs attacks it with each of these (REC·Pattern).
// It writes no log and keeps no address: connections are counted in memory under a salt made at each start, for ten seconds.
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { reader, LIST } from './site-bundle.mjs';
import { helped, failed } from './cli-start.mjs';

export const LIMITS = { each: 100, windowMs: 10_000, open: 512, flight: 64 * 1024 * 1024, bundle: 64 * 1024 * 1024, files: 2000, puts: 6, over: 5, few: 0.5, most: 5, least: 200, tight: 4 };
const FILE = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,120}$/;   // regex-ok: a flat file name, as site-bundle.mjs makes them
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', json: 'application/json', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', txt: 'text/plain; charset=utf-8', xml: 'application/xml' };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, PUT, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' };
/** a home has a whole IPv6 /64 to choose from: it is one connection here */
const lineOf = (a) => { const s = String(a || '').toLowerCase().replace(/^::ffff:(?=\d+\.)/, ''); if (!net.isIPv6(s)) return s; const [l, r = ''] = s.split('::'), x = l ? l.split(':') : [], y = r ? r.split(':') : []; return (s.includes('::') ? [...x, ...Array(Math.max(0, 8 - x.length - y.length)).fill('0'), ...y] : x).slice(0, 4).map((p) => (parseInt(p, 16) || 0).toString(16)).join(':'); };   // regex-ok: an address

export async function serveSite({ site, datadir = './site-data', port = 0, host = '127.0.0.1', front = '', limits = {}, now = Date.now } = {}) {
  if (!/^[A-Za-z0-9_-]{80,100}$/.test(site || '')) throw new Error('--site is the website\u2019s public key. Foldbase shows it when you connect a server.');   // regex-ok: key format
  if (!['', 'cloudflare', 'proxy'].includes(front)) throw new Error('--front is cloudflare or proxy');
  const L = { ...LIMITS, ...limits }, R = reader(crypto.webcrypto.subtle, site), dir = path.resolve(datadir), file = path.join(dir, 'site.json'); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let pages = new Map(), seq = 0;   // in memory: a visit reads no disk
  /** the whole bundle, checked: signed by this site's key, every file exactly as signed, and nothing besides */
  async function checked(text) {
    let files; try { files = JSON.parse(text).files; } catch { return null; } if (!Array.isArray(files) || !files.length || files.length > L.files || !files.every((f) => f && typeof f.path === 'string' && FILE.test(f.path) && typeof f.text === 'string')) return null;
    const list = files.find((f) => f.path === LIST), body = list && await R.read(list.text); if (!body || files.length !== Object.keys(body.files).length + 1) return null;
    const out = new Map(); for (const f of files) { const b = Buffer.from(f.text, 'utf8'); if (out.has(f.path) || (f !== list && (!Object.hasOwn(body.files, f.path) || body.files[f.path] !== await R.sha256(b)))) return null; out.set(f.path, { b, z: zlib.gzipSync(b), tag: `"${crypto.createHash('sha256').update(b).digest('hex').slice(0, 24)}"`, type: TYPES[f.path.split('.').pop()] || 'application/octet-stream' }); }
    return { seq: body.seq, pages: out };
  }
  if (fs.existsSync(file)) { const had = await checked(fs.readFileSync(file, 'utf8')); if (had) ({ pages, seq } = had); }

  const salt = crypto.randomBytes(16); let since = now(), seen = new Map(), all = 0, usual = 0, tight = false, flight = 0, open = 0, putting = false; const count = { served: 0, slowed: 0, turned: 0, refused: 0 };
  const from = (q) => { const a = q.socket.remoteAddress || '', here = /^(?:::1|127\.|::ffff:127\.)/.test(a), h = front === 'cloudflare' ? q.headers['cf-connecting-ip'] : front === 'proxy' ? String(q.headers['x-forwarded-for'] || '').split(',').pop().trim() : ''; return crypto.createHash('sha256').update(salt).update(lineOf(here && net.isIP(h || '') ? h : a)).digest('base64').slice(0, 16); };   // regex-ok: a loopback address. What a visitor writes in a header counts only when what is in front sets it
  /** the window that has just passed teaches what is usual, unless it was an attack: an attack must not become usual */
  function turn() { const t = now(); if (t - since < L.windowMs) return; if (!tight) usual = usual ? usual * 0.9 + all * 0.1 : all; if (t - since >= 2 * L.windowMs) usual *= 0.9; since = t; seen = new Map(); all = 0; tight = false; }
  function asks(who, weight = 1) {
    turn(); const step = Math.floor(all / 50); all += weight; const n = (seen.get(who) || 0) + weight; if (seen.size < 50_000 || seen.has(who)) seen.set(who, n);
    if (!tight && all >= L.least && all > L.over * Math.max(usual, L.least / L.over) && Math.floor(all / 50) !== step) { const top = [...seen.values()].sort((a, b) => b - a).slice(0, L.most).reduce((x, y) => x + y, 0); tight = seen.size > L.most ? top / all >= L.few : true; }
    return n <= (tight ? L.each / L.tight : L.each);
  }
  const say = (a, code, words, h = {}) => { const b = Buffer.from(words); a.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': b.length, 'Cache-Control': 'no-store', ...CORS, ...h }); a.end(b); };
  function take(q, a) {
    if (putting) return say(a, 503, 'busy', { 'Retry-After': '10' }); if (Number(q.headers['content-length'] || 0) > L.bundle) return say(a, 413, 'too large');
    putting = true; const parts = []; let n = 0, over = false; const done = () => { putting = false; }; a.once('close', done);
    q.on('data', (c) => { if (over) return; if ((n += c.length) > L.bundle) { over = true; parts.length = 0; say(a, 413, 'too large'); q.destroy(); } else parts.push(c); });
    q.on('end', async () => { if (over) return; try {
      const text = Buffer.concat(parts).toString('utf8'), next = await checked(text); if (!next) { count.refused++; return say(a, 403, 'not signed by this website'); } if (next.seq <= seq) return say(a, 409, 'there is a newer version here');
      fs.writeFileSync(`${file}.new`, text, { mode: 0o600 }); fs.renameSync(`${file}.new`, file); ({ pages, seq } = next); say(a, 201, 'published');
    } catch { say(a, 500, 'could not do that'); } });
  }
  const server = http.createServer({ maxHeaderSize: 8192, headersTimeout: 10_000, requestTimeout: 60_000, keepAliveTimeout: 5_000, connectionsCheckingInterval: 2_000 }, (q, a) => {
    try {
      const u = (q.url || '').split('?')[0], put = q.method === 'PUT' && u === '/signed-site';
      if (!asks(from(q), put ? Math.ceil(L.each / L.tight / L.puts) : 1)) { count.slowed++; return say(a, 429, 'Too many visits from here. Try again in a moment.', { 'Retry-After': String(Math.ceil(L.windowMs / 1000)) }); }
      if (q.method === 'OPTIONS') { a.writeHead(204, CORS); return a.end(); } if (put) return take(q, a); if (q.method !== 'GET' && q.method !== 'HEAD') return say(a, 405, 'no');
      let name; try { name = decodeURIComponent(u.slice(1)) || 'index.html'; } catch { return say(a, 400, 'no'); } const p = pages.get(name); if (!p) return say(a, 404, pages.size ? 'There is no such page.' : 'Nothing is published here yet.');
      const gzip = /\bgzip\b/.test(String(q.headers['accept-encoding'] || '')), b = gzip ? p.z : p.b, live = name === LIST || name === 'sw.js', h = { 'Content-Type': p.type, ETag: p.tag, 'Cache-Control': live ? 'no-cache' : 'public, max-age=60', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', Vary: 'Accept-Encoding', ...CORS };
      if (q.headers['if-none-match'] === p.tag) { a.writeHead(304, h); return a.end(); } if (q.method === 'HEAD') { a.writeHead(200, { ...h, 'Content-Length': b.length }); return a.end(); }
      if (flight + b.length > L.flight || open >= L.open) { count.turned++; return say(a, 503, 'Busy. Try again in a moment.', { 'Retry-After': '5' }); }
      flight += b.length; open++; count.served++; a.once('close', () => { flight -= b.length; open--; }); a.setTimeout(60_000, () => a.destroy()); a.writeHead(200, { ...h, 'Content-Length': b.length, ...(gzip ? { 'Content-Encoding': 'gzip' } : {}) }); a.end(b);
    } catch { try { say(a, 500, 'could not do that'); } catch { a.destroy(); } }
  });
  server.maxConnections = L.open * 2; server.on('clientError', (_e, s) => s.destroy());
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, host, ok); });
  return { port: server.address().port, status: () => { turn(); return { seq, pages: pages.size, tight, usual, open, ...count }; }, close: () => new Promise((r) => { server.close(() => r()); server.closeAllConnections(); }) };
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(path.resolve(process.argv[1]))) {
  const argv = process.argv.slice(2), f = {}; helped('usage: node site-server.mjs --site KEY [--datadir DIR] [--port 8795] [--front cloudflare|proxy]', argv);
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) f[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
  const s = await serveSite({ site: f.site, datadir: f.datadir, port: f.port === undefined ? 8795 : Number(f.port), front: f.front }).catch(failed('website')); process.stdout.write(`${JSON.stringify({ listening: `127.0.0.1:${s.port}` })}\n`);
  const stop = async () => { await s.close(); process.exit(0); }; process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
