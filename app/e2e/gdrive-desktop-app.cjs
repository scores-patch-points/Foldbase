// The Electron half of gdrive-desktop.mjs: the real desktop/main.cjs, with its data folder moved aside, a stand-in OS key (so the keychain is never asked), a "person's browser"
// that presses Allow at the stand-in instead of opening one, and a window that cannot be seen. E2E_RUN says which launch this is: 'first' or 'again'. It says PASS or FAIL.
'use strict';
const electron = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, shell, safeStorage, session } = electron;

app.setPath('appData', process.env.E2E_DATA);
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost');   // no name outside this computer resolves: the real service cannot be reached by mistake
safeStorage.isEncryptionAvailable = () => true;
safeStorage.encryptString = (s) => Buffer.from('sealed:' + Buffer.from(s).reverse().toString('hex'));
safeStorage.decryptString = (b) => Buffer.from(String(b).slice(7), 'hex').reverse().toString();
const opened = [];
shell.openExternal = async (url) => { opened.push(url); const { consent } = await import(pathToFileURL(path.join(__dirname, '..', 'test', 'google-standin.mjs')).href); await fetch(await consent(url)); };
if (app.dock) app.dock.hide();

const standin = process.env.FOLDBASE_GOOGLE_STANDIN, again = process.env.E2E_RUN === 'again';
let failed = 0;
const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' — ' + detail : '')); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(what, fn, ms = 90000) { const end = Date.now() + ms; let last; for (;;) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } if (Date.now() > end) throw new Error(`timed out waiting for ${what}: ${last}`); await sleep(150); } }
const google = () => fetch(`${standin}/__look`).then((r) => r.json());

async function drive(win) {
  const js = (x) => win.webContents.executeJavaScript(x, true);
  const find = (t) => `[...document.querySelectorAll('button, summary.b')].find((b) => b.innerText.trim() === ${JSON.stringify(t)} && b.offsetParent !== null)`;
  const has = (t) => js(`!!${find(t)}`);
  const press = async (t) => { await waitFor(`the ${t} button`, () => has(t)); await js(`${find(t)}.click()`); };
  const backup = () => js('U.sel="profile";U.setsec="backup";render()');
  const row = () => js(`[...document.querySelectorAll('#main .mrow')].find((r) => r.innerText.includes('Your Google Drive'))?.innerText || ''`);
  const kept = () => fs.readFileSync(path.join(app.getPath('userData'), 'gmail.json'), 'utf8');
  const shot = async (name) => { if (!process.env.SHOTS) return; await sleep(700); fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), (await win.webContents.capturePage()).toPNG()); };
  const goesUp = async (id, name) => {
    const before = (await google()).files;
    await js(`appendQ('folder+', { id: ${JSON.stringify(id)}, sec: 'notes', name: ${JSON.stringify(name)}, parent: null }).then(() => ENGINE.settle()).then(() => { D = fold(); return 1; })`);
    await waitFor(`"${name}" to reach Drive`, async () => { await js('ENGINE.syncOnce().then(() => 1, () => 0)'); return (await google()).files > before; });
  };

  await waitFor('the app', () => js('typeof ENGINE!=="undefined" && !!ENGINE && typeof D!=="undefined" && !!D && !!window.EODB_GDRIVE && typeof gdriveConnect === "function"'));
  if (!again) {
    ok('the page is given the Drive bridge', await js('!!(window.foldbaseHost && window.foldbaseHost.gmail && window.foldbaseHost.gmail.drive)'));
    await js('keepNow(true); 1');
    await waitFor('the first screen', () => js('!!document.querySelector("#bskip")'));
    await js('document.querySelector("#bskip").click()');
    await waitFor('a saved space', () => js('!UNSAVED'));
    await backup();
    await waitFor('Backup', () => js('document.getElementById("main").innerText.includes("More places to keep a copy")'));
    await js(`[...document.querySelectorAll('#main summary')].find((s) => s.innerText.includes('More places to keep a copy')).click()`);
    await press('Keep encrypted copies in your Google Drive');
    await waitFor('the setup', () => js('!!document.getElementById("gmid")'));
    ok('with no Google app on this computer it offers the walkthrough', (await has('Walk me through it')) && (await js('document.getElementById("sheet").innerText')).includes('Set up Google Drive once'));
    await shot('desk-1-set-up');
    await js('document.getElementById("gmid").value="1234-desk.apps.googleusercontent.com";document.getElementById("gmsecret").value="GOCSPX-stand-in"');
    await js('document.querySelector("#sheet details").open = true');
    await press('Save and sign in');
    await waitFor('the place', async () => (await row()).includes('Working'));
    ok('after Allow in the person\'s browser Your Google Drive is a place that works', !(await js('document.getElementById("modal").classList.contains("on")')) && !(await has('Sign in again')));
    ok('the browser was sent off with PKCE, a loopback address and the app-folder permission alone, without the secret', opened.length === 1 && opened[0].includes('code_challenge_method=S256') && opened[0].includes('redirect_uri=http%3A%2F%2F127.0.0.1%3A') && new URL(opened[0]).searchParams.get('scope') === 'https://www.googleapis.com/auth/drive.appdata' && !opened[0].includes('GOCSPX'), opened.join(' '));
    await goesUp('fo1', 'Heron count');
    ok('what is written reaches Drive', true);
    const held = (await js('JSON.stringify([GDRIVE.desk, Object.entries(localStorage), Object.entries(sessionStorage)])')) + (await js('JSON.stringify(LOG)'));
    ok('the page holds no token and no secret', !/access-[0-9a-f]{18}|refresh-[0-9a-f]{18}|GOCSPX/.test(held));   // regex-ok: the stand-in's token format
    ok('on disk the long-lived token is sealed', !!JSON.parse(kept()).drive && !/refresh-[0-9a-f]{18}|GOCSPX/.test(kept()));   // regex-ok: the stand-in's token format
    await shot('desk-2-working');
  } else {
    const before = await google();
    await waitFor('the space', () => js('!UNSAVED && ENGINE.routeList().some((r) => r.uri.startsWith("gdrive:"))'));
    ok('after a restart the space still has its Drive', true);
    await goesUp('fo2', 'Egret count');
    ok('and what is written reaches it', true);
    const now = await google();
    ok('with a token got from the sealed one', now.grants.includes('refresh_token'));
    ok('and no sign-in: nothing was opened and Google\'s consent was never asked again', opened.length === 0 && now.asked.length === before.asked.length && now.asked.length === 1 && now.grants.filter((g) => g === 'authorization_code').length === 1, JSON.stringify([opened, now]));
    await backup();
    await waitFor('the row', async () => (await row()).includes('Working'));
    ok('Settings shows it working, with nothing to press', !(await has('Sign in again')) && !(await has('Sign in')));
    await shot('desk-3-after-restart');
  }
  session.defaultSession.flushStorageData();
  await sleep(1500);
}

app.on('browser-window-created', (_e, win) => {
  if (app.__drove) return; app.__drove = true;
  win.setOpacity(0); win.setIgnoreMouseEvents(true);
  win.webContents.once('did-finish-load', async () => {
    try { await drive(win); } catch (e) { ok('the run finished', false, `${e.message} | the page said: ${await win.webContents.executeJavaScript('(document.getElementById("sheet")?.innerText.slice(0, 300) || "") + " || " + document.getElementById("main")?.innerText.slice(0, 600)').catch(() => '?')}`.replaceAll('\n', ' / ')); }
    app.exit(failed ? 1 : 0);
  });
});
require('../../desktop/main.cjs');
