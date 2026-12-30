#!/usr/bin/env node
// inbox/server.mjs: a blind drop box. Anyone may leave something at an address; only the inbox's owner can open it; it is shredded once the owner says
// it has been saved. The server holds no key that opens anything. What it records is public at /log, and it writes no other log.
//   node app/inbox/server.mjs --datadir /mnt/inbox [--port 8793] [--days 30]        INBOX_OPERATOR_TOKEN=... (needed to open a new inbox)
// Something sent already sealed (Content-Type application/x-foldbase-sealed) is stored as it is. Anything else (an ordinary webhook) arrives readable,
// and is sealed to the inbox's public key before it is stored: the readable form is never written.
//
//   POST /in/:address            anyone: leave something               GET /f/:address   anyone: the address's page, if it has one
//   GET  /  /about  /log         anyone: what is recorded, and what the operator could see
//   POST /v1/inboxes             operator: { id, secretHash, ownerHash, pub }
//   PUT /v1/inboxes/:i/addresses/:a    owner's key: switch an address on        PUT .../:a/page   owner's key: its page
//   DELETE /v1/inboxes/:i/addresses/:a     secret: switch an address off
//   PUT /v1/inboxes/:i/locks/:a    owner's key: who may have a locked page's key (locked-page.mjs)    DELETE  secret: nobody       POST /k/:a   anyone: a reader's proof, for their key, still sealed
//   GET  /v1/inboxes/:i/items    secret    GET / DELETE /v1/inboxes/:i/items/:name   secret: take one / shred it
// Two keys, because the inbox's secret is kept in its owner's space, where every member reads it. The secret collects and closes. What the public is served takes the owner's key, which only the owner's
// devices hold (inbox/client.mjs), and which does everything the secret does. An inbox registered without an owner's key opens no address and takes no page.
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { sealWith, PAD_SIZES, SEALED_OVERHEAD } from '../forms.mjs';
import { helped, failed } from '../cli-start.mjs';

const HOUR = 3600_000;
const OWNER_ONLY = 'only the owner’s devices can open an address or change its page';
const NO_OWNER_KEY = 'this inbox was opened without an owner’s key, so it opens no address and takes no page: connect the server again from Foldbase';
const ID = /^[a-f0-9]{32}$/, ITEM = /^[a-f0-9]{32}\.[a-f0-9]{24}$/, HEX64 = /^[a-f0-9]{64}$/;
// typed in, not measured: what keeps an open address from being filled
export const LIMITS = { item: 5 * 1024 * 1024, page: 16 * 1024 * 1024, waiting: 5000, waitingBytes: 500 * 1024 * 1024, posts: 30, windowMs: 10 * 60_000, arriving: 128 * 1024 * 1024, arrivingEach: 32 * 1024 * 1024 };   // arriving: the most held in memory for what is on its way in, from everyone and from one visitor
// the only request headers kept (sealed with the body): what a receiver needs to check a webhook is real. Never an address or a browser name.
const KEPT = ['x-hub-signature-256', 'stripe-signature', 'x-github-event', 'x-signature'];
const SIZES = [...PAD_SIZES.map((n, i) => [n + SEALED_OVERHEAD + 512, ['up to 4 KB', 'up to 16 KB', 'up to 64 KB', 'up to 256 KB', 'up to 1 MB', 'up to 4 MB'][i]]), [Infinity, 'over 4 MB']];   // a padded reply plus what sealing adds, and 512 bytes of room (forms.mjs)
const PAGE_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob: https:; font-src data:; media-src data: blob:; connect-src 'self'; form-action 'none'; base-uri 'none'";

export const ABOUT = {
  records: [
    'Counts, published at /log one hour behind: how many things arrived (by rough size), were collected, expired or were refused. No sender, no inbox, no address.',
    'What is waiting: the sealed item, which address it was left at, and the hour it came. Shredded when its owner has saved it, or when it expires.',
    'For each page locked with codes: a fingerprint of each reader’s proof, and their key, sealed so that this server cannot open it. Deleted when withdrawn.',
    'For each inbox: its public key, a fingerprint of its owner secret, and its addresses.',
  ],
  couldSee: [
    'Your IP address while you are connected. It is counted in memory for ten minutes to stop floods, and not written down.',
    'Which address you sent to, the exact time and the exact size, if someone changed the server to watch.',
    'The exact time a waiting item was written, which the disk itself notes.',
    'The contents of anything NOT sealed before sending (ordinary webhooks), at the moment it arrives.',
    'A changed server could also serve a changed form page that reads answers before they are sealed.',
    'The company hosting the machine can see network traffic, and copies of the disk may keep what was shredded.',
  ],
};

/** the keys of a locked page (locked-page.mjs): { reader: { proof: a hash, key: sealed bytes } }, or null */
const locksIn = (v) => { const l = v && v.readers && typeof v.readers === 'object' ? Object.entries(v.readers) : []; return l.length && l.length <= 200 && l.every(([id, r]) => ID.test(id) && r && HEX64.test(r.proof) && typeof r.key === 'string' && /^[A-Za-z0-9+/=]{40,400}$/.test(r.key)) ? Object.fromEntries(l.map(([id, r]) => [id, { proof: r.proof, key: r.key }])) : null; };   // regex-ok: base64
const LOCK_TRIES = 10;   // typed gap: how many tries at one page from one connection in ten minutes

/** who is counted as one: an IPv4 address, or an IPv6 line (a /64: a home has 2^64 addresses to choose from). As in pipe/server.mjs; this server is installed without it */
export function sourceOf(address) {
  const a = String(address || '').toLowerCase().replace(/^::ffff:(?=\d+\.)/, ''); if (!net.isIPv6(a)) return a;   // regex-ok: an IPv4 address written as IPv6
  const [left, right = ''] = a.split('::'), l = left ? left.split(':') : [], r = right ? right.split(':') : [], all = a.includes('::') ? [...l, ...Array(Math.max(0, 8 - l.length - r.length)).fill('0'), ...r] : l;
  return `${all.slice(0, 4).map((x) => (parseInt(x, 16) || 0).toString(16)).join(':')}::/64`;
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const shred = (f) => {
  const size = fs.statSync(f).size, fd = fs.openSync(f, 'r+');
  fs.writeSync(fd, crypto.randomBytes(size), 0, size, 0); fs.fsyncSync(fd); fs.closeSync(fd); fs.unlinkSync(f);
};

export function serve(opts = {}) {
  const dir = path.resolve(opts.datadir || './inbox-data'), now = opts.now || Date.now, limits = { ...LIMITS, ...(opts.limits || {}) };
  const days = opts.days || 30, operator = opts.operatorToken || process.env.INBOX_OPERATOR_TOKEN || '';
  for (const d of ['inboxes', 'addresses', 'items', 'pages', 'locks']) fs.mkdirSync(path.join(dir, d), { recursive: true, mode: 0o700 });
  const at = (...p) => path.join(dir, ...p);
  const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  const hourOf = (t) => Math.floor(t / HOUR) * HOUR;

  /* ---- the public log: one entry per hour, each locking in the one before ---- */
  const logFile = at('log.jsonl'), pendingFile = at('pending.json');
  const entries = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : []);
  function closeHour() {
    const p = read(pendingFile); if (!p || p.hour >= hourOf(now())) return;
    const prev = entries().at(-1)?.hash || '0'.repeat(64), entry = { hour: new Date(p.hour).toISOString().slice(0, 13) + ':00Z', arrived: p.arrived, collected: p.collected, expired: p.expired, refused: p.refused, prev };
    fs.appendFileSync(logFile, JSON.stringify({ ...entry, hash: sha(JSON.stringify(entry)) }) + '\n');
    fs.unlinkSync(pendingFile);
  }
  function note(kind, size) {
    closeHour();
    const p = read(pendingFile) || { hour: hourOf(now()), arrived: {}, collected: 0, expired: 0, refused: 0 };
    if (kind === 'arrived') { const band = SIZES.find(([n]) => size <= n)[1]; p.arrived[band] = (p.arrived[band] || 0) + 1; } else p[kind]++;
    fs.writeFileSync(pendingFile, JSON.stringify(p));
  }

  const itemsOf = (inbox) => (fs.existsSync(at('items', inbox)) ? fs.readdirSync(at('items', inbox)).filter((n) => ITEM.test(n)) : []);
  function expire() {
    closeHour();
    for (const inbox of fs.readdirSync(at('items'))) for (const n of itemsOf(inbox)) {
      const f = at('items', inbox, n);
      if (now() - fs.statSync(f).mtimeMs > days * 24 * HOUR) { shred(f); note('expired'); }
    }
  }
  expire();
  const timer = setInterval(expire, 10 * 60_000); timer.unref();

  const seen = new Map();   // memory only
  const from = (req) => { const a = req.socket.remoteAddress || ''; return sourceOf(/^(::1|127\.|::ffff:127\.)/.test(a) ? req.headers['x-real-ip'] || a : a); };   // regex-ok: a loopback address
  const flooding = (req, address, posts = limits.posts) => {
    const who = sha(`${address}|${from(req)}`), t = now();
    const recent = (seen.get(who) || []).filter((x) => t - x < limits.windowMs);
    if (recent.length >= posts) return true;
    recent.push(t); seen.set(who, recent);
    if (seen.size > 10000) for (const [k, v] of seen) if (t - v.at(-1) >= limits.windowMs) seen.delete(k);
    return false;
  };

  const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600' };
  const send = (res, code, body, headers = {}) => { const b = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body)); res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': b.length, 'Cache-Control': 'no-store', ...CORS, ...headers }); res.end(b); };
  const fail = (res, code, message) => send(res, code, { error: message });
  const bearer = (req) => String(req.headers.authorization || '').replace(/^Bearer /, '');
  let arriving = 0; const arrivingFrom = new Map();   // bytes held for bodies that are not here whole yet
  const body = (req, res, max, then) => {
    const chunks = [], who = from(req); let size = 0, over = false, held = 0;
    const hold = (n) => { held += n; arriving += n; const all = (arrivingFrom.get(who) || 0) + n; if (all) arrivingFrom.set(who, all); else arrivingFrom.delete(who); };
    res.on('close', () => hold(-held));
    req.on('data', (c) => { if (over) return; size += c.length; hold(c.length);
      if (arriving > limits.arriving || arrivingFrom.get(who) > limits.arrivingEach) { over = true; chunks.length = 0; hold(-held); fail(res, 503, 'busy: try again'); res.on('finish', () => req.destroy()); return; }
      if (size > max) { over = true; chunks.length = 0; fail(res, 413, `over ${max} bytes`); res.on('finish', () => req.destroy()); return; } chunks.push(c); });
    req.on('end', async () => { try { if (!over) await then(Buffer.concat(chunks)); } catch { fail(res, 500, 'could not do that'); } });
    req.on('error', () => fail(res, 500, 'could not do that'));
  };

  function arrive(req, res, address) {
    const rec = read(at('addresses', `${address}.json`));
    if (!rec || !rec.on) return fail(res, 404, 'nothing is received here');
    if (flooding(req, address)) { note('refused'); return fail(res, 429, 'too many from this connection'); }
    const type = String(req.headers['content-type'] || '').slice(0, 120), sealedAlready = type.startsWith('application/x-foldbase-sealed');
    // a sealed reply is padded, so it is allowed the room the padding takes
    body(req, res, sealedAlready ? limits.item * 2 : limits.item, async (bytes) => {
      if (!bytes.length) return fail(res, 400, 'empty');
      const inbox = read(at('inboxes', `${rec.inbox}.json`));
      let sealed = bytes;
      if (!sealedAlready) {
        const text = bytes.toString('utf8'), isText = Buffer.from(text, 'utf8').equals(bytes);
        const headers = Object.fromEntries(KEPT.filter((h) => req.headers[h]).map((h) => [h, String(req.headers[h]).slice(0, 500)]));
        sealed = Buffer.from(await sealWith(inbox.pub, address, { at: now(), type, headers, ...(isText ? { text } : { base64: bytes.toString('base64') }) }));
      }
      const held = itemsOf(rec.inbox);
      if (held.length >= limits.waiting || held.reduce((n, f) => n + fs.statSync(at('items', rec.inbox, f)).size, 0) + sealed.length > limits.waitingBytes) { note('refused'); return fail(res, 429, 'this inbox is full'); }
      const name = `${address}.${crypto.randomBytes(12).toString('hex')}`, f = at('items', rec.inbox, name), hour = hourOf(now()) / 1000;
      fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
      fs.writeFileSync(f, sealed, { flag: 'wx', mode: 0o600 }); fs.utimesSync(f, hour, hour);
      note('arrived', sealed.length);
      send(res, 201, { received: true });
    });
  }

  function owner(req, res, inbox, rest) {
    const rec = read(at('inboxes', `${inbox}.json`));
    const given = sha(bearer(req)), held = !!rec?.ownerHash && same(given, rec.ownerHash);
    if (!rec || !(held || same(given, rec.secretHash))) return fail(res, 401, 'not your inbox');
    if (!held && req.method === 'PUT' && (rest.startsWith('addresses/') || rest.startsWith('locks/'))) return fail(res, 403, rec.ownerHash ? OWNER_ONLY : NO_OWNER_KEY);
    let m;
    if ((m = rest.match(/^addresses\/([^/]+)(\/page)?$/)) && ID.test(m[1])) {
      const file = at('addresses', `${m[1]}.json`), had = read(file), page = at('pages', m[1]);
      if (had && had.inbox !== inbox) return fail(res, 409, 'that address is taken');
      if (m[2] && req.method === 'PUT') {
        if (!had) return fail(res, 404, 'no such address');
        return body(req, res, limits.page, (b) => { fs.writeFileSync(page + '.new', b); fs.renameSync(page + '.new', page); send(res, 201, { page: true }); });
      }
      if (!m[2] && req.method === 'PUT') { fs.writeFileSync(file, JSON.stringify({ inbox, on: true })); return send(res, 201, { on: true }); }
      if (!m[2] && req.method === 'DELETE') { if (had) fs.writeFileSync(file, JSON.stringify({ inbox, on: false })); if (fs.existsSync(page)) fs.unlinkSync(page); return send(res, 200, { on: false }); }
      return fail(res, 405, 'no route');
    }
    if ((m = rest.match(/^locks\/([^/]+)$/)) && ID.test(m[1])) {
      const f = at('locks', `${m[1]}.json`), had = read(f); if (had && had.inbox !== inbox) return fail(res, 409, 'that address is taken');
      if (req.method === 'PUT') return body(req, res, 256 * 1024, (b) => { let r = null; try { r = locksIn(JSON.parse(b)); } catch { /* not one */ } if (!r) return fail(res, 400, 'not a lock'); fs.writeFileSync(`${f}.new`, JSON.stringify({ inbox, readers: r }), { mode: 0o600 }); if (had) shred(f); fs.renameSync(`${f}.new`, f); send(res, 201, { on: true }); });
      if (req.method === 'DELETE') { if (had) shred(f); return send(res, 200, { on: false }); }
      return fail(res, 405, 'no route');
    }
    if (rest === 'items' && req.method === 'GET') return send(res, 200, { items: itemsOf(inbox).map((name) => { const s = fs.statSync(at('items', inbox, name)); return { name, address: name.slice(0, 32), size: s.size, at: s.mtimeMs }; }).sort((a, b) => a.at - b.at) });
    if ((m = rest.match(/^items\/([^/]+)$/)) && ITEM.test(m[1])) {
      const f = at('items', inbox, m[1]);
      if (!fs.existsSync(f)) return fail(res, 404, 'no such item');
      if (req.method === 'GET') return send(res, 200, fs.readFileSync(f), { 'Content-Type': 'application/octet-stream' });
      if (req.method === 'DELETE') { shred(f); note('collected'); return send(res, 200, { shredded: true }); }
    }
    return fail(res, 404, 'no route');
  }

  /** a reader's proof for their sealed key. One answer for a wrong proof, a withdrawn reader and a page that never was */
  function unlockFor(req, res, address) {
    if (flooding(req, `k|${address}`, LOCK_TRIES)) return fail(res, 429, 'too many from this connection');
    return body(req, res, 1024, (b) => {
      let v = null; try { v = JSON.parse(b); } catch { /* not one */ } const lock = read(at('locks', `${address}.json`)), r = v && ID.test(v.r) && HEX64.test(v.p) && lock && Object.hasOwn(lock.readers, v.r) ? lock.readers[v.r] : null;
      return r && same(sha(v.p), r.proof) ? send(res, 200, { key: r.key }) : fail(res, 403, 'no');
    });
  }

  const esc = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
  const about = () => Buffer.from(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>What this inbox can see</title><body style="font-family:system-ui;max-width:640px;margin:40px auto;padding:0 16px;line-height:1.5"><h1>A blind inbox</h1><h2>What it records</h2><ul>${ABOUT.records.map((x) => `<li>${esc(x)}</li>`).join('')}</ul><h2>What its operator, or someone forcing them, could see</h2><ul>${ABOUT.couldSee.map((x) => `<li>${esc(x)}</li>`).join('')}</ul><p><a href="/log">The public log</a>. It shows what is recorded; it cannot prove that nothing else is.</p>`);

  const server = http.createServer((req, res) => {
    try {
      const u = (req.url || '').split('?')[0];
      let m;
      if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
      if (u === '/' ) return send(res, 200, about(), { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" });
      if (u === '/about') return send(res, 200, ABOUT);
      if (u === '/log') { closeHour(); return send(res, 200, { entries: entries() }); }
      if ((m = u.match(/^\/in\/([a-f0-9]{32})$/))) return req.method === 'POST' ? arrive(req, res, m[1]) : fail(res, 405, 'send with POST');
      if ((m = u.match(/^\/f\/([a-f0-9]{32})$/)) && req.method === 'GET') {
        const page = at('pages', m[1]);
        if (!fs.existsSync(page)) return fail(res, 404, 'this form is closed');
        const gzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || '')), plain = fs.readFileSync(page);
        return send(res, 200, gzip ? zlib.gzipSync(plain) : plain, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': PAGE_CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', Vary: 'Accept-Encoding', ...(gzip ? { 'Content-Encoding': 'gzip' } : {}) });
      }
      if ((m = u.match(/^\/k\/([a-f0-9]{32})$/))) return req.method === 'POST' ? unlockFor(req, res, m[1]) : fail(res, 405, 'send with POST');
      if (u === '/v1/inboxes' && req.method === 'POST') {
        if (!operator || !same(bearer(req), operator)) return fail(res, 401, 'the operator token is needed to open an inbox');
        return body(req, res, 4096, (b) => {
          const v = JSON.parse(b);
          if (!ID.test(v.id) || !HEX64.test(v.secretHash) || (v.ownerHash !== undefined && (!HEX64.test(v.ownerHash) || v.ownerHash === v.secretHash)) || typeof v.pub !== 'string' || !/^xw1\.[0-9a-f]{2432}$/.test(v.pub)) return fail(res, 400, 'not an inbox');   // a hybrid public key, nothing more: a private half is 64 hex digits and does not match
          const file = at('inboxes', `${v.id}.json`);
          if (fs.existsSync(file)) return fail(res, 409, 'that inbox exists');
          fs.writeFileSync(file, JSON.stringify({ secretHash: v.secretHash, ...(v.ownerHash ? { ownerHash: v.ownerHash } : {}), pub: v.pub }), { mode: 0o600 });
          send(res, 201, { id: v.id });
        });
      }
      if ((m = u.match(/^\/v1\/inboxes\/([a-f0-9]{32})\/(.+)$/))) return owner(req, res, m[1], m[2]);
      return fail(res, 404, 'no route');
    } catch { fail(res, 500, 'could not do that'); }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port || 0, opts.host || '127.0.0.1', () => resolve({ port: server.address().port, datadir: dir, close: () => new Promise((r) => { clearInterval(timer); server.close(() => r()); server.closeAllConnections(); }) }));
  });
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(path.resolve(process.argv[1]))) {
  const flags = {}, argv = process.argv.slice(2);
  helped('usage: node inbox/server.mjs [--datadir DIR] [--port 8793] [--days N]   (INBOX_OPERATOR_TOKEN opens new inboxes)', argv);
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) flags[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
  const s = await serve({ datadir: flags.datadir, port: Number(flags.port) || 8793, days: Number(flags.days) || undefined }).catch(failed('inbox'));
  process.stdout.write(JSON.stringify({ listening: `127.0.0.1:${s.port}` }) + '\n');
  const stop = async () => { await s.close(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
