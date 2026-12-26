// phone-link.mjs: "Add my phone" by one code, two fresh devices and NO Google at all, on the real screens in headless Chrome: the first shows the code (the address a phone's camera
// opens), the second opens it, and a note made on either appears on the other: at once, after both reload, and after one was offline when it was written. Then again with a Google
// key held, which rides with the same code. Prints the seconds each took. The relay is the real one (relay.mjs) on this computer. Nothing reaches Google or the internet.
//
//   node app/e2e/phone-link.mjs            (SHOTS=<folder> keeps screenshots)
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
const dir = await mkdtemp(path.join(tmpdir(), 'e2e-phone-')), profile = path.join(dir, 'profile');
let app, chrome, relay, where = async () => '';
try {
  await mkdir(profile);
  relay = await startRelay({});
  const relayUrl = relay.url || 'http://127.0.0.1:' + (relay.server || relay).address().port;
  const port = await freePort();
  app = spawn(process.execPath, ['app/serve.mjs', String(port)], { cwd: APP, stdio: 'ignore', env: { ...process.env, EODB_NO_BRIDGES: '1', EODB_BRIDGE_TOKEN: 'e2e-bridge' } });
  await waitFor('the app server', async () => (await fetch('http://127.0.0.1:' + port + '/')).ok, 30000);
  const browser = await launch(profile, { args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--password-store=basic', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost', '--window-size=1200,900'] });
  chrome = browser.process;
  const { send, on } = await connect(browser.version.webSocketDebuggerUrl);
  const cdp = (method, params, sessionId) => { let t; return Promise.race([send(method, params, sessionId), new Promise((_res, rej) => { t = setTimeout(() => rej(new Error('Chrome did not answer ' + method + ' in 90s')), 90000); })]).finally(() => clearTimeout(t)); };
  on((m) => { if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
  const evalIn = async (session, expr) => { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, session); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; };
  const KEY = { clientId: '4242-mine.apps.googleusercontent.com', clientSecret: 'GOCSPX-not-real-e2e' };
  const secs = (t0) => ((Date.now() - t0) / 1000).toFixed(1) + ' s';
  async function pair(tag, key) {
    const context = async () => (await cdp('Target.createBrowserContext')).browserContextId;
    const device = async (url, contextId) => {
      const { targetId } = await cdp('Target.createTarget', { url: 'about:blank', browserContextId: contextId });
      const tab = (await cdp('Target.attachToTarget', { targetId, flatten: true })).sessionId, ev = (x) => evalIn(tab, x);
      await cdp('Runtime.enable', {}, tab); await cdp('Page.enable', {}, tab); await cdp('Network.enable', {}, tab);
      await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.EODB_ROUTES=[${JSON.stringify('relay:' + relayUrl)}];window.EODB_KEY_RELAY=${JSON.stringify(relayUrl)};window.EODB_PHONE_BASE=${JSON.stringify('http://127.0.0.1:' + port + '/')};window.__said=[];window.alert=(m)=>window.__said.push(String(m));window.confirm=()=>true;` }, tab);
      await cdp('Page.navigate', { url }, tab);
      const ready = () => waitFor('the app', () => ev('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D'), 90000);
      const titles = () => ev('ENGINE.view().filter((e) => e.op === "doc+").map((e) => e.body.title)');
      let n = 0;
      const note = (title) => ev(`appendQ('doc+', { id: 'd${tag}${Math.floor(Math.random() * 1e9)}', ws: 'w1', title: ${JSON.stringify(title)}, kind: 'note' }).then(() => { D = fold(); return 1; })`);
      const sees = (title) => waitFor(`"${title}" on the other device`, async () => (await titles()).includes(title), 90000);
      const offline = (off) => cdp('Network.emulateNetworkConditions', { offline: off, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, tab);
      const reload = async () => { await cdp('Page.reload', {}, tab); await sleep(500); await ready(); };
      return { tab, ev, ready, titles, note, sees, offline, reload };
    };
    const a = await device('http://127.0.0.1:' + port + '/', await context());
    await waitFor('the first screen', () => a.ev('!!document.getElementById("bskip") || (typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D)')); await a.ev('document.getElementById("bskip")?.click()'); await a.ready();
    await a.note(tag + ' before');
    if (key) await a.ev(`gkeyKeep(${JSON.stringify(key)}).then(() => 1)`);
    where = () => a.ev('(document.getElementById("sheet")?.innerText || "") + " said: " + JSON.stringify(window.__said)');
    await a.ev('keepNow().then(() => 1)'); await a.ev('window.askFor = async () => "My phone"; besideOpen(); 1');
    const url = await waitFor('the code', () => a.ev('BESIDE && BESIDE.short && BESIDE.short.url'), 60000);
    await waitFor('the code drawn', () => a.ev('(document.getElementById("besideshort")?.src || "").startsWith("data:image/svg")'));
    if (process.env.SHOTS) { await mkdir(process.env.SHOTS, { recursive: true }); await cdp('Emulation.setDeviceMetricsOverride', { width: 900, height: 900, deviceScaleFactor: 1, mobile: false }, a.tab); await writeFile(path.join(process.env.SHOTS, tag + '-code.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' }, a.tab)).data, 'base64')); }
    let t0 = Date.now();
    const b = await device(url, await context()); where = () => b.ev('(document.getElementById("main")?.innerText.slice(0, 500) || document.body.innerText.slice(0, 500)) + " said: " + JSON.stringify(window.__said)');
    await b.ready(); say(`${tag}: app open and joined at ${secs(t0)}`); await b.sees(tag + ' before');
    ok(`${tag}: opening the code links the phone, and what was there arrives (${secs(t0)})`, true);
    if (key) {
      await waitFor('the key to be asked about', () => b.ev('[...document.querySelectorAll(".gcard")].some((c) => c.innerText.includes("Use Google app 4242?"))'));
      ok(`${tag}: the Google key rode with the same code, and is not kept before the yes`, await b.ev('!localStorage.getItem("eodb-gmail-client")'));
      await b.ev('[...document.querySelectorAll(".gcard button")].find((x) => x.innerText.trim() === "Use it").click()');
      await waitFor('the key', () => b.ev(`window.EODB_GKEY_HELD?.clientSecret === ${JSON.stringify(key.clientSecret)}`));
      ok(`${tag}: kept, sealed`, await b.ev(`!JSON.stringify([{ ...localStorage }, { ...sessionStorage }]).includes(${JSON.stringify(key.clientSecret)})`));
      await b.ev('document.querySelectorAll(".gcard").forEach((c) => c.remove())');
    } else ok(`${tag}: no key, nothing asked`, await b.ev('!document.querySelector(".gcard") && !localStorage.getItem("eodb-gmail-client")'));
    t0 = Date.now(); await b.note(tag + ' from phone'); await a.sees(tag + ' from phone'); ok(`${tag}: phone to computer (${secs(t0)})`, true);
    t0 = Date.now(); await a.note(tag + ' from computer'); await b.sees(tag + ' from computer'); ok(`${tag}: computer to phone (${secs(t0)})`, true);
    await a.ev('besideClose(); 1');
    await a.reload(); await b.reload();
    t0 = Date.now(); await a.note(tag + ' after reload'); await b.sees(tag + ' after reload'); ok(`${tag}: computer to phone after both reload (${secs(t0)})`, true);
    t0 = Date.now(); await b.note(tag + ' back'); await a.sees(tag + ' back'); ok(`${tag}: phone to computer after both reload (${secs(t0)})`, true);
    if (!key) {   // the devices share with each other: on by itself where the Foldbase was made, one tap and a yes where it was joined
      const card = (d) => d.ev('ownShare().then((o) => o.pass()).then(() => { U.sel = "net"; render(); const c = [...document.querySelectorAll(".rowcard")].find((x) => x.innerText.includes("Share with my devices")); return c ? c.innerText + "|" + c.querySelector("[role=switch]").getAttribute("aria-checked") : ""; })');
      const shot = async (d, name, width) => { if (!process.env.SHOTS) return; await cdp('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: width < 600 }, d.tab); await sleep(400); await writeFile(path.join(process.env.SHOTS, name + '.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' }, d.tab)).data, 'base64')); };
      const press = (d, yes) => d.ev(`window.confirm = (t) => { window.__asked = t; return ${yes}; }; [...document.querySelectorAll(".rowcard")].find((x) => x.innerText.includes("Share with my devices")).querySelector("[role=switch]").click(); 1`);
      const at = (d, want) => waitFor('the switch to be ' + want, async () => (await card(d)).endsWith('|' + want), 30000);
      let c = await card(a); ok('sharing: on by itself where the Foldbase was made', c.endsWith('|true'), c); await shot(a, 'share-made', 1100);
      c = await card(b); ok('sharing: off until asked on the device that joined', c.endsWith('|false') && c.includes('Turn on if this Foldbase is yours'), c); await shot(b, 'share-joined', 390);
      await press(b, false); await sleep(500); ok('sharing: a no leaves it off', (await card(b)).endsWith('|false') && (await b.ev('window.__asked || ""')).includes('Only if this Foldbase is yours'));
      await press(b, true); await at(b, 'true'); ok('sharing: a yes turns it on', true); await shot(b, 'share-on', 390);
      await press(a, true); await at(a, 'false'); await a.reload(); ok('sharing: off stays off after a reload', (await card(a)).endsWith('|false'));
      await press(a, true); await at(a, 'true'); ok('sharing: and on again', true);
    }
    await b.offline(true); await a.note(tag + ' while away'); await sleep(8000);
    ok(`${tag}: not there while the phone is offline`, !(await b.titles()).includes(tag + ' while away'));
    t0 = Date.now(); await b.offline(false); await b.sees(tag + ' while away'); ok(`${tag}: written while the phone was offline, there once it is back (${secs(t0)})`, true);
  }
  await pair('plain', null);
  await pair('google', KEY);
  ok('no page errors', !errors.length, errors.slice(0, 3).join(' | '));
} catch (e) { failed++; say('errors: ' + errors.slice(0, 5).join(' | ')); say('FAIL the run finished \u2014 ' + e.message + ' || ' + (await where().catch(() => ''))); }
finally {
  chrome?.kill(); app?.kill(); if (relay) { if (relay.close) await relay.close(); else relay.server.close(); }
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  say(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0);
}
