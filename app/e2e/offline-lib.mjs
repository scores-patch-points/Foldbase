// offline-lib.mjs: what the offline tests share. The network here is really off, not emulated: the app and the relay are reached only through a gate on
// this computer which can be closed (connections refused), made a hole (accepted, never answered) or slowed, and Chrome resolves no other name but
// .local ones, which are answered on the local network only: two browsers find each other by them when they connect straight.
// Chrome's own "offline" switch is not relied on: it does not reach a service worker's fetches.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { launch, connect, openTab } from './chrome.mjs';

export const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const SHAPES = {
  desktop: { width: 1280, height: 800, mobile: false },
  phone: { width: 390, height: 844, mobile: true, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1' },
};

let failed = 0;
export const ok = (name, yes, more = '') => { console.log(`${yes ? 'ok  ' : 'FAIL'} ${name}${more && !yes ? `: ${more}` : ''}`); if (!yes) failed++; return yes; };
export const done = () => { console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0); };

const TYPES = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', webmanifest: 'application/manifest+json', wasm: 'application/wasm' };
/** the app's folder as a static host. `asked` is every path it was asked for */
export async function host() {
  const asked = [];
  const web = http.createServer((req, res) => {
    const u = decodeURIComponent(new URL(req.url, 'http://x').pathname); asked.push(u);
    fs.readFile(path.join(APP, u.replace(/\/$/, '/index.html')), (e, b) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': TYPES[u === '/' ? 'html' : u.split('.').pop()] || 'application/octet-stream', 'cache-control': 'no-cache' }); res.end(b); });
  });
  await new Promise((r) => web.listen(0, '127.0.0.1', r));
  return { port: web.address().port, asked, close: () => { web.closeAllConnections(); web.close(); } };
}

/** a way to a port on this computer whose state the test sets: 'up', 'down', 'hole' or a number of ms each answer is late by */
export async function gate(target) {
  let mode = 'up'; const socks = new Set();
  const keep = (s) => { socks.add(s); s.on('close', () => socks.delete(s)); s.on('error', () => s.destroy()); };
  const server = net.createServer((c) => {
    keep(c);
    if (mode === 'hole') { c.resume(); return; }
    const up = net.connect(target, '127.0.0.1'); keep(up); c.pipe(up);
    up.on('data', (d) => { if (typeof mode === 'number') setTimeout(() => c.writable && c.write(d), mode); else if (mode === 'up') c.write(d); });
    up.on('end', () => setTimeout(() => c.end(), typeof mode === 'number' ? mode + 5 : 0)); c.on('close', () => up.destroy());
  });
  const listen = (p) => new Promise((r) => server.listen(p, '127.0.0.1', r));
  await listen(0);
  const port = server.address().port;
  return {
    port, url: `http://127.0.0.1:${port}`,
    async set(next) {
      const was = mode; mode = next;
      for (const s of socks) s.destroy();
      if (next === 'down' && server.listening) await new Promise((r) => server.close(r));
      else if (was === 'down' && next !== 'down') await listen(port);
    },
    close() { for (const s of socks) s.destroy(); if (server.listening) server.close(); },
  };
}

/** a person's browser with its own profile (kept: closing and opening it again is a cold start). No name but 127.0.0.1 resolves. */
export async function browser(profile, { shape = 'desktop', routes = null, downloads = null, args = [] } = {}) {
  const b = await launch(profile, { args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE *.local', '--disable-background-networking', '--disable-component-update', ...args] });
  fs.rmSync(path.join(profile, 'DevToolsActivePort'), { force: true });
  const cdp = await connect(b.version.webSocketDebuggerUrl), s = await openTab(cdp), requests = [], errors = [], failures = new Map();
  cdp.on((m) => {
    if (m.sessionId !== s) return;
    if (m.method === 'Network.requestWillBeSent') { requests.push(m.params.request.url); failures.set(m.params.requestId, m.params.request.url); }
    if (m.method === 'Network.webSocketCreated') requests.push(m.params.url);
    if (m.method === 'Network.loadingFailed') requests.push(`FAILED ${failures.get(m.params.requestId)} ${m.params.errorText}`);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Page.javascriptDialogOpening') cdp.send('Page.handleJavaScriptDialog', { accept: true }, s).catch(() => {});
  });
  for (const d of ['Page', 'Runtime', 'Network', 'DOM']) await cdp.send(`${d}.enable`, {}, s);
  const v = SHAPES[shape];
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: v.width, height: v.height, deviceScaleFactor: 1, mobile: v.mobile }, s);
  if (v.mobile) { await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true }, s); await cdp.send('Emulation.setUserAgentOverride', { userAgent: v.ua, platform: 'iPhone' }, s); }
  if (routes) await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.EODB_ROUTES=${JSON.stringify(routes)};` }, s);
  if (downloads) await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  const run = async (expression, ms = 60000) => { let t; const r = await Promise.race([cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s), new Promise((_, no) => { t = setTimeout(() => no(new Error(`the page did not answer in ${ms} ms: ${expression.slice(0, 80)}`)), ms); })]).finally(() => clearTimeout(t)); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const until = async (expression, ms = 60000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { if (await run(expression, Math.max(1000, end - Date.now())).catch(() => false)) return true; } return false; };
  const go = async (url) => { await cdp.send('Page.navigate', { url }, s); };
  const reload = async () => { await run('window.__old=1'); await cdp.send('Page.reload', {}, s); await until('!window.__old', 60000); };
  const close = async () => { await cdp.send('Browser.close').catch(() => {}); cdp.close(); await new Promise((r) => { if (b.process.exitCode !== null) return r(); const t = setTimeout(() => { b.process.kill(); r(); }, 5000); b.process.on('exit', () => { clearTimeout(t); r(); }); }); };
  return { cdp, s, run, until, go, reload, close, requests, errors };
}

/** the app is up: a space open and drawn */
export const READY = 'typeof D!=="undefined" && !!D && !!window.ENGINE && !document.querySelector(".bootwrap")';
