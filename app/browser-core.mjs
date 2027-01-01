// browser-core.mjs: the browser inside Foldbase, the part every surface shares. No DOM and no Node in here, so one file is loaded by the web app
// (the PWA), by the extension (extension/package.mjs follows the import), and by the desktop app (its build copies app/ in, and its main process reads this
// file for the same address rules the page uses). A fix or a feature lands here once and every surface has it: that is the point of the file.
//
// What a surface adds is a HOST: the thing that can really show a web page (Electron's Chromium views on the desktop, the browser's own tabs for the
// extension, a sandboxed frame in the PWA, which can show only pages that allow it). The host is a small contract (HOST below). The UI (browser-ui.mjs)
// draws tabs, address bar, find, bookmarks and panels from the state this file computes, and asks the host for what it cannot do itself.
//
// What syncs and what does not, on purpose:
//   synced, as log entries (every device of the space, sealed like the rest): bookmarks, the reading list, settings, what a site was allowed to do, a page
//     sent to another device, and (only when turned on) the open tabs of a device.
//   never synced: browsing history, cookies and storage. The log is append-only: a visit written to it could be hidden but never un-written. History is
//     kept on the device that browsed (the host's store), and a private tab writes nothing anywhere.
import { deadSet } from './history.mjs';

// ---- addresses -----------------------------------------------------------------------------------------------------------------------------------

export const SEARCH = {
  duckduckgo: 'https://duckduckgo.com/?q=',
  brave: 'https://search.brave.com/search?q=',
  startpage: 'https://www.startpage.com/do/search?q=',
  kagi: 'https://kagi.com/search?q=',
};

/** pages that belong to the browser itself, never loaded as a web page */
export const INTERNAL = ['newtab', 'bookmarks', 'history', 'downloads', 'settings', 'elinor'];

const SCHEME = /^[a-z][a-z0-9+.-]*:/i; // regex-ok: address syntax
const HOST_PORT = /^[^/\s]+:\d+(\/|$)/; // regex-ok: "localhost:3000" begins like a scheme but is a host and a port
const INTERNAL_URL = /^(?:foldbase|about):([a-z]+)$/i; // regex-ok: the browser's own page names
const BARE_HOST = /^(?:localhost|[^\s/]+\.[a-z]{2,}|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\])(?::\d+)?(?:[/?#]|$)/i; // regex-ok: a host typed without a scheme

/**
 * What was typed in the address bar, and what it means: a web address (`web`, with its url), words to search for (`search`), one of the browser's own
 * pages (`internal`), an address that is refused (`blocked`, with why) or nothing (`empty`). Only web pages are ever loaded: not files, scripts, data
 * pages, ftp or the browser's own chrome:// pages, and an address with a sign-in in it is not followed.
 */
export function classify(input, { search = 'startpage' } = {}) {   // Startpage: private results through a proxy that does not pass on who asked (the owner's choice, 11 Dec 2026)
  const text = String(input ?? '').trim();
  if (!text) return { kind: 'empty' };
  const page = INTERNAL_URL.exec(text);
  if (page) return page[1].toLowerCase() === 'blank' ? { kind: 'internal', page: 'newtab' } : INTERNAL.includes(page[1].toLowerCase()) ? { kind: 'internal', page: page[1].toLowerCase() } : { kind: 'blocked', why: 'not a page of this browser' };
  if (SCHEME.test(text) && !HOST_PORT.test(text)) {
    if (!/^https?:\/\//i.test(text) || !URL.canParse(text)) return { kind: 'blocked', why: 'only web addresses (http or https) are loaded' }; // regex-ok: scheme
    const url = new URL(text);
    return url.username || url.password ? { kind: 'blocked', why: 'an address with a sign-in in it is not followed' } : { kind: 'web', url: url.href };
  }
  if (!/\s/.test(text) && BARE_HOST.test(text)) // regex-ok: address syntax
    return URL.canParse(`https://${text}`) ? { kind: 'web', url: new URL(`https://${text}`).href } : { kind: 'blocked', why: 'not an address' };
  return { kind: 'search', url: (SEARCH[search] || SEARCH.startpage) + encodeURIComponent(text) };
}

/** the address to load for what was typed; undefined when nothing can be loaded (the desktop's old one-argument form) */
export const normalizeUrl = (input, opts) => { const c = classify(input, opts); return c.url; };

const v4private = (h) => { const [x, y] = h.split('.').map(Number); return x === 10 || x === 127 || x === 0 || (x === 169 && y === 254) || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 100 && y >= 64 && y <= 127); };
/** a host on this machine or its own network, where https is not to be expected */
export function isLocalHost(host) {
  const h = String(host).toLowerCase().replace(/^\[|\]$/g, '');
  if (!h.includes('.') && !h.includes(':')) return true; // a single name, like a router's
  if (/\.(?:local|localhost|internal|lan|home\.arpa)$/.test(h)) return true; // regex-ok: host suffix
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(h)) return v4private(h); // regex-ok: address literal
  return h.includes(':') && (h === '::1' || h.startsWith('fe8') || h.startsWith('fe9') || h.startsWith('fea') || h.startsWith('feb') || h.startsWith('fc') || h.startsWith('fd'));
}

/** HTTPS first: a plain http address is tried over https, except for this machine and its network. `offer` is what to show if https fails. */
export function httpsFirst(url) {
  if (!URL.canParse(url)) return { url, upgraded: false };
  const u = new URL(url);
  if (u.protocol !== 'http:' || isLocalHost(u.hostname)) return { url, upgraded: false };
  const plain = u.href;
  u.protocol = 'https:';
  return { url: u.href, upgraded: true, offer: plain };
}

/** the origin permissions are kept under; undefined for anything that is not a web page */
export const originOf = (url) => (URL.canParse(url) && /^https?:$/.test(new URL(url).protocol) ? new URL(url).origin : undefined); // regex-ok: scheme

// ---- what a page may ask for ---------------------------------------------------------------------------------------------------------------------

/** nothing is granted without being asked, and what has no entry here is refused without asking */
export const PERMISSION_DEFAULT = {
  media: 'ask', geolocation: 'ask', notifications: 'ask', 'clipboard-read': 'ask', 'display-capture': 'ask', pointerLock: 'ask', midi: 'ask',
  fullscreen: 'allow', 'clipboard-sanitized-write': 'allow',
};
export const PERMISSION_WORDS = {
  media: 'use your camera and microphone', geolocation: 'know your location', notifications: 'show notifications', 'clipboard-read': 'read what you copied',
  'display-capture': 'see your screen', pointerLock: 'hide and capture the pointer', midi: 'use MIDI devices', fullscreen: 'go full screen',
};

/** allow, deny or ask: what this site chose before (a stored answer), else the default; an unlisted permission is denied */
export function permissionFor(sites, origin, permission) {
  const stored = sites && sites[origin] && sites[origin][permission];
  return stored === 'allow' || stored === 'deny' ? stored : PERMISSION_DEFAULT[permission] || 'deny';
}

// ---- settings --------------------------------------------------------------------------------------------------------------------------------------

export const SETTINGS = {
  search: { default: 'startpage', ok: (v) => v in SEARCH },
  keep: { default: true, ok: (v) => typeof v === 'boolean' }, // false: nothing is kept after the browser closes (the first Foldbase browser behaved so)
  httpsFirst: { default: true, ok: (v) => typeof v === 'boolean' },
  thirdPartyCookies: { default: 'block', ok: (v) => v === 'block' || v === 'allow' },
  startup: { default: 'newtab', ok: (v) => v === 'newtab' || v === 'restore' || v === 'home' },
  home: { default: '', ok: (v) => v === '' || (typeof v === 'string' && v.length <= 2000 && /^https?:\/\/\S+$/i.test(v)) },   // the address the Home button opens; empty: the new tab page (regex-ok: the scheme of an address)
  sendTabs: { default: false, ok: (v) => typeof v === 'boolean' }, // open tabs written to the space for the other devices to list: off until asked for
};

/** settings from whatever was stored: only known names with allowed values count, the rest is the default */
export function settingsOf(raw = {}) {
  return Object.fromEntries(Object.entries(SETTINGS).map(([k, s]) => [k, k in raw && s.ok(raw[k]) ? raw[k] : s.default]));
}

// ---- tabs ------------------------------------------------------------------------------------------------------------------------------------------

export const CLOSED_MAX = 25; // typed gap: how many closed tabs can be brought back; a quantity, not something measured

const BLANK = { url: '', title: '', loading: false, canBack: false, canForward: false, pinned: false, private: false, tor: false, audible: false, muted: false, zoom: 1, error: null, icon: null, find: null, from: null, using: false, jar: null, signin: null, way: null, say: null, framable: false };   // way: how the page is being shown, where that is a question (browser-host-framed.mjs); say: one line about it
const PATCH = new Set(['url', 'title', 'loading', 'canBack', 'canForward', 'audible', 'muted', 'zoom', 'error', 'icon', 'find', 'tor', 'canSkipTor', 'home', 'canHome', 'jar', 'signin', 'way', 'say', 'framable']);

export const newBrowser = () => ({ tabs: [], active: null, closed: [], next: 1 });

const place = (tabs, tab, at) => { const out = tabs.filter((t) => t.id !== tab.id); out.splice(Math.max(0, Math.min(at, out.length)), 0, tab); return out; };
const firstUnpinned = (tabs) => { const i = tabs.findIndex((t) => !t.pinned); return i < 0 ? tabs.length : i; };

/**
 * The tab state after something happened. Actions: open {url, private, background, pinned, at, from, using}, close {id}, select {id}, move {id, to}, pin {id, on},
 * update {id, patch} (what the host says about a page), sync {tabs, active} (a host that owns its tabs), reopen, duplicate {id}, closeOthers {id}. Pinned tabs stay at the left. Pure: the same state and
 * action always give the same result, so a host and a UI that disagree can be replayed. `from` is the tab a page was opened from: a host that keeps a tab's cookies to itself (the desktop
 * app) puts the two together. `using`: it was signed in with a kept sign-in when it was last open. `jar` and `signin` are such a host's own words about a tab.
 */
export function reduce(s, a) {
  const find = (id) => s.tabs.find((t) => t.id === id);
  switch (a.t) {
    case 'open': {
      const id = a.id ?? `t${s.next}`;
      const tab = { ...BLANK, id, url: a.url ?? '', private: !!a.private, pinned: !!a.pinned, from: a.from ?? null, using: !!a.using };
      const from = s.tabs.findIndex((t) => t.id === s.active), fu = firstUnpinned(s.tabs);
      const want = a.at ?? (tab.pinned ? fu : from + 1);
      const at = tab.pinned ? Math.min(want, fu) : Math.max(want, fu); // pinned tabs stay at the left, others never go among them
      return { ...s, tabs: place(s.tabs, tab, at), active: a.background && s.active ? s.active : id, next: s.next + 1 };
    }
    case 'close': {
      const i = s.tabs.findIndex((t) => t.id === a.id);
      if (i < 0) return s;
      const gone = s.tabs[i], tabs = s.tabs.filter((t) => t.id !== a.id);
      const closed = gone.private || !gone.url ? s.closed : [{ url: gone.url, title: gone.title, pinned: gone.pinned, at: i, from: gone.id, using: gone.signin?.state === 'using' }, ...s.closed].slice(0, CLOSED_MAX);
      const active = s.active !== a.id ? s.active : (tabs[i] || tabs[i - 1] || { id: null }).id;
      return { ...s, tabs, active, closed };
    }
    case 'sync': { // a host that owns its tabs (the extension: the browser's own) says which there are, in order; what the page has comes with each
      const tabs = (a.tabs || []).filter((t) => t && t.id != null).map((t) => ({ ...BLANK, ...Object.fromEntries(Object.entries(t).filter(([k]) => PATCH.has(k) || k === 'id' || k === 'pinned' || k === 'private')), id: String(t.id) }));
      return { ...s, tabs, active: tabs.some((t) => t.id === String(a.active)) ? String(a.active) : tabs[0]?.id ?? null };
    }
    case 'select': return find(a.id) ? { ...s, active: a.id } : s;
    case 'move': { const t = find(a.id); return t ? { ...s, tabs: place(s.tabs, t, t.pinned ? Math.min(a.to, firstUnpinned(s.tabs) - 1) : Math.max(a.to, firstUnpinned(s.tabs))) } : s; }
    case 'pin': { // pinned: the end of the pinned tabs; unpinned: the front of the rest. Both are the same place once the tab itself is set aside.
      const t = find(a.id);
      if (!t || t.pinned === !!a.on) return s;
      return { ...s, tabs: place(s.tabs, { ...t, pinned: !!a.on }, firstUnpinned(s.tabs.filter((x) => x.id !== t.id))) };
    }
    case 'update': {
      if (!find(a.id)) return s;
      const patch = Object.fromEntries(Object.entries(a.patch || {}).filter(([k]) => PATCH.has(k)));
      return { ...s, tabs: s.tabs.map((t) => (t.id === a.id ? { ...t, ...patch } : t)) };
    }
    case 'reopen': {
      const [last, ...rest] = s.closed;
      if (!last) return s;
      return { ...reduce(s, { t: 'open', url: last.url, pinned: last.pinned, at: last.at, from: last.from, using: last.using }), closed: rest };
    }
    case 'duplicate': { const t = find(a.id); return t ? reduce(s, { t: 'open', url: t.url, private: t.private, from: t.id }) : s; }
    case 'closeOthers': return !find(a.id) ? s : { ...s, tabs: s.tabs.filter((t) => t.id === a.id || t.pinned), active: a.id, closed: [...s.tabs.filter((t) => t.id !== a.id && !t.pinned && !t.private && t.url).map((t) => ({ url: t.url, title: t.title, pinned: false, at: 0, from: t.id, using: t.signin?.state === 'using' })), ...s.closed].slice(0, CLOSED_MAX) };
    default: return s;
  }
}

export const activeTab = (s) => s.tabs.find((t) => t.id === s.active) || null;

/** Chromium's zoom presets, so a step lands where it would in the system browser */
export const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
export function zoomStep(current, dir) {
  if (dir === 'reset') return 1;
  return dir === 'in' ? ZOOM_STEPS.find((z) => z > current + 0.001) ?? current : ZOOM_STEPS.findLast((z) => z < current - 0.001) ?? current;
}

// ---- what the space holds ---------------------------------------------------------------------------------------------------------------------------
// Two ops (engine.mjs OPS): `browse+` creates (a bookmark, a reading-list item, a page sent to a device) and `browse=` sets a value that has one place
// (a setting, what a site may do, a device's open tabs), so two devices setting one at once show as a held conflict instead of one silently winning.
// A removal is the log's own `retract`: it can be undone from the app's actions, like any other deletion.

const stamp = () => (globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`).replace(/-/g, '').slice(0, 16);
const webUrl = (u) => (typeof u === 'string' && originOf(u) ? new URL(u).href : undefined);
const text = (v, n = 300) => (typeof v === 'string' ? v.slice(0, n) : '');

/** the entries to append, as { op, body } so any surface writes them the same way (space.append(op, body)) */
export const write = {
  bookmark: ({ url, title = '', folder = '' }) => { const u = webUrl(url); return u ? { op: 'browse+', body: { k: 'bm', id: stamp(), url: u, title: text(title), folder: text(folder, 80) } } : undefined; },
  later: ({ url, title = '' }) => { const u = webUrl(url); return u ? { op: 'browse+', body: { k: 'later', id: stamp(), url: u, title: text(title) } } : undefined; },
  /** a page for another device of the space to open (`to` is that device's key); the sender and time are the entry's own */
  send: ({ to, url, title = '' }) => { const u = webUrl(url); return u && to ? { op: 'browse+', body: { k: 'send', id: stamp(), to: String(to).slice(0, 64), url: u, title: text(title) } } : undefined; },
  remove: (id, why = 'remove') => ({ op: 'retract', body: { of: id, why } }),
  setting: (key, v) => (key in SETTINGS && SETTINGS[key].ok(v) ? { op: 'browse=', body: { key: `setting:${key}`, v } } : undefined),
  site: (origin, permission, v) => (originOf(origin) && permission in PERMISSION_DEFAULT && (v === 'allow' || v === 'deny' || v === null) ? { op: 'browse=', body: { key: `site:${new URL(origin).origin}:${permission}`, v } } : undefined),
  tabs: (device, name, tabs) => ({ op: 'browse=', body: { key: `tabs:${String(device).slice(0, 16)}`, v: { name: text(name, 60), tabs: tabs.map((t) => ({ url: webUrl(t.url), title: text(t.title) })).filter((t) => t.url).slice(0, 40) } } }),
};

/** what a person chose for their own browser counts on their own devices only: the owner's (space.owner()) read each other's choices, anybody else's device reads its own */
export function chosenHere(space) {
  const o = space.owner?.();
  return !o ? undefined : o.here ? o.wrote : (e) => o.wrote(e) && !o.owns(e);
}

/** everything the browser keeps in the space, read from the log (space.view()): bookmarks, reading list, settings, site decisions, other devices' tabs, pages sent. `mine(e)`: whose settings and site decisions count (chosenHere) */
export function fold(entries, mine = () => true) {
  const dead = deadSet(entries);
  const out = { bookmarks: [], later: [], sends: [], settings: {}, sites: {}, devices: {} };
  for (const e of entries) {
    const b = e.body;
    if (!b || dead.has(e.id)) continue;
    if (e.op === 'browse+') {
      const url = webUrl(b.url);
      if (!url) continue;
      const item = { id: e.id, url, title: text(b.title), ts: e.ts, by: e.writer };
      if (b.k === 'bm') out.bookmarks.push({ ...item, folder: text(b.folder, 80) });
      else if (b.k === 'later') out.later.push(item);
      else if (b.k === 'send' && b.to) out.sends.push({ ...item, to: String(b.to) });
    } else if (e.op === 'browse=' && typeof b.key === 'string') {
      const [kind, ...rest] = b.key.split(':');
      if ((kind === 'setting' || kind === 'site') && !mine(e)) continue;
      if (kind === 'setting' && rest[0] in SETTINGS) out.settings[rest[0]] = b.v;
      else if (kind === 'site') { const permission = rest.pop(), origin = originOf(rest.join(':')); if (origin && permission in PERMISSION_DEFAULT) { out.sites[origin] = { ...out.sites[origin], [permission]: b.v }; if (b.v !== 'allow' && b.v !== 'deny') delete out.sites[origin][permission]; } }
      else if (kind === 'tabs' && b.v && Array.isArray(b.v.tabs)) out.devices[rest[0]] = { name: text(b.v.name, 60), ts: e.ts, tabs: b.v.tabs.filter((t) => t && webUrl(t.url)).map((t) => ({ url: t.url, title: text(t.title) })) };
    }
  }
  out.settings = settingsOf(out.settings);
  return out;
}

/**
 * Where the browser reads and writes what it keeps. With a space (the app's engine) that is the log, so every surface holding the space sees a bookmark
 * as it is made; without one (a surface that has no space yet) it is the same entries kept in the surface's own store, in the same shape, so a space can
 * adopt them later. `store` is { get(key), set(key, text) } (localStorage fits). `get()` is cached until the log changes.
 */
export function dataOf({ space, store } = {}) {
  const KEY = 'bz-log', listeners = new Set();
  let mem = null, cached = null;
  if (!space) { try { mem = JSON.parse(store?.get(KEY) || '[]'); } catch { mem = []; } }
  const changed = () => { cached = null; listeners.forEach((f) => f()); };
  const off = space?.onChange ? space.onChange(changed) : null;
  return {
    get: () => (cached ??= (space ? fold(space.shown ? space.shown() : space.view(), chosenHere(space)) : fold(mem))),
    write(w) {
      if (!w) return;
      if (space) { space.append(w.op, w.body); return changed(); } // the engine says when ANOTHER tab or device wrote; this surface's own write it has to say itself
      mem.push({ id: stamp(), op: w.op, body: w.body, ts: Date.now(), writer: 'local' });
      store?.set(KEY, JSON.stringify(mem));
      changed();
    },
    onChange: (f) => { listeners.add(f); return () => listeners.delete(f); },
    close: () => { listeners.clear(); if (typeof off === 'function') off(); },
  };
}

/** pages sent to this device (its key, or the front of it) that it has not opened yet; `seen` is the set of ids this device already handled */
export const sentTo = (folded, me, seen = new Set()) => folded.sends.filter((s) => me && s.to.length >= 8 && me.startsWith(s.to) && !seen.has(s.id));

// ---- what this device remembers --------------------------------------------------------------------------------------------------------------------

export const HISTORY_MAX = 5000; // typed gap: how many visits one device keeps

/** the visit list after one more page: newest first, one row per address with how often and when last */
export function visit(list, { url, title = '' }, now = Date.now(), max = HISTORY_MAX) {
  const u = webUrl(url);
  if (!u) return list;
  const prior = list.find((v) => v.url === u);
  const row = { url: u, title: text(title) || prior?.title || '', last: now, count: (prior?.count || 0) + 1 };
  return [row, ...list.filter((v) => v.url !== u)].slice(0, max);
}

/** what the address bar offers for what is typed so far: bookmarks, then open tabs, then pages visited (most visited first, then newest); no weights typed in */
export function suggest(q, { bookmarks = [], tabs = [], history = [] } = {}, limit = 8) {
  const needle = String(q).trim().toLowerCase();
  if (!needle) return [];
  const hit = (r) => r.url.toLowerCase().includes(needle) || (r.title || '').toLowerCase().includes(needle);
  const seen = new Set(), out = [];
  const add = (rows, kind) => { for (const r of rows) if (hit(r) && !seen.has(r.url)) { seen.add(r.url); out.push({ kind, url: r.url, title: r.title || '' }); } };
  add(bookmarks, 'bookmark');
  add(tabs.filter((t) => t.url && !t.private), 'tab');
  add([...history].sort((a, b) => b.count - a.count || b.last - a.last), 'history');
  return out.slice(0, limit);
}

// ---- the host contract -----------------------------------------------------------------------------------------------------------------------------

/**
 * What a surface provides so the UI can show real pages. Methods return promises. A host names what it can do in `features`, and the UI offers only
 * those: a missing feature is stated, never faked. `subscribe(fn)` is how a host tells the UI what happened to a page, as it happens (no polling):
 *   { t: 'tab', id, patch }                 a page's title, address, loading state, icon, zoom, sound or error changed
 *   { t: 'open', url, background, private, from } a page asked for a new tab (private when a private one asked); `from` is the tab it was in
 *   { t: 'closed', id }                     a page closed itself
 *   { t: 'permission', id, origin, permission, request }   a page asked for something: answer with host.answer(request, allow, remember)
 *   { t: 'download', item }                 a download started or moved on: { id, name, url, received, total, state: 'progress'|'done'|'failed'|'cancelled' }
 *   { t: 'found', id, active, matches }     the result of a find
 *   { t: 'sync' }                           something outside the UI changed the host's own store (bookmarks, history), so read them again
 */
export const HOST_METHODS = ['features', 'surface', 'open', 'close', 'show', 'navigate', 'action', 'subscribe'];
export const FEATURES = ['tabs', 'private', 'tor', 'find', 'zoom', 'downloads', 'permissions', 'cookies', 'print', 'history', 'bookmarks', 'clear', 'send', 'signins', 'watch'];
// Optional host members the UI uses when the feature is named: mount(hole), bounds({x,y,width,height,visible}), list() -> { tabs, active }, find(id, text, {forward, next}),
// findStop(id), select(id)/move(id, to)/pin(id, on) (a host that owns its tabs, surface false), history(q, limit) -> rows and clearHistory() (feature 'history': the host keeps the history itself), zoom(id, 'in'|'out'|'reset', factor) (the factor to land on, already stepped), configure({ keep }) (whether a normal tab keeps its profile), dispose() (the screen is gone: close every page), print(id), answer(request, allow), download(id, 'cancel'|'open'|'show'), clear({cookies, cache}), signin(id, 'use'|'always'|'sometimes'|'keep'|'no'|'leave') -> words when it could not be done, signins() -> [{ key, always }] and
// keptSignin(site, 'always'|'sometimes'|'forget') (feature 'signins': every tab keeps its cookies to itself, and a sign-in is kept apart; the host's patch `signin` is { site, state: 'saved'|'using'|'ask'|'temp'|'ended'|'', kept, always, tor }), watch(id, on) and doing(id) -> what
// app/page-doing.mjs puts into words (feature 'watch': the page is watched only between watch(id, true) and watch(id, false)), about (a line or lines), note (a line for the new tab page).

/** what a host still has to provide to be usable; empty when it is complete */
export const missing = (host) => HOST_METHODS.filter((m) => host == null || host[m] === undefined);
