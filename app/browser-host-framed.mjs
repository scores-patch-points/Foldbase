// browser-host-framed.mjs: the browser's host for a page that is itself only a web page (the PWA, or any browser tab with Foldbase open). A web page may show
// another site only in a frame, and many sites refuse. So, where this copy has a sealed line (sealed-net.mjs), every address is asked for over it, and nowhere else:
//   - it is shown as a READING page (sealed-page.mjs): its own words, styles and pictures, no scripts, everything over the sealed line.
//     The site never sees this person's address. No sign-ins, and nothing that needs a script: the tab says so and offers a tab of the browser around us (`external`).
//   - only when the person presses "Full page" (offered where the site allows a frame) is it shown whole in a sandboxed frame, and then the site does see this person's address. The tab says so.
//   - if the line fails, the tab says so. It never goes on without it unless asked.
// What a frame shows from another site cannot be asked its title or address after a link was followed, nor searched, zoomed or printed: back and forward there follow the
// addresses opened from here. In a reading page links are followed by us, so they are in the trail.
// Real tabs, find, downloads and sign-ins that stay need a host that owns a browser: the desktop app (Chromium) or the extension (the browser itself).
// With the extension installed, a Foldbase tab's frames are no longer refused (extension/frames.js) and say where they are; the sealed line is not used.
// This file never frames Foldbase itself: a page from this origin in a frame that allows scripts could reach the sealed store.
import { classify, httpsFirst, isLocalHost } from './browser-core.mjs';

const SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox'; // no top navigation, no downloads, no modals, no pointer lock

const OWN = 'This address is part of Foldbase itself, so it is not shown inside a frame.';

/** the sealed line, loaded when it is first wanted: { pipes(), ownPipe(), homeWay(), siteSession(), open(), show() }, or null where this copy has none */
const ownLine = async () => { const net = await import('./sealed-net.mjs'); return net.pipes() ? { ...net, ...await import('./sealed-page.mjs') } : null; };

export function framedHost({ line = ownLine, doc = globalThis.document, origin = globalThis.location?.origin, open: openWindow = (u) => globalThis.open?.(u, '_blank', 'noopener,noreferrer'), view = globalThis, extension = false, wide = globalThis.window?.EODB_PIPE_WIDE } = {}) {
  const tabs = new Map(); // id -> { frame, trail: [url], at }
  const listeners = new Set();
  let hole = null, visible = null;
  const emit = (ev) => listeners.forEach((f) => f(ev));
  const patch = (id, p) => emit({ t: 'tab', id, patch: p });
  const here = (t) => t.trail[t.at];
  const nav = (id) => { const t = tabs.get(id); return t && { canBack: t.at > 0, canForward: t.at < t.trail.length - 1 }; };

  const sealed = !extension && !!wide, over = new Set();   // over: addresses that are links of a reading page, for as long as this Browser is open and nowhere else
  /** a new empty frame in the old one's place: a sandbox is changed only between pages, so each page read over the line gets a frame of its own */
  function newFrame(id, rules = SANDBOX) {
    const frame = doc.createElement('iframe');
    Object.assign(frame, { referrerPolicy: 'no-referrer', allow: '', title: 'Page' });
    frame.setAttribute('sandbox', rules);
    frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;background:#fff;display:none';
    if (rules === SANDBOX) frame.addEventListener('load', () => { const t = tabs.get(id); if (t?.frame === frame && here(t) && !t.reading) patch(id, { loading: false }); });
    return frame;
  }
  const swap = (id, t, rules) => { const f = newFrame(id, rules); if (visible === id) f.style.display = ''; t.frame.remove(); t.frame = f; hole?.append(f); return f; };
  const leave = (t) => { t.stop?.abort(); t.stop = null; t.reading = false; };

  /** ask for it over the sealed line, and show it the way the site allows */
  async function read(id, t, url) {
    const stop = t.stop = new AbortController(), mine = () => tabs.get(id) === t && t.stop === stop && !stop.signal.aborted;
    t.reading = true; swap(id, t, '');
    patch(id, { url, title: new URL(url).host, loading: true, error: null, canHome: false, way: 'opening', say: null, framable: false, ...nav(id) });
    let L = null;
    try {
      L = await line(); if (!mine()) return; if (!L) throw new Error('The relay\u2019s address is not one.');
      const can = !!L.homeWay?.(undefined, true), home = !t.noHome && (t.byHome && can ? 'asked' : !!L.homeWay?.()); t.noHome = false; t.canHome = can && !home;   // "Use our relay" is for this page only
      const page = await L.open(url, { session: () => L.siteSession({ home }), signal: stop.signal }); if (!mine()) return;
      if (over.has(url)) over.add(page.url); t.trail[t.at] = page.url;
      if (new URL(page.url).origin === origin) { leave(t); return patch(id, { url: page.url, loading: false, way: null, error: OWN }); }   // a site that sends us here
      if (page.how === 'no') { leave(t); return patch(id, { url: page.url, loading: false, way: 'no', say: page.why, canHome: t.canHome }); }
      const way = home ? 'readinghome' : L.pipes() === 2 ? 'reading2' : L.ownPipe() ? 'readingown' : 'reading';
      patch(id, { url: page.url, title: new URL(page.url).host, way, say: null, framable: !!page.framable });
      await L.show(swap(id, t, ''), page, (m) => {
        if (!mine()) return;
        if ('title' in m) patch(id, { canHome: !!t.canHome && [401, 403, 429, 503].includes(page.status), title: m.title || new URL(page.url).host, say: page.status === 401 || page.status === 403 || page.status === 429 || page.status === 503 ? `The site turned this away (${page.status}).` : m.empty ? 'This page needs scripts.' : m.secret ? 'You cannot sign in here.' : page.cut ? 'Only the start: the page is too long.' : null });
        else if (m.drawn) patch(id, { loading: false });
        else if (m.post) patch(id, { say: 'This form does not work here.' });
        else if (m.go && classify(m.go).kind === 'web') {   // a link from a reading page stays on the line: it is never followed the other way unasked
          const to = httpsFirst(m.go).url; over.add(to); if (m.fresh) emit({ t: 'open', url: to, from: id, background: true }); else api.navigate(id, to); }
      }, view);
    } catch (e) { if (mine()) { leave(t); patch(id, { loading: false, error: e?.message || 'It could not be reached.', way: 'failed', canHome: !!t.canHome, homeOff: Object.values(L?.HOME_WORDS || {}).includes(e?.message) }); } }
  }
  function direct(id, t, url) {
    leave(t); if (sealed) swap(id, t); t.asked = true; t.whole = url; t.frame.src = url;
    patch(id, { url, title: new URL(url).host, loading: true, error: null, say: null, ...(sealed ? { way: 'direct' } : {}), ...nav(id) });
  }

  function load(id, url, { straight = false } = {}) {
    const t = tabs.get(id);
    if (!t) return;
    leave(t); t.whole = null;
    const c = classify(url);
    if (c.kind !== 'web') return patch(id, { loading: false, way: null, error: c.why || 'not a web address' });
    if (new URL(c.url).origin === origin) return patch(id, { url: c.url, loading: false, way: null, error: OWN });
    const u = new URL(c.url);
    if (sealed && u.protocol === 'https:' && !u.port && !isLocalHost(u.hostname) && !straight) return void read(id, t, c.url);
    if ((over.has(c.url) || (sealed && u.protocol === 'https:' && !isLocalHost(u.hostname))) && !straight) {   // a port the relay does not go to
      swap(id, t, ''); return patch(id, { url: c.url, title: u.host, loading: false, error: null, way: 'no', say: 'The sealed line does not go there.', ...nav(id) }); }
    if (sealed && u.protocol === 'http:' && !String(origin).startsWith('http:')) { swap(id, t, ''); return patch(id, { url: c.url, loading: false, way: 'no', say: 'This site has no secure connection.' }); }
    direct(id, t, c.url);
  }

  // with the extension (extension/frames.js) a frame says where it is, so the address and title follow links followed inside it. The browser names the
  // frame it came from and that frame's origin: a page may say where it is only within its own origin, so it cannot put another's in the address bar.
  view.addEventListener?.('message', (e) => {
    const d = e.data;
    if (!d || d.foldbase !== 'frame' || typeof d.url !== 'string') return;
    for (const [id, t] of tabs) {
      if (t.frame.contentWindow !== e.source) continue;
      let u; try { u = new URL(d.url); } catch { return; }
      if (u.origin !== e.origin || u.origin === origin || classify(u.href).kind !== 'web') return;
      if (t.asked) t.trail[t.at] = u.href;   // the first word after being sent somewhere: where that address led
      else if (here(t) !== u.href) { t.trail = [...t.trail.slice(0, t.at + 1), u.href]; t.at = t.trail.length - 1; }
      t.asked = false;
      patch(id, { url: u.href, title: String(d.title || u.host).slice(0, 300), loading: false, error: null, ...nav(id) });
    }
  });

  const api = {
    features: ['tabs', 'bookmarks', 'send'],
    surface: true,
    engineFor: (name) => (sealed && name === 'startpage' ? 'brave' : name),   // Startpage turns the relay away and Brave answers it (tried 25 Dec 2026)
    note: extension || sealed ? '' : 'A page shown here is inside a frame, so a site that refuses to be framed stays blank: open it in a browser tab from the menu. The desktop app shows every site.',
    about: extension ? ['Sites show here through the Foldbase extension.', 'Sites treat you as signed out here: open one in a browser tab to sign in.'] : sealed ? ['Sites open as reading pages: no scripts, no sign-in, no cookies kept. A site sees the relay\u2019s address, not yours.', 'Startpage turns the relay away, so searches here go to Brave.', 'The sealed line is libcurl.js by ading2210 (GNU LGPL v3).', 'The relay sees your address and the site\u2019s name, never the page. It keeps no log. With two relays, run by different people, neither is told both. Size and timing can still give hints.', 'A site also sees your language.', 'On a copy that runs on your own computer there is no relay between: every site sees your address.', 'Your own computer can be the way out for your other devices (My devices, as one). Our relay then sees no site; sites see that computer\u2019s address.', 'A full page comes straight from the site, which sees your address.'] : ['Pages are shown in sandboxed frames: no downloads, no camera, microphone or location, no top-level navigation.', 'Cookies and sign-ins are your browser\'s, not this app\'s. Find, zoom, printing and private tabs need the desktop app.'],
    mount(el) { hole = el; for (const t of tabs.values()) hole.append(t.frame); },
    open({ id, url, sealed: was }) {
      const frame = newFrame(id);
      tabs.set(id, { frame, trail: [], at: -1 });
      hole?.append(frame);
      if (visible === id) frame.style.display = '';
      if (url) { if (was) over.add(classify(url).url); const t = tabs.get(id); t.trail.push(url); t.at = 0; load(id, url); }
    },
    close(id) { const t = tabs.get(id); if (!t) return; leave(t); t.frame.remove(); tabs.delete(id); },
    show(id) { visible = id; for (const [k, t] of tabs) t.frame.style.display = k === id ? '' : 'none'; },
    navigate(id, url) { const t = tabs.get(id); if (!t) return; t.trail = [...t.trail.slice(0, t.at + 1), url]; t.at = t.trail.length - 1; load(id, url); },
    action(id, what) {
      const t = tabs.get(id);
      if (!t) return;
      if (what === 'back' && t.at > 0) { t.at--; load(id, here(t)); }
      else if (what === 'forward' && t.at < t.trail.length - 1) { t.at++; load(id, here(t)); }
      else if (what === 'reload' || what === 'hardReload') { if (here(t)) load(id, here(t), { straight: !!t.whole && t.whole === here(t) }); }   // a page shown whole is reloaded whole
      else if (what === 'relay') { if (here(t)) { t.noHome = true; load(id, here(t)); } }   // the person's computer did not answer: our relay, this once, because they asked
      else if (what === 'seal' || what === 'whole') { if (here(t)) load(id, here(t), { straight: what === 'whole' }); }   // this page only: the next address is asked for over the line again
      else if (what === 'stop') { leave(t); if (sealed) swap(id, t); t.frame.src = 'about:blank'; patch(id, { loading: false, ...(sealed ? { way: 'no', say: 'Stopped.' } : {}) }); }
    },
    /** this tab through the person's own computer, because they pressed for it; its links go on that way */
    throughHome(id, on) { const t = tabs.get(id); if (!t || !here(t)) return; t.byHome = !!on; load(id, here(t)); },
    external(id) { const t = tabs.get(id); if (t && here(t)) openWindow(here(t)); },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    dispose() { for (const t of tabs.values()) leave(t); },
  };
  return api;
}
