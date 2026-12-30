// gdrive-signin.mjs: adding Google Drive as a place to keep a space, end to end in a real browser, against the stand-in on this computer (test/google-standin.mjs). Nothing reaches Google.
//
//   node app/e2e/gdrive-signin.mjs            (SHOTS=<folder> keeps screenshots)
//
// Starts the app's server (no relay: Drive is the space's only place) and headless Chrome, saves a space, and in Settings > Backup adds Google Drive: the walkthrough, Deny, Allow in
// the window that opens. Then checks that locked files land in the app folder, that a reload and the end of the hour both show Sign in again, that signing in again goes on syncing,
// and that no token is left in the space or the browser's storage. Then the same with the person's own key on the device: a reload and the end of the hour ask for nothing, until
// Google itself ends it. The icon under the name is read at each step. With no Chrome it says so and exits 0.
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
async function waitFor(what, fn, ms = 60000) { const end = Date.now() + ms; let last; for (;;) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } if (Date.now() > end) throw new Error(`timed out waiting for ${what}: ${String(last)}`); await sleep(150); } }

let failed = 0;
const ok = (name, pass, detail = '') => { if (!pass) failed++; say((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' — ' + detail : '')); };
const dir = await mkdtemp(path.join(tmpdir(), 'e2e-gdrive-')), profile = path.join(dir, 'profile');
let app, chrome, google, where = async () => '';
try {
  await mkdir(profile);
  google = await startStandin();
  const port = await freePort(), origin = 'http://127.0.0.1:' + port;
  app = spawn(process.execPath, ['app/serve.mjs', String(port)], { cwd: APP, stdio: 'ignore', env: { ...process.env, EODB_NO_BRIDGES: '1', EODB_BRIDGE_TOKEN: 'e2e-bridge' } });
  await waitFor('the app server', async () => (await fetch(origin + '/')).ok, 30000);
  const browser = await launch(profile, { args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--password-store=basic', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost', '--window-size=1200,900'] });
  chrome = browser.process;
  const { send, on } = await connect(browser.version.webSocketDebuggerUrl), errors = [];
  // a call Chrome never answers must fail the run with its name, not hang it
  const cdp = (method, params, sessionId) => { let t; return Promise.race([send(method, params, sessionId), new Promise((_res, rej) => { t = setTimeout(() => rej(new Error('Chrome did not answer ' + method + ' in 90s')), 90000); })]).finally(() => clearTimeout(t)); };
  on((m) => { if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
  const evalIn = async (session, expr) => { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, session); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; };
  const main = await openTab({ send: cdp }), ev = (x) => evalIn(main, x);
  await cdp('Runtime.enable', {}, main); await cdp('Page.enable', {}, main);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false }, main);
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.EODB_GOOGLE_STANDIN=${JSON.stringify(google.url)};window.__said=[];window.alert=(m)=>window.__said.push(String(m));window.confirm=()=>true;` }, main);
  const ready = () => waitFor('the app', () => ev('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D && !!window.EODB_GDRIVE && !!window.EODB_GMAIL && typeof gdriveConnect === "function"'));
  const shot = async (name) => { if (!process.env.SHOTS) return; await mkdir(process.env.SHOTS, { recursive: true }); await sleep(400); const r = await cdp('Page.captureScreenshot', { format: 'png' }, main); await writeFile(path.join(process.env.SHOTS, name + '.png'), Buffer.from(r.data, 'base64')); };
  where = () => ev('(document.getElementById("sheet")?.innerText.slice(0, 400) || "") + " || " + (document.getElementById("main")?.innerText.slice(0, 700) || "") + " || said: " + JSON.stringify(window.__said)');

  const button = (label) => `[...document.querySelectorAll('button, summary.b')].find((b) => b.innerText.trim() === ${JSON.stringify(label)} && b.offsetParent !== null)`;
  const has = (label) => ev(`!!${button(label)}`);
  const press = async (label) => { await waitFor(`the "${label}" button`, () => has(label)); await ev(`${button(label)}.click()`); };
  const dialog = () => ev('document.getElementById("modal").classList.contains("on") ? document.getElementById("sheet").innerText : ""');
  const says = (words) => waitFor(`"${words}" in the dialog`, async () => (await dialog()).includes(words));
  /** press the button, which opens the Google window, and choose in it */
  const through = async (label, choice = 'allow') => {
    await press(label);
    const popup = await waitFor('the Google window', async () => (await cdp('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.startsWith(google.url)));
    const s = (await cdp('Target.attachToTarget', { targetId: popup.targetId, flatten: true })).sessionId;
    await waitFor('the consent page', () => evalIn(s, `!!document.getElementById(${JSON.stringify(choice)})`));
    await evalIn(s, `document.getElementById(${JSON.stringify(choice)}).click()`);
    await waitFor('the window to close itself', async () => !(await cdp('Target.getTargets')).targetInfos.some((t) => t.targetId === popup.targetId));
  };
  const backup = () => ev('U.sel="profile";U.setsec="backup";render()');
  const row = () => ev(`[...document.querySelectorAll('#main .mrow')].find((r) => r.innerText.includes('Your Google Drive'))?.innerText || ''`);
  /** the icon under the name: how Drive stands, in words and in colour */
  const cloud = () => ev(`(() => { statusTick(); const b = document.querySelector('#side .cloud'); return b ? b.getAttribute('aria-label') + ' ' + b.className + (b.querySelector('i') ? ' marked' : '') : ''; })()`);
  const cloudSays = (words) => waitFor(`the icon to say "${words}"`, async () => (await cloud()) === words);
  /** write something into the space and see it go up: the app folder has more files than before */
  let n = 0;
  const goesUp = async (name) => {
    const before = google.state.files.length;
    await ev(`appendQ('folder+', { id: 'fo${++n}', sec: 'notes', name: ${JSON.stringify(name)}, parent: null }).then(() => ENGINE.settle()).then(() => { D = fold(); return 1; })`);
    await waitFor(`"${name}" to reach Drive`, async () => { await ev('ENGINE.syncOnce().then(() => 1, () => 0)'); return google.state.files.length > before; });
    return !google.state.files.some((f) => f.body.includes(name));
  };

  await cdp('Page.navigate', { url: origin + '/' }, main);
  await ready();
  await ev('keepNow(true); 1');
  await waitFor('the first screen', () => ev('!!document.querySelector("#bskip")'));
  await ev('document.querySelector("#bskip").click()');
  await waitFor('a saved space', () => ev('!UNSAVED && ENGINE.report().keymode === "device"'));

  await cloudSays('Google: Not connected cloud none'); ok('before any cloud account there is a grey Google icon, to connect one', true); await shot('00-none');
  await backup();
  await waitFor('Backup', () => ev('document.getElementById("main").innerText.includes("More places to keep a copy")'));
  ok('Drive is not offered up front', !(await has('Keep encrypted copies in your Google Drive')));
  await ev(`[...document.querySelectorAll('#main summary')].find((s) => s.innerText.includes('More places to keep a copy')).click()`);
  await waitFor('the button', () => has('Keep encrypted copies in your Google Drive'));
  ok('it is with the other places, under More places to keep a copy', true);
  await shot('01-more-places');

  // no Google app on this device yet: the walkthrough
  await press('Keep encrypted copies in your Google Drive');
  await says('Set up Google Drive once');
  const byHand = await ev('document.querySelector("#sheet details").textContent');
  ok('with no Google app it offers the walkthrough, and by hand names the Drive API and the app-folder permission', (await has('Walk me through it')) && byHand.includes('Google Drive API') && byHand.includes('auth/drive.appdata') && !byHand.includes('gmail'), byHand.slice(0, 300));
  await shot('02-set-up');
  await press('Walk me through it');
  await says('step 1 of 5');
  await press('Done, next'); await says('step 2 of 5');
  const command = await ev('document.querySelector(\'#sheet textarea[aria-label="Command"]\').value');
  ok('the command switches Drive on, in a project whose name and id do not say Foldbase', command.includes('drive.googleapis.com') && !command.toLowerCase().includes('foldbase'), command);
  const name = command.split('--name="')[1].split('"')[0];
  await press('Done, next'); await says('step 3 of 5');
  ok('the app on the consent screen gets the same name', (await dialog()).includes(`App name: ${name}.`), await dialog());
  await press('Done, next'); await says('step 4 of 5');
  ok('the client step gives the exact address to register', (await dialog()).includes(origin + '/google-callback.html'));
  const file = path.join(dir, 'client_secret_web.json');
  await writeFile(file, JSON.stringify({ web: { client_id: '4321-web.apps.googleusercontent.com' } }));
  const { root } = await cdp('DOM.getDocument', { depth: -1 }, main);
  const { nodeId } = await cdp('DOM.querySelector', { nodeId: root.nodeId, selector: '#sheet input[type=file]' }, main);
  await cdp('DOM.setFileInputFiles', { files: [file], nodeId }, main);
  await says('step 5 of 5');
  ok('the downloaded client file moves it on to the sign-in', (await has('Sign in to Google Drive')) && !(await has('Sign in with Gmail')));
  await shot('03-last-step');

  await through('Sign in to Google Drive', 'deny');
  await says('You did not allow Foldbase to keep its locked data in your Google Drive.');
  ok('refusing at Google says so, and adds nothing', (await has('Try again')) && !(await ev('ENGINE.routeList().some((r) => r.uri.startsWith("gdrive:"))')));
  await shot('04-refused');

  await through('Try again');
  await waitFor('the place', async () => (await row()).includes('Working'));
  ok('after Allow the dialog is gone and Your Google Drive is a place that works', !(await dialog()) && !(await row()).includes('Sign in'), await row());
  ok('the place is named by their own client id', (await ev('ENGINE.routeList().map((r) => r.uri).join(" ")')).includes('gdrive:4321-web.apps.googleusercontent.com'));
  ok('once there is one, it is not offered again', !(await ev('document.getElementById("main").textContent.includes("Keep encrypted copies in your Google Drive")')));
  ok('the space is in the app folder', google.state.files.length > 0);
  ok('what is written reaches Drive, locked', await goesUp('Heron count'));
  await cloudSays('Google Drive: In sync cloud ok'); ok('the icon under the name is green, and says In sync', true);
  await shot('05-working');

  const kept = await ev('JSON.stringify(LOG) + JSON.stringify(Object.entries(localStorage)) + JSON.stringify(Object.entries(sessionStorage)) + JSON.stringify(ENGINE.view())');
  const tokens = [...google.state.access];
  ok('no token is left in the space or the browser\'s storage', tokens.length > 0 && !tokens.some((t) => kept.includes(t)));

  // a reload: the token was in memory only. A short token next, so that the end of the hour can be waited for.
  await ev('window.__before = 1');
  await cdp('Page.reload', {}, main);
  await waitFor('the reload', () => ev('window.__before === undefined'));
  await ready();
  await waitFor('the space', () => ev('!UNSAVED'));
  await backup();
  await waitFor('the row', async () => (await row()).includes('Signed out'));
  ok('after a reload the place says Signed out and offers Sign in again', await has('Sign in again'));
  await cloudSays('Google Drive: Signed out cloud bad marked'); ok('the icon is red and marked, and says Signed out', true);
  await shot('06-signed-out');

  google.state.expiresIn = 80;   // the app counts a token out a minute early: this one is good for twenty seconds
  await through('Sign in again');
  await waitFor('the sign-in', async () => !(await has('Sign in again')));
  ok('Sign in again goes straight to Google, with no walkthrough, and the place is back', !(await dialog()));
  ok('and it goes on syncing', await goesUp('Egret count'));

  await waitFor('the hour to run out, on screen', () => has('Sign in again'), 60000);
  ok('when the hour runs out the row says so by itself', (await row()).includes('Signed out'), await row());

  google.state.expiresIn = 3600;
  await through('Sign in again');
  await waitFor('the sign-in', async () => !(await has('Sign in again')));
  ok('and Sign in again carries on', await goesUp('Curlew count'));

  google.state.access.clear();   // revoked at Google, mid-hour
  await waitFor('the revoked sign-in, on screen', async () => { await ev('ENGINE.syncOnce().then(() => 1, () => 0)'); return (await has('Sign in again')); }, 90000);
  ok('a sign-in Google ended early is offered again too', true);

  // the person's own key on this device: the sign-in lasts
  await ev("gkeyKeep({ clientId: '4321-web.apps.googleusercontent.com', clientSecret: 'their-own-secret' }).then(() => 1)");
  await through('Sign in again');
  await waitFor('the sign-in', async () => !(await has('Sign in again')));
  await waitFor('it to be kept', () => ev('!!ENGINE.driveHold()'));
  ok('with their own key the sign-in comes back as a code, and goes on syncing', google.state.seen.some((s) => s.path === '/token' && s.form.grant_type === 'authorization_code') && await goesUp('Plover count'));
  const kept2 = await ev('JSON.stringify(LOG) + JSON.stringify(Object.entries(localStorage)) + JSON.stringify(Object.entries(sessionStorage)) + JSON.stringify(ENGINE.view())');
  ok('what makes it last is not in the space or the browser\'s open storage', google.state.refresh.size > 0 && ![...google.state.refresh].some((t) => kept2.includes(t)) && !kept2.includes('their-own-secret'));
  google.state.expiresIn = 80;   // each new hour is good for twenty seconds
  const windows = google.state.seen.filter((s) => s.path === '/o/oauth2/v2/auth').length;
  await ev('window.__before = 1'); await cdp('Page.reload', {}, main); await waitFor('the reload', () => ev('window.__before === undefined')); await ready(); await waitFor('the space', () => ev('!UNSAVED'));
  ok('after a reload it is still signed in: it goes on syncing', await goesUp('Dunlin count'));
  await cloudSays('Google Drive: In sync cloud ok'); await backup(); ok('and nothing asks to sign in again', !(await has('Sign in again')) && !(await row()).includes('Signed out'), await row());
  await shot('07-lasting');
  await sleep(25000); ok('the hour ran out, and it goes on syncing', await goesUp('Knot count') && !(await has('Sign in again')));
  ok('Google was never opened again', google.state.seen.filter((s) => s.path === '/o/oauth2/v2/auth').length === windows);
  google.state.access.clear(); google.state.refresh.clear();   // ended at Google
  await waitFor('the ended sign-in, on screen', async () => { await ev('ENGINE.syncOnce().then(() => 1, () => 0)'); return has('Sign in again'); }, 90000);
  await cloudSays('Google Drive: Signed out cloud bad marked'); ok('one Google has ended does ask, on the icon too', true);
  await ev('U.sel="home";render()'); google.state.expiresIn = 3600;
  const popped = async () => (await cdp('Target.getTargets')).targetInfos.some((t) => t.type === 'page' && t.url.startsWith(google.url));
  await ev(`document.querySelector('#side .cloud').click()`); await waitFor('the Google window', popped); ok('a tap on the red icon opens the sign-in', true);

  const scopes = new Set(google.state.seen.map((s) => s.query.scope).filter(Boolean));
  ok('the app folder was the only permission ever asked for', scopes.size === 1 && scopes.has('https://www.googleapis.com/auth/drive.appdata'), [...scopes].join(' '));
  ok('only Drive\'s file calls were made with it', google.state.seen.filter((s) => s.auth).every((s) => s.path.startsWith('/drive/v3/files') || s.path === '/upload/drive/v3/files'));
  ok('the page threw nothing', errors.length === 0, errors.join(' | ').slice(0, 500));
} catch (e) { ok('the run finished', false, `${e.message} | the page said: ${String(await where().catch(() => '?')).replaceAll('\n', ' / ')}`); } finally {
  if (chrome) { const gone = new Promise((r) => { if (chrome.exitCode !== null) return r(); chrome.once('exit', r); setTimeout(r, 5000); }); chrome.kill(); await gone; }
  if (app) app.kill(); if (google) await google.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
say(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
