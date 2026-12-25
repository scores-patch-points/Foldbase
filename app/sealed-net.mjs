// sealed-net.mjs: a connection this page seals itself (TLS, in libcurl.js), carried by the blind pipe (pipe/server.mjs) to a place a browser may not call.
// The other end's certificate is checked here, in the page. The pipe sees who asked, which host, when and how many bytes: never a password or a word of what is read.
import './pipe-address.js';

let loaded = null, pages = null;
export function pipeAddress(at = globalThis.window?.EODB_PIPE_WIDE) {
  let u; try { u = new URL(at || ''); } catch { return ''; }
  if (u.protocol !== 'wss:' && !['localhost', '127.0.0.1'].includes(u.hostname)) return '';
  return u.href.endsWith('/') ? u.href : `${u.href}/`;
}
async function carrier() {
  const pipe = pipeAddress(); if (!pipe) throw new Error('This copy of Foldbase has no pipe.');
  loaded ||= (async () => {
    const { libcurl } = await import('./vendor/pipe/libcurl.mjs');
    await new Promise((resolve, reject) => {
      document.addEventListener('libcurl_load', () => resolve(), { once: true });
      document.addEventListener('libcurl_abort', () => reject(new Error('The secure connection could not be prepared.')), { once: true });
      libcurl.load_wasm(new URL('./vendor/pipe/libcurl.wasm', import.meta.url).href);
    });
    return libcurl;
  })().catch((e) => { loaded = null; throw e; });
  const lib = await loaded; lib.set_websocket(pipe); lib.transport = 'wsproxy'; return lib;
}
/** a page's words, over the pipe: https only */
export async function sealedText(url) {
  if (new URL(url).protocol !== 'https:') throw new Error('Only https addresses.');
  const lib = await carrier();
  if (!pages) { pages = new lib.HTTPSession(); pages.set_connections(8, 1, 4); }   // one for all pages, keeping one finished connection: each one kept holds one of this address's places in the pipe
  const r = await pages.fetch(url, { redirect: 'follow' }).catch(() => { throw new Error('Could not connect. Try again.'); });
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
