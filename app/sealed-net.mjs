// sealed-net.mjs: a connection this page seals itself (TLS, in libcurl.js), carried by the blind pipe (pipe/server.mjs) to a place a browser may not call.
// The other end's certificate is checked here, in the page. The pipe sees who asked, which host, when and how many bytes: never a password or a word of what is read.

// With a second pipe set (EODB_PIPE_SECOND) web sites go through both: this page -> first -> second -> site. The first sees who, and only the second's name. The second sees which site, and only the first's address.
// If either is down it fails: it never goes on with one.
import './pipe-address.js';

const HERE = ['localhost', '127.0.0.1'];
let loaded = null, inner = null, pages = null;
export function pipeAddress(at = globalThis.window?.EODB_PIPE_WIDE) {
  let u; try { u = new URL(at || ''); } catch { return ''; }
  if (u.protocol !== 'wss:' && !HERE.includes(u.hostname)) return '';
  return u.href.endsWith('/') ? u.href : `${u.href}/`;
}
/** the pipes a web site is reached through: 0, 1 or 2. A second one that is set but is not an address counts: it fails, and is not passed over */
export const pipes = (w = globalThis.window) => (!pipeAddress(w?.EODB_PIPE_WIDE) ? 0 : w?.EODB_PIPE_SECOND ? 2 : 1);

/** is the only pipe on this computer (serve.mjs)? Then sites see this computer's address: nothing is hidden */
export const ownPipe = (w = globalThis.window) => pipes(w) === 1 && HERE.includes(new URL(pipeAddress(w.EODB_PIPE_WIDE)).hostname);

/** one copy of the library. Two are used for two pipes, since the pipe it goes through is one setting for the whole copy */
async function copy(module) {
  const { libcurl } = await module;
  await Promise.resolve(libcurl.load_wasm(new URL('./vendor/pipe/libcurl.wasm', import.meta.url).href)).catch(() => { throw new Error('The secure connection could not be prepared.'); });
  libcurl.logger = () => {};   // it would write the addresses of what is read to the console
  return libcurl;
}
async function carrier() {
  const pipe = pipeAddress(); if (!pipe) throw new Error('This copy of Foldbase has no pipe.');
  loaded ||= copy(import('./vendor/pipe/libcurl.mjs')).catch((e) => { loaded = null; throw e; });
  const lib = await loaded; lib.set_websocket(pipe); lib.transport = 'wsproxy'; return lib;
}
const HOP_MS = 15000, HOP_PIECE = 12000;   // typed in: how long the second pipe has to answer; the most sent at once inside a line (measured there, 25 Dec 2026)
export const SECOND_DOWN = 'The second relay did not answer.';
/** what the inner copy takes for a WebSocket: a line to the second pipe, itself sealed and carried by the first */
export function hopThrough(outer, second, { origin = globalThis.location?.origin, ms = HOP_MS } = {}) {
  return class Hop {
    CONNECTING = 0; OPEN = 1; CLOSING = 2; CLOSED = 3; readyState = 0;
    constructor(url) {
      const s = this.line = new outer.CurlWebSocket(second + url.slice(url.lastIndexOf('/') + 1), [], { headers: { Origin: origin } });
      const over = (name) => { if (this.readyState === 3) return; this.readyState = 3; clearTimeout(this.timer); this[name]?.({}); };
      // the library says nothing of a line that never opened, and does not put it away
      const tidy = s.cleanup.bind(s); s.cleanup = (e) => { if (s.connected) return tidy(e); if (!s.gone) { s.gone = true; quit(s); } Hop.down = e !== 22; over('onerror'); };   // 22: it answered, and would not go there
      this.timer = setTimeout(() => s.cleanup(1), ms);
      s.onopen = () => { clearTimeout(this.timer); if (this.readyState === 3) return tidy(); Hop.down = false; this.readyState = 1; this.onopen?.({}); };
      s.onmessage = (d) => { if (typeof d !== 'string') this.onmessage?.({ data: d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) }); };
      s.onclose = () => over('onclose'); s.onerror = () => over('onerror');
    }
    send(d) { const b = d instanceof ArrayBuffer ? new Uint8Array(d) : new Uint8Array(d.buffer ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d); for (let i = 0; i < b.length; i += HOP_PIECE) this.line.send(b.subarray(i, i + HOP_PIECE)); }
    close() { if (this.readyState === 3) return; this.readyState = 3; clearTimeout(this.timer); const s = this.line; if (s.connected) s.close(); else if (!s.gone) { s.gone = true; s.onopen = () => {}; quit(s); } }
  };
}
/** the copy web sites are read with: through the one pipe, or through both */
async function siteLib() {
  if (pipes() < 2) return carrier();
  const second = pipeAddress(globalThis.window.EODB_PIPE_SECOND); if (!second) throw new Error('The second relay\u2019s address is not one.');
  const outer = await carrier();
  inner ||= copy(import(new URL('./vendor/pipe/libcurl.mjs?inner', import.meta.url).href)).catch((e) => { inner = null; throw e; });
  const lib = await inner; if (lib.second !== second) { lib.second = second; lib.set_websocket('wss://second.invalid/'); lib.transport = hopThrough(outer, second); }
  return lib;
}
/** put a session of the library away. Its own close() forgets every other request, and an ended request leaves its clock running */
function quit(s, tries = 0) {
  if (!s.session_ptr) return;
  if (s.requests_list.length && tries < 50) { for (const r of tries ? [...s.requests_list] : []) s.remove_request_now(r); setTimeout(() => quit(s, tries + 1), 20); return; }
  clearInterval(s.event_loop); s.event_loop = null; s.close();
}
/** a session of its own for one web page: get(url, { signal, accept }) -> Response, redirects not followed; close(). Its cookies live in memory and end with it */
export async function siteSession() {
  const lib = await siteLib(), s = new lib.HTTPSession({ enable_cookies: true }); s.set_connections(8, 6, 2);
  return {
    async get(url, { signal, accept = '*/*' } = {}) {
      if (new URL(url).protocol !== 'https:') throw new Error('Only https addresses.'); signal?.throwIfAborted();
      try { return await s.fetch(url, { redirect: 'manual', signal, headers: { Accept: accept, 'Accept-Language': globalThis.navigator?.language || 'en' } }); }
      catch (e) { signal?.throwIfAborted(); throw new Error(lib.transport?.down ? SECOND_DOWN : 'It could not be reached.'); }
    },
    close: () => quit(s),
  };
}
/** a page's words, over the pipe: https only */
export async function sealedText(url) {
  if (new URL(url).protocol !== 'https:') throw new Error('Only https addresses.');
  const lib = await siteLib();
  if (pages?.lib !== lib) { pages = new lib.HTTPSession(); pages.lib = lib; pages.set_connections(8, 1, 4); }   // one for all pages, keeping one finished connection: each one kept holds one of this address's places in the pipe
  const r = await pages.fetch(url, { redirect: 'follow' }).catch(() => { throw new Error(lib.transport?.down ? SECOND_DOWN : 'Could not connect. Try again.'); });
  if (!r.ok) throw new Error(`It answered ${r.status}.`);
  return r.text();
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
