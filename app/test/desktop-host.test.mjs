// the desktop app (desktop/): it cannot be run in a test, so what is held here is everything that can be read without Electron: the rules the host enforces, that the host
// object the page is given has every method the Browser's screen calls on it, that the messages the preload sends are the ones the main process answers, and the app's own
// promises (it shows Foldbase and only Foldbase in its window, it keeps the bridges' key to itself, nothing runs from the network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const rules = require('../../desktop/browser-rules.cjs');

test('only web pages are loaded or followed: http and https, with no sign-in in the address', () => {
  for (const ok of ['https://example.com/', 'http://localhost:8080/x?y=1#z']) assert.equal(rules.isWebUrl(ok), true, ok);
  for (const no of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,x', 'about:blank', 'ftp://x/y', 'https://user:pw@example.com/', 'https://user@example.com/', '', null, undefined, 5, 'not a url']) assert.equal(rules.isWebUrl(no), false, String(no));
  assert.equal(rules.originOf('https://a.example:8443/p?q'), 'https://a.example:8443'); assert.equal(rules.originOf('file:///x'), '');
});

test('permissions: only the short list is ever asked about, everything else is refused', () => {
  for (const p of ['media', 'geolocation', 'notifications', 'display-capture', 'fullscreen']) assert.equal(rules.permissionName(p), p);
  for (const p of ['usb', 'serial', 'hid', 'openExternal', 'bluetooth', '__proto__', 'constructor', '']) assert.equal(rules.permissionName(p), undefined, p);
});

test('a download never replaces a file, is only a name, and a program is shown in its folder, not run', () => {
  const taken = new Set(['/d/a.zip', '/d/a (1).zip']), exists = (f) => taken.has(f);
  assert.equal(rules.uniquePath('/d', 'a.zip', exists), '/d/a (2).zip'); assert.equal(rules.uniquePath('/d', 'b.zip', exists), '/d/b.zip'); assert.equal(rules.uniquePath('/d', '../../etc/passwd', exists), '/d/passwd'); assert.equal(rules.uniquePath('/d', '\0', exists), '/d/download');
  for (const p of ['x.app', 'setup.exe', 'run.sh', 'a.command', 'x.pkg', 'x.dmg', 'X.JAR']) assert.equal(rules.isProgram(p), true, p); for (const p of ['a.pdf', 'a.png', 'notes.txt']) assert.equal(rules.isProgram(p), false, p);
});

test('keys pressed inside a page mean the same browser commands the screen takes: Cmd on a Mac, Ctrl elsewhere, nothing with Alt, nothing for a key that is not pressed down', () => {
  const key = (k, o = {}) => ({ type: 'keyDown', key: k, control: false, meta: false, alt: false, shift: false, ...o });
  assert.deepEqual(rules.shortcutOf(key('t', { meta: true }), true), { name: 'newtab', arg: undefined }); assert.equal(rules.shortcutOf(key('t', { control: true }), true), undefined, 'Ctrl is not the key on a Mac'); assert.equal(rules.shortcutOf(key('t', { control: true }), false).name, 'newtab');
  assert.equal(rules.shortcutOf(key('t', { meta: true, shift: true }), true).name, 'reopen'); assert.equal(rules.shortcutOf(key('n', { meta: true, shift: true }), true).name, 'newprivate'); assert.equal(rules.shortcutOf(key('n', { meta: true }), true), undefined, 'a new window is not a browser command here');
  assert.equal(rules.shortcutOf(key('r', { meta: true }), true).name, 'reload'); assert.equal(rules.shortcutOf(key('r', { meta: true, shift: true }), true).name, 'hardreload'); assert.equal(rules.shortcutOf(key('l', { meta: true }), true).name, 'address'); assert.equal(rules.shortcutOf(key('w', { meta: true }), true).name, 'closetab');
  assert.deepEqual(rules.shortcutOf(key('3', { meta: true }), true), { name: 'select', arg: 3 }); assert.equal(rules.shortcutOf(key('Tab', { meta: true, shift: true }), true).name, 'prev'); assert.deepEqual(rules.shortcutOf(key('y', { meta: true }), true), { name: 'panel', arg: 'history' });
  assert.equal(rules.shortcutOf(key('t', { meta: true, alt: true }), true), undefined); assert.equal(rules.shortcutOf({ ...key('t', { meta: true }), type: 'keyUp' }, true), undefined); assert.equal(rules.shortcutOf(key('t'), true), undefined, 'no modifier, no command'); assert.equal(rules.shortcutOf(key('constructor', { meta: true }), true), undefined);
});

test('the host object the page is given has every method the Browser screen calls on a host without checking first, and the messages it sends are the ones the main process answers', () => {
  const ui = read('app/browser-ui.mjs'), pre = read('desktop/preload.cjs'), main = read('desktop/main.cjs');
  const used = new Set([...ui.matchAll(/\bhost\.(\w+)\(/g)].map((m) => m[1])), optional = new Set([...ui.matchAll(/\bhost\.(\w+)\?\./g)].map((m) => m[1]));
  const exposed = new Set([...pre.matchAll(/^  (\w+)[(:]/gm)].map((m) => m[1]));   // regex-ok: our own source
  for (const name of used) if (!optional.has(name) && !['includes', 'history'].includes(name))   // history is used only where the host says it has it (has('history')); this one does not: the screen keeps its own
    assert.ok(exposed.has(name), `the screen calls host.${name}() and the preload does not give it`);
  for (const name of ['features', 'surface', 'about', 'subscribe', 'dispose', 'configure', 'answer', 'clear', 'download']) assert.ok(exposed.has(name), name);
  const chan = { '': 'H', p: 'P', x: 'X' };
  const sent = new Map([...pre.matchAll(/([px]?)call\('(\w+)'/g)].map((m) => [`${chan[m[1]]}:${m[2]}`, 1]));   // regex-ok: our own source
  const answered = new Set([...main.matchAll(/ipcMain\.handle\(([HPX]) \+ '(\w+)'/g)].map((m) => `${m[1]}:${m[2]}`));   // regex-ok: our own source
  assert.deepEqual([...sent.keys()].filter((n) => !answered.has(n)), [], 'every message the preload sends is answered'); assert.deepEqual([...answered].filter((n) => !sent.has(n)), [], 'and every handler is used');
  assert.ok(pre.includes("contextBridge.exposeInMainWorld('foldbaseHost', { browser, passwords, extensions, system, running, cloud, gmail, passkey, reach, places, update, radio, disk, sealed })") && read('app/index.html').includes('window.foldbaseHost&&window.foldbaseHost.browser'), 'where the page looks for it');
  for (const f of ['tabs', 'private', 'find', 'zoom', 'downloads', 'print', 'bookmarks', 'clear']) assert.ok(pre.includes(`'${f}'`), `feature ${f}`);
});

test('the window shows Foldbase and only Foldbase; a link meant for elsewhere goes to the person\'s own browser; the bridges\' key is kept in the window\'s own session; only web addresses are opened; nothing is fetched from the network to run', () => {
  const main = read('desktop/main.cjs'), host = read('desktop/browser-host.cjs'), pre = read('desktop/preload.cjs');
  assert.ok(main.includes("wc.on('will-navigate', (e, url) => { if (new URL(url).origin !== origin)") && main.includes('shell.openExternal(url)') && main.includes('isWebUrl(url)'));
  assert.ok(main.includes('contextIsolation: true') && main.includes('sandbox: true') && main.includes('nodeIntegration: false') && main.includes('webviewTag: false'), 'the window is sandboxed'); assert.ok(host.includes('sandbox: true') && host.includes('nodeIntegration: false') && host.includes("setWebRTCIPHandlingPolicy('default_public_interface_only')"), 'and so is each tab');
  assert.ok(main.includes("httpOnly: true, sameSite: 'strict'") && main.includes("const PATHS = ['/oc', '/mail', '/panini', '/elinor', '/reader', '/search', '/canon', '/prepare', '/vlc', '/ai-record']"), 'the key is a cookie for the bridges\' own addresses only');
  assert.ok(main.includes("server.listen(port, '127.0.0.1')"), 'the server answers this computer only'); assert.ok(!/https?:\/\/(?!127\.0\.0\.1)[a-z]/i.test(main.replace(/\/\/.*$/gm, '')), 'no address of anyone else is loaded');   // regex-ok: our own source
  assert.ok(!/nodeIntegration:\s*true|webSecurity:\s*false|allowRunningInsecureContent/.test(main + host), 'nothing that weakens the page sandbox'); assert.ok(!/require\('node:/.test(pre), 'the preload reaches no Node module');   // regex-ok: our own source
  // A sign-in page refuses the plain browser user agent from an embedded Chromium; Electron's own is what it accepts. Only its sign-in hosts get it back.
  assert.ok(host.includes('onBeforeSendHeaders') && host.includes('const SIGNIN = /^https:\\/\\/accounts\\.') && host.includes("'User-Agent': nativeUA"), 'the sign-in hosts get Electron\'s user agent back, and nothing else does');
  assert.ok(host.indexOf('setUserAgent') < host.indexOf('onBeforeSendHeaders'), 'the strip is the rule; the sign-in exception sits after it');
  assert.ok(host.includes('permissionName(permission)') && host.includes('setDevicePermissionHandler(() => false)'), 'a page is asked about only what the short list allows');
});

test('the package is its own small project (Electron is installed only here, never in the app\'s folder), it starts with `npm start`, and the folder is not committed with its downloads', () => {
  const pkg = JSON.parse(read('desktop/package.json')); assert.equal(pkg.main, 'main.cjs'); assert.equal(pkg.scripts.start, 'electron .'); assert.ok(pkg.devDependencies.electron, 'Electron is a development dependency here');
  assert.equal(fs.existsSync(new URL('../../package.json', import.meta.url)) ? (JSON.parse(read('package.json')).dependencies || {}).electron : undefined, undefined, 'the repository itself still has no dependencies');
  assert.match(read('.gitignore'), /^node_modules\/$/m, 'every node_modules is ignored');   // regex-ok: our own source
  for (const f of ['main.cjs', 'preload.cjs', 'browser-host.cjs', 'browser-rules.cjs']) assert.ok(fs.existsSync(new URL(`../../desktop/${f}`, import.meta.url)), f);
});

test('the renderer surface is exactly the allowlist, and any new channel fails here until it is deliberately added', () => {
  const pre = read('desktop/preload.cjs'), main = read('desktop/main.cjs');
  const m = pre.match(/exposeInMainWorld\('foldbaseHost', \{([^}]*)\}\)/); assert.ok(m, 'one surface object');
  assert.deepEqual(m[1].split(',').map((s) => s.trim()).sort(), ['browser', 'cloud', 'disk', 'extensions', 'gmail', 'passkey', 'passwords', 'places', 'radio', 'reach', 'running', 'sealed', 'system', 'update'], 'no shell, no fs: a terminal in the renderer gets exactly this. `running` lists this person\'s programs and asks one to stop (app/running.mjs); it starts nothing');
  assert.deepEqual([...pre.matchAll(/exposeInMainWorld\('(\w+)'/g)].map((x) => x[1]), ['foldbaseKeep', 'foldbaseHost'], 'two surfaces, and no third');   // regex-ok: our own source
  assert.ok(pre.includes("if (kept) contextBridge.exposeInMainWorld('foldbaseKeep', { set: (k, v) => ipcRenderer.send('foldbase:keep:set', k, v), ask: (op, name, body, fresh) => invoke('foldbase:keep', op, name, body, fresh) });"), 'only when Foldbase is kept in the vault: the vault, and nothing else');
  assert.ok(read('desktop/radio.cjs').includes("if (!own(e.senderFrame ? e.senderFrame.url : '')) throw new Error('not for this page')"), 'radio (radio.cjs): status and switches, answered for the app\u2019s own page only');
  assert.ok(main.includes("if (!win || e.sender !== win.webContents || !e.senderFrame.url.startsWith(`${origin}/`)) throw new Error('not for this page'); return disks[what](...a);") && main.includes('await systemPreferences.promptTouchID('), 'project disks: answered for the app\u2019s own window only, and opened only after Touch ID asked by the main process');
  assert.ok(pre.includes("const places = { add: (kind, secret) => rask('add', kind, secret), find: () => rask('find'), drop: (route) => rask('drop', route), open: (host, kind) => rask('open', host, kind), site: (secret, files) => rask('site', secret, files), siteEnd: (secret) => rask('siteEnd', secret), judge: (texts) => rask('judge', texts), checker: () => rask('checker'), wayback: (name, html) => rask('wayback', name, html), saved: (stop) => rask('saved', stop), carry: (url, o) => rask('carry', url, o), archiveKeys: () => rask('archiveKeys'),"), 'a place is chosen in the system\u2019s own dialog: the page never names a folder (reach.cjs; its channels are held in desktop-reach.test.mjs)');
  assert.deepEqual([...main.matchAll(/ipcMain\.handle\('([^']+)'/g)].map((x) => x[1]), ['foldbase:system', 'foldbase:update', 'foldbase:running'], 'the three channels outside a prefix: running answers only the top frame of the app\u2019s own page (held below); the other two take nothing from the page: system is read-only (processor, memory and disk); update only asks the updater to look now, and answers the app\u2019s own window only');
  assert.ok(main.includes("ipcMain.handle('foldbase:running', async (e, q) => { if (!origin || !e.senderFrame || !e.senderFrame.url.startsWith(`${origin}/`) || e.senderFrame !== e.sender.mainFrame) throw new Error('not for this page');"), 'running answers only the app\u2019s own page, never a site in a tab or a frame');
  assert.ok(main.includes("ipcMain.handle('foldbase:update', (e) => { if (!win || e.sender !== win.webContents) throw"), 'update answers only the app\u2019s own window');
  assert.deepEqual([...pre.matchAll(/require\('([^']+)'\)/g)].map((x) => x[1]), ['electron'], 'the preload reaches nothing but the bridge');
  const prefixes = new Set([...main.matchAll(/ipcMain\.handle\((\w) \+/g)].map((x) => x[1]));
  assert.deepEqual([...prefixes].sort(), ['H', 'K', 'P', 'X'], 'a new channel prefix (a future shell channel would be one) fails here until the allowlist above names it');
});

// "My cloud": one channel, registered by claim-run.cjs, not by a prefix in main.cjs, so it is held here
test('the cloud surface is one channel that answers only the app\'s own window, and only what it lists', () => {
  const pre = read('desktop/preload.cjs'), run = read('desktop/claim-run.cjs'), main = read('desktop/main.cjs'), hands = read('desktop/claim-hands.cjs');
  const asked = [...pre.matchAll(/\bask\('(\w+)'/g)].map((m) => m[1]).sort();   // regex-ok: our own source
  const answered = [...run.matchAll(/what === '(\w+)'/g)].map((m) => m[1]);   // regex-ok: our own source
  assert.deepEqual(asked, [...new Set(answered)].sort(), 'every message the preload sends is answered, and every answer is used');
  assert.deepEqual([...run.matchAll(/ipcMain\.handle\((\w+)/g)].map((m) => m[1]), ['CHANNEL']);   // regex-ok: our own source
  assert.ok(run.includes('window.webContents !== event.sender') && run.includes('own(event.senderFrame?.url'), 'only the app\'s own page is answered');
  assert.ok(main.includes('createCloud(') && main.includes('own: (url) => !!origin && url.startsWith(`${origin}/`)'), 'its own address');
  assert.ok(run.includes('sandbox: true') && run.includes('nodeIntegration: false') && run.includes('contextIsolation: true') && !run.includes('preload'), 'the claim\'s views are sandboxed pages with no bridge');
  assert.ok(!run.includes('persist:') && !run.includes('.debugger') && !(run + hands).includes('sendInputEvent'), 'in memory only, and nothing that could press a button');
});

test('private tabs through Tor: no way round the proxy, no icon fetched by the screen, and what a private tab opens stays private', () => {
  assert.ok(!rules.TOR_PROXY.proxyRules.includes('direct') && rules.TOR_PROXY.proxyRules.split(',').every((r) => r.startsWith('socks5://127.0.0.1:')), 'only Tor on this computer, and nothing to fall back to');
  assert.equal(rules.TOR_PROXY.proxyBypassRules, '<-loopback>', 'this computer\'s own servers are not reached past it either');
  assert.equal(rules.torError(-130, 'ERR_PROXY_CONNECTION_FAILED'), rules.TOR_DOWN); assert.match(rules.torError(-120, 'ERR_SOCKS_CONNECTION_FAILED'), /ERR_SOCKS/);   // regex-ok: an error code
  assert.equal(rules.privateIcon(['https://tracker.example/i.png']), null); assert.equal(rules.privateIcon(['https://a.example/i.png', 'data:image/png;base64,AA==']), 'data:image/png;base64,AA==');
  const host = read('desktop/browser-host.cjs'), ui = read('app/browser-ui.mjs');
  assert.ok(host.includes("jar.ready = Promise.resolve(tor === 'home' ? ways().proxy() : tor ? TOR_PROXY : DIRECT).then((p) => part.setProxy(p))") && host.includes('tab.ready = jar.ready.then(() => first)') && host.includes('tab.ready.then(') && host.split('.loadURL(').length === 2, 'there is one way to load a page, and it waits for the proxy');
  assert.equal(host.split("from: tab.id, private: tab.isPrivate }").length, 3, 'a new window and "open in new tab" both say which tab it was and that it was private');
  assert.ok(ui.includes('private: !!ev.private'), 'and the screen opens it so');
});

test('the packed app (pack-mac.mjs) sets the same name and data folder as the app it starts, holds only committed code, and keeps it current with the launcher\'s updater', () => {
  const boot = read('desktop/packed-boot.cjs'), main = read('desktop/main.cjs'), pack = read('desktop/pack-mac.mjs');
  for (const line of ["app.setName('Foldbase');", "app.setPath('userData', path.join(app.getPath('appData'), 'foldbase-desktop'));"]) assert.ok(main.includes(line) && boot.includes(line), line);
  assert.ok(boot.includes("'update.mjs'") && boot.includes('ELECTRON_RUN_AS_NODE') && boot.includes("'--rollback'"), 'the updater, run by the app\'s own Electron, with a way back');
  assert.ok(pack.includes("'archive'") && pack.includes("'app', 'extension', 'desktop'"), 'what goes in is what is committed');
});

test('what both kinds of page view need is said once: the name the app gives itself, and what counts as visible', () => {
  const { plainUserAgent, VISIBLE_IN_PAGE } = require('../../desktop/page-rules.cjs');
  assert.equal(plainUserAgent('Mozilla/5.0 Foldbase/1.0 Chrome/140.0 Electron/45.7.0 Safari/537.36', 'Foldbase'), 'Mozilla/5.0 Chrome/140.0 Safari/537.36');
  assert.ok(VISIBLE_IN_PAGE.startsWith('const vis = (e) =>'));
  for (const f of ['browser-host.cjs', 'claim-run.cjs', 'claim-hands.cjs']) assert.ok(read(`desktop/${f}`).includes("require('./page-rules.cjs')"), f);
  for (const f of ['browser-host.cjs', 'claim-run.cjs']) assert.ok(!read(`desktop/${f}`).includes("startsWith('Electron/')"), `${f} has its own copy of the name rule`);
});

// Gmail for Mail: one channel, registered by gmail-signin.cjs, held here the way the cloud channel is
test('the Gmail surface is one channel that answers only the app\'s own window, and only what it lists', () => {
  const pre = read('desktop/preload.cjs'), run = read('desktop/gmail-signin.cjs'), main = read('desktop/main.cjs');
  const asked = [...pre.matchAll(/\bgask\('(\w+)'/g)].map((m) => m[1]).sort();   // regex-ok: our own source
  const answered = [...run.matchAll(/what === '(\w+)'/g)].map((m) => m[1]);   // regex-ok: our own source
  assert.deepEqual(asked, [...new Set(answered)].sort(), 'every message the preload sends is answered, and every answer is used');
  assert.deepEqual([...run.matchAll(/ipcMain\.handle\((\w+)/g)].map((m) => m[1]), ['CHANNEL']);   // regex-ok: our own source
  assert.ok(run.includes('window.webContents !== event.sender') && run.includes('own(event.senderFrame?.url'), 'only the app\'s own page is answered');
  assert.ok(main.includes('createGmail(') && main.includes('own: (url) => !!origin && url.startsWith(`${origin}/`)'), 'its own address');
});

// KEPT SIGN-INS: one jar for each site (desktop-signins.test.mjs has what is done with them)
test('kept sign-ins group by the same company app/repack.mjs already groups by, not by exact host: Google is one, two unrelated sites are two', async () => {
  for (const host of ['accounts.google.com', 'www.google.com', 'mail.google.com', '.google.com', 'googleapis.com']) assert.equal(await rules.laneKeyFor(host), 'google', host);
  assert.equal(await rules.laneKeyFor('outlook.office365.com'), 'microsoft');
  assert.equal(await rules.laneKeyFor('example.com'), 'example.com');
  assert.equal(await rules.laneKeyFor('a.example.com'), 'example.com');
  assert.notEqual(await rules.laneKeyFor('example.com'), await rules.laneKeyFor('other.test'));
  assert.equal(await rules.laneKeyFor(''), '');
});

test('what may be a sign-in: a cookie the page cannot read, or one named for it; not a preference, and not what a server sets on everybody', () => {
  for (const c of [{ name: 'x', httpOnly: true }, { name: 'auth_token' }, { name: 'user_session' }, { name: 'sess-at-main' }]) assert.equal(rules.looksLikeSignIn(c), true, c.name);
  for (const c of [{ name: 'theme', session: false }, { name: '__cf_bm', httpOnly: true }, { name: 'AWSALB', httpOnly: true }, { name: 'author' }, null, undefined]) assert.equal(rules.looksLikeSignIn(c), false, c && c.name);
  for (const u of ['https://accounts.google.com/x', 'https://a.test/login', 'https://a.test/users/sign_in', 'https://login.a.test/', 'https://a.test/oauth/authorize?x']) if (!u.includes('google')) assert.equal(rules.isSignInPage(u), true, u);
  for (const u of ['https://a.test/authors', 'https://a.test/blogins', 'file:///login']) assert.equal(rules.isSignInPage(u), false, u);
});

test('a cookie is copied as it was: one for a single host is not given a domain', () => {
  assert.deepEqual(rules.cookieCopy({ name: '__Host-s', value: '1', domain: 'a.test', hostOnly: true, path: '/', secure: true, httpOnly: true, sameSite: 'lax' }), { url: 'https://a.test/', name: '__Host-s', value: '1', path: '/', secure: true, httpOnly: true, sameSite: 'lax' });
  assert.equal(rules.cookieCopy({ name: 's', value: '1', domain: '.a.test', path: '/x', expirationDate: 5 }).domain, '.a.test');
});

test('a site\'s kept sign-in is always in the same place, with the name it had before tabs had jars of their own, so none is lost', () => {
  assert.equal(rules.lanePartition('google'), 'persist:foldbase-lane-google');
  assert.equal(rules.lanePartition('example.com'), rules.lanePartition('example.com'));
  assert.notEqual(rules.lanePartition('google'), rules.lanePartition('microsoft'));
  assert.ok(rules.lanePartition('a/b?c').startsWith('persist:foldbase-lane-'), 'a lane key with odd characters still makes a plain partition name');
});

test('-130 — the proxy could not be reached — is the one failure a person can do something about; nothing else is', () => {
  assert.equal(rules.torDown(-130), true); for (const code of [-2, -6, -105, -118, -324, 0]) assert.equal(rules.torDown(code), false, code);
});

test('Tor is opt-in; with it on, a new jar is on Tor unless it is opened for a kept sign-in', () => {
  const host = read('desktop/browser-host.cjs');
  assert.ok(host.includes("keep: true, tor: false }") && read('app/browser-ui.mjs').includes("read('bz-tor', false) === true"), 'a window starts with Tor off, and so does the switch');
  assert.ok(host.includes('makeJar(frame, { isPrivate, tor: (frame.tor && !wants) || always() })'));
});

test('continueWithoutTor: refuses a tab that was never on Tor, reaches the host through the same bridge every other tab action does, and the screen only offers it when the host said Tor is what failed', () => {
  const host = read('desktop/browser-host.cjs'), pre = read('desktop/preload.cjs'), main = read('desktop/main.cjs'), ui = read('app/browser-ui.mjs');
  assert.ok(host.includes('if (!frame || !tab || tab.tor !== true) return false;'), 'nothing to skip on a tab that was never routed through Tor');
  assert.ok(host.includes("canSkipTor: tor === true && torDown(code)"), 'the screen is told only on a Tor tab, only for the one failure code that means Tor itself is the problem');
  assert.ok(pre.includes("continueWithoutTor: (id) => call('continueWithoutTor', id)"), 'exposed through the same bridge as every other tab action');
  assert.ok(main.includes("ipcMain.handle(H + 'continueWithoutTor'"), 'and answered by it');
  assert.ok(ui.includes('t.canSkipTor') && ui.includes('skipTor(t.id)') && ui.includes('host.continueWithoutTor(id)'), 'the button only shows, and only acts, through that same channel');
});

test('the browser\u2019s record of a tab keeps "Tor is not running, you may go on without it", or the button that says so never shows', async () => {
  const C = await import('../browser-core.mjs');
  let b = C.reduce(C.blank ? C.blank() : { tabs: [], active: null, closed: [], next: 1 }, { t: 'open', url: 'https://example.com' });
  const id = b.tabs[0].id; b = C.reduce(b, { t: 'update', id, patch: { error: 'Tor is not running', canSkipTor: true } });
  assert.equal(b.tabs.find((t) => t.id === id).canSkipTor, true);
});

test('every tab has a jar in memory, its own or its family\'s; how a jar connects is set once, when it is made', () => {
  const host = read('desktop/browser-host.cjs');
  assert.ok(host.includes('session.fromPartition(`foldbase-jar-${frame.window.id}-${++made}`)') && !host.includes("'persist:"), 'a name used once, and never a persistent one');
  assert.equal(host.split('.setProxy(').length, 3, 'when a jar is made, and for the app\'s own reading of a kept sign-in, which is always direct'); assert.ok(host.includes('await part.setProxy(DIRECT)'));
  assert.ok(host.includes('moveTab(frame, tab, makeJar(frame, { isPrivate: tab.isPrivate, tor: false })'), 'going on without Tor is a new, empty jar');
  assert.ok(host.includes('if (jar.isPrivate || !contents || contents.isDestroyed()) return;') && host.includes('if (!tab || tab.isPrivate) return') && host.includes('const wants = !isPrivate && key'), 'a private tab is never asked, offered or given a sign-in');
});

test('the screen never says that tabs are strangers to each other', () => {
  const said = read('desktop/preload.cjs') + read('app/browser-ui.mjs');
  assert.ok(said.includes('a site can know you by those') && said.includes('This does not hide you'));
});

test('a tab opened from another says so, so the two can share: a link, a duplicate, a closed tab brought back', async () => {
  const C = await import('../browser-core.mjs'); let b = C.reduce(C.newBrowser(), { t: 'open', url: 'https://a.test/' }); const id = b.tabs[0].id;
  assert.equal(b.tabs[0].from, null); b = C.reduce(b, { t: 'duplicate', id }); assert.equal(b.tabs.at(-1).from, id);
  b = C.reduce(b, { t: 'update', id, patch: { signin: { site: 'a.test', state: 'using' }, jar: 'j1' } }); b = C.reduce(b, { t: 'close', id }); b = C.reduce(b, { t: 'reopen' });
  const back = b.tabs.find((t) => t.from === id && t.using); assert.ok(back && back.signin === null && back.jar === null, 'what the host said of the old one is not carried over as if it were so');
});

test('a close the page holds back (a file being edited) asks Leave or Stay, and Leave lets it close; the updater\'s own restart is not asked about', () => {
  const main = read('desktop/main.cjs'), at = main.indexOf("wc.on('will-prevent-unload'");
  assert.ok(at > main.indexOf('function makeWindow()') && at < main.indexOf("win.loadURL(`${origin}/index.html`)"), 'Electron neither asks nor closes without this handler');
  const h = main.slice(at, main.indexOf('\n', at));
  assert.ok(h.includes('dialog.showMessageBoxSync(win,') && h.includes("buttons: ['Leave', 'Stay']") && h.includes('=== 0) e.preventDefault()') && h.includes('cancelId: 1'), h);
  assert.ok(h.includes('if (restarting) return;') && main.includes('restarting = true; app.quit();'), 'the updater waits for later instead');
});

test('the app\'s own sheet (Command-K, the side bar\'s search) makes the page view step aside, as the Browser\'s own menu does', () => {
  const ui = read('app/browser-ui.mjs'), page = read('app/index.html');
  assert.ok(ui.includes('const clear = () => !covered && !shown() && !menu && !sugg.length;') && ui.includes('const visibleId = () => (clear() ? b.active : null);'), 'the view is shown only when nothing covers it');
  assert.equal((ui.match(/visible: clear\(\)/g) || []).length, 5, 'every place that sends bounds says the same');   // regex-ok: our own source
  assert.ok(!ui.includes('visible: !shown()'), 'no second rule beside clear()');
  assert.ok(ui.includes('cover(on) { covered = !!on; sync();'), 'the Browser can be told');
  assert.ok(page.includes("window.BZ_COVER.observe(m,{attributes:true,attributeFilter:['class']})") && page.includes("BZ.cover(m.classList.contains('on'))"), 'and the page tells it when #modal opens or closes');
});

test('a finished download says so, with Show; a failed one says it failed; a closed tab\'s question goes with it', () => {
  const ui = read('app/browser-ui.mjs');
  assert.ok(ui.includes("notice = { text: `Downloading ${d.name}…`, download: d.id }") && ui.includes("else if (notice?.download === d.id) notice = d.state === 'done' ? { text: `Downloaded ${d.name}`, act: ['Show in folder', 'Show', () => host.download?.(d.id, 'show')] }"), 'Downloading is replaced when that download ends');
  assert.ok(ui.includes("`${d.name} did not download.`") && ui.includes('notice.act ? btn(...notice.act) : null'));
  const at = ui.indexOf('function apply(a) {'), end = ui.indexOf('\n  }\n', at);
  assert.ok(ui.slice(at, end).includes('prompts = prompts.filter((p) => p.id == null || b.tabs.some((t) => t.id === p.id));'), 'every change to the tabs drops the questions of tabs that are gone');
});

test('an error from the main process reaches the screen as it was said, without Electron\'s "Error invoking remote method" and channel name', () => {
  const pre = read('desktop/preload.cjs'), line = pre.split('\n').find((l) => l.startsWith('const plain = (message) =>'));
  assert.ok(line, 'one place strips it'); const plain = new Function(`${line}; return plain;`)();
  assert.equal(plain("Error invoking remote method 'foldbase:extensions:add': Error: that folder holds no extension (no manifest.json with a name)"), 'that folder holds no extension (no manifest.json with a name)');
  assert.equal(plain("Error invoking remote method 'foldbase:passwords:save': Error: no safe place keeps a secret on this computer"), 'no safe place keeps a secret on this computer');
  assert.equal(plain("Error invoking remote method 'x': TypeError: bad: thing"), 'bad: thing'); assert.equal(plain("Error invoking remote method 'x': said: more"), 'said: more'); assert.equal(plain('said as it is'), 'said as it is');
  assert.ok(pre.includes('const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args).catch((e) => { throw new Error(plain(e && e.message)); });'));
  assert.equal(pre.split('ipcRenderer.invoke(').length - 1, 1, 'every message to the main process goes through it');
});
