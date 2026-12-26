// drive-html.mjs: Foldbase.html in their Drive, on the real screens in headless Chrome with Drive stood in for inside the page: the app puts the file
// together and sends it, the saved file opens from disk with the code, and "Open with Foldbase" opens it from the site. Prints the file's size.
//
//   node app/e2e/drive-html.mjs
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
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
const dir = await mkdtemp(path.join(tmpdir(), 'e2e-drive-')), profile = path.join(dir, 'profile');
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
  const device = async (url, before = '') => {
    const { browserContextId } = await cdp('Target.createBrowserContext');
    const { targetId } = await cdp('Target.createTarget', { url: 'about:blank', browserContextId });
    const tab = (await cdp('Target.attachToTarget', { targetId, flatten: true })).sessionId, ev = (x) => evalIn(tab, x);
    await cdp('Runtime.enable', {}, tab); await cdp('Page.enable', {}, tab);
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.EODB_ROUTES=[];window.__said=[];window.alert=(m)=>window.__said.push(String(m));window.confirm=()=>true;` + before }, tab);
    await cdp('Page.navigate', { url }, tab);
    return { tab, ev };
  };
  const ready = (d) => waitFor('the app', () => d.ev('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D'), 120000);
  const seen = (d) => waitFor('the note', async () => (await d.ev('ENGINE.view().filter((e) => e.op === "doc+").map((e) => e.body.title)')).includes('note from the computer'), 90000);
  const site = 'http://127.0.0.1:' + port + '/';
  // Drive, inside the page: keeps what is sent
  const DRIVE = `(() => { const real = window.fetch.bind(window); window.__drive = { text: null, sends: 0 };
    window.fetch = async (u, o = {}) => { const s = String(u && u.url || u);
      if (!s.startsWith('https://www.googleapis.com/')) return real(u, o);
      if (s.includes('/upload/') && o.method !== 'PUT') return new Response('{}', { headers: { location: 'https://www.googleapis.com/upload/session' } });
      if (o.method === 'PUT') { __drive.text = new TextDecoder().decode(o.body); __drive.sends++; return Response.json({ id: 'drivefile000001' }); }
      if (s.includes('fields=ownedByMe')) return Response.json({ ownedByMe: true });
      if (s.includes('alt=media')) return new Response(window.__given || __drive.text);
      return Response.json({ files: __drive.text ? [{ id: 'drivefile000001' }] : [] }); }; })();`;
  const a = await device(site, DRIVE);
  await waitFor('the first screen', () => a.ev('!!document.getElementById("bskip") || (typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D)')); await a.ev('document.getElementById("bskip")?.click()'); await ready(a);
  await a.ev(`appendQ('doc+', { id: 'dv1', ws: 'w1', title: 'note from the computer', kind: 'note' }).then(() => 1)`);
  where = () => a.ev('(document.getElementById("sheet")?.innerText || "") + " " + DHTML.said + " said: " + JSON.stringify(window.__said)');
  await a.ev(`sessionStorage.setItem('eodb-google-token', JSON.stringify({ token: 'T', until: Date.now() + 3600000, address: 'me@gmail.com' })); keepNow().then(() => driveHtmlStart()).then(() => 1)`);
  const file = await a.ev('__drive.text'), code = await a.ev('document.getElementById("dhtmlcode")?.value || document.getElementById("dhtmlcode")?.textContent || ""');
  ok('the file is made and sent, and the code is shown', !!file && code.startsWith('FBRK'), await where());
  say(`Foldbase.html: ${(file.length / 1048576).toFixed(1)} MB`);
  ok('the code is not in the file', !file.includes(code));
  await a.ev('driveHtmlRun(' + JSON.stringify(code) + ').then(() => 1)'); ok('sent again over the same one', await a.ev('__drive.sends === 2 && dhtmlState().id === "drivefile000001"'));
  const saved = path.join(dir, 'Foldbase.html'); await writeFile(saved, file);
  const b = await device(pathToFileURL(saved).href);
  where = () => b.ev('JSON.stringify([document.body.innerText.slice(0, 300), typeof ENGINE, typeof ENGINE !== "undefined" && !!ENGINE, typeof D !== "undefined" && !!D, String(window.__ENGINE_ERROR && window.__ENGINE_ERROR.message), window.EODB_PORTABLE && window.EODB_PORTABLE.failed, window.__said, document.getElementById("phr-say")?.textContent])');
  await waitFor('the code box', () => b.ev('!!document.getElementById("phr-key")'), 120000);
  ok('the saved file asks for the code only, and says Google sign-in does not work there', await b.ev('!document.getElementById("phr-file") && document.getElementById("phr-start").innerText.includes("Google sign-in does not work")'));
  await b.ev(`document.getElementById('phr-key').value = ${JSON.stringify(code)}; document.getElementById('phr-open').click()`);
  await ready(b); await seen(b); ok('the saved file opens from disk with the code', true);
  const state = encodeURIComponent(JSON.stringify({ action: 'open', ids: ['drivefile000001'] }));
  const c = await device(site + '?gapp=4242-mine.apps.googleusercontent.com&state=' + state, `sessionStorage.setItem('c-file', '');` + DRIVE);
  where = () => c.ev('document.body.innerText.slice(0, 400)');
  await waitFor('the sign-in button', () => c.ev('!!document.getElementById("dgo")'), 90000);
  await c.ev(`window.__given = ${JSON.stringify(file)}; window.EODB_GMAIL = { ...window.EODB_GMAIL, signInWeb: (o) => { window.__scope = o.scope; return { done: Promise.resolve({ token: 'T' }), cancel() {} }; } }; document.getElementById('dgo').click()`);
  await waitFor('the code box', () => c.ev('!document.getElementById("dcode").hidden'), 60000);
  ok('it asks Google for that file only', await c.ev('window.__scope === "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.install"'));
  await c.ev(`document.getElementById('dkey').value = 'FBRK-WRONG'; document.getElementById('dopen').click()`);
  await waitFor('the refusal', () => c.ev('document.getElementById("dsays").textContent.startsWith("That code did not")'));
  await c.ev(`document.getElementById('dkey').value = ${JSON.stringify(code)}; document.getElementById('dopen').click()`);
  await sleep(1500); await ready(c); await seen(c); ok('Open with Foldbase opens it on the site with the code', true);
  ok('no page errors', !errors.length, errors.slice(0, 3).join(' | '));
} catch (e) { failed++; say('errors: ' + errors.slice(0, 5).join(' | ')); say('FAIL the run finished \u2014 ' + e.message + ' || ' + (await where().catch(() => ''))); }
finally {
  chrome?.kill(); app?.kill(); if (relay) { if (relay.close) await relay.close(); else relay.server.close(); }
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  say(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0);
}
