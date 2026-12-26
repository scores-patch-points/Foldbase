// google-key.mjs: a person's own Google app key going from one device to another by a code, on the real screens, in headless Chrome: Settings > Sign in with > Google app, Other device
// on one, Get key on the other, the yes, and the offer to sign in. Two devices are two origins (127.0.0.1 and localhost), which share no storage. The relay is the real one on
// this computer. Nothing reaches Google.
//
//   node app/e2e/google-key.mjs            (SHOTS=<folder> keeps screenshots)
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

let failed = 0;
const ok = (name, pass, detail = '') => { if (!pass) failed++; say((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' \u2014 ' + detail : '')); };
const dir = await mkdtemp(path.join(tmpdir(), 'e2e-gkey-')), profile = path.join(dir, 'profile');
const KEY = { clientId: '4242-mine.apps.googleusercontent.com', clientSecret: 'GOCSPX-not-real-e2e' };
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
  const { send, on } = await connect(browser.version.webSocketDebuggerUrl), errors = [];
  const cdp = (method, params, sessionId) => { let t; return Promise.race([send(method, params, sessionId), new Promise((_res, rej) => { t = setTimeout(() => rej(new Error('Chrome did not answer ' + method + ' in 90s')), 90000); })]).finally(() => clearTimeout(t)); };
  on((m) => { if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
  const evalIn = async (session, expr) => { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, session); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; };
  const device = async (origin) => {
    const tab = await openTab({ send: cdp }), ev = (x) => evalIn(tab, x);
    await cdp('Runtime.enable', {}, tab); await cdp('Page.enable', {}, tab);
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false }, tab);
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.EODB_KEY_RELAY=${JSON.stringify(relayUrl)};window.__said=[];window.alert=(m)=>window.__said.push(String(m));window.confirm=()=>true;` }, tab);
    await cdp('Page.navigate', { url: origin + '/' }, tab);
    await waitFor('the first screen', () => ev('!!document.getElementById("bskip") || (typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D)'));
    await ev('document.getElementById("bskip")?.click()');
    await waitFor('the app', () => ev('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D && !!window.EODB_GKEY'));
    const settings = () => ev('U.sel="profile";U.setsec="profile";render()');
    const button = (label) => `[...document.querySelectorAll('button')].find((b) => b.innerText.trim() === ${JSON.stringify(label)} && b.offsetParent !== null)`;
    const press = async (label) => { await waitFor(`the "${label}" button`, () => ev(`!!${button(label)}`)); await ev(`${button(label)}.click()`); };
    const card = () => ev('[...document.querySelectorAll(".gcard")].at(-1)?.innerText || ""');
    const says = (words) => waitFor(`"${words}" on a card`, async () => (await card()).includes(words));
    const shot = async (name) => { if (!process.env.SHOTS) return; await mkdir(process.env.SHOTS, { recursive: true }); await sleep(400); const r = await cdp('Page.captureScreenshot', { format: 'png' }, tab); await writeFile(path.join(process.env.SHOTS, name + '.png'), Buffer.from(r.data, 'base64')); };
    where = () => ev('(document.querySelector(".gcard")?.innerText || "") + " || " + (document.getElementById("main")?.innerText.slice(0, 900) || "") + " || said: " + JSON.stringify(window.__said)');
    return { tab, ev, settings, press, card, says, shot };
  };

  const a = await device('http://127.0.0.1:' + port);
  await a.ev(`gkeyKeep(${JSON.stringify(KEY)}).then(() => 1)`);
  await a.settings(); await a.press('Other device'); await a.says('Good once');
  const code = await a.ev('document.getElementById("gkcode").value');
  await waitFor('the QR', () => a.ev('(document.getElementById("gkqr")?.src || "").startsWith("data:image/svg")'));
  ok('the code is drawn and is not an address', code.startsWith('FBK1.') && !code.includes('http'), code);
  await a.shot('1-give');

  const b = await device('http://localhost:' + port);
  await b.settings(); await b.press('Get key'); await b.says('never one sent to you'); await b.shot('2-take');
  await b.ev(`document.getElementById("gkcode").value=${JSON.stringify(code)}`); await b.press('Continue');
  await b.says('Use Google app 4242?'); await b.shot('3-confirm');
  ok('nothing is kept before the yes', await b.ev('!localStorage.getItem("eodb-gmail-client")'));
  await b.press('Use it'); await b.says('Sign in with Google'); await b.shot('4-got');
  ok('the other device holds the key', await b.ev(`window.EODB_GKEY_HELD.clientSecret === ${JSON.stringify(KEY.clientSecret)} && localStorage.getItem("eodb-gmail-client") === ${JSON.stringify(KEY.clientId)}`));
  ok('the secret is in no storage in the clear', await b.ev(`!JSON.stringify({ ...localStorage }).includes(${JSON.stringify(KEY.clientSecret)})`));
  await b.ev('window.__old = 1'); await cdp('Page.reload', {}, b.tab);   // the old page must not answer for the new one
  await waitFor('the reload', () => b.ev('!window.__old && !!window.EODB_GKEY_HELD && typeof render === "function" && !!ENGINE'));
  ok('it is still there after a reload, opened from the sealed store', await b.ev(`window.EODB_GKEY_HELD.clientSecret === ${JSON.stringify(KEY.clientSecret)}`));
  await b.settings(); await b.press('Remove');
  await waitFor('the key to go', () => b.ev('!window.EODB_GKEY_HELD && !localStorage.getItem("eodb-gmail-client")'));
  ok('removed', await b.ev('window.EODB_GKEY_BOX.load().then((k) => k === null)'));
  ok('no page errors', !errors.length, errors.slice(0, 3).join(' | '));
} catch (e) { failed++; say('FAIL the run finished \u2014 ' + e.message + ' || ' + (await where().catch(() => ''))); }
finally {
  chrome?.kill(); app?.kill(); if (relay) { if (relay.close) await relay.close(); else relay.server.close(); }
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  say(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0);
}
