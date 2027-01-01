#!/usr/bin/env node
// find/server.mjs: the list of people who asked to be found. A person is on it only while they choose to be; a stranger can search it and leave a request, which only that person can open.
//   PUT    /find/me/<id>     { card, sig }   card: JSON text { v, do: 'list' | 'off', name, about, b, g, at }, signed by g. <id> is the hash of g, so nobody can write over somebody else
//   POST   /find/search      { q }           in the body, so that no web server's log holds who was looked for
//   POST   /find/to/<id>     { w }           a request, sealed to the key in the card
//   POST   /find/from/<id>   { ask, sig }    ask: JSON text { do: 'from', drop: [..], at }, signed by g -> the requests waiting
// What it can see: the names and words on the list (they are public), that a request was left for whom and from which address, and searches. It writes no log and keeps no address on disk.
// It could hand out a wrong key for a name. That is why somebody met here is "Not checked" until the two check each other (find.mjs, pairs.mjs).
//   node app/find/server.mjs --dir <folder> [--port 8875] [--proxied]      <folder>/blocked: ids never listed, one a line, read at the start
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, webcrypto } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { sourceOf } from '../pipe/server.mjs';
import { isWrapKey } from '../keys/con-figure/pq-wrap.mjs';

const DAY = 86_400_000, HOUR = 3_600_000;
// typed in, not measured
export const LIMITS = { name: 80, about: 160, body: 24 * 1024, people: 5000, waiting: 50, waitingFrom: 2, waitingBytes: 100 * 1024 * 1024, listMs: 30 * DAY, askMs: 7 * DAY, clockMs: 10 * 60_000, found: 20,
  rate: { search: [60, 10 * 60_000], to: [10, HOUR], list: [30, HOUR], from: [300, 10 * 60_000] } };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, PUT, POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400', 'cache-control': 'no-store' };
const isHex = (s, n) => typeof s === 'string' && s.length === n && [...s].every((c) => '0123456789abcdef'.includes(c));
const unhex = (h) => Buffer.from(h, 'hex');
export const idOf = (g) => createHash('sha256').update(unhex(g)).digest('hex').slice(0, 32);
/** how a name is compared: no case, no accents */
export const plain = (t) => String(t).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();   // regex-ok: accents, in any script
async function signed(g, text, sig) {
  if (!isHex(g, 130) || !isHex(sig, 128) || typeof text !== 'string') return false;
  try { const k = await webcrypto.subtle.importKey('raw', unhex(g), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']); return await webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k, unhex(sig), Buffer.from('foldbase-find/1|' + text)); } catch { return false; }
}
const parse = (t) => { try { const v = JSON.parse(t); return v && typeof v === 'object' ? v : null; } catch { return null; } };
const words = (v, most) => typeof v === 'string' && v.length <= most && !/\p{Cc}|\p{Bidi_C}/u.test(v);   // regex-ok: control characters and ones that turn the writing round, which make one name look like another

export async function startFind({ dir, port = 0, proxied = false, now = Date.now, limits = {} } = {}) {
  const L = { ...LIMITS, ...limits, rate: { ...LIMITS.rate, ...(limits.rate || {}) } };
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let blocked = new Set(); try { blocked = new Set(fs.readFileSync(path.join(dir, 'blocked'), 'utf8').split('\n').map((x) => x.trim()).filter(Boolean)); } catch { /* none */ }
  const people = new Map(), gone = new Map(), came = new Map(), file = (id) => path.join(dir, id + '.json'); let held = 0;
  const index = (p) => { const c = parse(p.card); p.g = c.g; p.find = plain(c.name) + '\n' + plain(c.about); return p; };
  const save = (id, p) => { const { card, sig, at, waiting } = p, t = file(id) + '.new'; fs.writeFileSync(t, JSON.stringify({ card, sig, at, waiting: waiting.map(({ k, w, at: a }) => ({ k, w, at: a })) }), { mode: 0o600 }); fs.renameSync(t, file(id)); };
  const drop = (id) => { const p = people.get(id); if (!p) return; for (const x of p.waiting) held -= x.w.length; people.delete(id); fs.rmSync(file(id), { force: true }); };
  for (const n of fs.readdirSync(dir)) { const id = n.slice(0, -5); if (!n.endsWith('.json') || !isHex(id, 32)) continue; const p = parse(fs.readFileSync(path.join(dir, n), 'utf8')); if (!p || blocked.has(id)) { fs.rmSync(path.join(dir, n), { force: true }); continue; } people.set(id, index(p)); for (const x of p.waiting) held += x.w.length; }
  const sweep = () => {
    const t = now();
    for (const [id, p] of people) { if (t - p.at > L.listMs) { drop(id); continue; } const left = p.waiting.filter((x) => t - x.at < L.askMs); if (left.length < p.waiting.length) { for (const x of p.waiting) if (!left.includes(x)) held -= x.w.length; p.waiting = left; save(id, p); } }
    for (const [id, at] of gone) if (t - at > 2 * L.clockMs) gone.delete(id);
    for (const [k, ts] of came) { const left = ts.filter((x) => t - x < L.rate[k.slice(0, k.indexOf('|'))][1]); if (left.length) came.set(k, left); else came.delete(k); }
  };
  sweep(); const sweeper = setInterval(sweep, 5 * 60_000); sweeper.unref();
  const may = (what, who) => { const k = `${what}|${who}`, [most, ms] = L.rate[what], t = now(), l = (came.get(k) || []).filter((x) => t - x < ms); if (l.length >= most) return false; l.push(t); came.set(k, l); return true; };

  async function answer(req, where, who, body) {
    const [what, id, more] = where, t = now(), late = (at) => !Number.isFinite(at) || Math.abs(at - t) > L.clockMs; if (more !== undefined) return [404];
    if (what === 'search' && id === undefined && req.method === 'POST') {
      if (!may('search', who)) return [429]; const q = plain(typeof body.q === 'string' ? body.q.slice(0, 200) : ''); if ([...q].length < 2) return [400];
      const parts = q.split(/\s+/), hits = []; for (const p of people.values()) if (parts.every((x) => p.find.includes(x)) && t - p.at <= L.listMs) hits.push(p);   // regex-ok: spaces
      hits.sort((a, b) => Number(b.find.startsWith(q)) - Number(a.find.startsWith(q)) || (a.find < b.find ? -1 : 1));
      return [200, { people: hits.slice(0, L.found).map(({ card, sig }) => ({ card, sig })), more: hits.length > L.found }];
    }
    if (!isHex(id, 32)) return [404];
    if (what === 'me' && req.method === 'PUT') {
      const c = parse(body.card); if (!may('list', who)) return [429];
      if (!c || c.v !== 1 || !isHex(c.g, 130) || idOf(c.g) !== id || !await signed(c.g, body.card, body.sig)) return [403];
      if (late(c.at)) return [409, { now: t }]; const was = people.get(id); if (c.at <= Math.max(was ? was.at : 0, gone.get(id) || 0)) return [409, { now: t }];   // an older word said again
      if (c.do === 'off') { drop(id); gone.set(id, c.at); return [200, {}]; }
      if (c.do !== 'list' || !words(c.name, L.name) || !c.name.trim() || !words(c.about, L.about) || !isWrapKey(c.b)) return [400];
      if (blocked.has(id)) return [403]; if (!was && people.size >= L.people) return [507];
      const p = index({ card: body.card, sig: body.sig, at: c.at, waiting: was ? was.waiting : [] }); save(id, p); people.set(id, p); return [200, {}];
    }
    const p = people.get(id); if (!p) return [404];
    if (what === 'to' && req.method === 'POST') {
      const w = JSON.stringify(body.w || null); if (!body.w || typeof body.w !== 'object' || !may('to', who)) return [body.w ? 429 : 400];
      if (p.waiting.length >= L.waiting || p.waiting.filter((x) => x.who === who).length >= L.waitingFrom || held + w.length > L.waitingBytes) return [429];
      p.waiting.push({ k: Buffer.from(webcrypto.getRandomValues(new Uint8Array(12))).toString('hex'), w, at: t, who }); held += w.length; save(id, p); return [200, {}];   // `who` is in memory only
    }
    if (what === 'from' && req.method === 'POST') {
      if (!may('from', who)) return [429]; const a = parse(body.ask); if (!a || a.do !== 'from' || !await signed(p.g, body.ask, body.sig)) return [403]; if (late(a.at)) return [409, { now: t }];
      const out = new Set(Array.isArray(a.drop) ? a.drop : []), left = p.waiting.filter((x) => !out.has(x.k)); if (left.length < p.waiting.length) { for (const x of p.waiting) if (out.has(x.k)) held -= x.w.length; p.waiting = left; save(id, p); }
      return [200, { asks: p.waiting.map(({ k, w, at }) => ({ k, w: JSON.parse(w), at })) }];
    }
    return [404];
  }
  const server = http.createServer((req, res) => {
    const say = (code, v) => { if (res.headersSent) return; res.writeHead(code, { ...CORS, 'content-type': 'application/json' }); res.end(JSON.stringify(v || {})); };
    const where = String(req.url).split('?')[0].split('/').slice(1); if (where.shift() !== 'find') return say(404);
    if (req.method === 'OPTIONS') return say(204); if (req.method === 'GET' && where[0] === 'health') return say(200, { ok: true });
    const who = sourceOf(proxied ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() : req.socket.remoteAddress);
    const got = []; let size = 0;
    req.on('error', () => {}); req.on('data', (c) => { size += c.length; if (size > L.body) { say(413); req.destroy(); } else got.push(c); });
    req.on('end', async () => { if (size > L.body) return; const body = parse(Buffer.concat(got).toString('utf8')); if (!body) return say(400); try { say(...await answer(req, where, who, body)); } catch { say(500); } });
  });
  server.headersTimeout = 10_000; server.requestTimeout = 20_000; server.maxConnections = 256;
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', ok); });
  return { url: `http://127.0.0.1:${server.address().port}/find`, size: () => people.size, close: () => new Promise((r) => { clearInterval(sweeper); server.closeAllConnections?.(); server.close(r); }) };
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const a = process.argv.slice(2), val = (n) => { const i = a.indexOf(n); return i < 0 ? undefined : a[i + 1]; };
  if (!val('--dir')) { console.error('--dir <folder> is needed'); process.exit(2); }
  const s = await startFind({ dir: path.resolve(val('--dir')), port: Number(val('--port') || 8875), proxied: a.includes('--proxied') }); console.log(`find: ${s.url}`);
  for (const x of ['SIGINT', 'SIGTERM']) process.on(x, () => s.close().then(() => process.exit(0)));
}
