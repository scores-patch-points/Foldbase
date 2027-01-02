// browser-ui.mjs: the browser's screen, the same file on every surface: tabs, address bar with suggestions, find, bookmarks, history, downloads, settings,
// site permissions. It holds no page itself: it asks the HOST (browser-core.mjs) to open, show and move pages, and draws what the host reports.
// Everything a page or a peer supplies (a title, an address, a bookmark's name) goes in with textContent, never as markup.
//
//   const ui = mountBrowser({ root, host, space, store, device, name })    ui.command('newtab'), ui.state(), ui.destroy()
//
// `space` is the app's engine, when there is one: bookmarks, settings and site decisions then sync to every device of the space as they are made.
// With none, the same entries are kept in `store` (localStorage fits). History stays on the device either way, and nothing at all is kept for a private tab.
import * as C from './browser-core.mjs';
import { tell as tellDoing } from './page-doing.mjs';

const CSS = `
.bz{--bg:#17171a;--s:#1c1c20;--s2:#26262c;--line:#2e2e33;--fg:#f4f4f6;--mut:#9d9da8;--acc:#8ab4ff;--priv:#b69cff;--bad:#ff8a80;position:relative;display:flex;flex-direction:column;width:100%;height:100%;min-height:0;background:var(--bg);color:var(--fg);font:14px/1.4 Inter,-apple-system,BlinkMacSystemFont,system-ui,sans-serif;color-scheme:dark}
@media (prefers-color-scheme:light){.bz{--bg:#f6f6f8;--s:#fff;--s2:#ececf0;--line:#d8d8de;--fg:#17171a;--mut:#5f5f6a;--acc:#1a5fd0;--priv:#6b3fd0;--bad:#c0392b;color-scheme:light}}
/* inside the app the page's own choice (Settings > Appearance: Match my device, Light or Dark) decides, whatever the system says; on its own (the extension's panel) there is none, and the system decides */
:root[data-theme=light] .bz{--bg:#f6f6f8;--s:#fff;--s2:#ececf0;--line:#d8d8de;--fg:#17171a;--mut:#5f5f6a;--acc:#1a5fd0;--priv:#6b3fd0;--bad:#c0392b;color-scheme:light}
:root[data-theme=dark] .bz{--bg:#17171a;--s:#1c1c20;--s2:#26262c;--line:#2e2e33;--fg:#f4f4f6;--mut:#9d9da8;--acc:#8ab4ff;--priv:#b69cff;--bad:#ff8a80;color-scheme:dark}
.bz [hidden]{display:none!important}
.bz button,.bz input,.bz select{font:inherit;color:inherit}
.bz button{background:none;border:0;border-radius:6px;cursor:pointer;padding:0}
.bz button:hover:not(:disabled){background:var(--s2)}.bz button:disabled{opacity:.35;cursor:default}
.bz :focus-visible{outline:2px solid var(--acc);outline-offset:1px}
.bz-tabs{display:flex;align-items:flex-end;gap:2px;padding:6px 8px 0;overflow-x:auto;scrollbar-width:none;background:var(--bg)}
.bz-tab{display:flex;align-items:center;gap:6px;min-width:44px;max-width:220px;flex:1 1 160px;height:32px;padding:0 6px 0 10px;border-radius:8px 8px 0 0;color:var(--mut);cursor:default;user-select:none;border:1px solid transparent;border-bottom:0}
.bz-tab[aria-selected=true]{background:var(--s);color:var(--fg);border-color:var(--line)}
.bz-tab.pinned{flex:0 0 40px;min-width:40px;padding:0 8px}.bz-tab.pinned .tt,.bz-tab.pinned .x{display:none}
.bz-tab.private{box-shadow:inset 0 2px var(--priv)}.bz-tab.over{outline:2px dashed var(--acc)}
.bz-tab .ic{flex:none;width:16px;height:16px;border-radius:4px;background:var(--s2);font-size:10px;line-height:16px;text-align:center;object-fit:cover;overflow:hidden}
.bz-tab .tt{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bz-tab .x{flex:none;width:20px;height:20px;line-height:20px;text-align:center;color:var(--mut)}
.bz-new{flex:none;width:30px;height:30px;margin:0 0 2px 4px;color:var(--mut);font-size:18px}
.bz-bar{display:flex;align-items:center;gap:2px;padding:6px 8px;background:var(--s);border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.bz-bar>button{flex:none;width:30px;height:30px;font-size:17px}
.bz-bar>button.bz-who{width:auto;max-width:180px;padding:0 10px;font-size:12.5px;border:1px solid var(--line);border-radius:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bz-bar>button.bz-who.on{border-color:var(--acc)}
.bz-addr{position:relative;flex:1;min-width:0;margin:0 4px}
.bz-addr input{box-sizing:border-box;width:100%;height:32px;padding:0 12px;background:var(--bg);border:1px solid var(--line);border-radius:16px;outline:0}
.bz-addr input:focus{border-color:var(--acc)}
.bz-sug{position:absolute;left:0;right:0;top:36px;z-index:5;background:var(--s);border:1px solid var(--line);border-radius:10px;overflow:hidden;box-shadow:0 8px 24px #0006}
.bz-sug div{display:flex;gap:8px;padding:7px 12px;cursor:pointer;white-space:nowrap}.bz-sug div[aria-selected=true],.bz-sug div:hover{background:var(--s2)}
.bz-sug .u{color:var(--mut);overflow:hidden;text-overflow:ellipsis}.bz-sug .k{color:var(--mut);font-size:11px;margin-left:auto;align-self:center}
.bz-find,.bz-note{display:flex;align-items:center;gap:6px;padding:5px 12px;background:var(--s);border-bottom:1px solid var(--line);font-size:13px}
.bz-find input{height:26px;padding:0 8px;background:var(--bg);border:1px solid var(--line);border-radius:6px;outline:0}
.bz-note .grow{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}.bz-note button,.bz-find button{padding:3px 10px;border:1px solid var(--line)}
.bz-note.warn{border-left:3px solid var(--bad)}
.bz-way{padding:0 12px;min-height:30px;font-size:12.5px;color:var(--mut)}.bz-way.on{border-left:3px solid var(--acc)}.bz-way b{color:var(--fg)}@media (max-width:760px){.bz-way{padding:0 4px 0 12px}.bz-way button{min-height:44px;border:0;color:var(--acc)}}
.bz-bm{display:flex;gap:2px;padding:3px 8px;overflow:hidden;background:var(--s);border-bottom:1px solid var(--line);font-size:13px}
.bz-bm button{flex:none;max-width:170px;padding:3px 9px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bz-body{position:relative;flex:1;min-height:0;overflow:auto}
.bz-hole{position:absolute;inset:0;background:#fff}
.bz-panel{box-sizing:border-box;max-width:860px;margin:0 auto;padding:20px 20px 40px}
.bz-panel h2{margin:0 0 12px;font-size:18px}.bz-panel h3{margin:22px 0 8px;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:var(--mut)}
.bz-row{display:flex;align-items:center;gap:10px;padding:7px 10px;border:1px solid var(--line);border-radius:8px;margin-bottom:6px;background:var(--s)}
.bz-row .main{flex:1;min-width:0;cursor:pointer}.bz-row .t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bz-mut{color:var(--mut);font-size:12.5px}.bz-row .u{color:var(--mut);font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bz-row button,.bz-panel .btn{padding:4px 10px;border:1px solid var(--line)}
.bz-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:10px}
.bz-act{margin:0 0 10px}
.bz-tile{height:64px;padding:8px 10px;border:1px solid var(--line)!important;background:var(--s);text-align:left;overflow:hidden}
.bz-bar2{height:6px;background:var(--s2);border-radius:3px;overflow:hidden;margin-top:5px}.bz-bar2>i{display:block;height:100%;background:var(--acc)}
.bz-set{display:flex;align-items:center;gap:12px;padding:9px 0;border-bottom:1px solid var(--line)}.bz-set .main{flex:1}.bz-set select{padding:4px;background:var(--s);border:1px solid var(--line);border-radius:6px}
.bz-menu{position:absolute;z-index:9;min-width:230px;padding:5px;background:var(--s);border:1px solid var(--line);border-radius:10px;box-shadow:0 8px 24px #0006}
.bz-menu button{display:flex;width:100%;gap:18px;padding:6px 10px;text-align:left;justify-content:space-between}.bz-menu .k{color:var(--mut)}.bz-menu hr{border:0;border-top:1px solid var(--line);margin:4px 0}
.bz-empty{padding:24px;color:var(--mut)}
.bz-flows{max-height:260px;overflow:auto;background:var(--s);border-bottom:1px solid var(--line);padding:8px 12px;font-size:12.5px}
.bz-flows .fh{display:flex;gap:10px;align-items:baseline;margin-bottom:6px}
.bz-flow{display:flex;gap:10px;padding:3px 0;border-top:1px solid var(--line);align-items:baseline}
.bz-flow .d{width:12px;flex:none;color:var(--acc)}.bz-flow .t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bz-flow .n{flex:none;color:var(--mut)}
.bz-side{position:absolute;top:0;right:0;bottom:0;width:min(380px,50%);box-sizing:border-box;overflow:auto;padding:14px 16px 28px;background:var(--bg);border-left:1px solid var(--line)}
.bz-body.with-side .bz-hole{right:min(380px,50%)}
.bz-side header{display:flex;align-items:center;gap:8px;margin-bottom:10px}.bz-side header b{flex:1;font-size:15px}.bz-side header button{width:28px;height:28px;font-size:16px}
.bz-say{margin:0 0 10px;padding:8px 10px;border-left:3px solid var(--line);background:var(--s);border-radius:0 8px 8px 0}.bz-say.is-bad{border-color:var(--bad)}.bz-say .bz-mut{margin-top:3px}
.bz-side .btn{padding:4px 10px;border:1px solid var(--line);margin:6px 6px 0 0}
.bz-side details{border-top:1px solid var(--line);padding:7px 0}.bz-side summary{cursor:pointer;overflow-wrap:anywhere}.bz-side .flag{margin-left:6px;padding:1px 7px;border:1px solid var(--bad);border-radius:9px;color:var(--bad);font-size:11.5px;white-space:nowrap}
.bz-bar>button.bz-livebtn{width:auto;display:inline-flex;align-items:center;gap:6px;padding:0 11px;margin-right:4px;font-size:12.5px;border:1px solid var(--line);border-radius:15px;white-space:nowrap}.bz-bar>button.bz-livebtn.on{border-color:var(--acc)}
.bz-body.with-live .bz-hole{right:min(400px,50%)}.bz-live{position:absolute;top:0;right:0;bottom:0;width:min(400px,50%);box-sizing:border-box;border-left:1px solid var(--line);display:flex;flex-direction:column;background:var(--bg)}.bz-live header{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;padding:7px 12px;border-bottom:1px solid var(--line);background:var(--s);font-size:13px}.bz-live .grow{flex:1;min-width:160px}
.bz-live .btn{padding:4px 10px;border:1px solid var(--line);margin-right:6px}.bz-every{display:flex;align-items:center;gap:6px;cursor:pointer}.bz-livenote{padding:14px 20px;border-bottom:1px solid var(--line);max-height:60%;overflow:auto}.bz-livenote h2{margin:0 0 6px;font-size:16px}.bz-livenote p{margin:0 0 10px;max-width:70ch}.bz-livenote pre{margin:0 0 10px;padding:8px 10px;background:var(--s2);border-radius:8px;white-space:pre-wrap;user-select:text}
.bz-livebody{flex:1;min-height:0;display:flex;flex-direction:column}
@media (max-width:760px){.bz-livebtn .w{display:none}.bz-body.with-live .bz-hole{right:0;bottom:45%}.bz-live{top:auto;left:0;width:auto;height:45%;border-left:0;border-top:1px solid var(--line)}}
@media (max-width:800px),(max-height:500px) and (pointer:coarse){.bz-tab .x{width:32px;height:32px;line-height:32px}p.bz-mut>button{position:relative}p.bz-mut>button::after{content:'';position:absolute;left:50%;top:50%;width:max(100%,44px);height:44px;transform:translate(-50%,-50%)}}
.bz-side h4{margin:9px 0 3px;font-size:11.5px;color:var(--mut);font-weight:600}.bz-side .flag.own{border-color:var(--line);color:var(--mut)}.bz-seen{padding:3px 0;font-size:13px;overflow-wrap:anywhere}
`;

const ICON_OK = /^(?:data:image\/(?:png|jpeg|gif|webp|x-icon|svg\+xml);|https:\/\/)/; // regex-ok: where an icon may come from
const mod = (e) => (e.metaKey || e.ctrlKey) && !e.altKey;
const isMac = () => /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || ''); // regex-ok: platform name
const KEY = () => (isMac() ? '⌘' : 'Ctrl+');

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('aria-') && v != null) { n.setAttribute(k, String(v)); continue; }
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'role' || k.startsWith('data-')) n.setAttribute(k, v === true ? 'true' : v);
    else n[k] = v;
  }
  n.append(...kids.flat().filter((x) => x != null && x !== false));
  return n;
}
const btn = (label, text, onclick, extra = {}) => el('button', { type: 'button', 'aria-label': label, title: label, text, onclick, ...extra });
const host_of = (url) => { try { return new URL(url).host; } catch { return url; } };
const ago = (t) => { const s = Math.max(0, (Date.now() - t) / 1000); return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : new Date(t).toLocaleDateString(); };
const size = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n || 0} B`);

/** this device's own small store: localStorage where there is one, else memory for as long as the page lives */
function ownStore() {
  const mem = new Map();
  try { const l = globalThis.localStorage; l.getItem('bz'); return { get: (k) => l.getItem(k), set: (k, v) => l.setItem(k, v) }; } catch { return { get: (k) => mem.get(k) ?? null, set: (k, v) => void mem.set(k, v) }; }
}

export function mountBrowser({ root, host, space, store, device = '', name = 'This device', mode = null, onExit, importBookmarks = null }) {   // mode: { label, hint, on, set(on) }, another way of showing pages that can be chosen in Settings
  const gaps = C.missing(host);
  if (gaps.length) { root.replaceChildren(el('div', { class: 'bz-empty', text: `This surface cannot show web pages yet: its host lacks ${gaps.join(', ')}.` })); return { command() {}, state: () => null, destroy() {} }; }
  const doc = root.ownerDocument;
  if (!doc.getElementById('bz-style')) doc.head.append(el('style', { id: 'bz-style', text: CSS }));
  const has = (f) => host.features.includes(f);
  const mine = store || ownStore();
  const PW = () => globalThis.foldbaseHost && globalThis.foldbaseHost.passwords;   // the desktop app's sealed logins; nowhere else
  const EX = () => globalThis.foldbaseHost && globalThis.foldbaseHost.extensions;   // the desktop app's unpacked extensions; nowhere else
  const data = C.dataOf({ space, store: mine });
  // a space this device may only read (a mirror) refuses a write: say so instead of failing quietly
  const save = (w) => { try { data.write(w); } catch (e) { notice = { text: `Not saved: ${e.message}`, warn: true }; paint(); } };
  const read = (k, d) => { try { return JSON.parse(mine.get(k) || 'null') ?? d; } catch { return d; } };

  let b = C.newBrowser(), folded = data.get(), history = read('bz-history', []), seen = new Set(read('bz-seen', []));
  let panel = null, menu = null, sugg = [], pick = -1, downloads = [], prompts = [], findOpen = false, found = null, notice = null, filter = '', covered = false;   // covered: the app has a sheet of its own over the Browser
  const offers = new Map(); // tab id -> the plain address to offer if https fails
  const timers = {};
  const later = (k, ms, f) => { clearTimeout(timers[k]); timers[k] = setTimeout(f, ms); };
  const settings = () => folded.settings;
  const tab = () => C.activeTab(b);
  const shown = () => panel || (tab() && !tab().url && host.surface ? 'newtab' : null) || (!host.surface && !panel ? 'tabs' : null);

  // ---- the skeleton: built once; painting fills the parts that change ---------------------------------------------------------------------------
  const tabsEl = el('div', { class: 'bz-tabs', role: 'tablist' });
  const back = btn('Back', '‹', () => act('back')), fwd = btn('Forward', '›', () => act('forward')), reload = btn('Reload', '↻', () => act(tab()?.loading ? 'stop' : 'reload'));
  const input = el('input', { type: 'text', placeholder: 'Search or enter an address', spellcheck: false, autocapitalize: 'off', autocomplete: 'off', 'aria-label': 'Address', role: 'combobox', 'aria-expanded': 'false' });
  const suggEl = el('div', { class: 'bz-sug', role: 'listbox', hidden: true });
  const star = btn('Bookmark this page', '☆', () => command('bookmark')), more = btn('Menu', '⋮', (e) => openMenu(e.currentTarget)), homeBtn = btn('Home page', '⌂', () => command('home'));
  const ext = btn('Open in a browser tab', '↗', () => tab() && host.external?.(tab().id)); // a frame that was refused is blank and cannot say so
  // ---- signing in, where every tab keeps its cookies to itself (host feature 'signins'): the button says how this tab stands with the site, and its menu changes it ----
  const who = btn('Your sign-in on this site', '', (e) => openMenu(e.currentTarget, signinMenu()), { class: 'bz-who', hidden: true });
  const putOff = new Set();   // sites whose offer was closed: the button still has it
  // ---- data in and out: not on the bar (no running upload and download figures); the menu opens the list of recent flows ----
  const canSeeTraffic = typeof host.net === 'function';   // the desktop app keeps the ledger; a framed Browser has none
  let trafData = null, trafOpen = false, trafTimer = null;
  const trafList = el('div', { class: 'bz-flows', hidden: true });
  const drawTraffic = () => {
    const d = trafData; if (!d) return;
    const c = d.counters || {}, n = c.bytesIn || 0, o = c.bytesOut || 0;
    trafList.hidden = !trafOpen;
    if (!trafOpen) return;
    const rows = (d.recent || []).slice().reverse();
    trafList.replaceChildren(
      el('div', { class: 'fh' }, el('b', { text: 'Data in and out' }), btn('Close', '×', () => showTraffic(false)), el('span', { class: 'bz-mut', text: `${(d.ledgerDepth || 0)} flows · ${size(n)} in · ${size(o)} out · kept on this device` })),
      ...(rows.length ? rows.map((x) => el('div', { class: 'bz-flow', title: [x.origin, x.action, x.verdict].filter(Boolean).join(' · ') },
        el('span', { class: 'd', text: x.dir === 'in' ? '↓' : '↑' }),
        el('span', { class: 't', text: x.target || '' }),
        el('span', { class: 'n', text: String(x.action || '').replace(/^net:/, '') }),
        el('span', { class: 'n', text: size(x.bytes || 0) }))) : el('div', { class: 'bz-mut', text: 'Nothing has gone in or out yet.' })));
  };
  const pollTraffic = async () => {
    let d = null; try { d = await host.net(); } catch { return; }
    if (!d) return;
    trafData = d; drawTraffic();
  };
  /** the list is asked for only while it is open */
  const showTraffic = (on) => {
    trafOpen = on && canSeeTraffic; trafList.hidden = !trafOpen;
    if (trafTimer) { clearInterval(trafTimer); trafTimer = null; }
    if (trafOpen) { trafTimer = setInterval(pollTraffic, 2000); pollTraffic(); }
    sync();
  };
  const liveBtn = btn('Make this page interactive', '', () => command('live'), { class: 'bz-livebtn', hidden: true });
  const barEl = el('div', { class: 'bz-bar' }, onExit ? btn('Back to Foldbase', '←', onExit) : null, back, fwd, reload, homeBtn, el('div', { class: 'bz-addr' }, input, suggEl), who, liveBtn, ext, star, more);
  const noteEl = el('div'), findEl = el('div', { hidden: true }), bmEl = el('div', { hidden: true });
  const hole = el('div', { class: 'bz-hole' }), panelEl = el('div', { class: 'bz-panel' }), sideEl = el('aside', { class: 'bz-side', 'aria-label': 'What this page is doing', hidden: true });
  const liveHead = el('header'), liveNote = el('div', { class: 'bz-livenote', hidden: true }), liveBody = el('div', { class: 'bz-livebody' }), liveEl = el('section', { class: 'bz-live', 'aria-label': 'This page, interactive', hidden: true }, liveHead, liveNote, liveBody);
  const body = el('div', { class: 'bz-body' }, hole, panelEl, sideEl, liveEl);
  root.replaceChildren(el('div', { class: 'bz' }, tabsEl, barEl, trafList, noteEl, findEl, bmEl, body));
  const shell = root.firstChild;

  // ---- tabs: the state is the core's; the host is told what changed -----------------------------------------------------------------------------
  const engine = () => host.engineFor?.(settings().search) ?? settings().search;   // where the chosen one turns this host away
  const loadable = (url) => { const h = settings().httpsFirst ? C.httpsFirst(url) : { url, upgraded: false }; return h; };
  function apply(a) {
    const prev = b;
    b = C.reduce(b, a);
    if (a.t !== 'sync') {
      for (const t of b.tabs) if (!prev.tabs.some((p) => p.id === t.id)) { const h = t.url ? loadable(t.url) : { url: '' }; if (h.offer) offers.set(t.id, h.offer); host.open({ id: t.id, url: h.url, private: t.private, from: t.from, using: t.using }); }
      for (const p of prev.tabs) if (!b.tabs.some((t) => t.id === p.id)) { host.close(p.id); offers.delete(p.id); doingOn.delete(p.id); dropLive(p.id); }
    }
    if (!host.surface) { // a host that owns its tabs (the browser's own) is told what was done to them; it answers with what they now are
      if (a.t === 'select') host.select?.(a.id);
      else if (a.t === 'move') host.move?.(a.id, b.tabs.findIndex((t) => t.id === a.id));
      else if (a.t === 'pin') host.pin?.(a.id, !!a.on);
    }
    prompts = prompts.filter((p) => p.id == null || b.tabs.some((t) => t.id === p.id));   // a closed tab's question goes with it (the host has told the page no)
    if (a.t === 'select' || a.t === 'open' || a.t === 'close') panel = null; // moving between tabs leaves a panel; a host telling us what its tabs are does not
    sync();
    paint();
    later('session', 400, saveSession);
    later('announce', 3000, announce);
  }
  const clear = () => !covered && !shown() && !menu && !sugg.length;
  const visibleId = () => (clear() ? b.active : null); // a native page view paints over the DOM, so it steps aside for anything drawn over it
  const sync = () => { if (host.surface) host.show(visibleId()); syncDoing(); };
  const act = (what) => { const t = tab(); if (t) { if (what === 'reload') { offers.delete(t.id); dropLive(t.id); } host.action(t.id, what); } };
  const newTab = (opts = {}) => apply({ t: 'open', url: opts.url ?? '', private: !!opts.private, background: !!opts.background, from: opts.from });

  function go(text, { fresh = false } = {}) {
    const c = C.classify(text, { search: engine() });
    if (c.kind === 'empty') return;
    if (c.kind === 'internal') { if (c.page === 'newtab') return newTab(); panel = c.page; sync(); return paint(); }
    if (c.kind === 'blocked') { notice = { text: c.why, warn: true }; return paint(); }
    notice = null; panel = null;
    const t = tab();
    if (!t || fresh) return newTab({ url: c.url, private: t?.private });
    const h = loadable(c.url);
    if (h.offer) offers.set(t.id, h.offer); else offers.delete(t.id);
    apply({ t: 'update', id: t.id, patch: { url: h.url, loading: true, error: null } });
    host.navigate(t.id, h.url);
  }

  // ---- what the host says happens -----------------------------------------------------------------------------------------------------------
  const off = host.subscribe((ev) => {
    if (ev.t === 'tab') {
      apply({ t: 'update', id: ev.id, patch: ev.patch });
      const t = b.tabs.find((x) => x.id === ev.id);
      followLive(ev);
      if (ev.id === watched && ev.patch.loading === true) { doing = null; drawDoing(); }
      if (ev.id === watched && ev.patch.loading === false) later('doing', 1200, lookDoing);   // most of what a page does, it starts just after it has loaded
      // a page that failed to load was not visited
      if (t && ev.patch.loading === false && !t.error && !t.private && settings().keep && t.url) { history = C.visit(history, t); later('history', 800, () => mine.set('bz-history', JSON.stringify(history))); }
    } else if (ev.t === 'tabs') apply({ t: 'sync', tabs: ev.tabs, active: ev.active });
    else if (ev.t === 'open') {   // `adopt`: a window the host has made already (a page opened it); it gets a tab here under the host's id
      if (ev.adopt) apply({ t: 'open', id: String(ev.adopt), url: '', from: ev.from });
      else if (C.classify(ev.url).kind === 'web') apply({ t: 'open', url: ev.url, background: ev.background, private: !!ev.private, from: ev.from });
    }
    else if (ev.t === 'closed') apply({ t: 'close', id: ev.id });
    else if (ev.t === 'permission') { // what this site was told before answers at once; only a first time asks
      const said = C.permissionFor(folded.sites, ev.origin, ev.permission);
      if (said === 'ask') { prompts.push(ev); paint(); } else host.answer?.(ev.request, said === 'allow');
    }
    else if (ev.t === 'download') {
      const d = ev.item; downloads = [d, ...downloads.filter((x) => x.id !== d.id)];
      if (d.state === 'progress') { if (!panel) notice = { text: `Downloading ${d.name}…`, download: d.id }; } else if (notice?.download === d.id) notice = d.state === 'done' ? { text: `Downloaded ${d.name}`, act: ['Show in folder', 'Show', () => host.download?.(d.id, 'show')] } : { text: d.state === 'failed' ? `${d.name} did not download.` : `${d.name}: download cancelled.`, warn: d.state === 'failed' };
      paint();
    }
    else if (ev.t === 'found') { found = ev; paintFind(); }
    else if (ev.t === 'command') command(ev.name, ev.arg);
    else if (ev.t === 'sync') { folded = data.get(); paint(); }
  });
  // Tor is a matter of this computer (is one running here?), so the choice is kept here and never written to the space
  let told = null; // what the host was last told about keeping the profile and about Tor
  const configure = () => { const keep = settings().keep, tor = has('tor') && read('bz-tor', false) === true, cookies = host.wantsCookies ? { thirdPartyCookies: settings().thirdPartyCookies } : {}, now = `${keep} ${tor} ${cookies.thirdPartyCookies}`; if (now !== told) { told = now; host.configure?.({ keep, tor, ...cookies }); } };
  configure();
  /** this tab goes on without Tor: only ever on a tap */
  const skipTor = (id) => { apply({ t: 'update', id, patch: { error: null, loading: true, canSkipTor: false, tor: false } }); return host.continueWithoutTor(id); };
  const byHome = (id, on) => { apply({ t: 'update', id, patch: { error: null, loading: true, canHome: false } }); return host.throughHome(id, on); };
  const offData = data.onChange(() => { folded = data.get(); configure(); paint(); });

  // ---- your sign-in on a site -------------------------------------------------------------------------------------------------------------------
  const siteName = (site) => (site.includes('.') || site.includes(':') ? site : site[0].toUpperCase() + site.slice(1));   // "google" is a company's places together; anything else is an address
  const signin = async (what) => { const t = tab(); if (!t) return; const said = await host.signin(t.id, what); if (said) { notice = { text: said, warn: true }; paint(); } };
  const SIGNIN_SAYS = { saved: 'Sign-in kept', using: 'My sign-in', ask: 'Keep sign-in?', temp: 'Sign-in not kept', ended: 'Sign-in ended' };
  function signinMenu() {
    const i = tab()?.signin; if (!i) return [];
    const use = i.tor ? 'Use my sign-in here, without Tor' : 'Use my sign-in here';
    return [
      i.state === 'using' ? ['Stop using my sign-in in this tab', '', () => signin('leave')] : i.kept ? [use, '', () => signin('use')] : null,
      i.kept || i.state === 'using' ? (i.always ? ['Ask before using my sign-in here', '', () => signin('sometimes')] : ['Always use my sign-in on this site', '', () => signin('always')]) : null,
      i.state !== 'using' ? [i.kept ? 'Keep the sign-in in this tab instead' : 'Keep my sign-in for this site', '', () => signin('keep')] : null,
      'hr', ['Kept sign-ins\u2026', '', () => command('panel', 'settings')],
    ];
  }

  // ---- the page made interactive (livepage.js): read by Elinor on this computer, with her card beside it. The page stays on the screen as its own site drew it; the host marks the names on it and says which word was clicked (desktop/page-live.cjs) ----
  const LP = () => globalThis.LivePage;   // the app's own page only: the extension's panel has none
  const canLive = () => has('pageText') && has('pageLive') && !!LP();
  const jobs = new Map();   // tab id -> { url, open, auto, state: 'ask' | 'reading' | 'ready' | 'no', page, read, by, why, remember, began, about, stop }
  const same = (a, b) => String(a || '').split('#')[0] === String(b || '').split('#')[0];
  const live = () => { const t = tab(), j = t && jobs.get(t.id); return j && j.open ? j : null; };
  const every = () => canLive() && read('bz-live-every', false) === true;
  const dropLive = (id) => { const j = jobs.get(id); if (!j) return; jobs.delete(id); j.stop.abort(); unhear(id, j); if (liveEl.dataset.id === id) emptyLive(); };
  const emptyLive = () => { LP()?.hide(liveBody); delete liveEl.dataset.id; liveDrawn = null; };
  let liveDrawn = null; LP()?.keepIn?.(mine);
  const unhear = (id, j) => { if (!j.heard) return; j.heard = ''; host.pageLive(id, 'stop').catch(() => {}); };
  /** the page in the tab made clickable where it stands, for as long as its card is open: the names marked once they are read, and each word clicked shown on the card */
  async function hear(id, j) {
    const turn = j.read ? 'read' : 'words'; if (j.heard === turn || !j.page?.blocks.length) return; j.heard = turn;
    const mine = () => jobs.get(id) === j && j.open && j.heard === turn;
    await host.pageLive(id, 'start', { texts: j.page.blocks.map((x) => x.text), marks: j.read ? LP().marks(j.read) : [] }).catch(() => null);
    while (mine()) { const at = await host.pageLive(id, 'next').catch(() => null); if (!at || !mine()) return; if (live() === j) { if (j.pointing) { j.pointing = false; notice = null; LP().fault(j, at.j); paint(); } else LP().pick(j, at.j, at.at); } }
  }
  const NO = { private: 'This is a private tab. Private tabs are never read.', gone: 'The page went away before it could be read. Try again.', nopage: 'There is no web page here to read.', never: 'Foldbase pages are never read: what is in them may have come over radio.' };
  /** read the page in a tab. `open`: show it now; else (every page) it is read quietly and the button says when it is ready. `asked`: the person said yes to reading a page they are signed in on. */
  async function startLive(id, { open = true, auto = false, asked = false } = {}) {
    const t = b.tabs.find((x) => x.id === id); if (!t?.url || !canLive()) return;
    if (auto) for (const [other, j] of [...jobs]) if (j.auto && j.state === 'reading' && !j.open) dropLive(other);   // moved on from a page nobody asked for: its read ends
    dropLive(id);
    const j = { url: t.url, open, auto, state: 'reading', page: null, read: null, by: '', why: null, remember: false, began: Date.now(), about: 0, stop: new AbortController() };
    jobs.set(id, j); const mineStill = () => jobs.get(id) === j, end = (state, why) => { j.state = state; j.why = why || null; showLive(); };
    showLive();
    const got = t.private ? { no: 'private' } : await host.pageText(id, asked).catch(() => ({ no: 'gone' })); if (!mineStill()) return;
    if (got.no === 'ask') { if (auto) return dropLive(id), showLive(); return end('ask'); }
    if (got.no) return end('no', { title: NO[got.no] || NO.gone, text: '', how: '' });
    j.why_ = () => command('panel', 'elinor'); j.page = { title: got.title, url: got.url, blocks: got.blocks }; j.jump = (s) => { const a = s.offset - LP().text(got.blocks).at[s.block]; host.pageLive(id, 'jump', { j: s.block, a, e: a + s.text.length }).catch(() => {}); }; j.remember = settings().keep && !got.signedIn; j.signedIn = !!got.signedIn;
    const few = got.cut ? { ok: false, why: { title: 'This page is too long', text: 'It is longer than one reading takes, and a part of a page is not read as if it were the whole.', how: '' } } : !got.blocks.length ? { ok: false, why: { title: 'There is no text here to read', text: 'The page has no text in it that can be taken: it may be pictures, or drawn by an app.', how: '' } } : null;
    showLive();
    const kept = few || !j.remember ? null : await LP().kept(got.blocks); if (!mineStill()) return;   // read before, and kept sealed in this Foldbase
    const r = few || (kept ? { ok: true, got: kept, from: 'kept' } : null) || await LP().elinor(got.blocks, { remember: j.remember, signal: j.stop.signal }).catch((e) => ({ ok: false, why: { title: 'Elinor did not read this page', text: String(e?.message || e), how: '' } }));
    if (!mineStill()) return;
    if (!r.ok) return end('no', r.why);
    j.read = LP().read(got.blocks, r.got); j.by = 'elinor'; if (j.remember && !kept) LP().keep(got.blocks, r.got); LP().remember(j); LP().seen(j); end('ready');
  }
  /** draw what the active tab's reading has come to, beside its page; the card is drawn again only when it changed */
  function showLive() {
    const j = live(), t = tab();
    liveEl.hidden = !j || !!panel; body.classList.toggle('with-live', !liveEl.hidden); for (const [id, x] of jobs) if (x.open) hear(id, x); else unhear(id, x);
    paintLiveButton();
    if (j && !panel) {
      const wait = j.state === 'reading', status = el('span', { class: 'bz-mut grow', role: 'status', text: j.state === 'ready' ? `Read by Elinor.${j.remember ? '' : ' Nothing of it is kept.'}` : '' });
      const box = el('input', { type: 'checkbox', checked: every(), onchange: (e) => { mine.set('bz-live-every', JSON.stringify(e.target.checked)); notice = e.target.checked ? { text: 'Every page you stop on is now read in the background, and the button says when it is ready. Reading works this computer hard, can use 2 to 3 GB of memory while it reads, and drains a battery. Private tabs, and pages where you are signed in, are left out.' } : null; paint(); } });
      liveHead.replaceChildren(status, btn('Close this panel', '\u00d7', () => command('live'), { class: 'btn' }),
        ...(wait && j.page ? [btn('Stop reading', 'Stop', () => { dropLive(t.id); paint(); sync(); }, { class: 'btn' })] : []),
        el('label', { class: 'bz-every', title: 'Off unless you turn it on: reading takes time, memory and battery' }, box, 'Do this on every page'));
      const again = () => startLive(t.id, { asked: j.signedIn || j.state === 'ask' });
      liveNote.replaceChildren(...(j.state === 'ask' ? [el('h2', { text: 'Read a page you may be signed in on?' }), el('p', { text: `There is a sign-in in this tab, or there was a sign-in page, so ${host_of(j.url)} may be showing you something private. Elinor reads it on this computer, nothing is sent anywhere, and nothing of it is kept after you close it.` }), el('p', {}, btn('Read this page', 'Read this page', again, { class: 'btn' }), btn('Not this one', 'Not this one', () => { dropLive(t.id); paint(); sync(); }, { class: 'btn' }))]
        : j.state === 'no' && j.why ? [el('h2', { text: j.why.title }), j.why.text ? el('p', { text: j.why.text }) : null, j.why.how ? el('pre', { text: j.why.how }) : null, el('p', {}, t?.private ? null : btn('Try again', 'Try again', again, { class: 'btn' }))].filter(Boolean) : []));
      liveNote.hidden = !liveNote.childNodes.length;
      const now = j.page && j.page.blocks.length ? `${t.id} ${j.began} ${j.by} ${j.state}` : '';
      if (now !== liveDrawn) { if (now) { LP().show(liveBody, j); liveEl.dataset.id = t.id; liveDrawn = now; } else { emptyLive(); if (wait && typeof loading === 'function') liveBody.innerHTML = loading('Elinor is reading on this computer.'); } }
    } else if (liveDrawn !== null && !j) emptyLive();
  }
  function paintLiveButton() {
    const t = tab(), j = t && jobs.get(t.id); liveBtn.hidden = !canLive() || !t?.url;
    const s = j?.open ? 'Interactive' : j?.state === 'reading' ? 'Reading\u2026' : j?.state === 'ready' ? 'Interactive \u2713' : 'Interactive';
    liveBtn.replaceChildren(el('span', { 'aria-hidden': 'true', text: '\u2726' }), el('span', { class: 'w', text: s }));
    liveBtn.title = t?.private ? 'Private tabs are never read' : j?.open ? 'Close the panel' : j?.state === 'ready' ? 'Elinor has read this page: open it' : 'Make this page interactive: Elinor reads it on this computer, and every name can be clicked';
    liveBtn.setAttribute('aria-label', liveBtn.title); liveBtn.disabled = !!t?.private; liveBtn.setAttribute('aria-pressed', String(!!j?.open)); liveBtn.classList.toggle('on', !!j?.open || j?.state === 'ready');
  }
  /** a tab's page changed, or finished loading: the reading of the page before is over, and with "every page" on, the new one is read */
  function followLive(ev) {
    const t = b.tabs.find((x) => x.id === ev.id), j = jobs.get(ev.id); if (!t || !canLive()) return;
    if (j && ev.patch.url !== undefined && !same(ev.patch.url, j.url)) { dropLive(ev.id); sync(); paint(); }
    if (ev.patch.loading === false && every() && ev.id === b.active && !t.private && !t.error && t.url && !jobs.has(ev.id)) later('live', 2000, () => { if (b.active === ev.id && !jobs.has(ev.id) && every()) startLive(ev.id, { open: false, auto: true }); });
  }

  // ---- what this page is doing: one panel for each tab it was opened on; the host watches a page only while its panel is on the screen ----------------
  const doingOn = new Set(); let watched = '', doing = null, looking = 0;   // doing: what was last seen, { id, url, said }
  function syncDoing() {
    if (!has('watch')) return;
    const open = !shown() && !!b.active && doingOn.has(b.active);
    sideEl.hidden = !open; body.classList.toggle('with-side', open);
    const want = open && sideEl.offsetWidth > 0 ? b.active : '';   // not while another part of the app is in front
    if (want === watched) return;
    if (watched) host.watch(watched, false);
    watched = want; if (doing && doing.id !== want) doing = null;
    if (want) { drawDoing(); host.watch(want, true).then(() => lookDoing()); }
  }
  async function lookDoing() {
    const id = watched, turn = ++looking; if (!id) return;
    const raw = await host.doing(id).catch(() => null); if (turn !== looking || id !== watched) return;
    doing = { id, said: raw ? tellDoing(raw) : null, fromStart: !!raw?.fromStart }; drawDoing();
  }
  function drawDoing() {
    const said = doing?.said, was = new Set([...sideEl.querySelectorAll('details[open]')].map((d) => d.dataset.who));
    const again = btn('Reload the page and watch it from the start', 'Reload and watch', () => { doing = null; drawDoing(); act('reload'); }, { class: 'btn' });
    sideEl.replaceChildren(el('header', {}, el('b', { text: 'What this page is doing' }), btn('Look again', '\u21bb', lookDoing), btn('Close what this page is doing', '\u00d7', () => command('doing'))),
      ...(!said ? [el('div', { class: 'bz-mut', role: 'status', text: doing ? 'There is no web page here to look at.' : 'Looking\u2026' })] : [
        ...said.gaps.map((g) => el('div', { class: 'bz-say', text: g })),
        ...said.lines.map((l) => el('div', { class: `bz-say is-${l.tone}` }, el('div', { text: l.text }), l.detail ? el('div', { class: 'bz-mut', text: l.detail }) : null, l.tone === 'ask' ? again : null)),
        ...said.groups.map((g) => el('details', { 'data-who': g.name, open: was.has(g.name) }, el('summary', {}, el('span', { text: g.name }), el('span', { class: 'bz-mut', text: ` \u00b7 ${g.rows.length}` }), ...g.flags.map((f) => el('span', { class: `flag${g.first ? ' own' : ''}`, text: f }))),
          ...['Fingerprinting', 'Listening', 'Asking for', 'Talking to', 'Remembering'].flatMap((what) => { const rows = g.rows.filter((r) => r.what === what), most = 60; return rows.length ? [el('h4', { text: what }), ...rows.slice(0, most).map((r) => el('div', { class: 'bz-seen' }, el('div', { text: r.title }), el('div', { class: 'bz-mut', text: r.sub }))), rows.length > most ? el('div', { class: 'bz-mut', text: `and ${rows.length - most} more` }) : null] : []; }))),
        el('p', { class: 'bz-mut', text: 'Seen on this computer, just now, and kept nowhere. What you type is not looked at.' })]));
  }

  // ---- commands: one list, reached from the keyboard, the menu and the host (a key pressed inside a page the host draws) ------------------------
  function command(name, arg) {
    const t = tab();
    switch (name) {
      case 'newtab': return newTab();
      case 'home': return settings().home ? (t ? go(settings().home) : newTab({ url: settings().home })) : newTab();   // the person's home page, or the new tab page where none is set
      case 'newprivate': return has('private') && newTab({ private: true });
      case 'closetab': return t && apply({ t: 'close', id: t.id });
      case 'reopen': return apply({ t: 'reopen' });
      case 'address': input.focus(); return input.select();
      case 'back': case 'forward': case 'reload': case 'stop': return act(name);
      case 'hardreload': return t && host.action(t.id, 'hardReload');
      case 'find': if (!has('find')) return; findOpen = true; paintFind(); return findEl.querySelector('input')?.select();
      case 'doing': if (!t || !has('watch')) return; if (doingOn.has(t.id)) doingOn.delete(t.id); else { doingOn.add(t.id); const j = jobs.get(t.id); if (j) j.open = false; } panel = null; sync(); return paint();
      case 'live': { if (!t?.url || !canLive() || t.private) return; const j = jobs.get(t.id); panel = null; doingOn.delete(t.id); if (!j) startLive(t.id); else { j.open = !j.open; j.auto = false; } if (j && !j.open && j.state === 'no') jobs.delete(t.id); sync(); return paint(); }
      case 'bookmark': return t?.url && toggleBookmark(t);
      case 'later': return t?.url && save(C.write.later(t));
      case 'zoom-in': case 'zoom-out': case 'zoom-reset': return t && has('zoom') && host.zoom(t.id, name.slice(5), C.zoomStep(t.zoom, name.slice(5)));
      case 'print': return t && has('print') && host.print(t.id);
      case 'next': case 'prev': { const i = b.tabs.findIndex((x) => x.id === b.active), n = b.tabs.length; return n && apply({ t: 'select', id: b.tabs[(i + (name === 'next' ? 1 : n - 1)) % n].id }); }
      case 'select': return b.tabs[arg === 9 ? b.tabs.length - 1 : arg - 1] && apply({ t: 'select', id: b.tabs[arg === 9 ? b.tabs.length - 1 : arg - 1].id });
      case 'panel': panel = arg; sync(); return paint();
      case 'open': return go(arg, { fresh: true });
      default:
    }
  }
  const toggleBookmark = (t) => { const have = folded.bookmarks.find((x) => x.url === C.httpsFirst(t.url).offer || x.url === t.url); save(have ? C.write.remove(have.id, 'unbookmark') : C.write.bookmark(t)); };

  doc.addEventListener('keydown', onKey, true);
  function onKey(e) {
    if (!root.contains(doc.activeElement) && doc.activeElement !== doc.body) return;
    const k = e.key.toLowerCase();
    if (e.key === 'Escape') { if (sugg.length || menu) { sugg = []; closeMenu(); paint(); } else if (findOpen) { findOpen = false; found = null; tab() && host.findStop?.(tab().id); paintFind(); } else if (live() && liveEl.contains(doc.activeElement)) command('live'); return; }
    if (!mod(e)) return;
    const table = { t: e.shiftKey ? 'reopen' : 'newtab', n: e.shiftKey ? 'newprivate' : null, w: 'closetab', l: 'address', f: 'find', r: e.shiftKey ? 'hardreload' : 'reload', d: 'bookmark', p: 'print', '[': 'back', ']': 'forward', '=': 'zoom-in', '+': 'zoom-in', '-': 'zoom-out', '0': 'zoom-reset', y: 'panel:history', j: 'panel:downloads' };
    let c = table[k];
    if (/^[1-9]$/.test(k)) { e.preventDefault(); return command('select', Number(k)); } // regex-ok: a key name
    if (!c) return;
    e.preventDefault();
    if (c.startsWith('panel:')) command('panel', c.slice(6)); else command(c);
  }

  // ---- painting -----------------------------------------------------------------------------------------------------------------------------
  function paint() {
    paintTabs(); paintBar(); paintNote(); paintFind(); paintBookmarks(); paintPanel(); showLive();
    hole.hidden = !host.surface; hole.style.display = host.surface && !shown() ? '' : 'none';
    if (host.surface) host.bounds?.({ ...rectOf(hole), visible: clear() });
  }
  const rectOf = (n) => { const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; };
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (!host.surface) return; host.bounds?.({ ...rectOf(hole), visible: clear() }); syncDoing(); }) : null;
  ro?.observe(hole);
  const onScroll = () => host.surface && host.bounds?.({ ...rectOf(hole), visible: clear() });
  globalThis.addEventListener?.('resize', onScroll);

  function paintTabs() {
    tabsEl.replaceChildren(...b.tabs.map((t, i) => {
      const icon = t.icon && ICON_OK.test(t.icon) ? el('img', { class: 'ic', src: t.icon, alt: '' }) : el('span', { class: 'ic', text: (host_of(t.url)[0] || '+').toUpperCase() });
      const n = el('div', { class: `bz-tab${t.pinned ? ' pinned' : ''}${t.private ? ' private' : ''}`, role: 'tab', 'aria-selected': t.id === b.active, tabIndex: 0, draggable: true, title: t.title || t.url,
        onclick: () => apply({ t: 'select', id: t.id }), onauxclick: (e) => e.button === 1 && apply({ t: 'close', id: t.id }),
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); apply({ t: 'select', id: t.id }); } },
        oncontextmenu: (e) => { e.preventDefault(); openMenu(n, tabMenu(t), e); },
        ondragstart: (e) => { e.dataTransfer.setData('text/x-bz-tab', t.id); e.dataTransfer.effectAllowed = 'move'; },
        ondragover: (e) => { if (e.dataTransfer.types.includes('text/x-bz-tab')) { e.preventDefault(); n.classList.add('over'); } }, ondragleave: () => n.classList.remove('over'),
        ondrop: (e) => { e.preventDefault(); n.classList.remove('over'); const id = e.dataTransfer.getData('text/x-bz-tab'); if (id && id !== t.id) apply({ t: 'move', id, to: i }); } },
      icon, el('span', { class: 'tt', text: t.title || (t.url ? host_of(t.url) : 'New tab') + (t.tor ? ' (private, Tor)' : t.private ? ' (private)' : '') }),
      t.audible ? el('span', { text: t.muted ? '🔇' : '🔊', 'aria-label': t.muted ? 'Muted' : 'Playing sound' }) : null,
      btn('Close tab', '×', (e) => { e.stopPropagation(); apply({ t: 'close', id: t.id }); }, { class: 'x' }));
      return n;
    }), has('tabs') ? btn('New tab', '+', () => command('newtab'), { class: 'bz-new' }) : null);
  }
  const tabMenu = (t) => [
    [t.pinned ? 'Unpin tab' : 'Pin tab', '', () => apply({ t: 'pin', id: t.id, on: !t.pinned })], ['Duplicate', '', () => apply({ t: 'duplicate', id: t.id })],
    t.audible && has('tabs') ? [t.muted ? 'Unmute site' : 'Mute site', '', () => host.action(t.id, t.muted ? 'unmute' : 'mute')] : null,
    ['Close tab', `${KEY()}W`, () => apply({ t: 'close', id: t.id })], ['Close other tabs', '', () => apply({ t: 'closeOthers', id: t.id })], b.closed.length ? ['Reopen closed tab', `${KEY()}⇧T`, () => apply({ t: 'reopen' })] : null,
    t.url && has('send') && Object.keys(folded.devices).length ? ['Send to another device…', '', () => { panel = 'send'; paint(); sync(); }] : null,
  ].filter(Boolean);

  function paintBar() {
    const t = tab();
    if (sugg.length && doc.activeElement !== input) { sugg = []; pick = -1; } // suggestions belong to a field that is being typed in
    back.disabled = !t?.canBack; fwd.disabled = !t?.canForward; reload.disabled = !t?.url;
    reload.textContent = t?.loading ? '×' : '↻'; reload.title = t?.loading ? 'Stop' : 'Reload'; reload.setAttribute('aria-label', reload.title);
    if (doc.activeElement !== input) input.value = t?.url || ''; // the page's address, unless this is being typed in (asked of the document: a focus event is not sent to a window that is not in front)
    const marked = t && folded.bookmarks.some((x) => x.url === t.url);
    star.textContent = marked ? '★' : '☆'; star.title = marked ? 'Remove bookmark' : 'Bookmark this page'; star.setAttribute('aria-label', star.title); star.disabled = !t?.url; star.hidden = !has('bookmarks');
    ext.hidden = !host.external || !t?.url;
    who.hidden = !SIGNIN_SAYS[t?.signin?.state]; who.textContent = SIGNIN_SAYS[t?.signin?.state] || ''; who.classList.toggle('on', t?.signin?.state === 'using');
    suggEl.hidden = !sugg.length; input.setAttribute('aria-expanded', String(!!sugg.length));
    suggEl.replaceChildren(...sugg.map((s, i) => el('div', { role: 'option', 'aria-selected': i === pick, onmousedown: (e) => { e.preventDefault(); pickSuggestion(s); } }, el('span', { text: s.title || host_of(s.url) }), el('span', { class: 'u', text: host_of(s.url) }), el('span', { class: 'k', text: s.kind }))));
  }
  const pickSuggestion = (s) => { sugg = []; pick = -1; input.blur(); go(s.url); };

  input.addEventListener('focus', () => input.select());
  input.addEventListener('blur', () => { sugg = []; pick = -1; paintBar(); sync(); input.value = tab()?.url || ''; });
  input.addEventListener('input', () => { const q = input.value; sugg = C.suggest(q, { bookmarks: folded.bookmarks, tabs: b.tabs, history }); pick = -1; paintBar(); sync(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (!sugg.length) return; e.preventDefault(); pick = e.key === 'ArrowDown' ? (pick + 1 >= sugg.length ? -1 : pick + 1) : pick === -1 ? sugg.length - 1 : pick - 1; paintBar(); }
    else if (e.key === 'Enter') { e.preventDefault(); const s = sugg[pick]; const fresh = e.altKey || mod(e); if (s) { sugg = []; input.blur(); return go(s.url, { fresh }); } const text = input.value; sugg = []; input.blur(); go(text, { fresh }); } // read it first: leaving the field puts the page's address back in it
    else if (e.key === 'Escape') { sugg = []; input.value = tab()?.url || ''; input.blur(); }
  });

  function paintNote() {
    const t = tab(), bars = [];
    for (const p of prompts.slice(0, 1)) bars.push(el('div', { class: 'bz-note' }, el('span', { class: 'grow', text: `${host_of(p.origin)} wants to ${C.PERMISSION_WORDS[p.permission] || p.permission}` }),
      btn('Allow', 'Allow', () => answer(p, true, false)), btn('Always allow', 'Always', () => answer(p, true, true)), btn('Block', 'Block', () => answer(p, false, false)), btn('Never', 'Never', () => answer(p, false, true))));
    if (t && offers.has(t.id) && t.error) bars.push(el('div', { class: 'bz-note warn' }, el('span', { class: 'grow', text: `${host_of(offers.get(t.id))} does not offer a secure connection. Open it without one?` }),
      btn('Open without https', 'Continue', () => { const plain = offers.get(t.id); offers.delete(t.id); apply({ t: 'update', id: t.id, patch: { error: null, loading: true } }); host.navigate(t.id, plain); }, {}), btn('Stay', 'Stay', () => { offers.delete(t.id); paint(); })));
    else if (t?.error && t.canSkipTor) bars.push(el('div', { class: 'bz-note warn' }, el('span', { class: 'grow', text: t.error }),
      btn('Continue without Tor', 'Continue without Tor', () => skipTor(t.id), {}),
      btn('Turn Tor off: sites see this computer\u2019s own address', 'Turn Tor off', () => { mine.set('bz-tor', 'false'); configure(); return skipTor(t.id); }, {}), btn('Try again', 'Try again', () => act('reload'))));
    else if (t?.error && t.home) bars.push(el('div', { class: 'bz-note warn' }, el('span', { class: 'grow', text: t.error }), btn('Open it from this computer instead', 'Open from here', () => byHome(t.id, false)), btn('Try again', 'Try again', () => act('reload'))));
    else if (t?.error && t.homeOff) bars.push(el('div', { class: 'bz-note warn' }, el('span', { class: 'grow', text: t.error === 'Your computer did not answer.' ? 'Your computer did not answer. Is it on?' : t.error }),
      btn('Read it through our relay instead, this time', 'Use our relay', () => act('relay')), btn('Try again', 'Try again', () => act('reload'))));
    else if (t?.error && t.way === 'failed') bars.push(el('div', { class: 'bz-note warn' }, el('span', { class: 'grow', text: t.error }),
      t.canHome ? btn('Open it through your other computer; sites see its address', 'Through my other computer', () => byHome(t.id, true)) : null, btn('Try again', 'Try again', () => act('reload')), btn('Load it from the site, which then sees your address', 'Show directly', () => act('whole')), btn('Open in a normal tab', 'Normal tab', () => host.external?.(t.id))));
    else if (t?.error) bars.push(el('div', { class: 'bz-note warn' }, el('span', { class: 'grow', text: `Could not load the page: ${t.error}` }), t.canHome ? btn('Open it through your other computer; sites see its address', 'Through my other computer', () => byHome(t.id, true)) : null, btn('Try again', 'Try again', () => act('reload'))));
    if (t?.home && !t.error) bars.push(el('div', { class: 'bz-note bz-way on', role: 'status' }, el('span', { class: 'grow', text: 'Through your other computer \u00b7 sites see its address' }), btn('Open it from this computer', 'Stop', () => byHome(t.id, false))));
    // how this page is being shown (browser-host-framed.mjs): always there, so nobody takes one way for the other
    const WAY = { opening: ['Opening\u2026', ''], reading: ['Reading page', 'Address hidden'], reading2: ['Reading page', 'Two relays'], readingown: ['Reading page', 'Address shown'], readinghome: ['Reading page', 'Through your computer \u00b7 sites see its address'], direct: ['Full page', 'Address shown'], device: ['Sites see this device', ''], no: ['Not shown', ''] }[t?.way];
    if (WAY && !t.error) bars.push(el('div', { class: `bz-note bz-way${t.way.startsWith('reading') ? ' on' : ''}`, role: 'status' }, el('span', { class: 'grow' }, el('b', { text: WAY[0] }), t.say || WAY[1] ? ` \u00b7 ${t.say || WAY[1]}` : ''),
      t.canHome ? btn('Open it through your other computer; sites see its address', 'Through my other computer', () => byHome(t.id, true)) : null, t.way === 'device' ? null : t.way === 'direct' ? btn('Read it over the sealed line instead', 'Read sealed', () => act('seal')) : t.way === 'opening' ? null : t.framable ? btn('Load it whole from the site, which then sees your address', 'Full page', () => act('whole')) : btn('Open in a normal tab', 'Open in a normal tab', () => host.external?.(t.id))));
    for (const s of C.sentTo(folded, device, seen).slice(0, 1)) bars.push(el('div', { class: 'bz-note' }, el('span', { class: 'grow', text: `Sent to this device: ${s.title || host_of(s.url)}` }),
      btn('Open', 'Open', () => { seen.add(s.id); mine.set('bz-seen', JSON.stringify([...seen])); go(s.url, { fresh: true }); }), btn('Dismiss', 'Dismiss', () => { seen.add(s.id); mine.set('bz-seen', JSON.stringify([...seen])); paint(); })));
    const i = t?.signin, site = i && siteName(i.site);
    if (i?.state === 'ask') bars.push(el('div', { class: 'bz-note' }, el('span', { class: 'grow', text: `Keep this sign-in to ${site} on this computer? If not, it goes when this tab and the ones opened from it close.${i.kept ? ' It takes the place of the one you kept before.' : ''}` }), btn('Keep it', 'Keep it', () => signin('keep')), btn('Not this time', 'Not this time', () => signin('no'))));
    else if (i?.state === 'saved' && !putOff.has(i.site)) bars.push(el('div', { class: 'bz-note' }, el('span', { class: 'grow', text: `You kept a sign-in for ${site}. This tab is not using it.${i.tor ? ' Using it takes this tab off Tor.' : ''}` }), btn('Use my sign-in here', 'Use my sign-in here', () => signin('use')), btn('Always use my sign-in on this site', 'Always on this site', () => signin('always')), btn('Not now', '×', () => { putOff.add(i.site); paint(); })));
    else if (i?.state === 'ended' && !putOff.has(i.site)) bars.push(el('div', { class: 'bz-note' }, el('span', { class: 'grow', text: `The sign-in you kept for ${site} has ended. Sign in again to keep a new one.` }), btn('Close', '×', () => { putOff.add(i.site); paint(); })));
    if (notice) bars.push(el('div', { class: `bz-note${notice.warn ? ' warn' : ''}` }, el('span', { class: 'grow', text: notice.text }), notice.act ? btn(...notice.act) : null, btn('Close', '×', () => { notice = null; paint(); })));
    noteEl.replaceChildren(...bars);
  }
  const answer = (p, allow, remember) => {
    prompts = prompts.filter((x) => x !== p);
    host.answer?.(p.request, allow);
    if (remember) save(C.write.site(p.origin, p.permission, allow ? 'allow' : 'deny'));
    paint();
  };

  function paintFind() {
    findEl.hidden = !findOpen;
    if (!findOpen) return findEl.replaceChildren();
    const q = findEl.querySelector('input'), had = q?.value || '';
    const field = q || el('input', { type: 'search', placeholder: 'Find in page', 'aria-label': 'Find in page', oninput: (e) => (e.target.value ? tab() && host.find(tab().id, e.target.value, { forward: true }) : tab() && host.findStop?.(tab().id)),
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); tab() && host.find(tab().id, e.target.value, { forward: !e.shiftKey, next: true }); } } });
    field.value = had;
    findEl.className = 'bz-find';
    findEl.replaceChildren(field, el('span', { class: 'bz-mut', text: found && field.value ? `${found.active || 0}/${found.matches || 0}` : '' }),
      btn('Previous match', '↑', () => tab() && host.find(tab().id, field.value, { forward: false, next: true })), btn('Next match', '↓', () => tab() && host.find(tab().id, field.value, { forward: true, next: true })),
      btn('Close find', '×', () => { findOpen = false; found = null; tab() && host.findStop?.(tab().id); paintFind(); }));
  }

  function paintBookmarks() {
    const list = folded.bookmarks.slice(0, 12);
    bmEl.hidden = !list.length || !has('bookmarks'); bmEl.className = 'bz-bm';
    bmEl.replaceChildren(...list.map((m) => btn(m.url, m.title || host_of(m.url), (e) => go(m.url, { fresh: e.metaKey || e.ctrlKey || e.button === 1 }), { title: m.url })));
  }

  // ---- panels: the browser's own pages ------------------------------------------------------------------------------------------------------
  const row = (title, sub, open, ...actions) => el('div', { class: 'bz-row' }, el('div', { class: 'main', onclick: open }, el('div', { class: 't', text: title }), el('div', { class: 'u', text: sub })), ...actions);
  /** Delete (or Hide, for what is not this person's to delete), and the other kinds behind the dots where the app has them (delete-ui.js) */
  const bookmarkActs = (m) => { const e = globalThis.ENGINE;
    return [e && !e.canDelete(m.id) ? btn('Hide', 'Hide', () => globalThis.delHide(m.id)) : btn('Delete', 'Delete', () => save(C.write.remove(m.id, 'unbookmark'))),
      ...(e && globalThis.delMore ? [btn('More', '\u22ef', () => globalThis.delMore(m.id))] : [])]; };
  const toggle = (key, label, hint) => el('div', { class: 'bz-set' }, el('div', { class: 'main' }, el('div', { text: label }), hint ? el('div', { class: 'bz-mut', text: hint }) : null),
    el('input', { type: 'checkbox', checked: !!settings()[key], 'aria-label': label, onchange: (e) => save(C.write.setting(key, e.target.checked)) }));
  const choose = (key, label, opts, hint) => el('div', { class: 'bz-set' }, el('div', { class: 'main' }, el('div', { text: label }), hint ? el('div', { class: 'bz-mut', text: hint }) : null),
    el('select', { 'aria-label': label, onchange: (e) => save(C.write.setting(key, e.target.value)) }, ...opts.map(([v, t]) => el('option', { value: v, text: t, selected: settings()[key] === v }))));

  /** the home page: an address you type, saved when you press Save; empty puts back the new tab page */
  const homeRow = () => {
    const input = el('input', { type: 'text', value: settings().home || '', placeholder: 'New tab page, or an address', 'aria-label': 'Home page', spellcheck: false, autocapitalize: 'off', autocomplete: 'off' }), msg = el('div', { class: 'bz-mut' });
    const saveHome = () => { const v = input.value.trim(); if (!v) { save(C.write.setting('home', '')); return; } const c = C.classify(v, { search: settings().search }); if (c.kind !== 'web') { msg.textContent = 'That is not a web address.'; return; } save(C.write.setting('home', c.url)); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveHome(); } });
    return el('div', { class: 'bz-set' }, el('div', { class: 'main' }, el('div', { text: 'Home page' }), el('div', { class: 'bz-mut', text: 'What the Home button opens. Leave it empty to use the new tab page.' }), msg), input, btn('Save home page', 'Save', saveHome));
  };

  /** unpacked extensions, for the desktop app only: what loaded, what would not, and what changes on restart */
  let extDirty = false;   // adding or removing takes effect on restart: set below, read on every draw
  const extBlock = () => {
    const list = el('div'), say = el('div', { class: 'bz-mut' });
    const fill = async () => {
      if (!EX()) return;
      let items = [];
      try { items = await EX().list(); } catch (e) { say.textContent = e.message; return; }
      if (!items.length) { list.replaceChildren(el('div', { class: 'bz-mut', text: 'None yet. Unpacked folders only: point at the folder holding manifest.json.' })); return; }
      list.replaceChildren(...items.map((x) => row(x.name, (x.version ? `v${x.version} · ` : '') + (x.ok === false ? `would not load: ${x.error || 'unknown reason'}` : x.ok ? 'loaded' : 'loads on restart'), () => {}, btn('Remove', 'Remove', async () => { try { await EX().remove(x.folder); } catch (e) { say.textContent = e.message; return; } extDirty = true; paint(); }))));
    };
    fill();
    return el('div', {},
      el('p', { class: 'bz-mut', text: 'Unpacked extensions, loaded on every start. The store, billing and some Chrome-only calls are not here: an extension that needs them will say so instead of working halfway.' }),
      el('p', {}, btn('Add unpacked extension…', 'Add unpacked extension', async () => { try { const added = await EX().add(); if (added) { extDirty = true; paint(); } } catch (e) { say.textContent = e.message; } }, { class: 'btn' }), extDirty ? btn('Restart to apply', 'Restart to apply', () => EX().restart(), { class: 'btn' }) : null),
      say, list);
  };

  const clearWords = has('signins') ? 'Clear cookies, cache and kept sign-ins' : 'Clear cookies and cache';
  /** the sites with a kept sign-in, for a host that keeps them apart from the tabs */
  const signinBlock = () => {
    const list = el('div');
    const fill = async () => {
      const kept = await host.signins().catch(() => []), told = (site, what) => async () => { await host.keptSignin(site, what); fill(); };
      list.replaceChildren(...(kept.length ? kept.map((k) => row(siteName(k.key), k.always ? 'Used in every normal tab on this site' : 'Used in a tab when you say so', () => {}, k.always ? btn('Ask before using it', 'Ask first', told(k.key, 'sometimes')) : btn('Always use it on this site', 'Always use', told(k.key, 'always')), btn('Sign out and forget: this sign-in is removed from this computer and from open tabs', 'Sign out and forget', told(k.key, 'forget')))) : [el('div', { class: 'bz-mut', text: 'None. When you sign in to a site you are asked whether to keep it.' })]));
    };
    fill();
    return el('div', {}, el('p', { class: 'bz-mut', text: 'Each tab keeps its cookies to itself; pages you open from it share them. When you use a kept sign-in, that site\u2019s cookies are copied into the tab and stay until it closes, even if you go to another site in it. A site may sign you out if two tabs use the same sign-in, and a few keep sign-ins outside cookies, so you sign in to those again. This does not hide you: sites can still know this computer by its address and by how this browser looks.' }), list);
  };

  function paintPanel() {
    const which = shown();
    panelEl.hidden = !which;
    if (!which) return panelEl.replaceChildren();
    const open = (url) => go(url, {});
    const parts = {
      newtab: () => [el('h2', { text: 'New tab' }),
        folded.bookmarks.length ? [el('h3', { text: 'Bookmarks' }), el('div', { class: 'bz-tiles' }, ...folded.bookmarks.slice(0, 12).map((m) => el('button', { class: 'bz-tile', type: 'button', onclick: () => open(m.url) }, el('div', { text: m.title || host_of(m.url) }), el('div', { class: 'bz-mut', text: host_of(m.url) }))))] : [],
        history.length && settings().keep ? [el('h3', { text: 'Recent' }), ...history.slice(0, 6).map((v) => row(v.title || host_of(v.url), host_of(v.url), () => open(v.url)))] : [],
        Object.entries(folded.devices).filter(([id]) => id !== device.slice(0, 16)).map(([id, d]) => [el('h3', { text: `Open on ${d.name || 'another device'}` }), ...d.tabs.slice(0, 6).map((t) => row(t.title || host_of(t.url), host_of(t.url), () => open(t.url)))]),
        el('p', { class: 'bz-mut' }, `Search with ${engine()[0].toUpperCase() + engine().slice(1)} \u00b7 Home page: ${settings().home ? host_of(settings().home) : 'this page'} \u00b7 `, btn('Change the search engine or the home page', 'Change', () => command('panel', 'settings'))),
        host.surface && host.note ? el('p', { class: 'bz-mut', text: host.note }) : []],
      // what Elinor goes by: the evidence for the page you are on, the signs she judges by, your layouts, and every fault with the stage it was lost at. Read from what the judging itself uses (pagekinds.js), so it cannot say otherwise
      elinor: () => {
        const P = globalThis.PageKinds; if (!canLive() || !P) return [el('h2', { text: 'What Elinor goes by' }), el('div', { class: 'bz-empty', text: 'Elinor reads pages in the desktop app.' })];
        const t = tab(), j = t && jobs.get(t.id), R = j?.read, K = R && P.kind(R), S = R && LP().set(j), faults = LP().faults(), layouts = LP().layouts(), pages = LP().pages(), by = {}; for (const f of faults) by[f.stage] = (by[f.stage] || 0) + 1;
        const KIND = { do: 'Things to do, in order', 'do+count': 'Things to do, with what they take' }, STAGE = { words: 'taking the words', reading: 'reading', marks: 'Elinor\u2019s marks', once: 'said once', stretch: 'standing out', part: 'the part that stands out', 'kept in': 'kept in' };
        return [el('h2', { text: 'What Elinor goes by' }),
          el('h3', { text: 'This page' }), ...(R ? [row(K.key ? KIND[K.key] || K.key : 'Nothing stands out', K.key ? `${K.parts.length} of ${R.blocks.length} parts of the page` : K.why, () => command('panel', null)), ...P.why(R).map((w) => el('div', { class: `bz-say${w.holds ? '' : ' is-off'}` }, el('div', { text: w.name }), el('div', { class: 'bz-mut', text: w.text }))), S ? el('p', { class: 'bz-mut', text: `Layout: ${S.layout.name}. ${S.why[0].toUpperCase()}${S.why.slice(1)}.` }) : null,
            el('div', { class: 'bz-act' }, btn('Point at what is wrong on the page', 'Point at what is wrong', () => { j.pointing = true; j.open = true; panel = null; notice = { text: 'Click the part of the page that is wrong or missing.' }; sync(); paint(); }, { class: 'btn' }))] : [el('div', { class: 'bz-mut', text: 'Press Interactive on a page to see what it was judged by.' })]),
          el('h3', { text: 'The signs' }), ...Object.values(P.SIGNS).map((s) => el('div', { class: 'bz-say' }, el('div', { text: s.name }), el('div', { class: 'bz-mut', text: s.from }))), el('p', { class: 'bz-mut', text: 'No kind of page and no word is listed. A kind is which signs stand out on a page, and whether they are about the same things.' }),
          el('h3', { text: 'Your layouts' }), ...(layouts.length ? layouts.map((l) => row(l.name, `${KIND[l.kind] || l.kind} \u00b7 made on ${l.pages.map((p) => p.title || 'a page').slice(0, 3).join(', ') || 'no page kept'}${l.not.length ? ` \u00b7 not for ${l.not.length}` : ''}`, null, btn('Delete this layout', 'Delete', () => { LP().dropLayout(l.id); paint(); }))) : [el('div', { class: 'bz-mut', text: 'None yet.' })]), pages.length ? el('p', { class: 'bz-mut' }, `Pages compared with, by word-forms only: ${pages.length}. `, btn('Forget those pages', 'Forget them', () => { LP().dropPages(); paint(); })) : null,
          el('h3', { text: 'Faults' }), faults.length ? el('p', { class: 'bz-mut', text: Object.entries(by).map(([k, n]) => `${STAGE[k] || k}: ${n}`).join(' \u00b7 ') }) : el('div', { class: 'bz-mut', text: 'None written down.' }), ...faults.slice(-30).reverse().map((f) => el('details', {}, el('summary', { text: `${STAGE[f.stage] || f.stage}: ${f.part ? f.part.slice(0, 80) : 'a page that is not remembered'}` }), el('div', { class: 'bz-mut', text: `${f.title} \u00b7 ${new Date(f.at).toLocaleString()}` }), ...f.steps.map((s) => el('div', { text: `${s.ok ? '\u2713' : '\u2717'} ${s.text}` })))),
          faults.length ? el('div', { class: 'bz-act' }, btn('Copy all faults', 'Copy all', () => navigator.clipboard.writeText(JSON.stringify(faults, null, 1)), { class: 'btn' }), btn('Delete all faults', 'Delete all', () => { LP().setFaults([]); paint(); }, { class: 'btn' })) : null].filter(Boolean);
      },
      tabs: () => [el('h2', { text: 'Tabs' }), ...(b.tabs.length ? b.tabs.map((t) => row(t.title || host_of(t.url) || 'New tab', t.url, () => apply({ t: 'select', id: t.id }), btn('Close tab', '×', () => apply({ t: 'close', id: t.id })))) : [el('div', { class: 'bz-empty', text: 'No tabs open.' })]),
        folded.bookmarks.length ? [el('h3', { text: 'Bookmarks' }), ...folded.bookmarks.slice(0, 8).map((m) => row(m.title || host_of(m.url), host_of(m.url), () => open(m.url)))] : []],
      bookmarks: () => [el('h2', { text: 'Bookmarks' }), ...(importBookmarks ? [el('div', { class: 'bz-act' }, btn('Bring in bookmarks from another browser', 'Bring in a bookmarks file\u2026', importBookmarks))] : []), ...(folded.bookmarks.length ? folded.bookmarks.map((m) => row(m.title || host_of(m.url), m.url, () => open(m.url), ...bookmarkActs(m))) : [el('div', { class: 'bz-empty', text: 'Nothing bookmarked yet. The ☆ in the address bar keeps a page here, on every device of this Foldbase.' })]),
        el('h3', { text: 'Reading list' }), ...(folded.later.length ? folded.later.map((m) => row(m.title || host_of(m.url), m.url, () => { open(m.url); save(C.write.remove(m.id, 'read')); }, btn('Remove from reading list', 'Remove', () => save(C.write.remove(m.id, 'read'))))) : [el('div', { class: 'bz-mut', text: 'Empty.' })])],
      history: () => {
        const own = has('history') && host.history, list = el('div');
        const row1 = (v) => row(v.title || host_of(v.url), `${host_of(v.url)} · ${ago(v.last)}${v.count > 1 ? ` · ${v.count} visits` : ''}`, () => open(v.url));
        const fill = async () => {
          const q = filter.toLowerCase();
          const rows = own ? await host.history(filter, 200).catch(() => []) : history.filter((v) => !q || v.url.toLowerCase().includes(q) || v.title.toLowerCase().includes(q)).slice(0, 200);
          list.replaceChildren(...(rows.length ? rows.map(row1) : [el('div', { class: 'bz-empty', text: 'Nothing here.' })]));
        };
        fill();
        return [el('h2', { text: 'History' }), el('p', { class: 'bz-mut', text: own ? 'This is your browser\'s own history, as it keeps it.' : 'Kept on this device only, never written to your Foldbase. Private tabs leave nothing here.' }),
          el('input', { type: 'search', placeholder: 'Search history', value: filter, 'aria-label': 'Search history', oninput: (e) => { filter = e.target.value; fill(); } }),
          el('p', {}, btn('Clear history', 'Clear history', async () => { if (own) await host.clearHistory?.(); history = []; mine.set('bz-history', '[]'); if (canLive()) { [...jobs.keys()].forEach(dropLive); await LP().forget(); } sync(); paint(); }, { class: 'btn' })), list];
      },
      downloads: () => [el('h2', { text: 'Downloads' }), ...(downloads.length ? downloads.map((d) => el('div', { class: 'bz-row' }, el('div', { class: 'main' }, el('div', { class: 't', text: d.name }), el('div', { class: 'u', text: `${host_of(d.url || '')} · ${d.state === 'progress' ? `${size(d.received)}${d.total ? ` of ${size(d.total)}` : ''}` : d.state}` }),
          d.state === 'progress' && d.total ? el('div', { class: 'bz-bar2' }, el('i', { style: `width:${Math.min(100, Math.round((d.received / d.total) * 100))}%` })) : null),
          d.state === 'progress' ? btn('Cancel download', 'Cancel', () => host.download?.(d.id, 'cancel')) : d.state === 'done' ? [btn('Open', 'Open', () => host.download?.(d.id, 'open')), btn('Show in folder', 'Show', () => host.download?.(d.id, 'show'))] : null)) : [el('div', { class: 'bz-empty', text: has('downloads') ? 'Nothing downloaded yet.' : 'This surface hands downloads to the browser itself.' })])],
      send: () => [el('h2', { text: 'Send this page to another device' }), ...Object.entries(folded.devices).map(([id, d]) => row(d.name || id.slice(0, 8), id.slice(0, 8), () => { const t = tab(); if (t) save(C.write.send({ to: id, url: t.url, title: t.title })); panel = null; notice = { text: `Sent to ${d.name || 'the device'}.` }; sync(); paint(); }))],
      passwords: () => {
        const list = el('div'), say = el('div', { class: 'bz-mut' });
        let pending = null;
        const fill = async () => {
          if (!PW()) return;
          let items = [];
          try { items = await PW().list(); } catch { items = []; }
          list.replaceChildren(...(items.length ? items.map((m) => row(host_of(m.origin), m.username || '(no username)', () => {}, btn('Forget', 'Forget', async () => { try { await PW().remove(m.origin); } catch (e) { say.textContent = e.message; return; } fill(); paint(); }))) : [el('div', { class: 'bz-empty', text: 'No saved logins yet. Open a site, sign in, then save it here.' })]));
        };
        fill();
        const t = tab();
        const here = t && t.url && /^https?:\/\//.test(t.url) && !t.private ? host_of(t.url) : '';
        const ask = async () => {
          say.textContent = 'Reading the login form on this page…';
          let found = null;
          try { found = t && await PW().scrape(t.id); } catch (e) { say.textContent = e.message; return; }
          if (!found || !found.password) { say.textContent = 'No login form found on this page. Sign in first, then save.'; return; }
          pending = found;
          say.replaceChildren(el('span', { text: `Save the login for ${host_of(found.origin)} as ${found.username || '(no username)'}? ` }), btn('Save login', 'Save', keep), btn('Not now', 'Cancel', () => { pending = null; paint(); }));
        };
        const keep = async () => {
          if (!pending) return;
          try { await PW().save(pending.origin, pending.username, pending.password); } catch (e) { say.textContent = e.message; return; }
          pending = null; paint();
        };
        return [el('h2', { text: 'Logins & passwords' }),
          el('p', { class: 'bz-mut', text: 'Kept on this computer, sealed with its own key. Filled into the site they belong to, and nowhere else. Never written to your Foldbase, never synced.' }),
          here ? btn('Save login for this site', `Save the login for ${here}`, ask, { class: 'btn' }) : el('p', { class: 'bz-mut', text: 'Open a site in a normal (not private) tab, sign in, then come back here to save it.' }),
          say, list];
      },
      settings: () => [el('h2', { text: 'Settings' }),
        mode ? el('div', { class: 'bz-set' }, el('div', { class: 'main' }, el('div', { text: mode.label }), el('div', { class: 'bz-mut', text: mode.hint })), el('input', { type: 'checkbox', checked: mode.on, 'aria-label': mode.label, onchange: (e) => mode.set(e.target.checked) })) : [],
        choose('search', 'Search engine', Object.keys(C.SEARCH).map((k) => [k, k[0].toUpperCase() + k.slice(1)]), 'Used by the address bar and by the search box in the app.'),
        homeRow(),
        toggle('httpsFirst', 'Try https first', 'A plain http address is tried over https; you are asked before it falls back. This machine and your own network are left alone.'),
        has('cookies') ? choose('thirdPartyCookies', 'Third-party cookies', [['block', 'Blocked'], ['allow', 'Allowed']], 'Applied to every page this browser shows.') : [],
        toggle('keep', 'Keep history and sign-ins', 'Off: nothing is kept after the browser closes, as the first Foldbase browser behaved. Private tabs always keep nothing.'),
        has('tor') ? el('div', { class: 'bz-set' }, el('div', { class: 'main' }, el('div', { text: 'Browse through Tor' }), el('div', { class: 'bz-mut', text: 'Off unless you turn it on. Off, sites see this computer’s own address, as in any browser. On, new tabs show sites a Tor address instead. A site you have signed in to is the one exception — it already knows who you are, and Tor often just breaks signing in — so a tab that opens with a kept sign-in goes directly; a tab already on Tor says so before it leaves it. Tor has to be running on this computer (or Tor Browser open); if it is not, a tab says so and offers to go on without it. Sites can still recognise this browser by its fingerprint: for that, use Tor Browser.' })),
          el('input', { type: 'checkbox', checked: read('bz-tor', false) === true, 'aria-label': 'Browse through Tor', onchange: (e) => { mine.set('bz-tor', JSON.stringify(e.target.checked)); configure(); paint(); } })) : [],
        choose('startup', 'On start', [['newtab', 'Open a new tab'], ['home', 'Open my home page'], ['restore', 'Reopen the tabs from last time']]),
        has('send') ? toggle('sendTabs', 'Let my other devices list my open tabs', 'Off by default. Everyone in this Foldbase can see the list, and it cannot be un-written, only hidden. Private tabs are never listed.') : [],
        has('signins') ? [el('h3', { text: 'Kept sign-ins' }), signinBlock()] : [],
        el('h3', { text: 'What sites may do' }),
        ...(Object.keys(folded.sites).length ? Object.entries(folded.sites).flatMap(([o, perms]) => Object.entries(perms).map(([p, v]) => row(host_of(o), `${v === 'allow' ? 'Allowed' : 'Blocked'}: ${C.PERMISSION_WORDS[p] || p}`, () => {}, btn('Ask again', 'Ask again', () => save(C.write.site(o, p, null)))))) : [el('div', { class: 'bz-mut', text: 'Every site is asked before it uses your camera, microphone, location or notifications. Nothing is allowed ahead of time.' })]),
        has('clear') ? [el('h3', { text: 'Browsing data' }), el('p', {}, btn(clearWords, clearWords, async () => { await host.clear({ cookies: true, cache: true }); notice = { text: has('signins') ? 'Cookies, cache and kept sign-ins cleared.' : 'Cookies and cache cleared.' }; paint(); }, { class: 'btn' }))] : [],
        EX() ? [el('h3', { text: 'Extensions' }), extBlock()] : [],
        host.about ? [el('h3', { text: 'About this browser' }), ...[].concat(host.about).map((l) => el('div', { class: 'bz-mut', text: l }))] : []],
    };
    panelEl.replaceChildren(...(parts[which] || parts.newtab)().flat(Infinity).filter(Boolean));
  }

  // ---- what carries over a restart, and what the space is told ---------------------------------------------------------------------------------
  function saveSession() { if (settings().startup === 'restore' && settings().keep) mine.set('bz-session', JSON.stringify({ tabs: b.tabs.filter((t) => !t.private && t.url).map((t) => ({ url: t.url, pinned: t.pinned, ...(t.way && t.way !== 'direct' ? { sealed: true } : {}), ...(t.jar ? { jar: t.jar } : {}), ...(t.signin?.state === 'using' ? { using: true } : t.signin?.state === 'ask' || t.signin?.state === 'temp' ? { lost: t.signin.site } : {}) })), active: b.tabs.findIndex((t) => t.id === b.active) })); }
  let lastAnnounced = '';
  function announce() {
    if (!settings().sendTabs || !device || !space) return;
    const w = C.write.tabs(device, name, b.tabs.filter((t) => !t.private && t.url));
    const key = JSON.stringify(w.body.v.tabs);
    if (key === lastAnnounced) return;
    lastAnnounced = key; save(w);
  }

  // ---- start ------------------------------------------------------------------------------------------------------------------------------------
  if (host.surface) host.mount?.(hole);
  const session = settings().startup === 'restore' && settings().keep ? read('bz-session', null) : null;
  if (host.surface && has('tabs')) {
    if (session?.tabs?.length) { 
      const homes = new Map(), lost = [...new Set(session.tabs.map((t) => t.lost).filter((x) => typeof x === 'string' && x))];   // tabs that shared a jar share one again; a sign-in that was kept and in use is used again
      for (const t of session.tabs) { const id = `t${b.next}`; b = C.reduce(b, { t: 'open', url: t.url, pinned: t.pinned, background: true, at: b.tabs.length, from: homes.get(t.jar), using: t.using === true }); if (t.jar && !homes.has(t.jar)) homes.set(t.jar, id); }
      if (lost.length) notice = { text: `Not kept, so you are signed out: ${lost.map(siteName).join(', ')}.` };
      b = C.reduce(b, { t: 'select', id: b.tabs[Math.max(0, session.active)]?.id ?? b.tabs[0].id }); b.tabs.forEach((t, i) => host.open({ id: t.id, url: loadable(t.url).url, private: false, from: t.from, using: t.using, sealed: session.tabs[i]?.sealed === true })); }
    else apply({ t: 'open', url: settings().startup === 'home' ? settings().home : '' });
  }
  // the first time in a version where a tab has its own cookies: say so, to a person who had sign-ins, before they find themselves signed out
  if (has('signins') && !read('bz-jars-told', false)) host.signins().then((kept) => { mine.set('bz-jars-told', 'true'); if (kept.length && !notice) { notice = { text: 'New: each tab now keeps its cookies to itself. Your sign-ins are still here: a site you were signed in to offers to use yours. A few sites will ask you to sign in again.' }; paint(); } }).catch(() => {});
  host.list?.().then((r) => r && apply({ t: 'sync', tabs: r.tabs, active: r.active })).catch(() => {});
  paint(); sync();

  function openMenu(anchor, items, ev) {
    closeMenu();
    const list = items || [
      ['New tab', `${KEY()}T`, () => command('newtab')], has('private') ? ['New private tab', `${KEY()}⇧N`, () => command('newprivate')] : null, b.closed.length ? ['Reopen closed tab', `${KEY()}⇧T`, () => command('reopen')] : null, 'hr',
      has('find') ? ['Find in page', `${KEY()}F`, () => command('find')] : null, has('zoom') ? ['Zoom in', `${KEY()}+`, () => command('zoom-in')] : null, has('zoom') ? ['Zoom out', `${KEY()}−`, () => command('zoom-out')] : null, has('zoom') ? ['Actual size', `${KEY()}0`, () => command('zoom-reset')] : null, has('print') ? ['Print…', `${KEY()}P`, () => command('print')] : null,
      tab()?.url ? ['Save to reading list', '', () => command('later')] : null, tab()?.signin && !tab().signin.state ? ['Keep my sign-in for this site', '', () => signin('keep')] : null, canLive() && tab()?.url && !tab().private ? [live() ? 'Close the panel' : 'Make this page interactive', '', () => command('live')] : null, has('watch') && tab()?.url ? [doingOn.has(b.active) ? 'Close what this page is doing' : 'What this page is doing', '', () => command('doing')] : null, 'hr',
      has('bookmarks') ? ['Bookmarks', '', () => command('panel', 'bookmarks')] : null, ['History', `${KEY()}Y`, () => command('panel', 'history')], has('downloads') ? ['Downloads', `${KEY()}J`, () => command('panel', 'downloads')] : null, PW() ? ['Logins & passwords', '', () => command('panel', 'passwords')] : null, canLive() ? ['What Elinor goes by', '', () => command('panel', 'elinor')] : null, canSeeTraffic ? ['Data in and out', '', () => showTraffic(!trafOpen)] : null, ['Settings', '', () => command('panel', 'settings')],
    ];
    const m = el('div', { class: 'bz-menu', role: 'menu' }, ...list.filter(Boolean).map((i) => (i === 'hr' ? el('hr') : el('button', { type: 'button', role: 'menuitem', onclick: () => { closeMenu(); i[2](); } }, el('span', { text: i[0] }), el('span', { class: 'k', text: i[1] })))));
    const r = anchor.getBoundingClientRect(), hostRect = shell.getBoundingClientRect();
    m.style.top = `${(ev ? ev.clientY : r.bottom) - hostRect.top + 4}px`;
    m.style.left = `${Math.max(4, Math.min((ev ? ev.clientX : r.right - 230) - hostRect.left, hostRect.width - 240))}px`;
    shell.append(m); menu = m; sync();
    later('menuaway', 0, () => doc.addEventListener('mousedown', away, true));
  }
  function away(e) { if (menu && !menu.contains(e.target)) closeMenu(); }
  function closeMenu() { if (!menu) return; menu.remove(); menu = null; doc.removeEventListener('mousedown', away, true); sync(); if (host.surface) host.bounds?.({ ...rectOf(hole), visible: clear() }); }

  return {
    command, cover(on) { covered = !!on; sync(); if (host.surface) host.bounds?.({ ...rectOf(hole), visible: clear() }); }, state: () => ({ tabs: b.tabs, active: b.active, panel: shown(), settings: settings(), bookmarks: folded.bookmarks }),
    destroy() { for (const t of Object.values(timers)) clearTimeout(t); if (trafTimer) clearInterval(trafTimer); [...jobs.keys()].forEach(dropLive); doc.removeEventListener('keydown', onKey, true); globalThis.removeEventListener?.('resize', onScroll); ro?.disconnect(); off?.(); offData(); data.close(); closeMenu(); host.dispose?.(); root.replaceChildren(); },
  };
}
