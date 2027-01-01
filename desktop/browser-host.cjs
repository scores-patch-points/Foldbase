'use strict';
// The browser inside Foldbase, the desktop half. The screen, the tab list and the rules for what typed text means are Foldbase's own files (app/browser-ui.mjs and
// app/browser-core.mjs); this file is the host they ask for pages: one native Chromium view per tab, laid over the box the screen leaves for it. Everything a page does
// that the screen should know is pushed as an event, never polled. (A port of the host in the foldbase-app project, which is an OpenCode app that only embeds Foldbase.)
//
// WHAT A TAB KEEPS. Every tab has a JAR of its own (cookies, storage, cache), in memory; a page opened from a tab (a link in a new tab, a duplicate) shares that tab's jar, so a FAMILY of tabs
// is one jar, emptied when the last of them closes. A site in one family is not shown, by anything kept here, what the same site saw in another. That is all it does: tabs still share this
// computer's address and the look of this browser, so a site can tell them for one person by those. A sign-in outlives its jar only if the person keeps it (signins.cjs), and comes into
// another only when they say so. A private tab's jar is never offered one, and nothing in it is ever kept. Nothing is granted to a page: every permission it asks for goes to the screen,
// which answers from what the person chose for that site, or asks them.
const { app, clipboard, Menu, session, shell, WebContentsView } = require('electron');
const path = require('node:path');
const { isProgram, isWebUrl, originOf, permissionName, shortcutOf, uniquePath, TOR_PROXY, torError, torDown, privateIcon, looksLikeSignIn, isSignInPage } = require('./browser-rules.cjs');
const { createSignins } = require('./signins.cjs');
const { createWatch } = require('./page-watch.cjs');
const { createNetLog, kindFor, sentBytes, secureUrl } = require('./net-status.cjs');
const { plainUserAgent, VISIBLE_IN_PAGE } = require('./page-rules.cjs');

const OUTCOME = { completed: 'done', cancelled: 'cancelled', interrupted: 'failed' };   // how a download ended, as the screen says it
// How a jar connects is the jar's, for its whole life: Electron's proxy is set on the session, so a jar is either on Tor or not, never first one and then the other. A tab that goes on without
// Tor gets a new, empty jar: what was picked up over Tor is never shown with this computer's own address.
const DIRECT = { mode: 'system' };
const { PAGE_TEXT, cleanPage } = require('./page-text.cjs');
const { liveScript, cleanLive, CSS_LIVE } = require('./page-live.cjs');
const WORLD = 1701;   // the isolated world the host looks at a page from: it sees the page's elements, and the page's own scripts neither see it nor can change what it finds
const SIGNING_IN_MS = 15 * 60 * 1000;   // typed gap: how long after a sign-in page a new cookie may still be the sign-in
/** is a password box showing? A yes or a no, never what is in it. */
const ASKS_PASSWORD = `(() => { ${VISIBLE_IN_PAGE} return [...document.querySelectorAll('input[type="password"]')].some(vis); })()`;

/** read a login form from the page: the first visible password field and its username. Runs in the page, on the person's explicit tap only. */
const SCRAPE_LOGIN = `(() => {
  ${VISIBLE_IN_PAGE}
  const pw = [...document.querySelectorAll('input[type="password"]')].find(vis);
  if (!pw) return null;
  const form = pw.form;
  const cands = form ? [...form.querySelectorAll('input')] : [...document.querySelectorAll('input')];
  const user = cands.filter((e) => e !== pw && vis(e) && /^(text|email|tel|username)$/i.test(e.type || 'text') && !e.readOnly && !e.disabled && (e.value || e.placeholder || /user|email|login|account|name/i.test(e.name + e.id + e.autocomplete))).sort((a, b) => (b.value ? 1 : 0) - (a.value ? 1 : 0))[0];
  return { username: (user && user.value) || '', password: pw.value || '' };
})()`;
/** fill a login form, but only fields the person has not already typed in. Values are JSON passed in, never code. */
const fillScript = (username, password) => `(function(u, p) {
  ${VISIBLE_IN_PAGE}
  const set = (e, v) => { if (!v) return; const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value') || Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'); if (d && d.set) d.set.call(e, v); else e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); };
  const pw = [...document.querySelectorAll('input[type="password"]')].find((e) => vis(e) && !e.value && !e.readOnly && !e.disabled);
  if (!pw || !p) return !!pw;
  const form = pw.form;
  const cands = form ? [...form.querySelectorAll('input')] : [...document.querySelectorAll('input')];
  const user = cands.filter((e) => e !== pw && vis(e) && /^(text|email|tel|username)$/i.test(e.type || 'text') && !e.readOnly && !e.disabled && !e.value).sort((a, b) => ((b.autocomplete || '').includes('username') ? 1 : 0) - ((a.autocomplete || '').includes('username') ? 1 : 0))[0];
  if (user && u) set(user, u);
  set(pw, p);
  return true;
})(${JSON.stringify(String(username))}, ${JSON.stringify(String(password))})`;

// Chromium's codes: the proxy or its line is not there; and what a network that is cut off or blocks a site looks like
const HOME_DOWN = new Set([-111, -115, -130]), CUT_OFF = new Set([-7, -15, -21, -100, -101, -102, -103, -104, -105, -106, -109, -118, -137, -324]);
function createBrowsers({ emit, downloads, passwords, netLog, ways = () => null, signins = createSignins({ session, fs: require('node:fs'), path, dir: app.getPath('userData') }) }) {
  const frames = new Map(), owners = new Map(), prepared = new WeakSet(), pending = new Map(), files = new Map();
  const net = netLog || createNetLog();
  let requests = 0, counted = 0, made = 0;

  const always = () => (ways()?.always ? 'home' : false);   // the person chose, on this computer, to browse through another of theirs
  const frameOf = (window) => {
    if (!window || window.isDestroyed()) return undefined;
    const have = frames.get(window.id); if (have) return have;
    const frame = { window, tabs: new Map(), homes: new Map(), box: { x: 0, y: 0, width: 0, height: 0, visible: false }, shown: '', keep: true, tor: false };   // Tor is opt-in (the owner's choice, 2026-12-23): configure() is how a person turns it on, and the screen says it before it opens a tab
    frames.set(window.id, frame); window.once('closed', () => frames.delete(window.id));
    window.webContents.on('did-navigate', () => { [...frame.tabs.keys()].forEach((id) => close(window, id)); });   // the screen was loaded again: it knows none of these tabs, and will name new ones the same
    return frame;
  };
  const layout = (frame) => {
    const b = frame.box, room = b.visible && b.width > 0 && b.height > 0;
    frame.tabs.forEach((tab) => { tab.view.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.max(0, Math.round(b.width)), height: Math.max(0, Math.round(b.height)) }); tab.view.setVisible(room && tab.id === frame.shown); });
  };

  /** which hosts the page a tab is on has contacted, and how often: counts, in memory, until the tab goes to another page. For "What this page is doing". */
  const talked = (details, host) => {
    const owner = owners.get(details.webContentsId); if (!owner || !host) return;
    const tab = owner.tab, page = details.resourceType === 'mainFrame'; if (page && (!tab.coming || tab.coming.id !== details.id)) tab.coming = { id: details.id, hosts: new Map() };   // counted for the page to come, which may never arrive
    const hosts = page ? tab.coming.hosts : tab.talk, row = hosts.get(host) || { host, n: 0, sent: 0 }; if (!hosts.has(host) && hosts.size >= 1000) return;
    row.n++; for (const part of details.uploadData || []) row.sent += part.bytes ? part.bytes.length : 0; hosts.set(host, row);
  };
  const prepare = (part, jar = null) => {
    if (prepared.has(part)) return; prepared.add(part);
    // A page that says it is "Electron" or this app gets the pages built for something that is not a browser; it is Chromium, so it says so.
    const nativeUA = part.getUserAgent();
    part.setUserAgent(plainUserAgent(nativeUA, app.getName()));
    // The sign-in hosts are the exception, and it is the other way round: from an embedded Chromium they refuse the plain browser user agent
    // ("This browser or app may not be secure") and accept Electron's own, serving the lite flow they keep for embedded browsers. Measured by other
    // Electron apps (orca #36519, t3code #45883, ostia #669); not tried here. Only those hosts see it, where the person is identifying to them anyway.
    const SIGNIN = /^https:\/\/accounts\.(google|youtube)\.com\//;   // regex-ok: a host name, not language
    part.webRequest.onBeforeSendHeaders((details, cb) => (SIGNIN.test(details.url)
      ? cb({ requestHeaders: { ...details.requestHeaders, 'User-Agent': nativeUA } })
      : cb({})));
    part.setPermissionRequestHandler((contents, permission, callback, details) => {
      const owner = owners.get(contents.id); if (!owner || !permissionName(permission)) return callback(false);
      if (owner.tab.tor && permission === 'geolocation') return callback(false);   // where this computer is would undo what Tor is for
      const request = `p${++requests}`; const ask = { permission, origin: originOf(details.requestingUrl || contents.getURL()), said: null };
      if (owner.tab.asked.length < 100) owner.tab.asked.push(ask);
      pending.set(request, { answer: (yes) => { ask.said = yes; callback(yes); }, tab: owner.tab });
      emit(owner.frame.window, { t: 'permission', id: owner.tab.id, origin: originOf(details.requestingUrl || contents.getURL()), permission, request });
    });
    // Quiet questions a page can ask without prompting (can I go full screen, may I write to the clipboard): the rest is "no" until asked properly.
    part.setPermissionCheckHandler((_c, permission) => permission === 'fullscreen' || permission === 'clipboard-sanitized-write');
    part.setDevicePermissionHandler(() => false);
    const place = jar && jar.isPrivate ? 'Private tab' : jar && jar.tor ? (jar.tor === 'home' ? 'Tab, through home' : 'Tab, through Tor') : 'Browser tab';   // Heimdall's Network list
    // Tabs browse the web: their traffic never touches Foldbase data, so it is
    // counted as web (dir in/out) and never in the foldbase strip. Denied here: nothing.
    part.webRequest.onBeforeRequest((details, cb) => {
      let host = '';
      try { host = new URL(details.url).host; } catch { host = details.url; }
      talked(details, host);
      net.log({ tabId: details.webContentsId, origin: details.initiator || '(nav)', action: 'net:' + details.resourceType, target: host, bytes: sentBytes(details), secure: secureUrl(details.url), place, dir: 'out', kind: kindFor(host, false), encrypted: false, keyId: '-', verdict: 'allow' });
      cb({});
    });
    part.webRequest.onCompleted((details) => {
      let host = '', bytes = 0;
      try { host = new URL(details.url).host; } catch { host = details.url; }
      try {
        const h = details.responseHeaders && (details.responseHeaders['content-length'] || details.responseHeaders['Content-Length']);
        if (Array.isArray(h) && h[0]) bytes = parseInt(h[0], 10) || 0;
      } catch { bytes = 0; }
      net.log({ tabId: details.webContentsId, origin: '(remote)', action: 'net:response', target: host, bytes, secure: secureUrl(details.url), place, dir: 'in', kind: kindFor(host, false), encrypted: false, keyId: '-', verdict: 'allow' });
    });
    if (jar && !jar.isPrivate) part.cookies.on('changed', (_event, cookie, _cause, removed) => { cookieChanged(jar, cookie, removed).catch(() => {}); });
    part.on('will-download', (_event, item, contents) => {
      const owner = owners.get(contents.id), id = `d${++counted}`, file = uniquePath((downloads || (() => app.getPath('downloads')))(), item.getFilename());
      item.setSavePath(file); files.set(id, { item, file }); let last = 0;
      const report = (state) => { if (owner) emit(owner.frame.window, { t: 'download', item: { id, name: path.basename(file), url: item.getURL(), received: item.getReceivedBytes(), total: Math.max(0, item.getTotalBytes()), state } }); };
      report('progress');
      item.on('updated', (_u, state) => { const now = Date.now(); if (state !== 'interrupted' && now - last < 250) return; last = now; report(state === 'interrupted' ? 'failed' : 'progress'); });
      item.once('done', (_d, state) => report(OUTCOME[state]));
    });
  };

  const load = (tab, url) => { tab.at = url; return tab.ready.then(() => tab.view.webContents.loadURL(url).catch(() => {}), () => emit(tab.window, { t: 'tab', id: tab.id, patch: { loading: false, error: `${tab.tor === 'home' ? 'The way through your other computer' : 'Tor'} could not be set up for this tab, so nothing was loaded.` } })); };

  // ---- jars -------------------------------------------------------------------------------------------------------------------------------------
  function makeJar(frame, { isPrivate, tor }) {
    const part = session.fromPartition(`foldbase-jar-${frame.window.id}-${++made}`);   // no `persist:`, and a name used once: in memory, and never a jar that was used before
    // lent: the sites whose kept sign-in is in use here. fresh: a sign-in made here, 'ask' (keep it?) or 'temp' (it goes with the jar). left: sites the person stopped using one on, here.
    const jar = { name: `j${made}`, frame, part, isPrivate, tor, tabs: new Set(), lent: new Set(), fresh: new Map(), left: new Set(), dirty: new Map(), timer: null };
    prepare(part, jar);
    jar.ready = Promise.resolve(tor === 'home' ? ways().proxy() : tor ? TOR_PROXY : DIRECT).then((p) => part.setProxy(p));   // nothing is loaded in a Tor jar until it is pointed at Tor; if that cannot be done, nothing is loaded at all. 'home': through the person's other computer, as strictly
    return jar;
  }
  /** a tab (or a tab about to be) is done with a jar; the last one out empties it */
  async function leaveJar(jar, member, gone) {
    jar.tabs.delete(member); if (jar.tabs.size) return;
    jar.frame.homes.forEach((home, id) => { if (home === jar) jar.frame.homes.delete(id); });
    await gone;   // a page that is still closing could write once more
    await settleUp(jar).catch(() => {}); jar.lent.clear();   // what the site changed last in a kept sign-in is kept; emptying the jar is not a sign-out
    await jar.part.clearStorageData().catch(() => {}); await jar.part.clearCache().catch(() => {}); await jar.part.clearAuthCache().catch(() => {});
  }
  const keyOfTab = (tab) => signins.keyOf(tab.view.webContents.getURL());
  const lend = async (jar, key) => { const n = await signins.lend(key, jar.part, jar.frame.keep); if (n) { jar.lent.add(key); jar.fresh.delete(key); jar.left.delete(key); } return n; };

  /** a cookie changed in a jar: it may be the sign-in being made now, or a kept one the site renewed or ended */
  async function cookieChanged(jar, cookie, removed) {
    const key = await signins.keyOf(cookie.domain); if (!key) return;
    if (jar.lent.has(key)) {
      jar.dirty.set([cookie.name, cookie.domain, cookie.path].join('\n'), { key, cookie });
      jar.timer ||= setTimeout(() => { settleUp(jar).catch(() => {}); }, 300);
    } else if (!removed && looksLikeSignIn(cookie)) for (const tab of jar.tabs) if (tab.login) { tab.login.sites.add(key); setTimeout(() => look(tab).catch(() => {}), 1000); }   // a sign-in with no new page after it
  }
  /** write what changed back to the kept sign-ins. Read from the jar now, not from the event, so the order events came in does not matter. */
  async function settleUp(jar) {
    clearTimeout(jar.timer); jar.timer = null;
    const list = [...jar.dirty.values()]; jar.dirty.clear();
    for (const { key, cookie } of list) if (jar.lent.has(key)) await signins.follow(key, jar.part, cookie, jar.frame.keep);
    for (const key of new Set(list.map((x) => x.key))) if (jar.lent.has(key) && !(await signins.has(key, jar.frame.keep))) { jar.lent.delete(key); tellAll(jar); }   // signed out there: a new sign-in is asked about like any other
  }

  /** WAS THAT A SIGN-IN? A sign-in page was showing (a password box, or an address that says so), it has gone, and since then the site this tab is on has set a cookie of the kind that
   *  keeps a person signed in. Only then is the person asked, once, whether to keep it; what this misses, the menu keeps by hand. Nothing typed is read. */
  async function look(tab) {
    const contents = tab.view.webContents, jar = tab.jar;
    if (jar.isPrivate || !contents || contents.isDestroyed()) return;
    const url = contents.getURL(), key = await signins.keyOf(url); if (!key || jar.lent.has(key)) return;
    const asking = isSignInPage(url) || await contents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: ASKS_PASSWORD }]).catch(() => false);
    if (asking) { jar.asked = true; tab.login ||= { sites: new Set() }; tab.login.at = Date.now(); return; }
    if (!tab.login || !tab.login.sites.has(key)) return;
    const late = Date.now() - tab.login.at > SIGNING_IN_MS; tab.login = null;
    if (late || jar.fresh.has(key)) return;
    jar.fresh.set(key, 'ask'); tellAll(jar);
  }

  /** what the screen says about signing in, for the site a tab is on */
  async function tell(tab) {
    const jar = tab.jar, contents = tab.view.webContents; if (!contents || contents.isDestroyed()) return;   // a view that was closed has none
    const url = contents.getURL(), key = jar.isPrivate || !isWebUrl(url) ? '' : await signins.keyOf(url), keep = jar.frame.keep;
    let signin = null;
    if (key) {
      const kept = await signins.has(key, keep);
      const state = jar.lent.has(key) ? 'using' : jar.fresh.get(key) || (kept ? 'saved' : await signins.ended(key, keep) ? 'ended' : '');
      signin = { site: key, state, kept, always: signins.always(key, keep), tor: jar.tor === true };
    }
    if (!contents.isDestroyed() && contents.getURL() === url && tab.jar === jar) emit(tab.window, { t: 'tab', id: tab.id, patch: { signin } });
  }
  const tellAll = (jar) => jar.tabs.forEach((tab) => { if (tab.view) tell(tab).catch(() => {}); });
  const tellEveryone = () => owners.forEach(({ tab }) => tell(tab).catch(() => {}));

  /** the tab came to a site the person always wants their sign-in on: it is put in the jar, and the page asked for again. Not in a Tor jar: a sign-in never takes a tab off Tor by itself. */
  async function arrive(tab) {
    const jar = tab.jar, url = tab.view.webContents.getURL(), key = await keyOfTab(tab), keep = jar.frame.keep;
    if (key && !jar.isPrivate && jar.tor !== true && !jar.lent.has(key) && !jar.left.has(key) && !jar.fresh.has(key) && signins.always(key, keep) && await signins.has(key, keep) && await lend(jar, key) && isWebUrl(url) && tab.view.webContents) load(tab, url);
    tellAll(jar);
  }

  /** a tab in its jar, wired and attached, with `loadUrl` already asked for if there was one; `first` is what has to be in the jar before anything loads. Used for a new tab and for one
   *  moved to another jar alike: a tab's id, not its view, is what the screen knows. */
  function makeTab(frame, id, { jar, loadUrl, first }) {
    const { isPrivate, tor, part } = jar;
    const view = new WebContentsView({ webPreferences: { session: part, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, webviewTag: false, safeDialogs: true, enableWebSQL: false, autoplayPolicy: 'document-user-activation-required' , spellcheck: !tor } });
    const tab = { id, view, window: frame.window, isPrivate, tor, jar, login: null, talk: new Map(), coming: null, asked: [], watch: createWatch(view.webContents) }, contents = view.webContents;
    tab.ready = jar.ready.then(() => first).then(() => {});
    jar.tabs.add(tab); frame.homes.set(id, jar); frame.tabs.set(tab.id, tab); owners.set(contents.id, { frame, tab });
    // a page learns the address of nobody on this computer's network through a call: only the public one is offered. In a Tor tab not even that one:
    // nothing is sent but through the proxy
    contents.setWebRTCIPHandlingPolicy('default_public_interface_only');
    if (tor) contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    const patch = (values) => emit(frame.window, { t: 'tab', id: tab.id, patch: values });
    const position = () => ({ url: contents.getURL(), title: contents.getTitle(), canBack: contents.navigationHistory.canGoBack(), canForward: contents.navigationHistory.canGoForward() });
    // A page that asks for a new window gets a new tab in the screen, and only a web address is ever followed.
    contents.setWindowOpenHandler(({ url, disposition }) => { if (isWebUrl(url)) emit(frame.window, { t: 'open', url, background: disposition === 'background-tab', from: tab.id, private: tab.isPrivate }); return { action: 'deny' }; });
    contents.on('will-navigate', (e, url) => { if (!isWebUrl(url)) e.preventDefault(); });
    contents.on('will-redirect', (e, url) => { if (!isWebUrl(url)) e.preventDefault(); });
    contents.on('did-start-loading', () => patch({ loading: true, error: null }));
    contents.on('did-stop-loading', () => { patch({ loading: false, ...position() }); look(tab).catch(() => {}); });
    contents.on('did-navigate', () => { tab.talk = tab.coming ? tab.coming.hosts : new Map(); tab.coming = null; tab.asked = []; tab.at = ''; patch(position()); arrive(tab).catch(() => {}); }); contents.on('did-navigate-in-page', () => { patch(position()); setTimeout(() => look(tab).catch(() => {}), 700); });
    contents.on('page-title-updated', (_e, title) => patch({ title }));
    contents.on('page-favicon-updated', (_e, icons) => patch({ icon: tab.isPrivate ? privateIcon(icons) : icons.find((i) => i.startsWith('https:') || i.startsWith('data:image/')) ?? null }));
    contents.on('did-finish-load', () => {   // sign-ins that stay: fill what this computer kept for this origin, and nothing else, never a private tab
      if (tab.isPrivate || !passwords) return;
      try {
        const origin = originOf(contents.getURL());
        if (!origin || !passwords.available()) return;
        const kept = passwords.get(origin);
        if (kept) contents.executeJavaScript(fillScript(kept.username, kept.password)).catch(() => {});
      } catch { /* a page that will not be read keeps the person typing */ }
    });
    // code -130, only on a Tor tab: Tor is not running. Fails closed, same as any Tor tab always has — but says so plainly, and offers the one way through: continueWithoutTor,
    // never taken silently, only on the person's own tap (the screen asks, this does not retry on its own).
    contents.on('did-fail-load', (_e, code, description, url, isMainFrame) => { if (isMainFrame && code !== -3) { tab.at = url; patch({ loading: false, error: tor === 'home' ? (HOME_DOWN.has(code) ? 'Your other computer could not be reached. It may be off, or one of the two networks may be in the way.' : description) : tor ? torError(code, description) : description, canSkipTor: tor === true && torDown(code), home: tor === 'home', canHome: !tor && CUT_OFF.has(code) && !!ways()?.ready }); } });
    contents.on('render-process-gone', () => patch({ loading: false, error: 'The page stopped working' }));
    contents.on('audio-state-changed', (e) => patch({ audible: e.audible }));
    contents.on('found-in-page', (_e, r) => emit(frame.window, { t: 'found', id: tab.id, active: r.activeMatchOrdinal, matches: r.matches }));
    contents.on('before-input-event', (event, input2) => {
      const found = shortcutOf(input2, process.platform === 'darwin'); if (!found) return;
      event.preventDefault(); frame.window.webContents.focus();   // the address box is in the screen, so it has to have the keyboard
      emit(frame.window, found.arg === undefined ? { t: 'command', name: found.name } : { t: 'command', name: found.name, arg: found.arg });
    });
    contents.on('context-menu', (_e, p) => {
      const items = [];
      if (isWebUrl(p.linkURL)) items.push({ label: 'Open link in new tab', click: () => emit(frame.window, { t: 'open', url: p.linkURL, background: false, from: tab.id, private: tab.isPrivate }) }, { label: 'Copy link address', click: () => clipboard.writeText(p.linkURL) }, { type: 'separator' });
      if (p.mediaType === 'image' && isWebUrl(p.srcURL)) items.push({ label: 'Save image', click: () => contents.downloadURL(p.srcURL) }, { label: 'Copy image address', click: () => clipboard.writeText(p.srcURL) }, { type: 'separator' });
      if (p.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }); else if (p.selectionText) items.push({ role: 'copy' });
      if (items.length) items.push({ type: 'separator' });
      items.push({ label: 'Back', enabled: contents.navigationHistory.canGoBack(), click: () => contents.navigationHistory.goBack() }, { label: 'Forward', enabled: contents.navigationHistory.canGoForward(), click: () => contents.navigationHistory.goForward() }, { label: 'Reload', click: () => contents.reload() });
      Menu.buildFromTemplate(items).popup({ window: frame.window });
    });
    frame.window.contentView.addChildView(view); view.setVisible(false); layout(frame);
    patch({ jar: jar.name, home: tor === 'home', ...(tor === true ? { tor: true } : {}) });
    if (isWebUrl(loadUrl)) load(tab, loadUrl);
    return tab;
  }

  const opening = new Map();   // a tab being made, until it is there: what is asked of it meanwhile waits
  const open = (window, input) => { const id = `${window && window.id} ${input.id}`, p = openNow(window, input).finally(() => { if (opening.get(id) === p) opening.delete(id); }); opening.set(id, p); return p; };
  const there = (window, id) => opening.get(`${window && window.id} ${id}`);
  async function openNow(window, input) {
    const frame = frameOf(window); if (!frame || frame.tabs.has(input.id)) return;
    if (input.from && there(window, input.from)) await there(window, input.from);   // several tabs of one family asked for at once (a restart): the first has to be there for the others to join
    const isPrivate = !!input.isPrivate, home = input.from ? frame.homes.get(input.from) : null, opener = home && frame.tabs.get(input.from);
    if (home) home.tabs.add(input);   // the family is kept while this one is on its way, even if the tab that opened it closes now
    try {
      await signins.ready;
      const key = isWebUrl(input.url) ? await signins.keyOf(input.url) : '';
      // A page opened from a tab is in that tab's jar. One exception, only for a person who browses through Tor: a tab that is off it (for a sign-in, or by their own tap) does not take
      // other sites off it too, so what it opens elsewhere is a new tab like any other.
      const near = home && home.isPrivate === isPrivate && (home.tor || !frame.tor || !key || home.lent.has(key) || (opener && key === await keyOfTab(opener)));
      const wants = !isPrivate && key && (input.using || signins.always(key, frame.keep)) && await signins.has(key, frame.keep);
      // a sign-in goes direct: Tor would mostly just break the sites that put you in one (banks, Google's own checks), for little gained once a site already knows who you are
      const jar = near ? home : makeJar(frame, { isPrivate, tor: (frame.tor && !wants) || always() });
      makeTab(frame, input.id, { jar, loadUrl: input.url, first: wants && jar.tor !== true && !jar.lent.has(key) && !jar.left.has(key) ? lend(jar, key) : null });
    } finally { if (home) leaveJar(home, input).catch(() => {}); }
  }

  /** the same tab, in another jar: its place and its name stay, everything the old jar held stays behind */
  function moveTab(frame, tab, jar, loadUrl, first) {
    const old = tab.view.webContents, shown = frame.shown === tab.id, gone = closed(old); tab.watch.stop();
    frame.window.contentView.removeChildView(tab.view); owners.delete(old.id); old.close(); frame.tabs.delete(tab.id);
    const fresh = makeTab(frame, tab.id, { jar, loadUrl, first });
    leaveJar(tab.jar, tab, gone).catch(() => {});
    if (shown) { frame.shown = tab.id; layout(frame); }
    return fresh;
  }
  const closed = (contents) => new Promise((resolve) => { contents.once('destroyed', resolve); setTimeout(resolve, 3000); });

  /** Tor failed to reach anything (canSkipTor on the tab's last error) and the person tapped through anyway: this ONE tab, for the rest of its life, goes direct, in a jar of its own — the
   *  window's own Tor default is untouched, and nothing else is told. Reloads where it was; returns false if Tor was never this tab's problem to begin with (nothing to skip). */
  async function continueWithoutTor(window, id) {
    const frame = frameOf(window), tab = frame && frame.tabs.get(id); if (!frame || !tab || tab.tor !== true) return false;
    moveTab(frame, tab, makeJar(frame, { isPrivate: tab.isPrivate, tor: false }), tab.view.webContents.getURL());
    return true;
  }

  /** through the person's other computer, or no longer: a jar of its own, as with Tor, so nothing picked up one way is shown the other. Only on their tap */
  async function throughHome(window, id, on) {
    const frame = frameOf(window), tab = frame && frame.tabs.get(id); if (!tab || (on ? !ways()?.ready || tab.tor : tab.tor !== 'home')) return false;
    const url = tab.at || tab.view.webContents.getURL(); moveTab(frame, tab, makeJar(frame, { isPrivate: tab.isPrivate, tor: on ? 'home' : false }), url); return true;
  }

  /** what the person says about their sign-in on the site a tab is on. Answers with the words for what could not be done, or nothing. */
  async function signin(window, id, what) {
    const frame = frameOf(window), tab = frame && frame.tabs.get(id); if (!tab || tab.isPrivate) return '';
    const jar = tab.jar, url = tab.view.webContents.getURL(), key = isWebUrl(url) ? await signins.keyOf(url) : '', keep = frame.keep; if (!key) return '';
    if (what === 'always') signins.setAlways(key, true, keep);
    if (what === 'sometimes') signins.setAlways(key, false, keep);
    if (what === 'use' || (what === 'always' && !jar.lent.has(key))) {
      if (!(await signins.has(key, keep))) return 'There is no sign-in left to use for this site.';
      if (jar.tor === true) { const direct = makeJar(frame, { isPrivate: false, tor: false }); emit(window, { t: 'tab', id, patch: { tor: false } }); moveTab(frame, tab, direct, url, lend(direct, key)); return ''; }
      await lend(jar, key); load(tab, url);
    } else if (what === 'keep') {
      if (!(await signins.keep(key, jar.part, keep))) return 'This site has kept no sign-in here yet: sign in first.';
      jar.fresh.delete(key); jar.left.delete(key); jar.lent.add(key);
    } else if (what === 'no') jar.fresh.set(key, 'temp');
    else if (what === 'leave') { await settleUp(jar); jar.lent.delete(key); jar.left.add(key); await signins.empty(key, jar.part); load(tab, url); }
    tellEveryone();
    return '';
  }

  const close = async (window, id) => {
    await there(window, id);
    const frame = frameOf(window), tab = frame && frame.tabs.get(id); if (!frame || !tab) return;
    tab.watch.stop(); frame.tabs.delete(id); const contents = tab.view.webContents; owners.delete(contents.id);
    pending.forEach((entry, request) => { if (entry.tab !== tab) return; pending.delete(request); entry.answer(false); });   // a page waiting to be answered is told no, not left waiting for a tab that is gone
    if (!frame.window.isDestroyed()) frame.window.contentView.removeChildView(tab.view);
    const gone = closed(contents); contents.close(); await leaveJar(tab.jar, tab, gone);
  };
  const contentsOf = (window, id) => { const f = frameOf(window), t = f && f.tabs.get(id); return t ? t.view.webContents : undefined; };
  const plainUrl = (u) => String(u).split('#')[0];
  const tabOf = (window, id) => { const f = frameOf(window), t = f && f.tabs.get(id); return t || undefined; };

  return {
    open, close,
    show(window, id) { const f = frameOf(window); if (!f) return; f.shown = id; layout(f); },
    bounds(window, box) { const f = frameOf(window); if (!f) return; f.box = box; layout(f); },
    async navigate(window, id, url) {
      await there(window, id);
      const t = tabOf(window, id), f = frameOf(window); if (!t || !isWebUrl(url)) return;
      const key = await signins.keyOf(url), wants = !t.isPrivate && signins.always(key, f.keep) && await signins.has(key, f.keep), tor = (f.tor && !wants) || always();
      // a tab that has shown nothing yet has nothing in its jar: it takes the one that suits where it is going, as if it had been opened there
      if (!t.view.webContents.getURL() && t.jar.tabs.size === 1 && t.jar.tor !== tor) { const jar = makeJar(f, { isPrivate: t.isPrivate, tor }); emit(window, { t: 'tab', id, patch: { tor: tor === true } }); moveTab(f, t, jar, url, wants ? lend(jar, key) : null); return; }
      if (wants && t.jar.tor !== true && !t.jar.lent.has(key) && !t.jar.left.has(key)) await lend(t.jar, key);
      load(t, url);
    },
    signin, throughHome,
    /** the "What this page is doing" panel opened on a tab, or closed: the page is watched only in between */
    async watch(window, id, on) {
      await there(window, id);
      const f = frameOf(window); if (!f) return false; f.watching = on ? id : '';
      f.tabs.forEach((t) => { if (t.id !== f.watching) t.watch.stop(); });
      const t = on && f.tabs.get(id); return t ? t.watch.start() : false;
    },
    /** what the page in a tab is doing, as seen: names, addresses and counts (app/page-doing.mjs says what of it, in words) */
    async doing(window, id) {
      const f = frameOf(window), t = f && f.tabs.get(id); if (!t || f.watching !== id) return null;
      const url = t.view.webContents.getURL(); if (!isWebUrl(url)) return null;
      await t.watch.start(); const seen = await t.watch.look(); if (!t.view.webContents) return null;
      if (f.watching !== id) t.watch.stop();   // closed meanwhile
      return { url: originOf(url) + new URL(url).pathname, deep: !!seen, fromStart: !!(seen && seen.fromStart), listeners: seen ? seen.listeners : [], stored: seen ? seen.stored : [], prints: seen ? seen.prints : [],
        cookies: (await t.jar.part.cookies.get({})).map((c) => ({ name: c.name, domain: c.domain, until: c.expirationDate || 0 })), talk: [...t.talk.values()].map((h) => ({ ...h, by: (seen && seen.by[h.host]) || [] })), asked: t.asked.map((a) => ({ ...a })),
        gaps: seen ? [] : ['Its scripts could not be looked at: close the developer tools on this tab, then check again.'] };
    },
    /** the words of the page in a tab, in blocks, for a reader on this computer (page-text.cjs says what is taken and what is left). Refused here, whatever the screen asks: a private tab always; a tab where any
     *  sign-in is in use until the person has said yes to this page. */
    async pageText(window, id, asked) {
      await there(window, id);
      const t = tabOf(window, id), contents = t && t.view.webContents; if (!t || !contents || contents.isDestroyed()) return { no: 'gone' };
      if (t.isPrivate) return { no: 'private' };
      const url = contents.getURL(); if (!isWebUrl(url)) return { no: 'nopage' };
      await look(t).catch(() => {});
      const signedIn = t.jar.lent.size > 0 || t.jar.fresh.size > 0 || !!t.jar.asked;   // asked: a sign-in page was seen in this tab, whether or not a sign-in was noticed after it
      if (signedIn && !asked) return { no: 'ask' };
      const got = await contents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: PAGE_TEXT }]).catch(() => null);
      if (contents.isDestroyed() || contents.getURL() !== url) return { no: 'gone' };   // it went elsewhere meanwhile: what was taken is nobody's
      if (got && got.never === true) return { no: 'never' };   // the page says it is never to be read: a Foldbase page, whose words may have come over Reticulum
      t.live = got ? plainUrl(url) : '';
      return got ? { ...cleanPage(got), url, signedIn } : { no: 'nopage' };
    },
    /** the page made interactive where it stands (page-live.cjs): 'start' marks the names, 'next' waits for the next click on a word, 'jump' shows a place, 'stop' takes all of it away. Only for a page whose words were
     *  given out by pageText above, so whatever that refuses is refused here. */
    async pageLive(window, id, what, arg) {
      const t = tabOf(window, id), contents = t && t.view.webContents, script = liveScript(what, arg); if (!script || !contents || contents.isDestroyed() || t.isPrivate || !t.live || (what !== 'stop' && plainUrl(contents.getURL()) !== t.live)) return null;   // taking it away is never refused: a page can change its address and stay
      if (what === 'start') { if (t.liveCss) await contents.removeInsertedCSS(t.liveCss).catch(() => {}); t.liveCss = await contents.insertCSS(CSS_LIVE, { cssOrigin: 'user' }).catch(() => ''); }
      if (what === 'stop' && t.liveCss) { const key = t.liveCss; t.liveCss = ''; await contents.removeInsertedCSS(key).catch(() => {}); }
      return cleanLive(what, await contents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: script }]).catch(() => null));
    },
    /** the sites with a kept sign-in; use one always, or only when asked; forget one */
    signins: async (window) => { const f = frameOf(window); await signins.ready; return f ? signins.list(f.keep) : []; },
    async keptSignin(window, site, what) {
      const f = frameOf(window), key = String(site); if (!f || !key) return;
      if (what === 'forget') {   // signed out everywhere on this computer: the kept one, and every open tab that was using it. The site is not told: it ends the session itself when the person signs out there
        const using = new Set([...owners.values()].map((o) => o.tab.jar).filter((jar) => jar.lent.has(key)));
        for (const jar of using) { jar.lent.delete(key); jar.left.add(key); await signins.empty(key, jar.part); }
        await signins.forget(key, f.keep);
      }
      else signins.setAlways(key, what === 'always', f.keep);
      tellEveryone();
    },
    action(window, id, action) {
      const f = frameOf(window), c = contentsOf(window, id); if (!f || !c) return;
      if (action === 'back' && c.navigationHistory.canGoBack()) c.navigationHistory.goBack();
      else if (action === 'forward' && c.navigationHistory.canGoForward()) c.navigationHistory.goForward();
      else if (action === 'reload') c.reload(); else if (action === 'hardReload') c.reloadIgnoringCache(); else if (action === 'stop') c.stop();
      else if (action === 'mute' || action === 'unmute') { c.setAudioMuted(action === 'mute'); emit(f.window, { t: 'tab', id, patch: { muted: action === 'mute' } }); }
      else if (action === 'print') c.print(); else if (action === 'findStop') c.stopFindInPage('clearSelection');
    },
    find(window, id, text, forward, next) { const c = contentsOf(window, id); if (!c || !text) return; c.findInPage(text, { forward, findNext: !next }); },   // Electron's findNext means "begin a new search"
    /** read the login form showing in a tab, on the person's explicit tap only. Never a private tab. */
    async readLogin(window, id) {
      const t = tabOf(window, id); if (!t || t.isPrivate) return null;
      const origin = originOf(t.view.webContents.getURL());
      if (!origin) return null;
      try {
        const found = await t.view.webContents.executeJavaScript(SCRAPE_LOGIN);
        if (!found || !found.password) return null;
        return { origin, username: String(found.username || ''), password: String(found.password || '') };
      } catch { return null; }
    },
    /** fill a tab's login form from what this computer keeps. Used where the automatic fill on load missed (a form drawn late). */
    async fillLogin(window, id) {
      const t = tabOf(window, id); if (!t || t.isPrivate || !passwords) return false;
      try {
        const origin = originOf(t.view.webContents.getURL());
        if (!origin || !passwords.available()) return false;
        const kept = passwords.get(origin);
        if (!kept) return false;
        return !!(await t.view.webContents.executeJavaScript(fillScript(kept.username, kept.password)).catch(() => false));
      } catch { return false; }
    },
    zoom(window, id, factor) { const c = contentsOf(window, id), f = frameOf(window); if (!c || !f) return; const z = Math.min(5, Math.max(0.25, Number(factor) || 1)); c.setZoomFactor(z); emit(f.window, { t: 'tab', id, patch: { zoom: z } }); },
    /** the one way through a Tor tab that cannot reach Tor: this tab only, this person's own tap only. See continueWithoutTor above. */
    continueWithoutTor(window, id) { return continueWithoutTor(window, id); },
    answer(request, allow) { const e = pending.get(request); if (!e) return; pending.delete(request); e.answer(!!allow); },
    download(id, action) { const e = files.get(id); if (!e) return; if (action === 'cancel') e.item.cancel(); else if (action === 'show' || isProgram(e.file)) shell.showItemInFolder(e.file); else shell.openPath(e.file); },
    configure(window, keep, tor) { const f = frameOf(window); if (f) { f.keep = !!keep; f.tor = !!tor; } },
    /** The kept sign-in of one site, as a profile, for what the app itself reads with it (Mail's unread view, and the page Mail shows to sign in on, which is so kept from the start).
     *  It never leaves this process, and it goes direct. */
    async profile(window, site) {
      const f = frameOf(window); await signins.ready;
      const part = signins.jarOf(site, !f || f.keep); prepare(part); await part.setProxy(DIRECT); return part;
    },
    /** The newest finished download whose file name passes, for what the app itself takes in (a setup file), or null. */
    downloaded(passes) { let best = null; for (const { item, file } of files.values()) if (item.getState() === 'completed' && passes(path.basename(file))) best = file; return best; },
    /** Forgets what was kept, as far as the person chose: sign-ins (kept ones too) and site storage, and/or the cache; in the open tabs and out of them. */
    async clear(cookies, cache) {
      const jars = new Set([...owners.values()].map((o) => o.tab.jar));
      if (cookies) jars.forEach((jar) => { jar.lent.clear(); jar.fresh.clear(); jar.dirty.clear(); });
      for (const { part } of jars) { if (cookies) await part.clearStorageData().catch(() => {}); if (cache) await part.clearCache().catch(() => {}); }
      await signins.clear({ cookies, cache }); tellEveryone();
    },
    /** Traffic counters + recent entries for the Who screen's top strip. Tabs are web-only; foldbase-sync comes from the main window's session. */
    traffic(n) { return { counters: { ...net.counters }, recent: net.tail(Math.min(200, Math.max(1, Number(n) || 50))) }; },
    /** The screen that owned these pages is gone: close them all. */
    async dispose(window) { const f = frameOf(window); if (!f) return; await Promise.all([...f.tabs.keys()].map((id) => close(window, id))); },
  };
}
module.exports = { createBrowsers };
