// tor.mjs: how THIS node uses Tor, and what holds it to that. Node only (headless.mjs); the page has no part in it.
//
//   --tor        the node CAN USE Tor: it also reaches .onion addresses, through a local Tor SOCKS port. Everything else is as before.
//   --tor-only   TOR ONLY: every connection goes through that port or does not happen. While Tor is down the node waits; it never connects otherwise.
//   --tor off    no Tor, and forget the choice          --tor-socks 127.0.0.1:9050   the port (Tor Browser's is 9150)
//
// The choice is the node's own: its command line, kept in <dir>/tor.json for later starts. Nothing in the log, a link, a file or from another
// device reads or sets it.
//
// Tor only is held at the bottom, not by each caller: installTor() replaces the ways this process reaches out (TCP connect, listening, DNS, UDP,
// other programs, worker threads, native bindings), so code written later, which knows nothing of Tor, fails instead of leaking. fetch is replaced
// by one that goes through the SOCKS port; mail and the direct TCP link ask torDial(). The port is given host NAMES, so Tor looks them up.
// This guards against forgetting, not against hostile code inside the process, and it is weaker than a firewall that lets only Tor out.
import net from 'node:net';
import tls from 'node:tls';
import http from 'node:http';
import dns from 'node:dns';
import dgram from 'node:dgram';
import childProcess from 'node:child_process';
import workers from 'node:worker_threads';
import nodeModule, { createRequire, syncBuiltinESMExports } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Readable, pipeline } from 'node:stream';
import { internalHost, isOnionHost } from './route-policy.mjs';

export const DEFAULT_SOCKS = '127.0.0.1:9050';
// typed gap, all three: not measured over Tor. How long Tor may take to open a connection (its own default is two minutes), how long an open one
// may say nothing (what fetch allows), and how many redirects are followed (what fetch follows).
const CONNECT_MS = 120_000, IDLE_MS = 300_000, MAX_HOPS = 20;
const FILE = 'tor.json';

const realConnect = net.Socket.prototype.connect, realFetch = globalThis.fetch;
let active = null;   // { mode: 'only' | 'use', socks, proxy: { host, port } }: set once by installTor, and nothing unsets it

/* ---- the node's own choice ------------------------------------------------------------------------------------------------ */

/** "127.0.0.1:9050" -> { host, port }. A port on this computer only: the step to it is not encrypted. */
export function parseSocks(text) {
  const m = /^(\[[0-9a-f:]+\]|[^:]+):(\d{1,5})$/i.exec(String(text));   // regex-ok: host:port format
  const host = m && (m[1].toLowerCase() === 'localhost' ? '127.0.0.1' : m[1].replace(/^\[|\]$/g, '')), port = m && Number(m[2]);   // regex-ok: address framing
  if (!m || !(port > 0 && port < 65536) || !(host === '::1' || (net.isIPv4(host) && host.startsWith('127.')))) throw new Error(`--tor-socks takes a port on this computer, like ${DEFAULT_SOCKS} (not "${text}")`);
  return { host, port };
}

// anything that looks as if it was meant to ask for Tor must be understood, or nothing starts: a mistyped flag must not run the node without it
const meantForTor = (a) => /^[-–—]+\S+$/.test(a) && a.replace(/^[-–—]+/, '').split(/[-_=]/).some((w) => /^(tor|onion)/i.test(w));   // regex-ok: a command line flag

/** the Tor flags of a command line -> { mode: 'only' | 'use' | 'off' | null, socks: string | null } */
export function torFlags(argv) {
  let mode = null, socks = null;
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i]);
    if (!meantForTor(a)) continue;
    const next = argv[i + 1], value = next === undefined || String(next).startsWith('--') ? null : String(next);
    let asks;
    if (a === '--tor-socks' && value !== null) { socks = value; i++; continue; }
    else if (a === '--tor-only' && value === null) asks = 'only';
    else if (a === '--tor' && (value === null || ['only', 'use', 'off'].includes(value))) { asks = value || 'use'; if (value) i++; }
    // (named only when it is plainly a flag: a single dash may begin someone's passphrase, which is not to be printed)
    else throw new Error(`${a.startsWith('--') ? `"${a.split('=')[0]}"` : 'a word that begins with a dash and speaks of Tor'} is not understood as written, so nothing was started. Say --tor (can use Tor), --tor-only or --tor off, and --tor-socks ${DEFAULT_SOCKS} for the port.`);
    if (mode && mode !== asks) throw new Error('choose one of --tor, --tor-only and --tor off. Nothing was started.');
    mode = asks;
  }
  return { mode, socks };
}

/** a SOCKS sign-in for this installation alone: Tor puts streams with different sign-ins on different circuits (IsolateSOCKSAuth), so what Foldbase sends is never
 *  on a circuit with what Tor Browser or anything else sends through the same daemon. The sign-in is only ever shown to the SOCKS port on this computer, never on the network. */
export const SOCKS_USER = 'foldbase';
export function newSocksPass() { return [...globalThis.crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''); }

/** the choice kept in a node's directory: { mode, socks, user, pass }, or null if there is none. One that cannot be read throws: it is never taken for none. */
export function savedChoice(dir) {
  const file = path.join(dir, FILE), unreadable = () => new Error(`${file} cannot be read, so nothing was started. Remove it, or say --tor-only, --tor or --tor off.`);
  let text; try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw unreadable(); }
  try { const c = JSON.parse(text); if (c.mode !== 'only' && c.mode !== 'use') throw unreadable(); parseSocks(c.socks); return { mode: c.mode, socks: c.socks, user: c.user || SOCKS_USER, pass: c.pass || null }; } catch { throw unreadable(); }
}

/** what this start of the node does: the command line, else what an earlier start kept. Keeps what the command line says.
 *  -> { mode: 'only' | 'use' | null, socks, user, pass, was: the mode kept before, or null } */
export function torChoice(argv, dir) {
  const asked = torFlags(argv), file = path.join(dir, FILE);
  let saved = null; try { saved = savedChoice(dir); } catch (e) { if (!asked.mode) throw e; }
  const mode = asked.mode === 'off' ? null : asked.mode || (saved && saved.mode) || null;
  if (!mode) {
    if (asked.socks) throw new Error('--tor-socks goes with --tor or --tor-only. Nothing was started.');
    if (asked.mode === 'off') fs.rmSync(file, { force: true });
    return { mode: null, socks: null, user: null, pass: null, was: saved && saved.mode };
  }
  const socks = asked.socks || (saved && saved.socks) || DEFAULT_SOCKS; parseSocks(socks);
  const user = SOCKS_USER, pass = (saved && saved.pass) || newSocksPass();
  if (asked.mode || asked.socks || !saved?.pass) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, `${JSON.stringify({ mode, socks, user, pass })}\n`, { mode: 0o600 }); fs.chmodSync(file, 0o600); }
  return { mode, socks, user, pass, was: saved && saved.mode };
}

/* ---- SOCKS5 (RFC 1928), no sign-in, CONNECT by name ----------------------------------------------------------------------- */

const SAYS = {
  1: 'it could not connect', 2: 'its rules do not allow it', 3: 'the network cannot be reached', 4: 'the host cannot be reached', 5: 'the connection was refused',
  6: 'it timed out on the way', 7: 'it does not do that', 8: 'it does not take that kind of address',
  240: 'the onion service was not found', 241: 'the onion service\'s description is not valid', 242: 'the onion service could not be introduced to', 243: 'meeting the onion service failed',
  244: 'the onion service asks for a client key', 245: 'the client key for the onion service is wrong', 246: 'that is not a valid onion address', 247: 'the onion service did not answer in time',
};
const failed = (why, cause) => new TypeError(`fetch failed: ${why}`, cause ? { cause } : undefined);   // what fetch throws, so callers treat it the same

const v6bytes = (a) => { const [head, tail] = a.split('::'), words = (s) => (s ? s.split(':') : []), h = words(head), t = words(tail), all = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t]; return all.flatMap((w) => { const n = parseInt(w, 16); return [n >> 8, n & 255]; }); };
const address = (host) => {
  if (net.isIPv4(host)) return Buffer.from([1, ...host.split('.').map(Number)]);
  if (net.isIPv6(host) && !host.includes('.') && !host.includes('%')) return Buffer.from([4, ...v6bytes(host)]);
  const name = Buffer.from(host, 'utf8');
  return name.length && name.length < 256 ? Buffer.concat([Buffer.from([3, name.length]), name]) : null;
};

/** a TCP connection to host:port made by the SOCKS server at `proxy`, which is given the name and looks it up itself. Resolves the socket. `user`/`pass` isolate this installation's circuits from anything else using the same daemon (IsolateSOCKSAuth): a server that will not sign Foldbase in is refused, so nothing ever shares a circuit. */
export function socksConnect(proxy, host, port, { user = SOCKS_USER, pass = null, signal, timeoutMs = CONNECT_MS } = {}) {
  const where = `${proxy.host.includes(':') ? `[${proxy.host}]` : proxy.host}:${proxy.port}`, to = address(host);
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(signal.reason);
    if (!to || !(port > 0 && port < 65536)) return reject(failed(`${host}:${port} is not an address`));
    if (!user || !pass) return reject(failed('no SOCKS sign-in: Foldbase does not share a Tor circuit'));
    const sock = new net.Socket();
    let over = false, answered = false, timer = null;
    const stop = () => end(signal.reason);
    const end = (err) => {
      if (over) return; over = true; clearTimeout(timer); if (signal) signal.removeEventListener('abort', stop);
      if (err) { sock.destroy(); reject(err); } else resolve(sock);
    };
    sock.on('error', (e) => end(failed(answered ? `the connection through Tor broke: ${e.message}` : `Tor is not answering at ${where}, so nothing was sent`, e)));   // stays on, so a later error never goes unheard
    const closed = () => end(failed(`the SOCKS port at ${where} closed before it answered`));
    sock.once('close', closed);
    // exactly n bytes, so that what the far end says first (a mail server's greeting) stays in the socket for whoever reads next
    const read = (n) => new Promise((res) => {
      const take = () => { const b = sock.read(n); if (b === null) return; sock.removeListener('readable', take); if (b.length === n) res(b); else closed(); };
      sock.on('readable', take); take();
    });
    timer = setTimeout(() => end(failed(`Tor at ${where} did not open a connection to ${host} in ${Math.round(timeoutMs / 1000)} s`)), timeoutMs);
    if (signal) signal.addEventListener('abort', stop, { once: true });
    sock.once('connect', async () => {
      answered = true;
      const ub = Buffer.from(user, 'utf8'), pb = Buffer.from(pass, 'utf8');
      if (!ub.length || ub.length > 255 || pb.length > 255) return end(failed('the SOCKS sign-in is not a name and a secret'));
      sock.write(Buffer.from([5, 2, 0, 2]));
      const hello = await read(2);
      if (hello[0] !== 5 || hello[1] !== 2) return end(failed(`what listens at ${where} will not sign Foldbase in alone: nothing is sent where it would share a circuit`));
      sock.write(Buffer.concat([Buffer.from([1, ub.length]), ub, Buffer.from([pb.length]), pb]));
      const ok = await read(2);
      if (ok[0] !== 1 || ok[1] !== 0) return end(failed(`the SOCKS port at ${where} refused Foldbase's sign-in`));
      sock.write(Buffer.concat([Buffer.from([5, 1, 0]), to, Buffer.from([port >> 8, port & 255])]));
      const head = await read(4);
      if (head[0] !== 5 || head[1] !== 0) return end(failed(`Tor could not reach ${host}: ${SAYS[head[1]] || `reply ${head[1]}`}`));
      const length = head[3] === 1 ? 4 : head[3] === 4 ? 16 : head[3] === 3 ? (await read(1))[0] : null;
      if (length === null) return end(failed(`the SOCKS port at ${where} answered in a way that is not understood`));
      await read(length + 2);
      sock.removeListener('close', closed);
      end();
    });
    realConnect.call(sock, { host: proxy.host, port: proxy.port });   // the one connection this process makes itself
  });
}

/* ---- what a caller asks ---------------------------------------------------------------------------------------------------- */

/** 'only', 'use', or null for a program with no Tor */
export const torMode = () => (active ? active.mode : null);
/** does a connection to this host go through Tor here? */
export const throughTor = (host) => !!active && (active.mode === 'only' || isOnionHost(host));
export const torOnlyRefusal = (what, why = 'it cannot go through Tor') => Object.assign(new Error(`Tor only: ${what} is refused, because ${why}.`), { code: 'TOR_ONLY' });

async function dialTor(host, port, { signal } = {}) {
  const name = String(host).replace(/^\[|\]$/g, '');   // regex-ok: address framing
  if (internalHost(name)) throw failed(`${name} is on this computer or this network: Tor cannot reach it, and it is not connected to directly`);
  return socksConnect(active.proxy, name, Number(port), { user: active.user, pass: active.pass, signal });
}
/** for code that opens its own TCP connection (mail, the direct link): a promise of a socket through Tor, or null when this one does not go through Tor */
export const torDial = (host, port, opts) => (throughTor(host) ? dialTor(host, port, opts) : null);
/** is the SOCKS port answering? The greeting only: nothing is asked of it. (It answers while Tor itself is still finding the network.) */
export const torUp = () => new Promise((resolve) => {
  if (!active) return resolve(false);
  const sock = new net.Socket(), done = (up) => { sock.destroy(); resolve(up); };
  sock.setTimeout(5000, () => done(false));   // typed gap: a port on this computer that has not answered in this long is taken as down
  sock.on('error', () => done(false));
  sock.once('data', (d) => done(d[0] === 5 && d[1] === 0));
  sock.once('connect', () => sock.write(Buffer.from([5, 1, 0])));
  realConnect.call(sock, { host: active.proxy.host, port: active.proxy.port });
});

/* ---- fetch over Tor ----------------------------------------------------------------------------------------------------- */

const secured = (raw, host, signal) => new Promise((resolve, reject) => {
  const sock = tls.connect({ socket: raw, host, ...(net.isIP(host) ? {} : { servername: host }), ALPNProtocols: ['http/1.1'] });
  const stop = () => end(signal.reason);
  const end = (err) => { if (signal) signal.removeEventListener('abort', stop); if (err) { sock.destroy(); raw.destroy(); reject(err); } else resolve(sock); };
  sock.once('secureConnect', () => end());
  sock.on('error', (e) => end(failed(e.message, e)));
  if (signal) { signal.addEventListener('abort', stop, { once: true }); if (signal.aborted) stop(); }
});

/** one request on a connection of its own. Resolves node's answer, still unread. */
async function exchange(url, method, headers, body, signal) {
  const secure = url.protocol === 'https:', host = url.hostname.replace(/^\[|\]$/g, ''), raw = await dialTor(host, url.port || (secure ? 443 : 80), { signal });   // regex-ok: address framing
  const sock = secure ? await secured(raw, host, signal) : raw;
  sock.setTimeout(IDLE_MS, () => sock.destroy(new Error('no answer')));
  const h = { accept: '*/*', 'user-agent': 'node', 'accept-encoding': 'gzip, deflate, br', ...Object.fromEntries(headers), host: url.host, connection: 'close' };
  if (body) h['content-length'] = body.length; else if (method === 'POST' || method === 'PUT') h['content-length'] = 0;
  return new Promise((resolve, reject) => {
    let answer = null;
    const request = http.request({ method, path: url.pathname + url.search, headers: h, setHost: false, createConnection: () => sock });
    const stop = () => { if (answer) answer.destroy(signal.reason); request.destroy(); sock.destroy(); reject(signal.reason); };
    if (signal) { signal.addEventListener('abort', stop, { once: true }); sock.once('close', () => signal.removeEventListener('abort', stop)); }
    request.on('response', (r) => { answer = r; resolve(r); });
    request.on('error', (e) => reject(failed(e.message, e)));
    if (signal && signal.aborted) return stop();   // it was given up on while the connection was being made
    request.end(body || undefined);
    return undefined;
  });
}

const DECODE = { gzip: zlib.createGunzip, 'x-gzip': zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress };
function response(answer, url, method, redirected) {
  const status = answer.statusCode, headers = new Headers();
  answer.on('error', () => {});   // an answer nobody reads may still be cut off
  if (status < 200 || status > 599) { answer.destroy(); throw failed(`the server answered ${status}`); }
  for (let i = 0; i < answer.rawHeaders.length; i += 2) headers.append(answer.rawHeaders[i], answer.rawHeaders[i + 1]);
  let body = null;
  if (method === 'HEAD' || status === 204 || status === 205 || status === 304) answer.resume();
  else {
    const decode = DECODE[String(answer.headers['content-encoding'] || '').toLowerCase()];
    body = Readable.toWeb(decode ? pipeline(answer, decode(), () => {}) : answer);
  }
  const out = new Response(body, { status, headers });
  Object.defineProperties(out, { url: { value: url.href }, redirected: { value: redirected }, statusText: { value: answer.statusMessage || '' } });
  return out;
}

/** fetch, through the Tor SOCKS port, redirects and all. Takes what fetch takes. A connection is never made any other way. */
export async function torFetch(input, init = {}) {
  if (!active) throw failed('Tor is not set up');
  const request = new Request(input, init);   // the checking and tidying fetch itself does: address, method, headers, body, redirect
  const signal = init.signal || (input instanceof Request ? input.signal : null);
  if (signal && signal.aborted) throw signal.reason;
  let url = new URL(request.url), method = request.method, redirected = false;
  if (url.protocol === 'data:' || url.protocol === 'blob:') return realFetch(request);   // nothing leaves for these
  const headers = new Headers(request.headers);
  let body = request.body ? Buffer.from(await request.arrayBuffer()) : null;
  for (let hop = 0; ; hop++) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw failed(`${url.protocol} addresses are not fetched`);
    if (url.username || url.password) throw failed('an address with a sign-in in it is not followed');
    const answer = await exchange(url, method, headers, body, signal), status = answer.statusCode, location = answer.headers.location;
    if (![301, 302, 303, 307, 308].includes(status) || !location || request.redirect === 'manual') return response(answer, url, method, redirected);
    answer.destroy();
    if (request.redirect === 'error') throw failed('unexpected redirect');
    if (hop >= MAX_HOPS) throw failed('redirected too many times');
    const next = new URL(location, url);
    if ((status === 303 && method !== 'HEAD') || ((status === 301 || status === 302) && method === 'POST')) { method = 'GET'; body = null; for (const k of ['content-type', 'content-length', 'content-encoding', 'content-language', 'content-location']) headers.delete(k); }
    if (next.origin !== url.origin) for (const k of ['authorization', 'cookie', 'proxy-authorization']) headers.delete(k);
    url = next; redirected = true;
  }
}

/* ---- the guard ----------------------------------------------------------------------------------------------------------- */

// what a call to socket.connect is about to dial
const dialed = (args) => {
  const a = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (a && typeof a === 'object') return a.path ? { path: a.path } : { host: a.host || 'localhost', port: a.port };
  if (typeof a === 'string' && !/^\d+$/.test(a)) return { path: a };   // regex-ok: a port number
  return { host: typeof args[1] === 'string' ? args[1] : 'localhost', port: a };
};
const namesOf = (o) => { const out = new Set(); for (let at = o; at && at !== Object.prototype; at = Object.getPrototypeOf(at)) for (const k of Object.getOwnPropertyNames(at)) out.add(k); return [...out]; };

/** replace the ways this process reaches out, for as long as it runs. Call it before anything that might reach out is loaded. */
export function installTor({ mode, socks = DEFAULT_SOCKS, user = SOCKS_USER, pass = null } = {}) {
  if (active) throw new Error('Tor is already set for this program');
  if (mode !== 'only' && mode !== 'use') throw new Error(`unknown Tor mode "${mode}"`);
  active = Object.freeze({ mode, socks, proxy: parseSocks(socks), user: user || SOCKS_USER, pass: pass || newSocksPass() });
  const only = mode === 'only';
  const byName = (host) => Object.assign(new Error(`${host} is a .onion address: it is reached only through Tor, never looked up or dialed from here`), { code: 'TOR_ONLY' });

  net.Socket.prototype.connect = function connect(...args) {
    const to = dialed(args);
    if (!only && !(to.host && isOnionHost(to.host))) return realConnect.apply(this, args);
    const refused = only ? torOnlyRefusal(to.path ? 'a connection to a local socket' : `a direct connection to ${to.host}:${to.port}`, 'it would not go through Tor') : byName(to.host);
    this.connecting = true;   // so a caller waits for the failure, and does not take the socket for one already open
    process.nextTick(() => this.destroy(refused));
    return this;
  };

  const guardNames = (owner, promised) => {
    for (const k of namesOf(owner)) {
      const real = owner[k];
      if (typeof real !== 'function' || !(k === 'lookup' || k === 'lookupService' || k === 'reverse' || k.startsWith('resolve'))) continue;
      owner[k] = function (...args) {
        if (!only && !isOnionHost(args[0])) return real.apply(this, args);
        const refused = only ? torOnlyRefusal('looking a name up from this computer', 'Tor does the look-up') : byName(args[0]);
        if (promised) return Promise.reject(refused);
        const done = args[args.length - 1];
        if (typeof done !== 'function') throw refused;
        process.nextTick(done, refused);
        return undefined;
      };
    }
  };
  guardNames(dns, false); guardNames(dns.Resolver.prototype, false); guardNames(dns.promises, true); guardNames(dns.promises.Resolver.prototype, true);

  if (only) {
    const no = (what, why) => function refused() { throw torOnlyRefusal(what, why); };
    dgram.createSocket = no('UDP');
    for (const k of ['send', 'sendto', 'connect', 'bind', 'addMembership', 'addSourceSpecificMembership']) if (dgram.Socket.prototype[k]) dgram.Socket.prototype[k] = no('UDP');
    net.Server.prototype.listen = no('listening for connections', 'other devices would connect to this one directly');
    const program = no('starting another program', 'it would not be held to Tor');
    for (const k of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) childProcess[k] = program;
    childProcess.ChildProcess.prototype.spawn = program;
    workers.Worker = class { constructor() { throw torOnlyRefusal('a worker thread', 'it would not be held to Tor'); } };
    if (nodeModule.register) nodeModule.register = no('a module loader hook', 'it runs outside the guard');
    for (const k of ['binding', '_linkedBinding', 'dlopen', 'execve']) if (process[k]) process[k] = no(`process.${k}`, 'it reaches under the guard');
    try { createRequire(import.meta.url)('node:inspector').open = no('the debugger port'); } catch { /* a node built without it */ }
    globalThis.fetch = torFetch;
    for (const k of ['WebSocket', 'WebSocketStream', 'EventSource']) {
      if (k in globalThis) Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: class { constructor() { throw torOnlyRefusal(`a ${k}`, 'it is not made over Tor here'); } } });
    }
  } else {
    globalThis.fetch = (input, init) => {
      let host = ''; try { host = new URL(input instanceof Request ? input.url : input).hostname; } catch { /* fetch says what is wrong with it */ }
      return isOnionHost(host) ? torFetch(input, init) : realFetch(input, init);
    };
  }
  syncBuiltinESMExports();   // so that `import { spawn } from 'node:child_process'` and the like see these too
}
