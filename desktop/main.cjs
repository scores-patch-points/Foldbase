'use strict';
// Foldbase in a window of its own. It runs Foldbase's own server inside this process (app/serve.mjs, on this computer only), shows the page in a window, and gives the
// page a real Chromium to browse with (browser-host.cjs): so Browse here is a web browser, with tabs, sign-ins that stay, downloads, find, and every site, not a frame.
// The bridges the page uses (VLC, search, canon, Panini) are the server's, and this window is already given their key, so there is nothing to pair.
const { app, BrowserWindow, Menu, Tray, nativeImage, ipcMain, session, shell, desktopCapturer } = require('electron');
const path = require('node:path');
// The app is Foldbase, not Electron: what the Dock, the menu bar and the About panel say, and the icon they show.
// The data folder keeps the name it has always had, so an update finds what was already kept there.
app.setName('Foldbase');
app.setPath('userData', path.join(app.getPath('appData'), 'foldbase-desktop'));
if (process.env.FOLDBASE_USERDATA) app.setPath('userData', process.env.FOLDBASE_USERDATA);   // Foldbase running from a sealed drive (drive-boot.cjs): its data is there
const { pathToFileURL } = require('node:url');
const { createBrowsers } = require('./browser-host.cjs');
const { isWebUrl } = require('./browser-rules.cjs');
const { systemInfo, computerName, systemName } = require('./system-info.cjs');
const { createUpdates, oldShell, TYPED, PAGE_SAFE } = require('./updates.cjs');
const hyphae = require('./hyphae-drive.cjs').createHyphaeDrives({ BrowserWindow, shell, spawn: require('node:child_process').spawn, fs: require('node:fs'), path, dir: path.join(__dirname, '..') });
const updates = createUpdates({ fs: require('node:fs'), path, spawn: require('node:child_process').spawn, execPath: process.execPath, dir: path.join(__dirname, '..'), asked: (host) => updateAsked(host) });
let traffic = null; const askedEarly = [], updateAsked = (host) => (traffic ? traffic.add({ host, who: 'Update check', how: 'TLS', secure: true }, { sized: false }) : askedEarly.push(host));   // traffic: app/traffic.mjs, once the server is loaded
const { createNetLog, sentBytes, kindFor, parseFirewallOutput, vpnStatus } = require('./net-status.cjs');
// One traffic ledger for the whole app: the main window's Foldbase sync (locked
// bytes to providers) and every tab's web traffic share counters, but the top
// strip counts only foldbase-sync in/out. Blocked counts denials anywhere.
const netLog = createNetLog();
let osFwCache = { at: 0, state: 'unknown', detail: 'not checked yet' };
const OS_FW_CACHE_MS = 60000; // re-ask the OS at most once a minute: socketfilterfw exec on every poll would be wasteful, staler than this misleads the strip
function osFirewall() {
  const now = Date.now();
  if (now - osFwCache.at < OS_FW_CACHE_MS) return Promise.resolve(osFwCache);
  return new Promise((resolve) => {
    if (process.platform !== 'darwin') {
      osFwCache = { at: now, state: 'unknown', detail: 'OS check only wired on macOS' };
      return resolve(osFwCache);
    }
    require('node:child_process').execFile('/usr/libexec/ApplicationFirewall/socketfilterfw', ['--getglobalstate'], { timeout: 3000 }, (_e, stdout) => {
      osFwCache = { at: now, ...parseFirewallOutput(stdout) };
      resolve(osFwCache);
    });
  });
}
const LOCAL = new Set(['127.0.0.1', 'localhost', '::1']);
// Every session Chromium makes, the small windows' too (a sign-in at archive.org, a drive): one that has a record of its own, as a tab has, sets it after this and it takes this one's place.
app.on('session-created', (ses) => wireFoldbaseTraffic(ses));
function wireFoldbaseTraffic(ses) {
  // Foldbase's own page syncs sealed bytes to providers (relay/mailbox/mail);
  // loopback to its own server is local and never counted.
  ses.webRequest.onBeforeRequest((details, cb) => {
    let host = '', name = '', proto = '';
    try { const u = new URL(details.url); host = u.host; name = u.hostname; proto = u.protocol; } catch { host = details.url; name = details.url; }
    if (LOCAL.has(name)) return cb({}); // hostname, not host: '[::1]:8893'.split(':')[0] is '[', hostname is '::1'
    netLog.log({ tabId: details.webContentsId, origin: details.initiator || '(sync)', action: 'net:' + details.resourceType, target: host, bytes: sentBytes(details), secure: proto === 'https:' || proto === 'wss:', dir: 'out', kind: kindFor(host, true), encrypted: proto === 'https:' || proto === 'wss:', keyId: '(space-key)', verdict: 'allow' });
    cb({});
  });
  ses.webRequest.onCompleted((details) => {
    let host = '', name = '', bytes = 0;
    try { const u = new URL(details.url); host = u.host; name = u.hostname; } catch { host = details.url; name = details.url; }
    if (LOCAL.has(name)) return;
    try {
      const h = details.responseHeaders && (details.responseHeaders['content-length'] || details.responseHeaders['Content-Length']);
      if (Array.isArray(h) && h[0]) bytes = parseInt(h[0], 10) || 0;
    } catch { bytes = 0; }
    netLog.log({ tabId: details.webContentsId, origin: '(provider)', action: 'net:response', target: host, bytes, dir: 'in', kind: kindFor(host, true), encrypted: true, keyId: '(space-key)', verdict: 'allow' });
  });
}

const PORT = 8893;   // typed gap: the first port of this app's own server. The page's data is kept per address, so after the first launch it is the one kept (server-port.cjs).
const PATHS = ['/oc', '/mail', '/panini', '/elinor', '/reader', '/search', '/canon', '/prepare', '/vlc', '/box', '/ai-record'];   // the bridges' own addresses: the key is sent only with these
if (process.env.FOLDBASE_DEBUG_PORT) app.commandLine.appendSwitch('remote-debugging-port', String(Number(process.env.FOLDBASE_DEBUG_PORT)));   // a developer's aid; loopback only

let origin = '', win = null, appServer = null, bridgeKey = '';   // bridgeKey: only when Foldbase is kept in the Mac's vault
/** where the app's own server is on the port Google sends a sign-in back to, that server hears it: -> a way to stop listening, or null */
const serverHears = (port, take) => { if (!appServer || appServer.port !== port) return null; const { signInBack } = appServer; signInBack.take = take; return () => { if (signInBack.take === take) signInBack.take = null; }; };
if (!app.requestSingleInstanceLock()) { app.quit(); }
// a foldbase:// link clicked on this Mac (the packed app names the scheme in its Info.plist, pack-mac.mjs; nothing is registered by running it)
const { openedLink } = require('./open-link.cjs');
let waitingLink = null;
function takeLink() {
  const w = win, link = waitingLink; if (!w || w.isDestroyed() || !link || w.webContents.isLoading()) return; waitingLink = null;
  if (w.isMinimized()) w.restore(); w.focus();
  require('electron').dialog.showMessageBox(w, { type: 'question', message: 'Open this link in Foldbase?', detail: 'It adds a Foldbase to this computer. Open it only if it is yours or from someone you trust.', buttons: ['Open', 'Cancel'], defaultId: 1, cancelId: 1 })
    .then((r) => { if (r.response === 0 && !w.isDestroyed()) return w.webContents.executeJavaScript(`usePasted(${JSON.stringify(link)});1`, true); }).catch(() => {});
}
app.on('open-url', (e, url) => { e.preventDefault(); waitingLink = openedLink(url); takeLink(); });
app.on('second-instance', () => showWindow());

let restBoxes = null;   // the apps in containers are stopped and their files closed before this program ends (app/serve.mjs); shorter than `keepCurrent` waits for the window
async function startServer() {
  const { server, signInBack, useKey, restBoxes: rest } = await import(pathToFileURL(path.join(__dirname, '..', 'app', 'serve.mjs')).href);
  restBoxes = rest; ({ traffic } = await import(pathToFileURL(path.join(__dirname, '..', 'app', 'traffic.mjs')).href)); for (const e of netLog.ledger) traffic.fromWindow(e); netLog.also = traffic.fromWindow; askedEarly.splice(0).forEach(updateAsked);
  if (vault && vault.on) { bridgeKey = require('node:crypto').randomBytes(32).toString('hex'); useKey(bridgeKey); process.env.FOLDBASE_PANINI_CACHE = 'none'; }
  const fs = require('node:fs'), dir = app.getPath('userData'), given = Number(process.env.FOLDBASE_PORT) || 0;
  const listen = (port) => new Promise((resolve) => { const bad = () => resolve(false), ok = () => { server.off('error', bad); resolve(true); }; server.once('error', bad); server.once('listening', ok); server.listen(port, '127.0.0.1'); });
  const ask = async (port) => (await require('electron').dialog.showMessageBox({ type: 'warning', message: `Another program is using port ${port}.`, detail: 'Your Foldbase is kept under that port. Close the other program, then try again.', buttons: ['Try again', 'Quit'], defaultId: 0, cancelId: 1 })).response === 0;
  const port = await pickPort({ given, kept: keptPort(fs, path, dir) || portOfData(fs, path, dir), fallback: PORT, hasData: hasPageData(fs, path, dir), listen, ask });   // no port saved yet (an install from before): the one its data is under
  if (port) appServer = { port, signInBack };
  if (port && !given) keepPort(fs, path, dir, port);   // FOLDBASE_PORT is a one-off: it does not move where the data is looked for next time
  return port;
}
/** this window is given the server's key as the cookie the pairing page would have made, so the bridges answer it */
async function pair(url) {
  const { bridgeToken, COOKIES } = await import(pathToFileURL(path.join(__dirname, '..', 'app', 'connect', 'guard.mjs')).href);
  const key = bridgeKey || process.env.EODB_BRIDGE_TOKEN || bridgeToken();
  for (const p of PATHS) await pages.cookies.set({ url, name: COOKIES.bridge, value: encodeURIComponent(key), path: p, httpOnly: true, sameSite: 'strict', expirationDate: Math.floor(Date.now() / 1000) + 31536000 });
}

const { keptPort, keepPort, portOfData, hasPageData, pickPort } = require('./server-port.cjs');
const { createPasswords } = require('./passwords.cjs');
const { createExtensions } = require('./extensions.cjs');
// Stores are made once the app is ready (the user-data folder is set at the top).
let passwords = null, extensions = null, browsers = null, reachHost = null, radioHost = null, vault = null, pages = null;   // vault: vault/start.cjs, null on every Mac without one. pages: the session Foldbase's own window runs in
const from = (e) => BrowserWindow.fromWebContents(e.sender);
const H = 'foldbase:browser:';
const P = 'foldbase:passwords:';
const X = 'foldbase:extensions:';
const K = 'foldbase:disk:';
ipcMain.handle(H + 'open', (e, t) => browsers.open(from(e), { id: String(t.id), url: String(t.url || ''), isPrivate: !!t.private, from: t.from ? String(t.from) : '', using: !!t.using }));
ipcMain.handle(H + 'close', (e, id) => browsers.close(from(e), String(id)));
ipcMain.handle(H + 'show', (e, id) => browsers.show(from(e), String(id)));
ipcMain.handle(H + 'bounds', (e, b) => browsers.bounds(from(e), { x: +b.x || 0, y: +b.y || 0, width: +b.width || 0, height: +b.height || 0, visible: !!b.visible }));
ipcMain.handle(H + 'navigate', (e, id, url) => browsers.navigate(from(e), String(id), String(url)));
ipcMain.handle(H + 'action', (e, id, a) => browsers.action(from(e), String(id), String(a)));
ipcMain.handle(H + 'find', (e, id, text, forward, next) => browsers.find(from(e), String(id), String(text), !!forward, !!next));
ipcMain.handle(H + 'zoom', (e, id, f) => browsers.zoom(from(e), String(id), +f));
ipcMain.handle(H + 'signin', (e, id, what) => browsers.signin(from(e), String(id), String(what)));
ipcMain.handle(H + 'watch', (e, id, on) => browsers.watch(from(e), String(id), !!on));
ipcMain.handle(H + 'doing', (e, id) => browsers.doing(from(e), String(id)));
ipcMain.handle(H + 'pageText', (e, id, asked) => browsers.pageText(from(e), String(id), asked === true));
ipcMain.handle(H + 'pageLive', (e, id, what, arg) => browsers.pageLive(from(e), String(id), String(what), arg));
ipcMain.handle(H + 'signins', (e) => browsers.signins(from(e)));
ipcMain.handle(H + 'keptSignin', (e, site, what) => browsers.keptSignin(from(e), String(site), String(what)));
ipcMain.handle(H + 'continueWithoutTor', (e, id) => browsers.continueWithoutTor(from(e), String(id)));
ipcMain.handle(H + 'answer', (_e, request, allow) => browsers.answer(String(request), !!allow));
ipcMain.handle(H + 'download', (_e, id, action) => browsers.download(String(id), String(action)));
ipcMain.handle(H + 'clear', (_e, cookies, cache) => browsers.clear(!!cookies, !!cache));
ipcMain.handle(H + 'throughHome', (e, id, on) => browsers.throughHome(from(e), String(id), on === true));
ipcMain.handle(H + 'configure', (e, keep, tor) => browsers.configure(from(e), !!keep, !!tor));
ipcMain.handle(H + 'dispose', (e) => browsers.dispose(from(e)));
ipcMain.handle(H + 'net', async (e) => {
  const ses = e.sender.session;   // the session the asking page runs in (session.fromWebContents is gone)
  const [osFw, proxy] = await Promise.all([
    osFirewall(),
    ses.resolveProxy('https://example.com').catch(() => '(unresolved)'),
  ]);
  // recent: the last flows themselves, not just the numbers, so the Browser's bar can be opened and read
  return { counters: { ...netLog.counters }, osFirewall: osFw, vpn: vpnStatus(require('node:os').networkInterfaces()), proxy: String(proxy || ''), ledgerDepth: netLog.ledger.length, recent: netLog.ledger.slice(-50) };
});
ipcMain.handle(H + 'traffic', (_e, n) => browsers.traffic(n));
ipcMain.handle('foldbase:system', () => ({ ...systemInfo(app.getPath('userData')), name: computerName(), system: systemName() }));
ipcMain.handle(P + 'available', () => !!(passwords && passwords.available()));
ipcMain.handle(P + 'list', () => (passwords ? passwords.list() : []));
ipcMain.handle(P + 'save', (_e, origin, username, password) => { if (!passwords) throw new Error('the password store is not ready'); return passwords.save(String(origin || ''), String(username || ''), String(password || '')); });
ipcMain.handle(P + 'remove', (_e, origin) => !!(passwords && passwords.remove(String(origin || ''))));
ipcMain.handle(P + 'scrape', (e, id) => browsers.readLogin(from(e), String(id || '')));
ipcMain.handle(P + 'fill', (e, id) => browsers.fillLogin(from(e), String(id || '')));
ipcMain.handle(X + 'list', async () => {
  if (!extensions) return [];
  const st = new Map(extensions.status().map((s) => [s.folder, s]));
  return extensions.list().map((x) => ({ ...x, ok: st.has(x.folder) ? st.get(x.folder).ok !== false : null, error: (st.get(x.folder) || {}).error || '' }));
});
ipcMain.handle(X + 'add', async () => {
  if (!extensions) throw new Error('extensions are not ready');
  const { dialog } = require('electron');
  const picked = await dialog.showOpenDialog({ properties: ['openDirectory'], message: 'Choose the unpacked extension’s folder (the one holding manifest.json)' });
  if (picked.canceled || !picked.filePaths.length) return null;
  return extensions.add(picked.filePaths[0]);
});
ipcMain.handle(X + 'remove', async (_e, folder) => !!(extensions && extensions.remove(String(folder || ''))));
ipcMain.handle(X + 'restart', () => savedTyped().then(() => { app.relaunch(); app.exit(0); }));

/** what is typed in the page and not yet written is written before the window goes (typed.js); a page that does not answer in 3 s is not waited for */
const savedTyped = (w = win) => (w && !w.isDestroyed() ? Promise.race([w.webContents.executeJavaScript('window.EODB_SAVE_TYPED?EODB_SAVE_TYPED().then(()=>true):true'), new Promise((r) => setTimeout(r, 3000))]).catch(() => {}) : Promise.resolve());

/** the icon beside the clock (tray.cjs), and this computer controlled from the person's other devices (remote-host.cjs), turned on only from that icon or at the command line */
let tray = null, remote = null, quitting = false;
const keepFile = () => path.join(app.getPath('userData'), 'keep-running.json');
const keepRunning = () => { if (!tray || !require('./tray.cjs').KEEPS[process.platform] || (vault && vault.on)) return false; try { return JSON.parse(require('node:fs').readFileSync(keepFile(), 'utf8')) !== false; } catch { return true; } };
function showWindow() { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.webContents.setBackgroundThrottling(true); win.show(); win.focus(); } else if (origin && !(vault && vault.on)) makeWindow(); }
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => { if (remote) remote.stop(); if (tray) tray.end(); });
async function wireTray() {
  const os = require('node:os'), fs = require('node:fs');
  remote = require('./remote-host.cjs').createRemoteHost({ dir: process.env.FOLDBASE_REMOTE_DIR || path.join(os.homedir(), '.foldbase', 'remote'), log: (t) => console.log(t),
    page: (code) => (win && !win.isDestroyed() && win.webContents.getURL().startsWith(`${origin}/`) ? win.webContents.executeJavaScript(code) : Promise.reject(new Error('no page'))) });
  tray = require('./tray.cjs').createTray({ Tray, Menu, nativeImage, facts: remote.facts, keep: keepRunning,
    act: { show: showWindow, quit: () => app.quit(), turn: remote.turn, end: remote.endAll, keep: (on) => { try { fs.writeFileSync(keepFile(), JSON.stringify(on), { mode: 0o600 }); } catch { /* it stays as it was */ } } } });
  await remote.start();   // after the icon: a page that is slow or locked must not hold it back
}

function makeWindow() {
  win = new BrowserWindow({ width: 1320, height: 880, minWidth: 480, minHeight: 480, title: 'Foldbase', icon: path.join(__dirname, '..', 'app', 'icon-512.png'), backgroundColor: '#17171a', webPreferences: { preload: path.join(__dirname, 'preload.cjs'), additionalArguments: process.env.FOLDBASE_DRIVE_URL ? [`--foldbase-drive=${encodeURIComponent(JSON.stringify({ url: process.env.FOLDBASE_DRIVE_URL, name: process.env.FOLDBASE_DRIVE_NAME || 'Drive' }))}`] : [], contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false, spellcheck: true, ...(vault && vault.on ? vault.web : {}) } });
  const wc = win.webContents;
  require('./mesh-pick.cjs').wireMeshPick(wc, { own: (c) => !!origin && c.getURL().startsWith(`${origin}/`), choose: async (names) => (await require('electron').dialog.showMessageBox(win, { type: 'question', message: 'Which radio?', buttons: [...names, 'Cancel'], cancelId: names.length })).response });   // a MeshCore radio (app/mesh-ui.js)
  wc.on('did-finish-load', () => setTimeout(takeLink, 1000));   // a link that started the app waits for the page
  wc.setWindowOpenHandler(({ url }) => { if (process.env.FOLDBASE_DRIVE_URL && url.startsWith(process.env.FOLDBASE_DRIVE_URL)) return { action: 'allow', overrideBrowserWindowOptions: { webPreferences: { sandbox: true, contextIsolation: true, preload: undefined } } }; if (isWebUrl(url)) shell.openExternal(url); return { action: 'deny' }; });   // a link meant for another window goes to the person's own browser
  wc.on('will-navigate', (e, url) => { if (new URL(url).origin !== origin) { e.preventDefault(); if (isWebUrl(url)) shell.openExternal(url); } });   // Foldbase's window shows Foldbase and nothing else
  let saved = false;
  // closed with the icon there: hidden, and still at work (Chromium would slow a hidden page to once a minute, so not that)
  win.on('close', (e) => { if (saved) return; e.preventDefault(); if (!quitting && keepRunning()) { savedTyped(win); win.webContents.setBackgroundThrottling(false); win.hide(); return; } const w = win; savedTyped(w).then(shutDisks).then((ok) => { if (!ok) return; return Promise.all([vault && vault.on && vault.settled(3000), restBoxes && restBoxes(9000)]).then(() => { saved = true; if (!w.isDestroyed()) w.close(); }); }); });   // quitting closes the window too, so this covers Quit, closing and a restart for an update
  win.on('closed', () => { win = null; });
  // the page holds a close back (beforeunload: a file being edited, a copy under way); Electron then neither asks nor closes, so ask here. Not while the updater restarts: it waits for later.
  wc.on('will-prevent-unload', (e) => { if (restarting) return; const { dialog } = require('electron'); if (dialog.showMessageBoxSync(win, { type: 'question', message: 'Leave Foldbase?', detail: 'What is not saved or not finished will be lost.', buttons: ['Leave', 'Stay'], defaultId: 1, cancelId: 1 }) === 0) e.preventDefault(); else quitting = false; });
  if (old) wc.on('did-finish-load', () => wc.executeJavaScript(`typeof offerDownload==='function'&&offerDownload('This Mac app is old. Get a new one.',${JSON.stringify(DOWNLOAD)})`).catch(() => {}));
  win.loadURL(`${origin}/index.html`);
}

// Updates: the updater (app/local/update.mjs) keeps this copy at GitHub's main when the app opens, and while it is open (keepCurrent). These say what it did, and let the person ask.
async function checkNow(quiet, given) {
  const r = given || await updates.check();
  const out = updates.say(r);
  if (quiet && !out.restart) return;   // the repeating check speaks only when a new copy is waiting
  const { dialog } = require('electron');
  const answer = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, { type: out.restart ? 'info' : r.status === 'current' ? 'info' : 'warning', message: out.text, buttons: out.restart ? ['Restart now', 'Later'] : ['OK'], defaultId: 0, cancelId: out.restart ? 1 : 0 });
  if (out.restart && answer.response === 0) { await savedTyped(); app.relaunch(); app.exit(0); }
}
/** always on the newest copy, with no button to press (updates.cjs `keep`): never under the person's hands, and never while something typed in Foldbase or in a tab would be lost */
let keeping = null, restarting = false;
const DOWNLOAD = 'https://github.com/scores-patch-points/Foldbase/releases/latest';
const old = oldShell(process.versions.electron, (require('./package.json').devDependencies || {}).electron);
function keepCurrent() {
  let left = BrowserWindow.getFocusedWindow() ? 0 : Date.now();
  const { webContents, powerMonitor } = require('electron');
  const away = () => { const idle = powerMonitor.getSystemIdleTime() * 1000; return BrowserWindow.getFocusedWindow() || !left ? (idle >= 5 * 60 * 1000 ? idle : 0) : Date.now() - left; };   // a window left in front, with nobody at the computer, counts as away
  const asked = (f) => Promise.race([f, new Promise((_, no) => setTimeout(() => no(new Error('no answer')), 5000))]);
  const safe = async (ms) => {
    for (const c of webContents.getAllWebContents()) {
      if (c.isDestroyed() || c.isCurrentlyAudible() || c.getURL().startsWith('devtools:')) { if (!c.isDestroyed() && c.isCurrentlyAudible()) return false; continue; }
      if (win && c === win.webContents) { if (!await asked(c.executeJavaScript(PAGE_SAFE(ms)))) return false; } else if (isWebUrl(c.getURL())) {
        if (await asked(c.executeJavaScriptInIsolatedWorld(998, [{ code: TYPED }]))) return false;
        for (const f of c.mainFrame.framesInSubtree) if (f !== c.mainFrame && await asked(f.executeJavaScript(TYPED)).catch(() => false)) return false;   // a message being written is often in a frame of its own; one that runs no scripts has nothing to say
      }
    }
    return true;
  };
  keeping = updates.keep({ away, safe, restart: () => {   // a page may refuse to be closed: then nothing starts again, and it is asked again later
    const again = () => app.relaunch(); app.once('will-quit', again); restarting = true; app.quit(); setTimeout(() => { restarting = quitting = false; app.removeListener('will-quit', again); keeping.again(); }, 15000);
  } });
  app.on('browser-window-blur', () => { left = Date.now(); keeping.left(); });
  app.on('browser-window-focus', () => { left = 0; keeping.back(); });
}
ipcMain.handle('foldbase:update', (e) => { if (!win || e.sender !== win.webContents) throw new Error('not for this page'); if (keeping) keeping.look(); return !!keeping; });   // the page met something from a newer Foldbase
function updateItems() {
  if (!updates.available()) return [];   // a run from the source has no updater
  const seen = updates.last();
  return [{ type: 'separator' }, { label: updates.short() ? `Version ${updates.short()}` : 'Version unknown', enabled: false }, ...(seen && seen.status !== 'current' && seen.status !== 'updated' ? [{ label: `Last check: ${seen.status}`, enabled: false }] : []), { label: 'Check for Updates…', click: () => checkNow(false) }, ...(old ? [{ label: 'Get the new Mac app…', click: () => shell.openExternal(DOWNLOAD) }] : [])];
}
function menu() {
  const mac = process.platform === 'darwin';   // no accelerators that the Browser's own keys need (reload, close tab, find): those go to the page's screen
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    // the app menu is written out, not the appMenu role: in a run from the source the role takes its title from Electron's own bundle, so it would say "Electron"
    ...(mac ? [{ label: 'Foldbase', submenu: [{ role: 'about', label: 'About Foldbase' }, ...updateItems(), ...(vault ? [{ type: 'separator' }, { label: 'Vault…', click: () => vault.show() }] : []), { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide', label: 'Hide Foldbase' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit', label: 'Quit Foldbase' }] }] : []),
    { label: 'File', submenu: [{ label: 'Open Hyphae Drive', click: () => hyphae.open().catch((e) => require('electron').dialog.showMessageBox({ message: 'The drive did not open', detail: e.message })) }] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'View', submenu: [{ label: 'Reload Foldbase', accelerator: 'CmdOrCtrl+Shift+Alt+R', click: () => win && win.webContents.reloadIgnoringCache() }, { role: 'toggleDevTools' }, { role: 'togglefullscreen' }] },
    { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, ...(mac ? [{ type: 'separator' }, { role: 'front' }] : [{ role: 'quit' }])] },
  ]));
}

app.on('will-quit', () => hyphae.stop());
/** project disks (disk.cjs). Yes is Touch ID, asked here in the main process: no page, port or command can give it. */
let disks = null;
async function shutDisks() {
  const held = disks ? await disks.closeAll('quit').catch(() => []) : [];
  if (!held.length) return true;
  require('electron').dialog.showMessageBox({ type: 'warning', message: 'A project disk is still in use.', detail: held.map((h) => `${h.name}: ${h.busy.join(', ') || 'a program'} is using it. Close it there, then quit again.`).join('\n'), buttons: ['OK'] });
  return false;
}
function wireDisks() {
  const { systemPreferences, safeStorage, powerMonitor } = require('electron');
  const page = (code) => (win && !win.isDestroyed() ? win.webContents.executeJavaScript(code) : Promise.reject(new Error('the window is closed')));
  const within = (ms, p) => Promise.race([p, new Promise((_r, no) => setTimeout(() => no(new Error('too slow')), ms).unref())]);
  disks = require('./disk.cjs').createProjectDisk({
    approve: async (name) => {
      if (process.platform !== 'darwin' || !systemPreferences.canPromptTouchID()) throw new Error('This computer has no Touch ID, so a project disk cannot be opened.');
      await systemPreferences.promptTouchID(`open “${name}” as a disk that other programs on this Mac can read`);
    },
    seal: (text) => safeStorage.encryptString(text).toString('base64'),
    unseal: (line) => safeStorage.decryptString(Buffer.from(line, 'base64')),
    beforeClose: (id) => (vault && vault.on && !vault.isOpen() ? Promise.resolve() : within(600000, page(`diskBefore(${JSON.stringify(id)})`))),   // locked, there is nowhere to put it: it stays sealed on the disk
  });
  for (const what of ['status', 'open', 'close', 'drop', 'list', 'manifest', 'put', 'read', 'remove']) ipcMain.handle(K + what, (e, ...a) => { if (!win || e.sender !== win.webContents || !e.senderFrame.url.startsWith(`${origin}/`)) throw new Error('not for this page'); return disks[what](...a); });
  const shut = (why) => disks.closeAll(why).catch(() => {});
  powerMonitor.on('lock-screen', () => shut('screen locked'));
  powerMonitor.on('suspend', () => shut('sleep'));
  app.on('web-contents-created', (_e, wc) => wc.on('did-start-navigation', (ev, _url, inPlace, main) => { if (win && wc === win.webContents && (ev.isMainFrame ?? main) && !(ev.isSameDocument ?? inPlace)) shut('the page was reloaded'); }));
  app.on('before-quit', (e) => {
    if (!disks.status().open.length) return;
    e.preventDefault();
    shutDisks().then((ok) => { if (ok) app.quit(); else quitting = false; });
  });
  return disks;
}

app.whenReady().then(async () => {
  if (process.platform === 'darwin' && app.dock) app.dock.setIcon(path.join(__dirname, '..', 'app', 'icon-512.png'));   // the Dock shows Foldbase's icon, not Electron's
  app.setAboutPanelOptions({ applicationName: 'Foldbase', applicationVersion: `${require('./package.json').version}${updates.short() ? ` (${updates.short()})` : ''}` });
  const userData = app.getPath('userData');
  const { safeStorage, session: ses } = require('electron');
  const disk = wireDisks();
  if (app.hasSingleInstanceLock()) await disk.sweep().catch(() => {});   // one a crash left attached is closed, and before the vault is asked for: that may be never answered
  vault = process.env.FOLDBASE_DRIVE_URL ? null : await require('./vault/start.cjs').start({ app, BrowserWindow, ipcMain, session: ses, dialog: require('electron').dialog, powerMonitor: require('electron').powerMonitor });   // null unless a vault was installed on this Mac
  if (vault === 'quit') { vault = null; app.quit(); return; }
  const inside = vault && vault.on, files = inside ? vault.files : require('node:fs'); pages = inside ? vault.session : ses.defaultSession;
  passwords = createPasswords({ safeStorage, fs: files, path, dir: userData });
  extensions = createExtensions({ fs: files, path, dir: userData, load: async (folder) => ses.defaultSession.loadExtension(folder) });
  browsers = createBrowsers({ ...(inside ? { signins: require('./signins.cjs').createSignins({ session: vault.signins, fs: files, path, dir: userData }) } : {}), emit: (window, event) => { if (window && !window.isDestroyed()) window.webContents.send('foldbase:browser:event', event); }, passwords, netLog, ways: () => reachHost && reachHost.ways });
  app.on('login', (e, _wc, _details, info, answer) => { if (!info.isProxy || !reachHost) return; e.preventDefault(); reachHost.ways.login(info).then((w) => (w ? answer(...w) : answer()), () => answer()); });   // the way through the person's other computer asks for a word only this app has
  wireFoldbaseTraffic(pages);
  require('./gmail-signin.cjs').createGmail({ safeStorage, fs: files, path, dir: userData, openExternal: (url) => shell.openExternal(url), browserSession: (window) => browsers.profile(window, 'google'), browserDownload: (passes) => browsers.downloaded(passes), View: require('electron').WebContentsView, userAgent: app.userAgentFallback, standin: process.env.FOLDBASE_GOOGLE_STANDIN || '', downloads: app.getPath('downloads'), clipboard: require('electron').clipboard, gcloudPath: process.env.FOLDBASE_GCLOUD ?? null, serverHears, keyRelay: process.env.FOLDBASE_GOOGLE_STANDIN ? process.env.FOLDBASE_KEY_RELAY || '' : '', ...(process.env.FOLDBASE_GOOGLE_STANDIN && process.env.FOLDBASE_CALLBACK_PORT ? { callbackPort: Number(process.env.FOLDBASE_CALLBACK_PORT) } : {}) }).register(ipcMain, { from, own: (url) => !!origin && url.startsWith(`${origin}/`) });   // Sign in with Gmail, for Mail
  require('./passkey-door.cjs').createPasskeyDoor({ openExternal: (url) => shell.openExternal(url), page: process.env.FOLDBASE_PASSKEY_PAGE || undefined, back: () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); app.focus({ steal: true }); win.focus(); } } }).register(ipcMain, { from, own: (url) => !!origin && url.startsWith(`${origin}/`) });
  reachHost = require('./reach.cjs').createReachHost({ dir: userData, app, safeStorage, dialog: require('electron').dialog, shell, origin: () => origin, keysWindow: (parent) => { const { BrowserWindow, session } = require('electron'); return require('./archive-keys.cjs').archiveKeys({ BrowserWindow, session, parent }); }, emit: (s) => { if (win && !win.isDestroyed()) win.webContents.send('foldbase:reach:event', s); } });
  reachHost.register(ipcMain, { from, own: (url) => !!origin && url.startsWith(`${origin}/`) });
  radioHost = require('./radio.cjs').createRadioHost({ dir: userData }); radioHost.register(ipcMain, { own: (url) => !!origin && url.startsWith(`${origin}/`) });   // Radio (LoRa): nothing fetched before a yes
  const ext = inside ? [] : await extensions.start().catch((e) => [{ folder: '', name: '', ok: false, error: (e && e.message) || String(e) }]);
  console.log(`Foldbase: ${ext.filter((e) => e.ok).length} extension(s) loaded${ext.some((e) => !e.ok) ? ` (${ext.filter((e) => !e.ok).length} failed)` : ''}`);
  const port = await startServer(); if (!port) { app.quit(); return; } origin = `http://127.0.0.1:${port}`; console.log('Foldbase: its server is on', origin);
  // what is running here (app/running.mjs): only for our own page, never for a site shown in a tab
  const watcher = import(require('node:url').pathToFileURL(path.join(__dirname, '..', 'app', 'running.mjs')).href).then((m) => m.makeRunning({ dir: path.join(userData, 'running'), judged: true })).catch((e) => { console.warn('Foldbase: cannot see what is running:', e.message); return null; });
  ipcMain.handle('foldbase:running', async (e, q) => { if (!origin || !e.senderFrame || !e.senderFrame.url.startsWith(`${origin}/`) || e.senderFrame !== e.sender.mainFrame) throw new Error('not for this page'); const w = await watcher; return w ? w.ask(q) : { error: 'cannot-look' }; });
  await reachHost.restore();   // before the page looks for them
  radioHost.restore().catch((e) => console.warn('Foldbase: radio did not start again:', e.message));
  await pair(origin); console.log('Foldbase: the bridges\' key is in this window\'s session');
  const own = (contents) => contents.getURL().startsWith(origin);   // the permissions below are for Foldbase's own window; a page in a tab is asked about through the screen
  pages.setPermissionRequestHandler((contents, permission, callback) => callback(own(contents) && ['media', 'display-capture', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'notifications', 'pointerLock'].includes(permission)));   // pointerLock: a game holds the mouse until Esc
  pages.setPermissionCheckHandler((contents, permission) => !!contents && own(contents) && ['media', 'clipboard-sanitized-write', 'fullscreen'].includes(permission));
  // recording the screen from Foldbase (capture.js): the system's own picker where there is one, else the first screen
  pages.setDisplayMediaRequestHandler((_request, callback) => { desktopCapturer.getSources({ types: ['screen', 'window'] }).then((s) => callback(s.length ? { video: s[0] } : {})).catch(() => callback({})); }, { useSystemPicker: true });
  menu(); makeWindow(); if (vault) vault.attach({ window: () => win, disks: () => disks.closeAll('the vault locked'), disksNow: () => disks.closeNow('the vault locked').catch(() => {}), make: makeWindow, typed: savedTyped, tabs: (w) => browsers.dispose(w), origin: () => origin, own: (url) => url.startsWith(`${origin}/`) }); console.log('Foldbase: window opened');
  if (updates.available()) keepCurrent();
  if (!process.env.FOLDBASE_DRIVE_URL) wireTray().catch((e) => console.warn('Foldbase: no icon beside the clock:', e.message));
  require('./sync-status.cjs').watch(() => win, path.join(__dirname, '..', 'sync-status.json'));   // sync facts only, written for diagnosis; nothing comes in through it
  app.on('activate', () => { if (win && !win.isDestroyed() && !win.isVisible()) showWindow(); else if (!BrowserWindow.getAllWindows().length && !(vault && vault.on)) makeWindow(); });
}).catch((e) => { console.error('Foldbase could not start:', e && e.stack || e); app.exit(1); });
app.on('will-quit', () => { if (reachHost) reachHost.end(); if (radioHost) radioHost.end(); if (vault) vault.end(); });
app.on('window-all-closed', () => app.quit());   // the server is part of this app: closing the last window ends it
