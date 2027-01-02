// sealed-net.mjs: a connection this page seals itself (TLS, in libcurl.js), carried by the blind pipe (pipe/server.mjs) to a place a browser may not call.
// The other end's certificate is checked here, in the page. The pipe sees who asked, which host, when and how many bytes: never a password or a word of what is read.

// Where relays.mjs lists relays run by different people, or a second pipe is set (EODB_PIPE_SECOND), web sites go through two: this page -> first -> second -> site. The first sees who, and only the second's name. The second sees which site, and only the first's address.
// If either is down it fails: it never goes on with one.
import './pipe-address.js';
import { RELAYS, checked, operators, secondOf, steadyFirst } from './relays.mjs';
import { NOT_OURS, ownHop, relayHop } from './browse-hops.mjs';
import { HOME_OFF, HOME_WORDS, homeThrough } from './home-line.mjs';
import { follow } from './sealed-page.mjs';
// Only our relays and the person's own devices carry their browsing (browse-hops.mjs): a relay that is not on the hand-kept list is refused, however it was set.

const HERE = ['localhost', '127.0.0.1'];
let loaded = null, other = null, inner = null;
export function pipeAddress(at = globalThis.window?.EODB_PIPE_WIDE) {
  let u; try { u = new URL(at || ''); } catch { return ''; }
  if (u.protocol !== 'wss:' && !HERE.includes(u.hostname)) return '';
  return u.href.endsWith('/') ? u.href : `${u.href}/`;
}
const hostOf = (at) => new URL(at).hostname.replace(/\.$/, ''), here = (at) => HERE.includes(hostOf(at));   // regex-ok: the dot a host name may end with
/** the list two relays are chosen from, or null: before it come a second set by hand and a pipe on this computer. Whether this copy's one relay is in the list does not matter: it may have been taken
 * off, and must not then be used alone. A copy that wants its own relay alone says so with an empty list (EODB_RELAYS = []) */
function choice(w) {
  const wide = pipeAddress(w?.EODB_PIPE_WIDE), list = (w?.EODB_RELAYS ?? RELAYS).filter((r) => !r?.soon);
  return wide && !w.EODB_PIPE_SECOND && !here(wide) && operators(list) > 1 ? list : null;
}
/** the relays between this person and a web site: 0, 1 or 2. A second one that is set but is not an address counts, and so does a list with a mistake in it: it fails, and is not passed over.
 * A pipe on this computer is nobody else's, so with a second set by hand that is one */
export const pipes = (w = globalThis.window) => { const wide = pipeAddress(w?.EODB_PIPE_WIDE); return !wide ? 0 : w.EODB_PIPE_SECOND ? (here(wide) ? 1 : 2) : choice(w) ? 2 : relayHop(wide) ? 1 : 0; };

/** is the only pipe on this computer (serve.mjs)? Then sites see this computer's address: nothing is hidden */
export const ownPipe = (w = globalThis.window) => pipes(w) === 1 && !w.EODB_PIPE_SECOND && here(pipeAddress(w.EODB_PIPE_WIDE));
/** a second set by hand; it throws where that is not another relay than the first */
function secondByHand(w, first) {
  const at = pipeAddress(w.EODB_PIPE_SECOND); if (!at) throw new Error('The second relay\u2019s address is not one.'); if (!relayHop(at)) throw new Error(NOT_OURS);
  const by = (x) => (w.EODB_RELAYS ?? RELAYS).find((r) => pipeAddress(r?.at) && hostOf(r.at) === hostOf(x))?.by, both = [first, at].map(by);
  if (hostOf(at) === hostOf(first) || both[0] && both[1] && operators(both.map((b) => ({ by: b }))) < 2) throw new Error('Both relays are run by the same people.');
  return at;
}

/** one copy of the library. Two are used for two pipes, since the pipe it goes through is one setting for the whole copy */
async function copy(get) {
  if (typeof WebAssembly !== 'object') await import('./vendor/pipe/no-wasm.mjs');   // before the library looks
  const { libcurl } = await get();
  await Promise.resolve(libcurl.load_wasm(new URL('./vendor/pipe/libcurl.wasm', import.meta.url).href)).catch(() => { throw new Error('The secure connection could not be prepared.'); });
  libcurl.logger = () => {};   // it would write the addresses of what is read to the console
  return libcurl;
}
async function carrier() {
  const pipe = pipeAddress(); if (!pipe) throw new Error('This copy of Foldbase has no pipe.');
  loaded ||= copy(() => import('./vendor/pipe/libcurl.mjs')).catch((e) => { loaded = null; throw e; });
  const lib = await loaded; lib.set_websocket(pipe); lib.transport = 'wsproxy'; return lib;
}
const HOP_MS = 15000, HOP_PIECE = 12000;   // typed in: how long the second pipe has to answer; the most sent at once inside a line (measured there, 25 Dec 2026)
export const SECOND_DOWN = 'A relay did not answer.';
export const RELAY_DOWN = 'Our relay did not answer. Is Network allowed for Foldbase?', OFFLINE = 'No internet.';
/** why nothing came: the phone, our relay, or (null) the site. The relay is asked only after a failure, at its own /health */
export async function whyNot(pipe = pipeAddress(), { fetch: ask = globalThis.fetch, online = globalThis.navigator?.onLine } = {}) {
  if (online === false) return OFFLINE;
  try { await ask(new URL('health', pipe.replace(/^ws/, 'http')), { cache: 'no-store', signal: AbortSignal.timeout(6000) }); return null; }   // regex-ok: scheme of an address
  catch { return RELAY_DOWN; }
}
export { HOME_OFF, HOME_WORDS };
/** what the inner copy takes for a WebSocket: a line to the second pipe (way() says which, for each new line: { at, down }), itself sealed and carried by the first. It names no origin: that could be
 * a person's own web name, and the second knows the first by its address */
export function hopThrough(outer, way, { ms = HOP_MS, missed = () => {} } = {}) {
  return class Hop {
    CONNECTING = 0; OPEN = 1; CLOSING = 2; CLOSED = 3; readyState = 0;
    constructor(url) {
      const turn = way(), { at } = turn, s = this.line = new outer.CurlWebSocket(at + url.slice(url.lastIndexOf('/') + 1), []);
      const over = (name) => { if (this.readyState === 3) return; this.readyState = 3; clearTimeout(this.timer); this[name]?.({}); };
      // the library says nothing of a line that never opened, and does not put it away
      const tidy = s.cleanup.bind(s); s.cleanup = (e) => { if (s.connected) return tidy(e); if (!s.gone) { s.gone = true; quit(s); } turn.down = e !== 22; if (turn.down) missed(at); over('onerror'); };   // 22: it answered, and would not go there
      this.timer = setTimeout(() => s.cleanup(1), ms);
      s.onopen = () => { clearTimeout(this.timer); if (this.readyState === 3) return tidy(); turn.down = false; this.readyState = 1; this.onopen?.({}); };
      s.onmessage = (d) => { if (typeof d !== 'string') this.onmessage?.({ data: d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) }); };
      s.onclose = () => over('onclose'); s.onerror = () => over('onerror');
    }
    send(d) { const b = d instanceof ArrayBuffer ? new Uint8Array(d) : new Uint8Array(d.buffer ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d); for (let i = 0; i < b.length; i += HOP_PIECE) this.line.send(b.subarray(i, i + HOP_PIECE)); }
    close() { if (this.readyState === 3) return; this.readyState = 3; clearTimeout(this.timer); const s = this.line; if (s.connected) s.close(); else if (!s.gone) { s.gone = true; s.onopen = () => {}; quit(s); } }
  };
}
const REST_MS = 5 * 60_000;   // typed in: how long a second relay that did not answer is left alone while there is another
let entry = null, now = null; const missed = new Map();   // now: the turn of the session at work
/** the copy web sites are read with, and through which second relay: { lib, turn }, without a turn where there is one pipe. From the list, the second is drawn again for each page and kept for it */
async function siteLib({ home = true } = {}) {
  const w = globalThis.window, way = home && homeOf(w, home === 'asked'); if (way) return { lib: await homeLib(way), home: true };
  const list = choice(w);
  if (!list && !w.EODB_PIPE_SECOND) { if (!relayHop(pipeAddress(w.EODB_PIPE_WIDE))) throw new Error(NOT_OURS); return { lib: await carrier() }; }
  let first = pipeAddress(w.EODB_PIPE_WIDE), turn;
  if (list) {
    const from = checked(list); if (!from.every((r) => relayHop(r.at))) throw new Error(NOT_OURS);
    const kept = entry ||= steadyFirst(from); first = kept.at;   // one first until the app is closed, whatever another tab writes: a line under way must never meet a second of its own operator
    turn = { draw() { const t = Date.now(); this.at = secondOf(from, kept, { not: new Set([...missed].filter(([, at]) => t - at < REST_MS).map(([r]) => r)) }).at; } }; turn.draw();
  } else { if (!relayHop(first)) throw new Error(NOT_OURS); turn = { at: secondByHand(w, first) }; }
  const outer = await (first === pipeAddress(w.EODB_PIPE_WIDE) ? carrier() : carrierBy(first));
  inner ||= copy(() => import(new URL('./vendor/pipe/libcurl.mjs?inner', import.meta.url).href)).catch((e) => { inner = null; throw e; });
  const lib = await inner; if (lib.outer !== outer) { lib.outer = outer; lib.set_websocket('wss://second.invalid/'); lib.transport = hopThrough(outer, () => { if (!now) throw new Error('A line of no page.'); return now; }, { missed: (r) => missed.set(r, Date.now()) }); }
  return { lib, turn };
}
/** the person's own computer as the way out (home-line.mjs), where they chose it on this device: window.EODB_HOME = { acct, home, me, own: [keys], sign(text) }, set by the page from
 * their account. Only a device of that account, and only through our relay. Off when this page is on that computer, or the relay is not ours */
export function homeOf(w = globalThis.window, asked = false) {   // `ask`: a computer the page found by itself (own-home.mjs) carries only what the person sends through it
  const h = w?.EODB_HOME, wide = pipeAddress(w?.EODB_PIPE_WIDE); if (!h || (h.ask && !asked) || !wide || here(wide) || !relayHop(wide)) return null;
  const own = typeof h.own === 'function' ? h.own : () => h.own || [];
  return ownHop(h.home, own(), h.me) && typeof h.sign === 'function' ? { relay: wide, acct: h.acct, home: h.home, me: h.me, sign: h.sign, own } : null;
}
export const homeWay = (w = globalThis.window, asked = false) => !!homeOf(w, asked);
let homeCopy = null, homeDown = 0, homeWhy = 'off';
async function homeLib(way) {
  homeCopy ||= copy(() => import(new URL('./vendor/pipe/libcurl.mjs?home', import.meta.url).href)).catch((e) => { homeCopy = null; throw e; });
  const lib = await homeCopy, id = `${way.relay} ${way.acct} ${way.home} ${way.me}`;
  if (lib.homeId !== id) { lib.homeId = id; lib.set_websocket('wss://home.invalid/'); lib.transport = homeThrough({ ...way, missed: (why) => { homeDown = Date.now(); homeWhy = why; } }); }
  return lib;
}
/** a copy of its own for a first relay that is not the one Gmail goes through: the two would change each other's */
async function carrierBy(first) {
  other ||= copy(() => import(new URL('./vendor/pipe/libcurl.mjs?first', import.meta.url).href)).catch((e) => { other = null; throw e; });
  const lib = await other; lib.set_websocket(first); lib.transport = 'wsproxy'; return lib;
}
/** ask; where the second relay did not answer, once more by another. The first stays, and it is never one alone */
async function asked(turn, ask) {
  const by = turn?.at; try { return await ask(); } catch (e) { if (!turn?.draw || !missed.has(by)) throw e; if (turn.at === by) turn.draw(); if (turn.at === by) throw e; return ask(); }
}
/** a session whose lines all go by its own turn: the library opens a line only while one of these two runs */
function sessionOf({ lib, turn }, options) {
  const s = new lib.HTTPSession(options);
  if (turn) for (const k of ['start_request', 'event_loop_func']) { const run = s[k].bind(s); s[k] = (...a) => { const was = now; now = turn; try { return run(...a); } finally { now = was; } }; }
  return s;
}
/** what every site is told of the browser: the same from everybody. The first relay is told the person's real one by the browser itself, so a site told that too could be matched with it. To be renewed now and then */
const BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
/** put a session of the library away. Its own close() forgets every other request, and an ended request leaves its clock running */
function quit(s, tries = 0) {
  if (!s.session_ptr) return;
  if (s.requests_list.length && tries < 50) { for (const r of tries ? [...s.requests_list] : []) s.remove_request_now(r); setTimeout(() => quit(s, tries + 1), 20); return; }
  clearInterval(s.event_loop); s.event_loop = null; s.close();
}
/** a session of its own for one web page (`home`: 'asked' where the person pressed for their own computer): get(url, { signal, accept }) -> Response, redirects not followed; close(). Its cookies live in memory and end with it */
export async function siteSession({ home = true } = {}) {
  const by = await siteLib({ home }), { turn } = by, s = sessionOf(by, { enable_cookies: true }); s.set_connections(8, 6, 2);
  return {
    async get(url, { signal, accept = '*/*' } = {}) {
      if (new URL(url).protocol !== 'https:') throw new Error('Only https addresses.'); signal?.throwIfAborted(); const started = Date.now();
      try { return await asked(turn, () => { signal?.throwIfAborted(); return s.fetch(url, { redirect: 'manual', signal, headers: { 'User-Agent': BROWSER, Accept: accept, 'Accept-Language': globalThis.navigator?.language || 'en' } }); }); }
      catch (e) { signal?.throwIfAborted(); throw new Error(by.home && homeDown >= started ? HOME_WORDS[homeWhy] || HOME_OFF : turn?.down ? SECOND_DOWN : await whyNot() || 'It could not be reached.'); }
    },
    close: () => quit(s),
  };
}
/** a page's words, over the pipe: https only. A session of its own each time, so that a site cannot tell that two readings are one person's */
export async function sealedText(url) {
  if (new URL(url).protocol !== 'https:') throw new Error('Only https addresses.');
  const by = await siteLib(), { turn } = by, s = sessionOf(by), started = Date.now(); s.set_connections(4, 1, 2);
  const line = { get: (u) => asked(turn, () => s.fetch(u, { redirect: 'manual', headers: { 'User-Agent': BROWSER } })).catch(() => { throw new Error(by.home && homeDown >= started ? HOME_WORDS[homeWhy] || HOME_OFF : turn?.down ? SECOND_DOWN : 'Could not connect. Try again.'); }) };
  try {
    const { r } = await follow(line, url, {}, 8);   // the line's own following would go on to an http address, which the pipe does not carry (www.nytimes.com sends its feeds there)
    if (!r.ok) throw new Error(`It answered ${r.status}.`);
    return await r.text();
  } finally { quit(s); }
}
// The library sends one TLS record (16 KB) of what it is given and says nothing of the rest. Measured 25 Dec 2026: 100 KB given at once never arrived; 1.4 MB in pieces of 16,000 did, in 2 s.
const PIECE = 16000;
/** a sealed line to host:port -> { send(bytes), close() }; take(bytes) for what arrives, over() once when it ends */
export async function sealedLine(host, port, take, over) {
  const lib = await carrier();
  return new Promise((resolve, reject) => {
    let open = false, done = false; const end = () => { if (done) return; done = true; if (open) over(); else reject(new Error('Could not connect. Try again.')); };
    const s = new lib.TLSSocket(host, port);
    s.onopen = () => { open = true; resolve({ send: (b) => { for (let i = 0; i < b.length; i += PIECE) s.send(b.subarray(i, i + PIECE)); }, close: () => { done = true; try { s.close(); } catch { /* closed */ } } }); };
    s.onmessage = (b) => take(b); s.onclose = end; s.onerror = end;
    setTimeout(() => { if (!open) { try { s.close(); } catch { /* closed */ } end(); } }, 20000);
  });
}
