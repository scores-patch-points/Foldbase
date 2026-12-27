#!/usr/bin/env node
// carrier.mjs: a machine that stays on and carries sealed cells for people it does not know. Only the common carry (../carry-store.mjs): POST /carry, GET /carry?after=&n=. It holds no key, has no names,
// boxes, accounts or delete call, writes no line about any request, and keeps no address (only, in memory for an hour, a count per salted address).
//
// HARD LIMITS (every number a typed gap, hand-set, not measured on real use):
//   disk       one file of fixed size (`--disk-mb`), written full at start: it never grows, and a full disk is met then, not later. The oldest cell is overwritten first.
//   lifetime   a cell's own hour, at most three hours; an expired one is overwritten with zeros.
//   intake     `cellsPerSecond`, never faster than one turn of the ring in two hours, so a flood cannot push an honest cell out sooner than that; a post costs work (relay-work.mjs).
//   bandwidth  `--daily-mb` of cells in and out a UTC day, then 429.
//   owner room `--keep-free-mb`: with less than this free on the disk nothing more is written.
// THE METER: GET /carry/status, totals only, answered only to a caller on this machine that no proxy passed on. THE SWITCH: `foldbase-carrier off` (the systemd unit).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { RECORD, CELL, hourAt, readPost, reply, askedAfter, askedCount, POST_MOST, makeShare, SOURCE_HOUR } from '../carry-store.mjs';
import * as Work from '../relay-work.mjs';
import { sha256 } from '../vendor/pharos/core.mjs';

const MB = 1024 * 1024, MOST_DISK_MB = 30_000;
const num = (v, d, lo, hi) => { const n = Number(v); return v === undefined || v === '' || !Number.isFinite(n) || n < lo ? d : Math.min(n, hi); };
export function settings(g = {}) {
  const diskMb = num(g.diskMb, 2048, 1, MOST_DISK_MB), slots = Math.floor(diskMb * MB / RECORD), most = slots / 7200;
  return { diskMb, slots, dailyMb: num(g.dailyMb, 20_000, 1, 1e7), keepFreeMb: num(g.keepFreeMb, 5000, 1, 1e7), unitBits: num(g.unitBits, 10, 0, 20),
    sourceHour: num(g.sourceHour, SOURCE_HOUR, 1, 1e7), cellsPerSecond: num(g.cellsPerSecond, most, 0.01, g.burst ? 1e6 : most), burst: num(g.burst, Math.max(64, Math.floor(slots / 100)), 8, slots) };
}

export function ringStore({ dir, slots, now = Date.now, write = fs.writeSync }) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'ring'), fd = fs.openSync(file, 'w+', 0o600), zero = Buffer.alloc(256 * RECORD);
  try { for (let at = 0; at < slots * RECORD;) at += fs.writeSync(fd, zero, 0, Math.min(zero.length, slots * RECORD - at), at); }   // what was there is gone; the room is taken now
  catch (e) { fs.closeSync(fd); fs.rmSync(file, { force: true }); throw e; }
  const live = new Array(slots).fill(null), at = new Map(), blank = Buffer.alloc(RECORD);   // slot -> { seq, exp, hash };  hash -> slot
  let seq = 0;
  const forget = (i) => { const s = live[i]; if (s) { at.delete(s.hash); live[i] = null; } };
  return {
    now, size: () => at.size,
    sweep() { const h = hourAt(now()); for (let i = 0; i < slots; i++) if (live[i] && live[i].exp <= h) { forget(i); try { write(fd, blank, 0, RECORD, i * RECORD); } catch (e) { /* it is no longer given out either way */ } } },
    post(recs) {
      for (const r of recs) {
        if (at.has(r.hash)) continue;
        const i = seq % slots; forget(i);
        write(fd, r.record, 0, RECORD, i * RECORD);   // throws on a full or failing disk: the slot stays empty and the sender is told
        live[i] = { seq: ++seq, exp: r.exp, hash: r.hash }; at.set(r.hash, i);
      }
    },
    take(after, n) {
      const from = after > seq ? 0 : after, h = hourAt(now()), rows = [];
      for (let q = Math.max(from, seq - slots) + 1; q <= seq && rows.length < n; q++) {
        const i = (q - 1) % slots, s = live[i]; if (!s || s.seq !== q || s.exp <= h) continue;
        const record = Buffer.alloc(RECORD); fs.readSync(fd, record, 0, RECORD, i * RECORD); rows.push({ seq: q, record });
      }
      return reply(rows, { after: from, head: seq, n, now: now() });
    },
    close() { fs.closeSync(fd); },
  };
}

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': '*', 'access-control-max-age': '600', 'cache-control': 'no-store' };
export async function startCarrier(given = {}, hooks = {}) {
  const S = settings(given), dir = path.resolve(given.dir || './carrier-data'), now = hooks.now || Date.now;
  fs.mkdirSync(dir, { recursive: true });
  const freeBytes = hooks.freeBytes || (() => { const s = fs.statfsSync(dir); return s.bavail * s.bsize; });
  const have = fs.existsSync(path.join(dir, 'ring')) ? fs.statSync(path.join(dir, 'ring')).size : 0;
  if (freeBytes() + have - S.slots * RECORD < S.keepFreeMb * MB) throw new Error(`not enough free disk: ${S.diskMb} MB for cells would leave less than ${S.keepFreeMb} MB free`);
  const store = ringStore({ dir, slots: S.slots, now, ...(hooks.write ? { write: hooks.write } : {}) });
  const share = makeShare({ most: S.sourceHour, now });
  let day = -1, today, tokens = S.burst, filled = now();
  const meter = () => { const d = Math.floor(now() / 86_400_000); if (d !== day) { day = d; today = { in: 0, out: 0, posts: 0, takes: 0, refused: 0, errors: 0 }; } return today; };
  const sweeper = setInterval(() => store.sweep(), 5 * 60_000); sweeper.unref?.();
  const server = http.createServer((req, res) => {
    const say = (code, body = '', type = 'text/plain') => { res.writeHead(code, { ...CORS, 'content-type': type }); res.end(body); };
    const m = meter(), u = new URL(req.url, 'http://x');
    if (u.pathname === '/carry/status') {
      if (req.method !== 'GET' || req.headers['x-forwarded-for'] || !/^(::1|::ffff:127\.|127\.)/.test(req.socket.remoteAddress || '')) return say(404);
      return say(200, JSON.stringify({ cells: store.size(), slots: S.slots, diskMb: S.diskMb, dailyMb: S.dailyMb, cellsPerSecond: S.cellsPerSecond, today: m }), 'application/json');
    }
    if (u.pathname !== '/carry') return say(404);
    if (req.method === 'OPTIONS') return say(204);
    const refuse = (code, why) => { m.refused++; req.resume(); say(code, why); };
    const room = (bytes) => m.in + m.out + bytes <= S.dailyMb * MB;
    if (req.method === 'GET') {
      const n = askedCount(u); if (!room(8 + n * RECORD)) return refuse(429, 'enough for today');
      try { const body = store.take(askedAfter(u), n); m.out += body.length; m.takes++; return say(200, Buffer.from(body), 'application/octet-stream'); } catch (e) { m.errors++; return say(500, 'could not do that'); }
    }
    if (req.method !== 'POST') return refuse(405, 'method not allowed');
    const chunks = []; let size = 0, dead = false;
    req.on('data', (c) => { size += c.length; if (size > POST_MOST * RECORD) { if (!dead) { dead = true; refuse(413, 'too large'); } if (size > 256 * RECORD) req.destroy(); } else chunks.push(c); });   // up to about a megabyte past the limit is read and dropped, so a sender still writing can read the no
    req.on('end', () => {
      if (dead) return;
      const body = Buffer.concat(chunks), t = now();
      if (!room(body.length)) return refuse(429, 'enough for today');
      const recs = readPost(body, t); if (!recs) return refuse(400, 'not whole cells with a time this place keeps');
      if (S.unitBits && !Work.paysFor(u.searchParams.get('w'), { box: 'carry', name: Buffer.from(sha256(body)).toString('hex'), size: body.length, bits: S.unitBits, now: t })) return say(428, Work.ask(S.unitBits, t));
      tokens = Math.min(S.burst, tokens + Math.max(0, t - filled) / 1000 * S.cellsPerSecond); filled = t;
      if (tokens < recs.length) return refuse(429, 'too many at once');
      if (freeBytes() < S.keepFreeMb * MB) return refuse(507, 'no room to take more just now');
      // the address Caddy saw, for the count alone (carry-store.mjs makeShare): listening is on loopback, so only the proxy sets it
      if (!share(String(req.headers['x-forwarded-for'] || '').split(',').pop().trim(), recs.length)) return refuse(429, 'this address has posted its share for now');
      tokens -= recs.length;
      try { store.post(recs); } catch (e) { m.errors++; return refuse(507, 'no room to take more just now'); }
      m.in += body.length; m.posts++; say(200, 'ok');
    });
    req.on('error', () => {});
  });
  server.headersTimeout = 10_000; server.requestTimeout = 20_000; server.maxConnections = 256;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(num(given.port, 0, 0, 65535), '127.0.0.1', resolve); });
  return { url: `http://127.0.0.1:${server.address().port}`, dir, settings: S, store, close: () => new Promise((r) => { clearInterval(sweeper); server.closeAllConnections?.(); server.close(() => { try { store.close(); } catch (e) { /* already */ } r(); }); }) };
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), f = {};
  for (let i = 0; i < a.length; i += 2) f[a[i].replace(/^--/, '').replace(/-(\w)/g, (x, c) => c.toUpperCase())] = a[i + 1];
  const c = await startCarrier(f);
  console.log(`carrier listening on ${c.url}: ${c.settings.diskMb} MB of cells, ${c.settings.dailyMb} MB a day`);
}
