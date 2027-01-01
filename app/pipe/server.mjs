#!/usr/bin/env node
// pipe/server.mjs: a blind pipe from a web page to a mailbox or a web site. A browser may not open such a line itself, so it seals its own TLS connection
// (libcurl.js) and this program only moves the sealed bytes: it cannot read them or change them.
// It goes to one named place, the person's own Gmail, and with --sites to public web sites (port 443 only). It keeps no log and nothing on disk; in memory, when each address
// last opened a line, for ten minutes.
// What it can see: a visitor's address, which host they asked for, when, and how many bytes.
// Two of them in a row (deploy/pipe/README.md): --to second.pipe:443 on the first, --from <the first's address> on the second, which then answers nobody else.
// Or one relay for both parts: --relays <relays.mjs> --me relay.example.org. Anyone may then go through it to a listed relay that somebody else runs, and only those relays may go through it to a site.
// It knows a listed relay by its address, which it looks up from its listed name: the first carries only sealed bytes, so there is nothing of its own it could say, and a pass given to the person
// would be the one thing both relays had seen. In front of it must be a web server that sets X-Real-IP itself on every way in: whoever could send that could pass for a relay.
// With --try it starts, says what is wrong if anything is, and stops.
// --resolver 127.0.0.1:5335 asks that name server for sites' names (deploy/pipe: unbound on the same server); --resolver system asks the host's. One is needed with --sites or --relays.
// --homes: a person's own computer may wait here for their other devices (home-line.mjs); this joins the two and sees no site.
//   node app/pipe/server.mjs [--port 8794] [--origin https://your.app] [--sites] [--to host:443] [--from address] [--relays file --me name] [--resolver ip:port] [--homes]          then put  window.EODB_PIPE_WIDE='wss://your.host/'  in app/config.js
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import dns from 'node:dns/promises';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DESTINATION = 'imap.gmail.com:993';   // a person's own Gmail, read with their app password (gmail-imap.mjs)
export const DESTINATIONS = new Set([DESTINATION]);
const INSIDE = new net.BlockList();   // never a private, local or reserved address
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) INSIDE.addSubnet(a, n, 'ipv4');
/** a web site by name on port 443 -> the public IPv4 address to dial, looked up once so that it cannot change in between; else null */
// asked of the name servers directly and given up on after 3 s: Node's ordinary look-up shares four threads, so a name that never answers would hold up everyone's
/** a look-up that asks `servers` (['127.0.0.1:5335'], a recursive resolver of the relay's own), or the computer's own where none are named */
export function asker(servers) { const r = new dns.Resolver({ timeout: 3000, tries: 1 }); if (servers?.length) r.setServers(servers); return async (h) => { const all = await r.resolve4(h); return { address: all[0], all }; }; }
const ask = asker();
export async function publicSite(where, look = ask) {
  const m = /^((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]):443$/i.exec(where); if (!m || where.length > 257) return null;   // regex-ok: a host name
  try { const { address } = await look(m[1]); return net.isIPv4(address) && !INSIDE.check(address, 'ipv4') ? address : null; } catch { return null; }
}
// typed in, not measured: enough for a setup, too little to be worth borrowing. silentMs: a browser speaks first, so a line that has carried nothing by then only takes up a place
export const LIMITS = { bytes: 2 * 1024 * 1024, ms: 3 * 60_000, silentMs: 15_000, open: 400, openPerAddress: 16, perAddress: 60, windowMs: 10 * 60_000 };
/** web pages, not only feeds: a page with its pictures. Typed in */
export const SITES = { bytes: 16 * 1024 * 1024, perAddress: 300 };
/** a mailbox is also a place to keep a Foldbase (gmail-store.mjs), in pieces of a megabyte: more bytes and a longer line, and fewer of them, so that nobody uses this to knock on Google's door */
export const MAILBOX = { where: 'imap.gmail.com:993', bytes: 64 * 1024 * 1024, ms: 30 * 60_000, perAddress: 90 };
/** in both parts at once: at most this share of the lines for either, so that neither fills the place. Typed in */
const EITHER = 3 / 4, WIDE = 1 / 4 /* of all lines, for one IPv6 /48 */, ONE_RELAY = 1 / 2 /* of the second part, where more than one relay may come */, LOOK_AGAIN_MS = 60_000;
const FRAME = 256 * 1024;   // a browser seals 16 KB at a time; held for each line until the whole of it is here, so 400 lines hold 100 MB at the very most
const wideOf = (who) => (who.endsWith('::/64') ? `${who.split(':').slice(0, 3).join(':')}::/48` : '');
/** who is counted as one: an IPv4 address, or an IPv6 line (a /64: a home has 2^64 addresses to choose from) */
export function sourceOf(address) {
  const a = String(address || '').toLowerCase().replace(/^::ffff:(?=\d+\.)/, ''); if (!net.isIPv6(a)) return a;   // regex-ok: an IPv4 address written as IPv6
  const [left, right = ''] = a.split('::'), l = left ? left.split(':') : [], r = right ? right.split(':') : [], all = a.includes('::') ? [...l, ...Array(Math.max(0, 8 - l.length - r.length)).fill('0'), ...r] : l;
  return `${all.slice(0, 4).map((x) => (parseInt(x, 16) || 0).toString(16)).join(':')}::/64`;
}

const frame = (opcode, payload) => {
  const n = payload.length, head = n < 126 ? Buffer.from([0x80 | opcode, n]) : n < 65536 ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x80 | opcode, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; })()]);
  return Buffer.concat([head, payload]);
};

/** the listed relays that somebody else runs: has(where) as a place to go, knows(who) as one that comes. IPv4 only, both ways: an IPv6 line may be shared with strangers.
 * is(ip): a relay's own address, this one's too. No site is there: a name that leads to one would send a line round and round */
function relaysOf(others, ours, look, from) {
  const at = new Map(), places = new Set(others.filter((r) => r.only !== 'first').map((r) => `${r.host}:443`)), mine = new Set(Object.values(os.networkInterfaces()).flat().map((i) => i.address)), theirs = () => others.flatMap((r) => at.get(r.host) || []);
  const again = () => Promise.all([...others, ...ours.map((host) => ({ host }))].map(async (r) => { try { const a = await look(r.host); at.set(r.host, (a.all || [a.address]).filter((x) => net.isIPv4(x) && !INSIDE.check(x, 'ipv4'))); } catch { /* what was known stays */ } }));
  const ready = again(), timer = setInterval(again, LOOK_AGAIN_MS); timer.unref();
  return { ready, has: (where) => places.has(where.toLowerCase()), knows: (who) => !!from?.has(who) || theirs().includes(who), is: (ip) => mine.has(ip) || !!from?.has(ip) || [...at.values()].some((a) => a.includes(ip)), stop: () => clearInterval(timer) };
}

/** a browser's frames (always masked) -> each(opcode, data); each returns false to stop. Too big a frame, or an unmasked one, ends it */
function framesFrom(each, end) {
  let held = Buffer.alloc(0);
  return (chunk) => {
    held = Buffer.concat([held, chunk]);
    while (held.length >= 2) {
      const opcode = held[0] & 15;
      let n = held[1] & 127, at = 2;
      if (n === 126) { if (held.length < 4) return; n = held.readUInt16BE(2); at = 4; } else if (n === 127) { if (held.length < 10) return; n = Number(held.readBigUInt64BE(2)); at = 10; }
      if (!(held[1] & 128) || n > FRAME) return end();
      if (held.length < at + 4 + n) return;
      const mask = held.subarray(at, at + 4), data = Buffer.from(held.subarray(at + 4, at + 4 + n));
      for (let i = 0; i < n; i++) data[i] ^= mask[i & 3];
      held = held.subarray(at + 4 + n);
      if (each(opcode, data) === false) return;
    }
  };
}
const accepted = (ws, key) => ws.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')}\r\n\r\n`);
/** one page's socket, whole messages either way: for this computer's own page (serve.mjs /box/line). each(u8), over() -> { send(u8), close() } */
export function pageLine(req, ws, each, over) {
  accepted(ws, req.headers['sec-websocket-key']); let parts = [], shut = false; const end = () => { if (shut) return; shut = true; ws.destroy(); over(); };
  ws.on('data', framesFrom((op, data) => { if (op === 8) { end(); return false; } if (op === 9) { ws.write(frame(10, data)); return; } if (op === 10) return; parts.push(data); each(new Uint8Array(Buffer.concat(parts))); parts = []; }, end)); ws.on('close', end); ws.on('error', end);
  return { send: (u8) => { if (!shut) ws.write(frame(2, Buffer.from(u8))); }, close: end };
}
/** a person's own computer as their way out (home-line.mjs): it waits here on home/<tag>, their other device comes to via/<tag>, and this joins the two. It sees two addresses and a tag,
 * the same each time for one computer; the site's name, the two devices' keys and everything else go sealed between the two, which check each other's keys.
 * Nothing proves here who may wait at a tag: anyone who knows the account and the computer's key can, and push the computer out (the phone then refuses them and says so). HOME_WAIT: lines one tag may hold waiting. Typed in */
export const HOMES = { wait: 4, waitMs: 10 * 60_000 };
/** a person's own computer they control from another of their devices (remote-end.mjs): it waits on desk/<tag>, the other comes to to/<tag>. The same joining, and as blind; a login lasts longer than a page, so
 * these lines may run for hours and carry more, and one address may hold only a few. Typed in */
export const DESKS = { ms: 8 * 60 * 60_000, bytes: 1024 * 1024 * 1024, perAddress: 8 };
const MEET = /^(home|via|desk|to)\/([0-9a-f]{32})$/, WAITS = { home: 'home', desk: 'desk' }, COMES = { via: 'home', to: 'desk' };   // regex-ok: a line's place, not language

/** what answers a page that asks for a line: { upgrade(req, ws, where), close() }. serve() is this with a server of its own; a copy of Foldbase on this computer has it on its own (serve.mjs) */
export function piping(opts = {}) {
  const limits = { ...LIMITS, ...(opts.sites || opts.to?.length || opts.others ? SITES : {}), ...(opts.limits || {}) }, origins = opts.origins?.length ? new Set(opts.origins) : null;
  const dial = opts.dial || ((where, ip) => { const [host, port] = where.split(':'); return net.connect({ host: ip || host, port: Number(port) }); });
  const look = opts.look || (opts.resolver?.length ? asker(opts.resolver) : ask), clock = opts.clock || Date.now, homes = opts.homes ? { ...HOMES, ...(opts.homes === true ? {} : opts.homes) } : null;
  const named = new Set([...(opts.others ? [] : DESTINATIONS), ...(opts.to || [])]), from = opts.from?.length ? new Set(opts.from.map(sourceOf)) : null;   // from: the first of two pipes, whose people cannot be told apart here
  const open = new Map(), recent = new Map(), sockets = new Set(), waiting = new Map(), desks = new Map();   // memory only. desks: control lines each address holds now. recent: when each address last opened lines, for windowMs and no longer
  const forget = () => { const t = clock(); for (const [k, ts] of recent) { const left = ts.filter((x) => t - x < limits.windowMs); if (left.length) recent.set(k, left); else recent.delete(k); } };
  const sweeper = setInterval(forget, Math.max(10, Math.min(5_000, limits.windowMs / 4))); sweeper.unref();   // also when nobody comes; at most seconds past the window
  const why = opts.why ? (reason) => process.stdout.write(`${new Date().toISOString().slice(11, 19)} ${reason}\n`) : () => {};   // for trying it out: never who
  const relays = opts.others ? relaysOf(opts.others, opts.ours || [], look, from) : null;   // from, with these: more addresses a listed relay may come from
  let total = 0, carried = 0;   // carried: lines that came from another relay
  const upgrade = async (req, ws, where = String(req.url || '').slice(1)) => {
    const refuse = (code, reason) => { why(`refused: ${code} ${reason}`); ws.end(`HTTP/1.1 ${code} ${reason}\r\nConnection: close\r\n\r\n`); };
    ws.on('error', () => {});
    const key = req.headers['sec-websocket-key'], mail = where === MAILBOX.where, most = { ...limits, ...(mail ? { bytes: MAILBOX.bytes, ms: MAILBOX.ms, ...(opts.limits || {}) } : {}) };
    if (!key || String(req.headers.upgrade).toLowerCase() !== 'websocket') return refuse(400, 'Bad Request');
    const direct = req.socket.remoteAddress || '', who = sourceOf(/^(::1|127\.|::ffff:127\.)/.test(direct) ? String(req.headers['x-real-ip'] || direct) : direct);
    if (relays) await relays.ready;
    const second = !opts.onlyFirst && !!relays?.knows(who), alone = !!from && !relays, meet = homes && !second && !alone ? MEET.exec(where) : null, desk = !!meet && (meet[1] === 'desk' || meet[1] === 'to'), at = meet && `${WAITS[meet[1]] || COMES[meet[1]]}/${meet[2]}`;   // second: this line came through another relay
    if (meet && (WAITS[meet[1]] || !req.headers.origin)) { /* a person's own computer, a program: it names no origin. One that comes gets no further than a computer waiting at that tag */ } else if (alone ? !from.has(who) : !second && origins && !origins.has(req.headers.origin)) return refuse(403, 'Forbidden');   // a relay names no origin: it would only say whose copy a person uses
    if (meet) { /* below */ } else if (second ? named.has(where) || relays.has(where) : !named.has(where) && !relays?.has(where) && !opts.sites) return refuse(403, 'Forbidden');   // from a relay to a site and nothing else, so never three in a row
    const many = second || alone, part = limits.open * EITHER, full = relays && !opts.onlyFirst && ((second ? carried : total - carried) >= part || second && opts.others.length > 1 && (open.get(who) || 0) >= part * ONE_RELAY);   // many: people who cannot be told apart here. The first has counted each
    const now = clock(), wide = wideOf(who), line = mail ? `mail ${who}` : who, lately = (recent.get(line) || []).filter((t) => now - t < limits.windowMs);
    if (total >= limits.open || full || !many && (wide && (open.get(wide) || 0) >= limits.open * WIDE || (open.get(who) || 0) >= limits.openPerAddress || lately.length >= (mail ? Math.min(limits.perAddress, MAILBOX.perAddress) : limits.perAddress))) return refuse(429, 'Too Many Requests');
    if (desk && (desks.get(who) || 0) >= DESKS.perAddress) return refuse(429, 'Too Many Requests');
    if (meet && WAITS[meet[1]] && (waiting.get(at)?.length || 0) >= homes.wait) return refuse(429, 'Too Many Requests');
    if (meet && COMES[meet[1]] && !waiting.get(at)?.length) return refuse(404, 'Not Found');   // that computer is not there: the page says so
    if (!many) { lately.push(now); recent.set(line, lately); }
    if (recent.size > 10000) forget(); if (recent.size > 10000) recent.clear();

    total++; if (second) carried++; if (desk) desks.set(who, (desks.get(who) || 0) + 1); for (const k of [who, wide]) if (k) open.set(k, (open.get(k) || 0) + 1); sockets.add(ws);   // a place is taken before the name is looked up, so waiting look-ups are counted too
    const leave = () => { total--; if (desk) { const left = (desks.get(who) || 1) - 1; if (left) desks.set(who, left); else desks.delete(who); } if (second) carried--; sockets.delete(ws); for (const k of [who, wide]) { const left = (open.get(k) || 1) - 1; if (left) open.set(k, left); else open.delete(k); } };
    if (meet) return meeting(!!WAITS[meet[1]], at, ws, key, leave, desk ? { ...limits, ...DESKS } : limits);
    let ip = null;
    if (!named.has(where)) { ip = await publicSite(where, look); const no = !ip || !relays?.has(where) && relays?.is(ip); if (no || ws.destroyed) { leave(); return no ? refuse(403, 'Forbidden') : undefined; } }
    const tcp = dial(where, ip);
    let moved = 0, over = false;
    const end = () => {
      if (over) return; over = true; clearTimeout(timer); clearTimeout(silent); leave();
      tcp.destroy(); if (ws.writable) ws.end(frame(8, Buffer.alloc(0)));
      setTimeout(() => ws.destroy(), 1000).unref();
    };
    const timer = setTimeout(end, most.ms), silent = setTimeout(() => { if (!moved) end(); }, most.silentMs); timer.unref(); silent.unref();
    const count = (n) => { moved += n; if (moved > most.bytes) end(); return !over; };
    tcp.on('data', (d) => { if (count(d.length) && !ws.write(frame(2, d))) { tcp.pause(); ws.once('drain', () => tcp.resume()); } });
    tcp.on('error', (e) => { why(`could not connect: ${e.code || 'error'}`); end(); }); tcp.on('close', end);
    ws.on('close', end); ws.on('error', end); ws.on('end', end);   // end: gone without a word; Node keeps such a line half open
    ws.on('data', framesFrom((opcode, data) => {
      if (over) return false;
      if (opcode === 8) { end(); return false; }
      if (opcode === 9) ws.write(frame(10, data));
      else if (opcode !== 10 && count(data.length) && !tcp.write(data)) { ws.pause(); tcp.once('drain', () => ws.resume()); }   // the other end is slow: the page waits, and nothing piles up here
    }, end));
    accepted(ws, key);
  };
  /** a home line waits until its person's other device comes; then each is the other's far end. Neither may speak before that */
  function meeting(waits, tag, ws, key, leave, limits) {
    const me = { ws, other: null, over: false, moved: 0 };
    const end = () => {
      if (me.over) return; me.over = true; clearTimeout(me.timer); leave();
      const q = waiting.get(tag); if (q?.includes(me)) { q.splice(q.indexOf(me), 1); if (!q.length) waiting.delete(tag); }
      if (ws.writable) ws.end(frame(8, Buffer.alloc(0))); setTimeout(() => ws.destroy(), 1000).unref(); me.other?.end();
    };
    me.end = end;
    const count = (n) => { me.moved += n; if (me.other) me.other.moved = me.moved; if (me.moved > limits.bytes) end(); return !me.over; };
    ws.on('close', end); ws.on('error', end); ws.on('end', end);
    ws.on('data', framesFrom((opcode, data) => {
      if (me.over) return false;
      if (opcode === 8 || !me.other) { end(); return false; }
      if (opcode === 9) ws.write(frame(10, data));
      else if (opcode !== 10 && count(data.length) && !me.other.ws.write(frame(2, data))) { ws.pause(); me.other.ws.once('drain', () => ws.resume()); }
    }, end));
    accepted(ws, key);
    if (waits) { const q = waiting.get(tag) || []; q.push(me); waiting.set(tag, q); me.timer = setTimeout(end, homes.waitMs); me.timer.unref(); return; }
    const q = waiting.get(tag), home = q?.shift(); if (q && !q.length) waiting.delete(tag);
    if (!home || home.over) return end();
    clearTimeout(home.timer); me.other = home; home.other = me;
    me.timer = home.timer = setTimeout(end, limits.ms); me.timer.unref();
  }
  return { upgrade, remembered: () => recent.size, close: () => { clearInterval(sweeper); relays?.stop(); for (const s of sockets) s.destroy(); } };
}
export function serve(opts = {}) {
  const pipe = piping(opts), server = http.createServer((req, res) => {
    res.writeHead(req.url === '/health' ? 200 : 404, { 'Content-Type': 'text/plain; charset=utf-8', ...(req.url === '/health' ? { 'Access-Control-Allow-Origin': '*' } : {}) });
    res.end(req.url === '/health' ? 'ok' : 'This only carries sealed traffic.');
  });
  server.on('upgrade', (req, ws) => pipe.upgrade(req, ws));
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port || 0, opts.host || '127.0.0.1', () => resolve({ port: server.address().port, remembered: pipe.remembered, close: () => new Promise((r) => { pipe.close(); server.close(() => r()); server.closeAllConnections(); }) }));
  });
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(path.resolve(process.argv[1]))) {   // in Electron argv[1] may be a switch, not a file
  const argv = process.argv.slice(2), value = (f) => argv.flatMap((a, i) => (a === f && argv[i + 1] ? [argv[i + 1]] : []));
  // one file on its own server (deploy/pipe), so this says its own words rather than load cli-start.mjs
  if (argv.includes('--help') || argv.includes('-h')) { process.stdout.write('usage: node server.mjs [--port 8794] [--origin https://your.app] [--sites] [--to host:443] [--from address] [--relays file --me name] [--resolver ip:port] [--homes] [--try] [--why]\n'); process.exit(0); }
  const failed = (e) => { process.stderr.write(`pipe: ${e.code === 'EADDRINUSE' ? `port ${e.port} is already in use` : e.code === 'ERR_SOCKET_BAD_PORT' ? 'a port is a number from 0 to 65535' : e.stack || e}\n`); process.exit(1); };
  let place = {}; const trying = argv.includes('--try'), file = value('--relays')[0], me = value('--me')[0];
  if (argv.includes('--relays') || argv.includes('--me')) {
    if (!file || !me) throw new Error('--relays <file> and --me <this relay\u2019s name> go together.');
    const { RELAYS, checked, placeOf } = await import(pathToFileURL(path.resolve(file)).href); place = placeOf(checked(RELAYS), me.toLowerCase());
    if (!place.listed) process.stderr.write(`${me} is not in the list of relays: until it is, it carries nobody to or from another relay.\n`);
  }
  // the names of sites are asked of a resolver the relay runs itself, or of one named: never, without saying so, of the company the server is rented from
  const resolver = value('--resolver'), names = resolver.includes('system') ? [] : resolver;
  if ((argv.includes('--sites') || place.others) && !resolver.length) { process.stderr.write('Say which name server looks up sites: --resolver 127.0.0.1:5335 (one this server runs), or --resolver system (the host\u2019s, which then sees every site\u2019s name).\n'); process.exit(2); }
  const s = await serve({ port: trying ? 0 : Number(value('--port')[0]) || 8794, origins: value('--origin'), sites: argv.includes('--sites'), to: value('--to'), from: value('--from'), ...place, resolver: names, homes: argv.includes('--homes'), why: argv.includes('--why') }).catch(failed);
  process.stdout.write(JSON.stringify({ listening: `127.0.0.1:${s.port}`, to: [...(place.others ? place.others.map((r) => `${r.host}:443`) : DESTINATIONS), ...value('--to')], sites: argv.includes('--sites') }) + '\n');
  if (trying) await s.close();
}
