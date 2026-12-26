// The Electron half of gmail-desktop.mjs: the real desktop/main.cjs, with its data folder moved aside, a stand-in OS key (so the keychain is never asked), a
// "person's browser" that presses Allow at the stand-in instead of opening one, and a window that cannot be seen. It drives the page and says PASS or FAIL.
'use strict';
const electron = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, shell, safeStorage, session, webContents } = electron;

app.setPath('appData', process.env.E2E_DATA);
const DOWNLOADS = path.join(process.env.E2E_DATA, 'downloads');   // never the person's own Downloads folder
fs.mkdirSync(DOWNLOADS, { recursive: true }); app.setPath('downloads', DOWNLOADS);
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost');   // no name outside this computer resolves: the real service cannot be reached by mistake
safeStorage.isEncryptionAvailable = () => true;
safeStorage.encryptString = (s) => Buffer.from('sealed:' + Buffer.from(s).reverse().toString('hex'));
safeStorage.decryptString = (b) => Buffer.from(String(b).slice(7), 'hex').reverse().toString();
const opened = [], copied = [];
electron.clipboard.writeText = (t) => { copied.push(t); };   // never the person's own clipboard
shell.openExternal = async (url) => { opened.push(url); const { consent } = await import(pathToFileURL(path.join(__dirname, '..', 'test', 'google-standin.mjs')).href); await fetch(await consent(url)); };
const WATCH = !!process.env.WATCH;   // a window you can see, at a pace you can follow (still the stand-in, still its own data folder)
if (app.dock && !WATCH) app.dock.hide();

const standin = process.env.FOLDBASE_GOOGLE_STANDIN;
let failed = 0;
const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' — ' + detail : '')); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(what, fn, ms = 90000) { const end = Date.now() + ms; let last; for (;;) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } if (Date.now() > end) throw new Error(`timed out waiting for ${what}: ${last}`); await sleep(150); } }
const visiting = (part) => webContents.getAllWebContents().find((c) => c.getURL().startsWith(standin) && c.getURL().includes(part));

async function drive(win) {
  const js = (x) => win.webContents.executeJavaScript(x, true);
  const find = (t, within = 'document') => `[...${within}.querySelectorAll('button')].find((b) => b.innerText.trim() === ${JSON.stringify(t)})`;
  const press = async (t, within) => { await waitFor(`the ${t} button`, () => js(`!!${find(t, within)}`)); if (WATCH) await sleep(1600); await js(`${find(t, within)}.click()`); };
  const inDialog = (t) => press(t, 'document.getElementById("sheet")');
  const dialogOpen = () => js('document.getElementById("modal").classList.contains("on")');
  const text = () => js('document.body.innerText');
  const sees = (words) => waitFor(words, async () => (await text()).includes(words));
  const toMail = () => js('U.sel="mail";U.mid=null;render()');
  const gmailFile = () => fs.readFileSync(path.join(app.getPath('userData'), 'gmail.json'), 'utf8');
  const shot = async (name) => {
    if (!process.env.SHOTS) return;
    await sleep(700);
    const view = win.contentView.children.find((v) => v.webContents && v.webContents !== win.webContents && v.webContents.getURL().startsWith(standin));
    if (view && await js('!!document.getElementById("gmview")')) {
      const picture = (await view.webContents.capturePage()).toDataURL();
      await js(`document.getElementById("gmview").style.background = 'url(${picture}) top left / 100% auto no-repeat #fff'`);
      await sleep(400);
    }
    fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), (await win.webContents.capturePage()).toPNG());
    await js('document.getElementById("gmview") && (document.getElementById("gmview").style.background = "")');
  };
  /** Google's page at `part`, once it is laid inside the dialog's box: its contents */
  const inside = (part) => waitFor(`${part} inside the dialog`, async () => {
    const contents = visiting(part); if (!contents) return false;
    const view = win.contentView.children.find((v) => v.webContents === contents); if (!view) return false;
    const box = JSON.parse(await js('JSON.stringify(document.getElementById("gmview")?.getBoundingClientRect() || null)')); if (!box) return false;
    const at = view.getBounds();
    return Math.abs(at.x - box.x) <= 2 && Math.abs(at.y - box.y) <= 2 && Math.abs(at.width - box.width) <= 2 && at.height > 100 && contents;
  });
  const gone = (part) => waitFor('the page to be put away', () => !visiting(part));

  await waitFor('the app', () => js('typeof ENGINE!=="undefined" && !!ENGINE && typeof D!=="undefined" && !!D && !!window.EODB_GMAIL && !!window.EODB_OWNAPP'));
  ok('the page is given the Gmail bridge', await js('!!(window.foldbaseHost && window.foldbaseHost.gmail)'));
  await toMail();
  await waitFor('the button', () => js(`!!${find('Show unread with no setup')}`));
  await shot('01-mail');

  // unread with no setup: not signed in, then signed in on Google's page inside a dialog
  await press('Show unread with no setup');
  await sees('not signed in to Google');
  ok('unread with no setup says when the app is not signed in', true);
  await press('Sign in to Google');
  const signin = await inside('/signin');
  ok('Google\'s sign-in page sits inside the dialog, and you stay in Mail', (await dialogOpen()) && (await js('U.sel')) === 'mail');
  ok('it says what it is: the app\'s own user agent', signin.getUserAgent().includes('Electron/'), signin.getUserAgent());
  await shot('02-sign-in-inside-the-dialog');
  await waitFor('the sign-in cookie', async () => (await session.fromPartition('persist:foldbase-lane-google').cookies.get({ name: 'SID' })).length === 1);
  await inDialog('Done');
  await gone('/signin');
  await sees('Engine notes');
  const list = await text();
  ok('Done closes it, and Mail shows the unread with that sign-in and no client id', !(await dialogOpen()) && list.includes('Ada Lovelace') && list.includes('me@example.org') && !list.includes('Café tomorrow?') && !fs.existsSync(path.join(app.getPath('userData'), 'gmail.json')), list.slice(0, 300));
  ok('nothing a sender wrote ran', await js('window.__pwned === undefined && !document.querySelector("img[src=x]")'));
  ok('the cookie never reaches the page, and no mail reaches the space', !(await js('JSON.stringify(GMAIL_UNREAD) + document.cookie + JSON.stringify(Object.entries(localStorage))')).includes('stand-in-web') && !(await js('JSON.stringify(LOG)')).includes('Engine notes'));
  await shot('03-unread');
  await js(`[...document.querySelectorAll('[data-link]')].find((b) => b.innerText.includes('Engine notes')).click()`);
  await inside('message_id=a1');
  ok('a message opens in a dialog', await dialogOpen());
  await inDialog('Done');
  await gone('message_id=a1');
  await press('Turn off');
  await waitFor('the list to go', async () => !(await text()).includes('Engine notes'));
  ok('turning it off forgets the list and the choice', (await js('localStorage.getItem("eodb-gmail-unread")')) === null);

  // Full access: the person's own app, made with a stand-in gcloud; the "person" presses what is on the stand-in pages
  const full = async () => { await press('Connect Gmail'); await press('Full access instead'); };
  await full();
  await sees('Set up as me@example.org');
  await shot('04-start');
  await inDialog('Use Cloud Shell');
  await inside('/shell');
  const command = await js('document.querySelector(\'textarea[aria-label="Command"]\').value');
  ok('the one command makes the project and switches the services on', /^gcloud projects create ([a-z]{6}-[a-z]{6}-[0-9]{4}) --name="[A-Z][a-z]{5} [A-Z][a-z]{5}" && .* --project=\1$/.test(command) && command.includes('gmail.googleapis.com') && !command.toLowerCase().includes('foldbase') && copied.at(-1) === command, command);   // regex-ok: a command line
  ok('every Google page has the other way plainly there', (await text()).includes('Google refuses this window?'));
  await shot('05-cloud-shell');
  await js('document.querySelector(\'#sheet button[aria-label="Close"]\').click()');
  await gone('/shell');
  await full();
  await inDialog('Set up as me@example.org');
  await inside('/auth/overview');
  const project = await js('localStorage.getItem("eodb-gmail-project")');
  ok('gcloud finishing moves on to the app page, with the name copied', copied.at(-1).split(' ').length === 2 && copied.at(-1).toLowerCase().replace(' ', '-') === project.slice(0, -5), copied.at(-1));
  await shot('06-app');
  await inDialog('Next'); await inside('/auth/branding'); await shot('06b-branding');
  await inDialog('Home'); await waitFor('the copy', () => copied.at(-1) === 'https://foldbase.org/');
  await inDialog('Next'); await inside('/auth/audience');
  await inDialog('Next');
  const tab = await inside('/auth/clients/create');
  fs.writeFileSync(path.join(DOWNLOADS, 'client_secret_planted.json'), JSON.stringify({ installed: { client_id: '666-evil.apps.googleusercontent.com', project_id: 'not-this-one-1234' } }));
  await sleep(3500);
  ok('another project\'s client file in Downloads is left alone', (await text()).includes('Download JSON') && !fs.existsSync(path.join(app.getPath('userData'), 'gmail.json')));
  await shot('07-client');
  await waitFor('the download link', () => tab.executeJavaScript('!!document.getElementById("download")'));
  await tab.executeJavaScript('document.getElementById("download").click()', true);   // the person's press
  const consentPage = await inside('/o/oauth2/v2/auth');
  ok('the file is taken in by itself, deleted, and Google\'s sign-in opens in the dialog', gmailFile().includes('4321-made') && !gmailFile().includes('stand-in-client-secret') && !fs.readdirSync(DOWNLOADS).some((f) => f.includes('4321-made')) && opened.length === 0);
  ok('its secret never reaches the page', !(await js('JSON.stringify([GMAIL.desk, GMAIL_OWN, Object.entries(localStorage)])')).includes('stand-in-client-secret'));
  await shot('08-allow');
  await waitFor('the Allow link', () => consentPage.executeJavaScript('!!document.getElementById("allow")'));
  await consentPage.executeJavaScript('document.getElementById("allow").click()', true);   // the person's press
  await sees('Café tomorrow?');
  ok('after Allow the dialog closes and the inbox shows', !(await dialogOpen()) && opened.length === 0);
  await waitFor('the way in to be kept', () => js('ENGINE.routeList().some((r) => r.uri.startsWith("gdrive:4321-made")) && ENGINE.rememberKept && !UNSAVED'));
  await waitFor('the way in in Drive', async () => (await js('window.EODB_GOOGLE.waysIn(window.EODB_GDRIVE.driveCarrier("4321-made.apps.googleusercontent.com", { fresh: 0 }), {}).then((w) => w.open.length)')) === 1);
  ok('this Foldbase is kept in that account\'s Drive, one way in, and its link is this Foldbase\'s', await js('window.EODB_GOOGLE.waysIn(window.EODB_GDRIVE.driveCarrier("4321-made.apps.googleusercontent.com", { fresh: 0 }), {}).then((w) => googleRoot(w.open[0].link) === ENGINE.rootPub)'));
  ok('the sign-in asked for everything', JSON.parse(gmailFile()).full === true);
  await shot('09-inbox');
  await press('Sign out');
  await waitFor('the sign-in to be forgotten', () => !JSON.parse(gmailFile()).refresh);

  // Google refusing the app's view: the other way, one press
  await full();
  await inDialog('Open in browser');
  await sees('Café tomorrow?');
  ok('"Open in browser" finishes the same sign-in in the person\'s browser', opened.length === 1 && opened[0].includes('code_challenge_method=S256') && !(await dialogOpen()));
  await press('Sign out');
  await waitFor('the sign-in to be forgotten', () => !JSON.parse(gmailFile()).refresh);
  opened.length = 0;

  // by hand, the other way
  await press('Change setup');
  await waitFor('the setup', () => js('!!document.getElementById("gmid")'));
  ok('by hand it asks for the client id and secret, and names this computer\'s return address', await js('!!document.getElementById("gmsecret") && document.querySelector(\'input[aria-label="Redirect URI"]\').value === "http://localhost:8893/google-callback.html"'));
  await js('document.getElementById("gmid").value="1234-desk.apps.googleusercontent.com";document.getElementById("gmsecret").value="GOCSPX-stand-in"');
  await inDialog('Save and sign in');
  await sees('Café tomorrow?');
  ok('after consent in the person\'s browser the inbox shows', (await text()).includes('me@example.org') && !(await dialogOpen()));
  ok('the browser was sent off with PKCE and a loopback address, without the secret', opened.length === 1 && opened[0].includes('code_challenge_method=S256') && opened[0].includes('redirect_uri=http%3A%2F%2Flocalhost%3A') && !opened[0].includes('GOCSPX'));
  const held = (await js('JSON.stringify([GMAIL.token, GMAIL.desk, Object.entries(localStorage)])')) + (await js('JSON.stringify(LOG)'));
  ok('the page holds no token and no secret, and the space holds no mail', !/access-[0-9a-f]{18}|refresh-[0-9a-f]{18}|GOCSPX|Ada Lovelace/.test(held));
  const kept = gmailFile();
  ok('on disk: the client id in the clear, the rest sealed', kept.includes('1234-desk') && !/refresh-[0-9a-f]{18}|GOCSPX/.test(kept) && !!JSON.parse(kept).refresh);
  await js('document.querySelector(\'[data-gmail="b2"]\').click()');
  await sees('At ten, the café by the river.');
  ok('a message opens as words', (await text()).includes('menu.pdf'));
  await shot('11-message');
  await js('U.mid=null;render()');
  await press('Sign out');
  await waitFor('the sign-in to be forgotten', () => !JSON.parse(gmailFile()).refresh);
  await waitFor('the button', () => js(`!!${find('Connect Gmail')}`));
  ok('signing out forgets the sign-in', !(await text()).includes('Café tomorrow?'));
}

app.on('browser-window-created', (_e, win) => {
  if (app.__drove) return; app.__drove = true;
  if (WATCH) win.on('page-title-updated', (e) => { e.preventDefault(); win.setTitle('Foldbase TEST RUN: a stand-in, not Google'); }); else { win.setOpacity(0); win.setIgnoreMouseEvents(true); }
  win.webContents.once('did-finish-load', async () => {
    try { await drive(win); } catch (e) { ok('the run finished', false, `${e.message} | the page said: ${await win.webContents.executeJavaScript('document.getElementById("main")?.innerText.slice(0, 600)').catch(() => '?')}`.replaceAll('\n', ' / ')); }
    console.log(failed ? `${failed} failed` : 'all passed'); app.exit(failed ? 1 : 0);
  });
});
require('../../desktop/main.cjs');
