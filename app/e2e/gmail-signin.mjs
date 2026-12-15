// gmail-signin.mjs: Sign in with Gmail end to end in a real browser, against the stand-in on this computer (test/google-standin.mjs). Nothing reaches Google.
//
//   node app/e2e/gmail-signin.mjs            (SHOTS=<folder> keeps screenshots)
//
// Starts the app's server and headless Chrome, opens Mail, taps "Sign in with Gmail", presses Allow in the window that opens, and checks that the inbox shows,
// that a message opens, and that neither mail nor token is left in the space or the browser's storage. With no Chrome it says so and exits 0.
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStandin } from '../test/google-standin.mjs';
import { CHROME, launch, connect, openTab } from './chrome.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const say = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!CHROME) { say('skipped: no Chrome found. Set CHROME=/path/to/chrome to run this.'); process.exit(0); }
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function waitFor(fn, ms = 20000) { const end = Date.now() + ms; let last; for (;;) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } if (Date.now() > end) throw new Error('timed out: ' + String(last)); await sleep(150); } }

let failed = 0;
const ok = (name, pass, detail = '') => { if (!pass) failed++; say((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' — ' + detail : '')); };
const dir = await mkdtemp(path.join(tmpdir(), 'e2e-gmail-'));
let app, chrome, google;
try {
  google = await startStandin({ pageSize: 2 });
  const port = await freePort(), origin = 'http://127.0.0.1:' + port;
  app = spawn(process.execPath, ['app/serve.mjs', String(port)], { cwd: APP, stdio: 'ignore', env: { ...process.env, EODB_BRIDGE_TOKEN: 'e2e-bridge' } });
  await waitFor(async () => (await fetch(origin + '/')).ok, 30000);
  const browser = await launch(dir, { args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost', '--window-size=1200,820'] });
  chrome = browser.process;
  const { send, on } = await connect(browser.version.webSocketDebuggerUrl), errors = [];
  // a call Chrome never answers must fail the run with its name, not hang it
  const cdp = (method, params, sessionId) => { let t; return Promise.race([send(method, params, sessionId), new Promise((_res, rej) => { t = setTimeout(() => rej(new Error('Chrome did not answer ' + method + ' in 90s')), 90000); })]).finally(() => clearTimeout(t)); };
  on((m) => { if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
  const attach = async (targetId) => (await cdp('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  const evalIn = async (session, expr) => { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, session); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; };
  const main = await openTab({ send: cdp }), ev = (x) => evalIn(main, x);
  await cdp('Runtime.enable', {}, main); await cdp('Page.enable', {}, main);
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.EODB_GOOGLE_STANDIN=${JSON.stringify(google.url)};window.EODB_GOOGLE_CLIENT_ID='1234-e2e.apps.googleusercontent.com';` }, main);
  await cdp('Page.navigate', { url: origin + '/' }, main);
  await waitFor(() => ev('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D && !!window.EODB_GMAIL && typeof gmailSection === "function"'), 30000);
  const shot = async (name) => { if (!process.env.SHOTS) return; await mkdir(process.env.SHOTS, { recursive: true }); const r = await cdp('Page.captureScreenshot', { format: 'png' }, main); await writeFile(path.join(process.env.SHOTS, name + '.png'), Buffer.from(r.data, 'base64')); };

  const text = () => ev('document.body.innerText');
  const button = (label) => `[...document.querySelectorAll('button')].find((b) => b.innerText.trim() === ${JSON.stringify(label)})`;
  await ev('U.sel="mail";U.mid=null;render()');
  await waitFor(() => ev(`!!${button('Sign in with Gmail')}`));
  ok('Mail offers Sign in with Gmail', true);
  await shot('1-mail-before');

  /** tap the button, and choose in the window that opens */
  const through = async (choice) => {
    await ev(`${button('Sign in with Gmail')}.click()`);
    const popup = await waitFor(async () => (await cdp('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.startsWith(google.url)));
    const s = await attach(popup.targetId);
    await waitFor(() => evalIn(s, `!!document.getElementById(${JSON.stringify(choice)})`));
    await evalIn(s, `document.getElementById(${JSON.stringify(choice)}).click()`);
    await waitFor(async () => !(await cdp('Target.getTargets')).targetInfos.some((t) => t.targetId === popup.targetId));
  };
  await through('deny');
  await waitFor(async () => (await text()).includes('You did not allow Foldbase to read your Gmail.'));
  ok('refusing says so, and the window closes itself', true);

  await through('allow');
  await waitFor(async () => (await text()).includes('Engine notes'));
  const inbox = await text();
  ok('after consent the inbox shows', ['Ada Lovelace', 'René', 'Café tomorrow?', 'me@example.org'].every((w) => inbox.includes(w)), inbox.slice(0, 400));
  await ev(`${button('Older mail')}.click()`);
  await waitFor(() => ev('!!document.querySelector(\'[data-gmail="c3"]\')'));
  ok('older mail comes a page at a time', true);
  ok('nothing a sender wrote ran', (await ev('window.__pwned === undefined && !document.querySelector("img[src=x]")')) === true);
  await shot('2-inbox');

  await ev('document.querySelector(\'[data-gmail="a1"]\').click()');
  await waitFor(async () => (await text()).includes("Here's what the engine can weave."));
  ok('a message opens as words', true);
  await shot('3-message');
  await ev('U.mid=null;render()');

  const kept = await ev('JSON.stringify(LOG) + JSON.stringify(Object.entries(localStorage)) + JSON.stringify(Object.entries(sessionStorage))');
  ok('no mail and no token is left in the space or the browser\'s storage', !/Ada Lovelace|Engine notes|access-[0-9a-f]{18}/.test(kept));
  ok('the callback left no token in the address', !(await ev('location.href')).includes('access_token'));

  const live = google.state.access.size;
  await ev(`${button('Sign out')}.click()`);
  await waitFor(() => ev(`!!${button('Sign in with Gmail')}`));
  await waitFor(async () => google.state.access.size === live - 1);
  ok('signing out gives the permission back and clears the inbox', !(await text()).includes('Engine notes'));
  // the first run of a copy with no client id yet: the steps, the exact address to register, and the id pasted in
  await ev('window.EODB_GOOGLE_CLIENT_ID=""');
  await ev(`${button('Sign in with Gmail')}.click()`);
  await waitFor(() => ev('!!document.getElementById("gmid")'));
  ok('with no client id it shows the setup and the exact redirect address', (await ev('document.querySelector(\'input[aria-label="Redirect URI"]\').value')) === origin + '/google-callback.html');
  await shot('4-setup');
  await ev('document.getElementById("gmid").value="5678-pasted.apps.googleusercontent.com"');
  await ev(`${button('Save and sign in')}.click()`);
  const popup = await waitFor(async () => (await cdp('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.startsWith(google.url)));
  const s = await attach(popup.targetId);
  await waitFor(() => evalIn(s, '!!document.getElementById("allow")'));
  await evalIn(s, 'document.getElementById("allow").click()');
  await waitFor(async () => (await text()).includes('Engine notes'));
  ok('a pasted id signs in', google.state.seen.some((x) => x.query.client_id === '5678-pasted.apps.googleusercontent.com'));
  await ev('GMAIL.until=0;render()');
  await waitFor(async () => (await text()).includes('Your Gmail sign-in ran out'));
  await ev(`${button('Change setup')}.click()`);
  await waitFor(() => ev('!!document.getElementById("gmid")'));
  ok('when the hour is over it says so, and a typed id can be changed', true);
  ok('the page threw nothing', errors.length === 0, errors.join(' | ').slice(0, 500));
  const scopes = new Set(google.state.seen.map((s) => s.query.scope).filter(Boolean));
  ok('only gmail.readonly was ever asked for', scopes.size === 1 && scopes.has('https://www.googleapis.com/auth/gmail.readonly'), [...scopes].join(' '));
} catch (e) { ok('the run finished', false, e.message); } finally {
  if (chrome) chrome.kill(); if (app) app.kill(); if (google) await google.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
say(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
