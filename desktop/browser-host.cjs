'use strict';
// The browser inside Foldbase, the desktop half. The screen, the tab list and the rules for what typed text means are Foldbase's own files (app/browser-ui.mjs and
// app/browser-core.mjs); this file is the host they ask for pages: one native Chromium view per tab, laid over the box the screen leaves for it. Everything a page does
// that the screen should know is pushed as an event, never polled. (A port of the host in the foldbase-app project, which is an OpenCode app that only embeds Foldbase.)
//
// What a tab keeps: a normal tab shares the persistent profile (cookies, storage, cache), unless the person turned "keep history and sign-ins" off, in which case the
// profile lives in memory; a private tab has a profile of its own, in memory, cleared when it closes. Nothing is granted to a page: every permission it asks for goes
// to the screen, which answers from what the person chose for that site, or asks them.
const { app, clipboard, Menu, session, shell, WebContentsView } = require('electron');
const path = require('node:path');
const { isProgram, isWebUrl, originOf, permissionName, shortcutOf, uniquePath, TOR_PROXY, torError, torDown, privateIcon, laneKeyFor, looksLikeSignIn, laneFit, lanePartition } = require('./browser-rules.cjs');
const { createNetLog, kindFor } = require('./net-status.cjs');
const { plainUserAgent, VISIBLE_IN_PAGE } = require('./page-rules.cjs');

const OUTCOME = { completed: 'done', cancelled: 'cancelled', interrupted: 'failed' };   // how a download ended, as the screen says it
const PERSISTENT = 'persist:foldbase-browser', MEMORY = 'foldbase-browser';
// How a profile connects belongs to the profile, not to a tab: Electron's proxy is set on the session. So a tab that goes without Tor has a profile of its own (`directOf`). Sharing one, either
// the direct tab is stuck on Tor's proxy (nothing loads where Tor is not running) or a Tor tab beside it is quietly taken off Tor. It also keeps cookies picked up over Tor from being shown with this computer's address.
const DIRECT = { mode: 'system' }, directOf = (partition) => (partition.startsWith('persist:foldbase-lane-') || partition.endsWith('-direct') ? partition : `${partition}-direct`);
// LANES (desktop/browser-rules.cjs: laneKeyFor/looksLikeSignIn/laneFit/lanePartition). A sign-in is the one thing worth giving a profile of its own: the moment a site leaves one,
// it gets a lane, named for it alone, so that site can never be shown — by a cookie, a cache, anything this process keeps — that you are the same person it saw anywhere else.
// `laneOwner`: which lane key a session is already dedicated to (absent for the shared pool, MEMORY and private tabs: those hold no sign-in of their own, so a sign-in landing
// there is always the FIRST claim on a lane, never a conflict). Kept here, not on disk: the partition's own name (persist:foldbase-lane-<key>) is what survives a restart.
const laneOwner = new WeakMap();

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

function createBrowsers({ emit, downloads, passwords, netLog }) {
  const frames = new Map(), owners = new Map(), prepared = new WeakSet(), pending = new Map(), files = new Map();
  const net = netLog || createNetLog();
  let requests = 0, counted = 0;

  const frameOf = (window) => {
    if (!window || window.isDestroyed()) return undefined;
    const have = frames.get(window.id); if (have) return have;
    const frame = { window, tabs: new Map(), box: { x: 0, y: 0, width: 0, height: 0, visible: false }, shown: '', keep: true, tor: false };   // Tor is opt-in (the owner's choice, 2026-12-23): configure() is how a person turns it on, and the screen says it before it opens a tab
    frames.set(window.id, frame); window.once('closed', () => frames.delete(window.id)); return frame;
  };
  const layout = (frame) => {
    const b = frame.box, room = b.visible && b.width > 0 && b.height > 0;
    frame.tabs.forEach((tab) => { tab.view.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.max(0, Math.round(b.width)), height: Math.max(0, Math.round(b.height)) }); tab.view.setVisible(room && tab.id === frame.shown); });
  };

  const prepare = (part, watchSignIns = false) => {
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
      const request = `p${++requests}`; pending.set(request, { answer: callback, tab: owner.tab });
      emit(owner.frame.window, { t: 'permission', id: owner.tab.id, origin: originOf(details.requestingUrl || contents.getURL()), permission, request });
    });
    // Quiet questions a page can ask without prompting (can I go full screen, may I write to the clipboard): the rest is "no" until asked properly.
    part.setPermissionCheckHandler((_c, permission) => permission === 'fullscreen' || permission === 'clipboard-sanitized-write');
    part.setDevicePermissionHandler(() => false);
    // Tabs browse the web: their traffic never touches Foldbase data, so it is
    // counted as web (dir in/out) and never in the foldbase strip. Denied here: nothing.
    part.webRequest.onBeforeRequest((details, cb) => {
      let host = '';
      try { host = new URL(details.url).host; } catch { host = details.url; }
      net.log({ tabId: details.webContentsId, origin: details.initiator || '(nav)', action: 'net:' + details.resourceType, target: host, bytes: 0, dir: 'out', kind: kindFor(host, false), encrypted: false, keyId: '-', verdict: 'allow' });
      cb({});
    });
    part.webRequest.onCompleted((details) => {
      let host = '', bytes = 0;
      try { host = new URL(details.url).host; } catch { host = details.url; }
      try {
        const h = details.responseHeaders && (details.responseHeaders['content-length'] || details.responseHeaders['Content-Length']);
        if (Array.isArray(h) && h[0]) bytes = parseInt(h[0], 10) || 0;
      } catch { bytes = 0; }
      net.log({ tabId: details.webContentsId, origin: '(remote)', action: 'net:response', target: host, bytes, dir: 'in', kind: kindFor(host, false), encrypted: false, keyId: '-', verdict: 'allow' });
    });
    // a sign-in arriving: checkLane (below) decides whether this part still holds only what it should. Never for a private tab's own part, or the one kept for "forget history and
    // sign-ins": migrating either into a persisted lane would keep exactly what the person asked not to.
    if (watchSignIns) part.cookies.on('changed', (_event, cookie, _cause, removed) => { if (!removed) checkLane(part, cookie).catch(() => {}); });
    part.on('will-download', (_event, item, contents) => {
      const owner = owners.get(contents.id), id = `d${++counted}`, file = uniquePath((downloads || (() => app.getPath('downloads')))(), item.getFilename());
      item.setSavePath(file); files.set(id, { item, file }); let last = 0;
      const report = (state) => { if (owner) emit(owner.frame.window, { t: 'download', item: { id, name: path.basename(file), url: item.getURL(), received: item.getReceivedBytes(), total: Math.max(0, item.getTotalBytes()), state } }); };
      report('progress');
      item.on('updated', (_u, state) => { const now = Date.now(); if (state !== 'interrupted' && now - last < 250) return; last = now; report(state === 'interrupted' ? 'failed' : 'progress'); });
      item.once('done', (_d, state) => report(OUTCOME[state]));
    });
  };

  const load = (tab, url) => tab.ready.then(() => tab.view.webContents.loadURL(url).catch(() => {}), () => emit(tab.window, { t: 'tab', id: tab.id, patch: { loading: false, error: 'Tor could not be set up for this tab, so nothing was loaded.' } }));

  /** does this tab still belong in `part`, or has a sign-in just arrived there that is this lane's alone, or somebody else's? Same question, same answer, whether the sign-in
   *  landed in the shared pool (always a first claim: nobody owns that) or — the safety net, not the common case — in a lane already dedicated to a different one. */
  async function checkLane(part, cookie) {
    if (!looksLikeSignIn(cookie)) return;
    const key = await laneKeyFor(cookie.domain); if (!key) return;
    const fit = laneFit(laneOwner.get(part) || '', key);
    if (fit === 'same') return;   // nothing to claim, or already claimed correctly
    const owner = [...owners.values()].find((o) => o.tab.view.webContents.session === part && !o.tab.isPrivate);
    if (owner) await migrateToLane(owner.frame, owner.tab, key).catch(() => {});
  }

  /** everything a tab's own part needs once it exists: its session is already settled (partition chosen, Tor proxy set if asked for). Returns the tab, wired and attached,
   *  with `loadUrl` already asked for if there was one. Used for a brand new tab and for one moved to a different lane alike: a tab's id, not its view, is what the screen knows. */
  function makeTab(frame, id, { isPrivate, tor, partition, part, loadUrl }) {
    // a site's lane is one profile whichever way it is reached: while a Tor tab is open on it, a new tab there goes over Tor too, never the other one off it
    if (!tor && [...frames.values()].some((f) => [...f.tabs.values()].some((t) => t.id !== id && t.tor && t.partition === partition))) tor = true;
    prepare(part, !isPrivate && frame.keep);   // watch for a sign-in landing here only where one could ever be kept (not private, not "forget history and sign-ins")
    const view = new WebContentsView({ webPreferences: { session: part, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, webviewTag: false, safeDialogs: true, enableWebSQL: false, autoplayPolicy: 'document-user-activation-required' , spellcheck: !tor } });
    const tab = { id, view, window: frame.window, isPrivate, tor, partition }, contents = view.webContents;
    // nothing is loaded in a Tor tab until its session is pointed at Tor; if that cannot be done, nothing is loaded at all
    tab.ready = part.setProxy(tor ? TOR_PROXY : DIRECT);
    frame.tabs.set(tab.id, tab); owners.set(contents.id, { frame, tab });
    // a page learns the address of nobody on this computer's network through a call: only the public one is offered. In a Tor tab not even that one:
    // nothing is sent but through the proxy
    contents.setWebRTCIPHandlingPolicy('default_public_interface_only');
    if (tor) contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    const patch = (values) => emit(frame.window, { t: 'tab', id: tab.id, patch: values });
    const position = () => ({ url: contents.getURL(), title: contents.getTitle(), canBack: contents.navigationHistory.canGoBack(), canForward: contents.navigationHistory.canGoForward() });
    // A page that asks for a new window gets a new tab in the screen, and only a web address is ever followed.
    contents.setWindowOpenHandler(({ url, disposition }) => { if (isWebUrl(url)) emit(frame.window, { t: 'open', url, background: disposition === 'background-tab', private: tab.isPrivate }); return { action: 'deny' }; });
    contents.on('will-navigate', (e, url) => { if (!isWebUrl(url)) e.preventDefault(); });
    contents.on('will-redirect', (e, url) => { if (!isWebUrl(url)) e.preventDefault(); });
    contents.on('did-start-loading', () => patch({ loading: true, error: null }));
    contents.on('did-stop-loading', () => patch({ loading: false, ...position() }));
    contents.on('did-navigate', () => patch(position())); contents.on('did-navigate-in-page', () => patch(position()));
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
    contents.on('did-fail-load', (_e, code, description, _url, isMainFrame) => { if (isMainFrame && code !== -3) patch({ loading: false, error: tor ? torError(code, description) : description, canSkipTor: tor && torDown(code) }); });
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
      if (isWebUrl(p.linkURL)) items.push({ label: 'Open link in new tab', click: () => emit(frame.window, { t: 'open', url: p.linkURL, background: false, private: tab.isPrivate }) }, { label: 'Copy link address', click: () => clipboard.writeText(p.linkURL) }, { type: 'separator' });
      if (p.mediaType === 'image' && isWebUrl(p.srcURL)) items.push({ label: 'Save image', click: () => contents.downloadURL(p.srcURL) }, { label: 'Copy image address', click: () => clipboard.writeText(p.srcURL) }, { type: 'separator' });
      if (p.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }); else if (p.selectionText) items.push({ role: 'copy' });
      if (items.length) items.push({ type: 'separator' });
      items.push({ label: 'Back', enabled: contents.navigationHistory.canGoBack(), click: () => contents.navigationHistory.goBack() }, { label: 'Forward', enabled: contents.navigationHistory.canGoForward(), click: () => contents.navigationHistory.goForward() }, { label: 'Reload', click: () => contents.reload() });
      Menu.buildFromTemplate(items).popup({ window: frame.window });
    });
    frame.window.contentView.addChildView(view); view.setVisible(false); layout(frame);
    if (tor) patch({ tor: true });
    if (isWebUrl(loadUrl)) load(tab, loadUrl);
    return tab;
  }

  const open = async (window, input, direct) => {
    const frame = frameOf(window); if (!frame || frame.tabs.has(input.id)) return;
    const isPrivate = !!input.isPrivate;
    let partition = isPrivate ? `foldbase-private-${frame.window.id}-${input.id}` : frame.keep ? PERSISTENT : MEMORY, key = '', inLane = false;
    // an ordinary tab opening straight on a site that already has a lane of its own goes there from the first load, not after a reload: nothing to decide for a private or a
    // blank tab, and nothing kept to ask besides the lane's own partition, which already remembers, past a restart, whether it holds anything
    if (!isPrivate && frame.keep && isWebUrl(input.url)) {
      key = await laneKeyFor(input.url);
      if (key) { const already = session.fromPartition(lanePartition(key)); if ((await already.cookies.get({})).length) { partition = lanePartition(key); inLane = true; } }
    }
    // a sign-in lane is always direct: Tor would mostly just break the sites that put you in one (banks, Google's own sign-in checks), for little gained once a site already knows who
    // you are. Everything else goes by Tor when the person has turned it on, unless they chose, for just this tab, `direct`
    // (continueWithoutTor: the escape hatch for when Tor is not running, never a silent fallback).
    const tor = inLane || direct ? false : frame.tor;
    if (!tor) partition = directOf(partition);
    const part = session.fromPartition(partition); if (key && partition === lanePartition(key)) laneOwner.set(part, key);
    makeTab(frame, input.id, { isPrivate, tor, partition, part, loadUrl: input.url });
  };

  /** Tor failed to reach anything (canSkipTor on the tab's last error) and the person tapped through anyway: this ONE tab, for the rest of its life, goes direct — the window's
   *  own Tor default is untouched, and nothing else is told. Reloads where it was; returns false if Tor was never this tab's problem to begin with (nothing to skip). */
  async function continueWithoutTor(window, id) {
    const frame = frameOf(window), tab = frame && frame.tabs.get(id); if (!frame || !tab || !tab.tor) return false;
    const loadUrl = tab.view.webContents.getURL(), isPrivate = tab.isPrivate, partition = directOf(tab.partition), shown = frame.shown === id;
    frame.window.contentView.removeChildView(tab.view); owners.delete(tab.view.webContents.id); tab.view.webContents.close(); frame.tabs.delete(id);
    makeTab(frame, id, { isPrivate, tor: false, partition, part: session.fromPartition(partition), loadUrl });
    if (shown) { frame.shown = id; layout(frame); }
    return true;
  }

  /** a sign-in just appeared somewhere it does not belong (checkLane): the tab showing it moves to the lane that is its, mid-session, with nothing lost — its history and
   *  its place in the window stay, only the profile under it changes. The cookie moves with it; the one left behind does not. */
  async function migrateToLane(frame, tab, key) {
    const was = tab.view.webContents.session, part = session.fromPartition(lanePartition(key)); laneOwner.set(part, key);
    const here = await was.cookies.get({}), mine = [];
    for (const c of here) { if ((await laneKeyFor(c.domain)) !== key) continue; mine.push(c); }
    for (const c of mine) {
      const url = `http${c.secure ? 's' : ''}://${String(c.domain || '').replace(/^\./, '')}${c.path || '/'}`;
      await part.cookies.set({ url, name: c.name, value: c.value, domain: c.domain, path: c.path, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite, expirationDate: c.expirationDate }).catch(() => {});
      await was.cookies.remove(url, c.name).catch(() => {});
    }
    const loadUrl = tab.view.webContents.getURL(), id = tab.id, isPrivate = tab.isPrivate, torOn = tab.tor, shown = frame.shown === id;
    frame.window.contentView.removeChildView(tab.view); owners.delete(tab.view.webContents.id); tab.view.webContents.close();
    const fresh = makeTab(frame, id, { isPrivate, tor: torOn, partition: lanePartition(key), part, loadUrl });
    if (shown) { frame.shown = id; layout(frame); }
    return fresh;
  }

  const close = async (window, id) => {
    const frame = frameOf(window), tab = frame && frame.tabs.get(id); if (!frame || !tab) return;
    frame.tabs.delete(id); const contents = tab.view.webContents; owners.delete(contents.id);
    pending.forEach((entry, request) => { if (entry.tab !== tab) return; pending.delete(request); entry.answer(false); });   // a page waiting to be answered is told no, not left waiting for a tab that is gone
    if (!frame.window.isDestroyed()) frame.window.contentView.removeChildView(tab.view);
    const part = contents.session; contents.close();
    if (!tab.isPrivate) return; await part.clearStorageData().catch(() => {}); await part.clearCache().catch(() => {});
  };
  const contentsOf = (window, id) => { const f = frameOf(window), t = f && f.tabs.get(id); return t ? t.view.webContents : undefined; };
  const tabOf = (window, id) => { const f = frameOf(window), t = f && f.tabs.get(id); return t || undefined; };

  return {
    open, close,
    show(window, id) { const f = frameOf(window); if (!f) return; f.shown = id; layout(f); },
    bounds(window, box) { const f = frameOf(window); if (!f) return; f.box = box; layout(f); },
    navigate(window, id, url) { const t = tabOf(window, id); if (t && isWebUrl(url)) load(t, url); },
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
    /** The profile normal tabs keep their sign-ins in, for what the app itself reads with them (Mail's unread view). It never leaves this process. `lane`: read the profile a
     *  particular site's sign-in lives in instead — its own lane if it has one by now, the shared one otherwise (a sign-in from before lanes existed, or one this lane has not
     *  taken in yet: checkLane moves it the next time that cookie changes, same as any tab's would; asking here does not move it, only reads where it already is). */
    async profile(window, lane) {
      const f = frameOf(window), base = f && !f.keep ? MEMORY : PERSISTENT, shared = session.fromPartition(f && !f.tor ? directOf(base) : base); prepare(shared, !!(f && f.keep));
      if (!lane) return shared;
      const part = session.fromPartition(lanePartition(lane));
      return (await part.cookies.get({})).length ? part : shared;
    },
    /** The newest finished download whose file name passes, for what the app itself takes in (a setup file), or null. */
    downloaded(passes) { let best = null; for (const { item, file } of files.values()) if (item.getState() === 'completed' && passes(path.basename(file))) best = file; return best; },
    /** Forgets what the persistent profile kept, as far as the person chose: sign-ins and site storage, and/or the cache. */
    async clear(cookies, cache) { for (const name of [PERSISTENT, directOf(PERSISTENT)]) { const part = session.fromPartition(name); if (cookies) await part.clearStorageData({ storages: ['cookies', 'localstorage', 'indexdb', 'serviceworkers', 'cachestorage'] }).catch(() => {}); if (cache) await part.clearCache().catch(() => {}); } },
    /** Traffic counters + recent entries for the Who screen's top strip. Tabs are web-only; foldbase-sync comes from the main window's session. */
    traffic(n) { return { counters: { ...net.counters }, recent: net.tail(Math.min(200, Math.max(1, Number(n) || 50))) }; },
    /** The screen that owned these pages is gone: close them all. */
    async dispose(window) { const f = frameOf(window); if (!f) return; await Promise.all([...f.tabs.keys()].map((id) => close(window, id))); },
  };
}
module.exports = { createBrowsers };
