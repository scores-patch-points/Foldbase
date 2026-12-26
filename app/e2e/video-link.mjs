// video-link.mjs: "By screen" (Other ways), with no relay: the screen shows one still code, then a moving one, and a second fresh device reads it through its
// camera (a canvas standing in, fed with pictures of the first device's screen) is asked for the Foldbase password, and ends up with the note and the file. Prints the bytes per second.
//
//   node app/e2e/video-link.mjs            (SHOTS=<folder> keeps screenshots)
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startRelay } from '../relay.mjs';
import { CHROME, launch, connect, openTab } from './chrome.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const say = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!CHROME) { say('skipped: no Chrome found. Set CHROME=/path/to/chrome to run this.'); process.exit(0); }
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function waitFor(what, fn, ms = 60000) { const end = Date.now() + ms; let last; for (;;) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } if (Date.now() > end) throw new Error(`timed out waiting for ${what}: ${String(last)}`); await sleep(150); } }

let failed = 0, errors = [];   // out here: the catch below reads it
const ok = (name, pass, detail = '') => { if (!pass) failed++; say((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' \u2014 ' + detail : '')); };
const dir = await mkdtemp(path.join(tmpdir(), 'e2e-video-')), profile = path.join(dir, 'profile');
let app, chrome, relay, where = async () => '';
try {
  await mkdir(profile);
  relay = await startRelay({});
  const relayUrl = relay.url || 'http://127.0.0.1:' + (relay.server || relay).address().port;
  const port = await freePort();
  app = spawn(process.execPath, ['app/serve.mjs', String(port)], { cwd: APP, stdio: 'ignore', env: { ...process.env, EODB_NO_BRIDGES: '1', EODB_BRIDGE_TOKEN: 'e2e-bridge' } });
  await waitFor('the app server', async () => (await fetch('http://127.0.0.1:' + port + '/')).ok, 30000);
  const browser = await launch(profile, { args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--password-store=basic', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost', '--window-size=1200,900'] });
  chrome = browser.process;
  const { send, on } = await connect(browser.version.webSocketDebuggerUrl);
  const cdp = (method, params, sessionId) => { let t; return Promise.race([send(method, params, sessionId), new Promise((_res, rej) => { t = setTimeout(() => rej(new Error('Chrome did not answer ' + method + ' in 90s')), 90000); })]).finally(() => clearTimeout(t)); };
  on((m) => { if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
  const evalIn = async (session, expr) => { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, session); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; };
  const context = async () => (await cdp('Target.createBrowserContext')).browserContextId;
  const device = async (url, before = '') => {
    const { targetId } = await cdp('Target.createTarget', { url: 'about:blank', browserContextId: await context() });
    const tab = (await cdp('Target.attachToTarget', { targetId, flatten: true })).sessionId, ev = (x) => evalIn(tab, x);
    await cdp('Runtime.enable', {}, tab); await cdp('Page.enable', {}, tab); await cdp('Network.enable', {}, tab);
    await cdp('Network.setBlockedURLs', { urls: ['*/pair/*'] }, tab);   // no relay to leave a short code at
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.EODB_ROUTES=[];window.EODB_PHONE_BASE=${JSON.stringify('http://127.0.0.1:' + port + '/')};window.__said=[];window.alert=(m)=>window.__said.push(String(m));window.confirm=()=>true;` + before }, tab);
    await cdp('Page.navigate', { url }, tab);
    return { tab, ev };
  };
  const ready = (d) => waitFor('the app', () => d.ev('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D'), 120000);
  const a = await device('http://127.0.0.1:' + port + '/');
  await waitFor('the first screen', () => a.ev('!!document.getElementById("bskip") || (typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D)')); await a.ev('document.getElementById("bskip")?.click()'); await ready(a);
  await a.ev(`appendQ('doc+', { id: 'dv1', ws: 'w1', title: 'note from the computer', kind: 'note' }).then(() => 1)`);
  await a.ev(`(async () => { const b = new Uint8Array(60000); for (let i = 0; i < b.length; i += 65000) crypto.getRandomValues(b.subarray(i, i + 65000)); const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join(''); ENGINE.blobs.put(h, b, 'application/octet-stream'); ENGINE.append('file+', { ws: 'w1', hash: h, name: 'sixty.bin', size: b.length, type: 'application/octet-stream', at: 'now' }); await ENGINE.settle(); return 1; })()`);
  where = () => a.ev('(document.getElementById("sheet")?.innerText || "") + " said: " + JSON.stringify(window.__said)');
  await a.ev('keepNow().then(() => 1)'); await a.ev('videoOpen(); 1');
  const typed = (d, ...w) => waitFor('the password box', () => d.ev(`(() => { const L = [...document.querySelectorAll('#sec1, #sec2')]; if (L.length < ${w.length}) return false; ${JSON.stringify(w)}.forEach((x, i) => { L[i].value = x; }); L[0].closest('form').requestSubmit(); return true; })()`), 90000);
  await typed(a, 'nine patient otters', 'nine patient otters');
  await waitFor('the moving code', () => a.ev('(document.getElementById("videosays")?.textContent || "").startsWith("Keep this up")'), 90000);
  ok('the screen code shows once the password is made', await a.ev('!!document.getElementById("videoqr") && !document.getElementById("besideshort")'));
  const shot = () => a.ev('document.getElementById("videoqr").toDataURL("image/png")');
  // the first code is still and is what a phone's camera opens
  await a.ev('window.__shot = document.getElementById("videoqr").toDataURL()'); await sleep(1500);
  ok('the first code holds still', await a.ev('window.__shot === document.getElementById("videoqr").toDataURL()'));
  if (process.env.SHOTS) { await mkdir(process.env.SHOTS, { recursive: true }); await writeFile(path.join(process.env.SHOTS, 'video-first.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' }, a.tab)).data, 'base64')); }
  const camera = `window.__cam = document.createElement('canvas'); __cam.width = __cam.height = 1000; navigator.mediaDevices.getUserMedia = async () => { const g = __cam.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 1000, 1000); return __cam.captureStream(30); };
    window.__see = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => { __cam.getContext('2d').drawImage(i, 0, 0, 1000, 1000); ok(1); }; i.src = src; });`;
  const blank = await device('http://127.0.0.1:' + port + '/', camera);
  await waitFor('the second page', () => blank.ev('!!document.head && document.readyState === "complete"'));
  await blank.ev(`new Promise((ok) => { const s = document.createElement('script'); s.src = './vendor/jsqr/jsQR.js'; s.onload = () => ok(1); document.head.appendChild(s); })`);
  const link = await blank.ev(`new Promise((ok) => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0); ok(jsQR(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height)?.data || ''); }; i.src = ${JSON.stringify(await shot())}; })`);
  ok('the still code is an address with the key after the #', /#v=[0-9a-f]{64}$/.test(link), link.slice(0, 40));   // regex-ok: our own link format
  const b = await device(link, camera);
  where = () => b.ev('document.body.innerText.slice(0, 400) + " said: " + JSON.stringify(window.__said)');
  await waitFor('the camera screen', () => b.ev('!!document.getElementById("vgo")'), 90000);
  ok('the camera waits for a press', await b.ev('document.getElementById("vvideo").hidden'));
  await b.ev('document.getElementById("vgo").click()');
  const t0 = Date.now(); let pumped = 0, bytes = 0, done = false;
  while (!done && Date.now() - t0 < 200000) {
    const src = await shot(); pumped++;
    try { done = await b.ev(`(window.__see ? __see(${JSON.stringify(src)}) : 0), !document.getElementById('vsays') || document.getElementById('vsays').textContent.startsWith('Opening') || !!document.getElementById('sec1')`); } catch { done = true; }   // it reloads into the new Foldbase
  }
  const took = (Date.now() - t0) / 1000;
  await typed(b, 'nine loud otters!!'); await waitFor('a no', async () => (await b.ev('document.getElementById("vsays")?.textContent || ""')).includes('not the password') || (await b.ev('!!document.getElementById("sec1")')), 60000);
  ok('a wrong password opens nothing', !(await b.ev('typeof ENGINE !== "undefined" && !!ENGINE && ENGINE.view().some((e) => e.op === "doc+" && e.body.title === "note from the computer")')));
  await typed(b, 'nine patient otters');
  await ready(b);
  await waitFor('the note on the new device', async () => (await b.ev('ENGINE.view().filter((e) => e.op === "doc+").map((e) => e.body.title)')).includes('note from the computer'), 60000);
  bytes = await b.ev('ENGINE.view().filter((e) => e.op === "file+").reduce((n, e) => n + (ENGINE.blobs.get(e.body.hash)?.bytes.length || 0), 0)');
  ok('the note and the file arrived', bytes === 60000, String(bytes));
  const sent = await a.ev('window.EODB_VIDEO_SENT');
  say(`sent ${sent.bytes} sealed bytes in ${sent.frames} blocks: ${((sent.bytes / Math.max(1, took - 8)) / 1024).toFixed(1)} KB/s once the moving code started (10 codes a second)`);
  say(`read through the camera in ${took.toFixed(1)} s, ${pumped} pictures shown to it (${(pumped / took).toFixed(1)} a second); 60000 bytes of file: ${(60000 / took / 1024).toFixed(1)} KB/s of file, including the first still seconds`);
  ok('no page errors', !errors.length, errors.slice(0, 3).join(' | '));
} catch (e) { failed++; say('errors: ' + errors.slice(0, 5).join(' | ')); say('FAIL the run finished \u2014 ' + e.message + ' || ' + (await where().catch(() => ''))); }
finally {
  chrome?.kill(); app?.kill(); if (relay) { if (relay.close) await relay.close(); else relay.server.close(); }
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  say(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0);
}
