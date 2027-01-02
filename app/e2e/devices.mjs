// devices.mjs: separate browsers (contexts of one headless Chrome: no storage in common), a real relay on this computer that writes down what it holds, and the presses that connect and merge two of them. For phone-link.mjs and
// connect-merge.mjs. Nothing reaches the internet.
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startRelay } from '../relay.mjs';
import { CHROME, launch, connect } from './chrome.mjs';

const APP = process.env.APP_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
export async function waitFor(what, fn, ms = 60000) { const end = Date.now() + ms * (Number(process.env.SLOW) || 1);   // SLOW=4: for a loaded machine
   let last; for (;;) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } if (Date.now() > end) throw new Error(`timed out waiting for ${what}: ${String(last)}`); await sleep(150); } }

/** `args`: more switches for Chrome; `env`: for the app server */
export async function start({ args = [], env = {} } = {}) {
  if (!CHROME) { console.log('skipped: no Chrome found. Set CHROME=/path/to/chrome to run this.'); process.exit(0); }
  const dir = await mkdtemp(path.join(tmpdir(), 'e2e-devices-')), profile = path.join(dir, 'profile'), errors = [], wire = [];
  await mkdir(profile);
  const relay = await startRelay({}), relayUrl = relay.url || 'http://127.0.0.1:' + (relay.server || relay).address().port, port = await freePort(), base = 'http://127.0.0.1:' + port + '/';
  // everything said to the relay and by it, for a look at what it could learn
  const srv = relay.server || relay; srv.prependListener?.('request', (q, a) => {
    const row = { at: Date.now(), from: q.socket.remotePort, method: q.method, url: q.url, headers: { ...q.headers }, sent: [] }; wire.push(row); const push = q.push; q.push = function (c, ...r) { if (c) row.sent.push(Buffer.from(c)); return push.call(this, c, ...r); };
  });
  const app = spawn(process.execPath, ['app/serve.mjs', String(port)], { cwd: APP, stdio: 'ignore', env: { ...process.env, EODB_NO_BRIDGES: '1', EODB_BRIDGE_TOKEN: 'e2e-bridge', ...env } });
  await waitFor('the app server', async () => (await fetch(base)).ok, 30000);
  const browser = await launch(profile, { args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--password-store=basic', ...(process.env.LIVE ? [] : ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']), '--window-size=1200,900', ...args] });
  const { send, on } = await connect(browser.version.webSocketDebuggerUrl);
  const cdp = (method, params, sessionId) => { let t; return Promise.race([send(method, params, sessionId), new Promise((_res, rej) => { t = setTimeout(() => rej(new Error('Chrome did not answer ' + method + ' in 120s')), 120000); })]).finally(() => clearTimeout(t)); };
  on((m) => { if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
  const evalIn = async (session, expr) => { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, session); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; };
  /** a fresh browser at `url` */
  async function device(url = base, { name = '', width = 1100, scale = 1, routes, config } = {}) {
    const contextId = (await cdp('Target.createBrowserContext')).browserContextId, { targetId } = await cdp('Target.createTarget', { url: 'about:blank', browserContextId: contextId });
    const tab = (await cdp('Target.attachToTarget', { targetId, flatten: true })).sessionId, ev = (x) => evalIn(tab, x);
    for (const d of ['Runtime', 'Page', 'Network']) await cdp(d + '.enable', {}, tab);
    await cdp('Emulation.setDeviceMetricsOverride', { width, height: 850, deviceScaleFactor: scale, mobile: width < 600 }, tab);
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: (config ?? `window.EODB_ROUTES=${JSON.stringify(routes || ['relay:' + relayUrl])};window.EODB_KEY_RELAY=${JSON.stringify(relayUrl)};window.EODB_PHONE_BASE=${JSON.stringify(base)};`) + `window.__said=[];window.alert=(m)=>window.__said.push(String(m));window.confirm=()=>true;` }, tab);
    await cdp('Page.navigate', { url }, tab);
    const ready = () => waitFor('the app', () => ev('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D'), 90000);
    const titles = () => ev('ENGINE.view().filter((e) => e.op === "doc+").map((e) => e.body.title)');
    const d = { name, tab, ev, ready, titles, base,
      note: (title) => ev(`(() => { const id = uid('d'); return appendQ('doc+', { id, ws: 'w1', title: ${JSON.stringify(title)}, kind: 'note' }).then(() => appendQ('blk+', { doc: id, id: uid('b'), after: null, t: 'p', x: ${JSON.stringify('the words of ' + title)} })).then(() => { D = fold(); return id; }); })()`),
      sees: (title, ms = 90000) => waitFor(`"${title}" on ${name || 'the other device'}`, async () => (await titles()).includes(title), ms),
      offline: (off) => cdp('Network.emulateNetworkConditions', { offline: off, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, tab),
      front: () => cdp('Emulation.setFocusEmulationEnabled', { enabled: true }, tab),   // somebody is looking at this one. Only the first page of a headless Chrome is not `hidden`, and a browser loads no video in a hidden page
      reload: async () => { await cdp('Page.reload', {}, tab); await sleep(500); await ready(); },
      text: () => ev('(document.getElementById("modal")?.classList.contains("on") ? document.getElementById("sheet").innerText : "") + [...document.querySelectorAll(".gcard, body > div form.card")].map((x) => x.innerText).join("|")'),
      where: () => ev('(document.getElementById("sheet")?.innerText || document.body.innerText.slice(0, 500)) + " said: " + JSON.stringify(window.__said)'),
      /** press the button whose words are these, on whatever is on top */
      press: (label) => waitFor(`the button "${label}" on ${name}`, () => ev(`(() => { const b = [...document.querySelectorAll('.gcard button, #modal.on button, body > div form.card button, #main button')].find((x) => x.innerText.trim() === ${JSON.stringify(label)} && x.offsetParent); if (!b) return false; b.click(); return true; })()`)),
      says: (part, ms) => waitFor(`"${part}" on ${name}`, async () => (await d.text()).includes(part), ms),
      /** type into the boxes that ask, and go on */
      type: (sel, ...words) => waitFor(`the box ${sel} on ${name}`, () => ev(`(() => { const L = [...document.querySelectorAll(${JSON.stringify(sel)})]; if (L.length < ${words.length}) return false; ${JSON.stringify(words)}.forEach((w, i) => { L[i].value = w; }); L[0].closest('form').requestSubmit(); return true; })()`)),
      shot: async (file) => { if (!process.env.SHOTS) return; await mkdir(process.env.SHOTS, { recursive: true }); await sleep(400); await writeFile(path.join(process.env.SHOTS, file + '.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' }, tab)).data, 'base64')); },
      close: () => cdp('Target.disposeBrowserContext', { browserContextId: contextId }),
    };
    return d;
  }
  /** the first press on a new device, and something made so that it is kept */
  async function begin(d) { await waitFor('the first screen', () => d.ev('!!document.getElementById("bskip") || (typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D)')); await d.ev('document.getElementById("bskip")?.click()'); await d.ready(); }
  /** `a` shows a code: its address, and the seconds from the press until it is drawn */
  async function showCode(a) {
    const t0 = Date.now(); await a.ev('besideOpen(); 1');
    const url = await waitFor('the code', () => a.ev('BESIDE && BESIDE.short && BESIDE.short.url'), 60000);
    await waitFor('the code drawn', () => a.ev('(document.getElementById("besideshort")?.src || "").startsWith("data:image/svg")')); return { url, seconds: (Date.now() - t0) / 1000 };
  }
  /** what was pressed on `b`, which has just scanned `a`'s code, up to its password box. `made`: the password `a` makes, where it has none yet */
  async function askMine(a, b, made) {
    await b.press('This is mine too'); const said = (d, sel) => waitFor(`the number on ${d.name}`, () => d.ev(`document.querySelector(${JSON.stringify(sel)})?.innerText || ''`), 90000);
    const nb = await said(b, '#sheet #cxnumber'); await waitFor(`the question on ${a.name}`, () => a.ev('!!document.getElementById("cxfig")'), 90000);
    const na = await a.ev('document.getElementById("cxask").innerText'); await a.type('#cxfig', nb.replace(/\D/g, ''));   // na: what the device that showed the code says, which never holds the number
    if (made) await a.type('#sec1, #sec2', made, made); return { na, nb };
  }
  /** the link an older copy of the app makes for an invite, and an introduction still does. People are invited by voice now (spoken-invite.mjs) */
  const linkInvite = async (d, name, x) => (await d.ev(`(async () => { if (!await keepNow()) throw new Error('not saved'); const r = await (await pairsNow()).invite({ name: ${JSON.stringify(name)}, me: myName(), x: ${JSON.stringify(x)} }); talksNow(); msgDraw(); return r.link; })()`));
  const linkInviteHere = async (...a) => (await linkInvite(...a)).replace(/^https?:\/\/[^/]+\//, base);   // regex-ok: an address
  return { base, relay, relayUrl, wire, errors, device, begin, showCode, askMine, linkInvite, linkInviteHere, cdp,
    async stop() { browser.process?.kill(); app.kill(); if (relay.close) await relay.close(); else relay.server.close(); await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}); } };
}
