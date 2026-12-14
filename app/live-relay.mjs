// live-relay.mjs: a BLIND relay for live streams. It holds sealed chunks for a minute or so, in memory only, and hands them to whoever asks. It never has a password, a key or a plain byte: what it can see of a stream is that it
// exists, how big and how often its chunks are (sizes are padded in buckets, live-crypto.mjs), when they come, and the addresses that connect. It cannot change a chunk without the viewer's page noticing (live-crypto.mjs).
//   PUT  /live/<id>/manifest        the sender's first call: { v: 2, pk, salt, iter, epoch, sig }. The id is the hash of the sender's public key (pk), and sig is the sender's signature over the rest, so nobody can open a stream
//                                   under an id unless they are the sender, and nobody can change it afterwards. There is no token: the signature is the proof.
//   PUT  /live/<id>/<n>             chunk n: sealed bytes then the sender's 64-byte signature. The relay checks the signature (it needs no password) and refuses anything else, so it never stores or hands on a forged chunk.
//   PUT  /live/<id>/end             { last, sig }: the sender's signed word that the stream is over
//   GET  /live/<id>/manifest        the signed description, and { latest, oldest, end? } as hints (end carries its own signature)          GET /live/<id>/<n>   chunk n, or 404 (gone, or not yet)
//   GET  /live/<id>                 the viewer page: it asks for the password in the browser and decrypts there          GET /live/viewer.js, /live/crypto.js   the page's own two files
// Nothing is written to disk. A stream with no sender for LIVE_RELAY.idleMs is dropped. Chunks and streams are capped, and a chunk is refused when it would go over the memory cap. No list of streams exists to ask for.
// Who serves the VIEWER PAGE matters more than who carries the chunks: whoever serves the page can serve a changed one that reads the password. So the page takes the relay's address from `#r=<address>` in its own
// link, and the chunks are readable from any origin (CORS on GET): put the page where you trust it, and the relay anywhere. The relay serves a copy of the page only for convenience.
import fs from 'node:fs'; import { randomBytes } from 'node:crypto'; import { verifyManifest, verifyChunk, verifyEnd, SIG } from './keys/ins-figure/live-crypto.mjs';

export const LIVE_RELAY = Object.freeze({ keep: 12, maxChunk: 8 * 1024 * 1024, maxBytes: 256 * 1024 * 1024, maxStreams: 8, idleMs: 90000 });      // typed gaps: how many media chunks stay, the largest chunk, the most memory, the most streams, how long a silent stream lives
const PATH = /^\/live\/([A-Za-z0-9_-]{22})(?:\/(manifest|end|\d{1,9}))?$/;   // regex-ok: ids, tokens and paths, not language
const file = (n) => fs.readFileSync(new URL(n, import.meta.url));
const NO = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
const READ = { ...NO, 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' };      // sealed bytes only: anybody may read them from anywhere, and they open for nobody without the password
const json = (res, code, body, more = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...NO, ...more }); res.end(JSON.stringify(body)); };
const readBody = (req, max) => new Promise((resolve) => { const b = []; let n = 0, big = false; req.on('data', (d) => { n += d.length; if (n > max) big = true; else b.push(d); }); req.on('end', () => resolve(big ? null : Buffer.concat(b))); req.on('error', () => resolve(null)); });

export function makeLiveRelay({ now = () => Date.now(), limits = LIVE_RELAY } = {}) {
  const streams = new Map(); let total = 0;
  const drop = (id) => { const s = streams.get(id); if (!s) return; for (const c of s.chunks.values()) total -= c.length; streams.delete(id); };
  const sweep = () => { for (const [id, s] of streams) if (now() - s.last > limits.idleMs) drop(id); };
  const timer = setInterval(sweep, 15000); timer.unref?.();
  const page = () => { const nonce = randomBytes(9).toString('base64url'); return [{ 'content-type': 'text/html; charset=utf-8', ...NO, 'x-frame-options': 'DENY', 'content-security-policy': `default-src 'none'; script-src 'self'; style-src 'nonce-${nonce}'; connect-src *; media-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` }, nonce]; };
  const VIEW = (nonce) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Live</title><style nonce="${nonce}">html,body{margin:0;height:100%;background:#000;color:#ddd;font:16px/1.4 system-ui,sans-serif}body{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}video{width:100%;max-height:92vh;background:#000}form{padding:24px}input,button{font:inherit;padding:10px 14px;border-radius:8px;border:1px solid #555;background:#111;color:#eee}button{margin-left:8px}#s{padding:8px;color:#aaa}[hidden]{display:none}</style></head><body><form id="f"><p>This stream is sealed. Enter its password.</p><input id="p" type="password" autocomplete="current-password" autofocus required><button>Watch</button></form><video id="v" controls playsinline hidden></video><div id="s" role="status"></div><script type="module" src="/live/viewer.js"></script></body></html>`;

  async function handle(req, res, u) {
    if (u.pathname === '/live/viewer.js' || u.pathname === '/live/crypto.js') { if (req.method !== 'GET') { res.writeHead(405); res.end(); return true; } res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', ...NO }); res.end(file(u.pathname === '/live/viewer.js' ? './live-viewer.js' : './keys/ins-figure/live-crypto.mjs')); return true; }
    const m = PATH.exec(u.pathname); if (!m) return false; const [, id, what] = m; sweep();
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET', 'access-control-max-age': '600' }); res.end(); return true; }
    if (!what) { if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return true; } const [head, nonce] = page(); res.writeHead(200, head); res.end(req.method === 'HEAD' ? undefined : VIEW(nonce)); return true; }
    if (req.method === 'GET' || req.method === 'HEAD') {
      const s = streams.get(id); if (!s) { res.writeHead(404, READ); res.end(); return true; }
      if (what === 'manifest') { json(res, 200, { ...s.signed, latest: s.latest, oldest: s.oldest, ...(s.end ? { end: s.end } : {}) }, READ); return true; }
      const c = /^\d+$/.test(what) ? s.chunks.get(Number(what)) : null;   // regex-ok: digits
      if (!c) { res.writeHead(404, READ); res.end(); return true; } res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': c.length, ...READ }); res.end(req.method === 'HEAD' ? undefined : c); return true;
    }
    if (req.method !== 'PUT') { res.writeHead(405, { allow: 'GET, HEAD, PUT, OPTIONS' }); res.end(); return true; }
    let s = streams.get(id);
    if (what === 'manifest') {
      const body = await readBody(req, 4096); if (!body) { json(res, 413, { error: 'too big' }); return true; }
      let mf; try { mf = JSON.parse(body.toString('utf8')); } catch { json(res, 400, { error: 'not JSON' }); return true; }
      if (!mf || mf.v !== 2 || typeof mf.pk !== 'string' || typeof mf.sig !== 'string' || typeof mf.salt !== 'string' || typeof mf.epoch !== 'string' || !Number.isInteger(mf.iter) || mf.iter < 1 || mf.pk.length > 128 || mf.sig.length > 128 || mf.salt.length > 64 || mf.epoch.length > 16) { json(res, 400, { error: 'the manifest needs v 2, pk, salt, iter, epoch and sig' }); return true; }
      const signed = { v: 2, pk: mf.pk, salt: mf.salt, iter: mf.iter, epoch: mf.epoch, sig: mf.sig };
      if (s) { json(res, s.signed.sig === signed.sig && s.signed.pk === signed.pk ? 200 : 409, s.signed.sig === signed.sig ? { ok: true } : { error: 'this stream already has a description' }); return true; }      // the description of a stream is set once
      let pk; try { pk = await verifyManifest(id, signed); } catch { json(res, 403, { error: 'the description is not signed by the key this id names' }); return true; }
      if (streams.size >= limits.maxStreams) { json(res, 429, { error: 'this relay carries as many streams as it will' }); return true; }
      streams.set(id, { pk, signed, chunks: new Map(), latest: -1, oldest: 0, end: null, last: now() }); json(res, 200, { ok: true }); return true;
    }
    if (!s) { json(res, 404, { error: 'no such stream' }); return true; }
    if (what === 'end') {
      const body = await readBody(req, 1024); let end; try { end = body && JSON.parse(body.toString('utf8')); } catch { end = null; }
      if (!end || !(await verifyEnd(s.pk, id, end))) { json(res, 403, { error: 'not the sender\'s word that the stream is over' }); return true; } s.end = { last: end.last, sig: end.sig }; s.last = now(); json(res, 200, { ok: true }); return true;
    }
    const body = await readBody(req, limits.maxChunk + SIG); if (!body) { json(res, 413, { error: 'chunk too big' }); return true; }
    const n = Number(what); if (s.chunks.has(n)) { json(res, 200, { ok: true, repeated: true }); return true; }      // a chunk is written once
    try { await verifyChunk(s.pk, { id, index: n }, new Uint8Array(body.buffer, body.byteOffset, body.length)); } catch { json(res, 403, { error: 'not signed by the sender of this stream' }); return true; }
    if (total + body.length > limits.maxBytes) { json(res, 507, { error: 'this relay is full' }); return true; }
    s.chunks.set(n, body); total += body.length; s.latest = Math.max(s.latest, n); s.last = now();
    const media = [...s.chunks.keys()].filter((k) => k >= 2).sort((a, b) => a - b); while (media.length > limits.keep) { const k = media.shift(); total -= s.chunks.get(k).length; s.chunks.delete(k); s.oldest = media[0] ?? s.oldest; }      // 0 (the sealed description) and 1 (the start of the file) always stay: a viewer joining late needs them
    json(res, 200, { ok: true }); return true;
  }
  return { handle, streams, sweep, stats: () => ({ streams: streams.size, bytes: total }), close: () => clearInterval(timer) };
}
