// browser-host-framed.mjs: the browser's host for a page that is itself only a web page (the PWA, or any browser tab with Foldbase open). It shows a web
// page in a sandboxed frame, and a frame is all a web page may use, so this host is plain about what a frame cannot do:
//   - a site that sends X-Frame-Options or a frame-ancestors policy (most large sites do) refuses to be shown, and a page cannot see that it was refused.
//     The browser says so beside the page and offers the address in a browser tab of its own (`external`).
//   - what a frame shows from another site cannot be asked its title, its address after a link was followed, or its history, nor searched, zoomed or printed.
//     So back and forward here follow the addresses typed in this browser; a link followed inside a page is not in that trail.
// Real tabs, find, downloads and sign-ins that stay need a host that owns a browser: the desktop app (Chromium) or the extension (the browser itself).
// This file never frames Foldbase itself: a page from this origin in a frame that allows scripts could reach the sealed store.
import { classify } from './browser-core.mjs';

const SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox'; // no top navigation, no downloads, no modals, no pointer lock

export function framedHost({ doc = globalThis.document, origin = globalThis.location?.origin, open: openWindow = (u) => globalThis.open?.(u, '_blank', 'noopener,noreferrer') } = {}) {
  const tabs = new Map(); // id -> { frame, trail: [url], at }
  const listeners = new Set();
  let hole = null, visible = null;
  const emit = (ev) => listeners.forEach((f) => f(ev));
  const patch = (id, p) => emit({ t: 'tab', id, patch: p });
  const here = (t) => t.trail[t.at];
  const nav = (id) => { const t = tabs.get(id); return t && { canBack: t.at > 0, canForward: t.at < t.trail.length - 1 }; };

  function load(id, url) {
    const t = tabs.get(id);
    if (!t) return;
    const c = classify(url);
    if (c.kind !== 'web') return patch(id, { loading: false, error: c.why || 'not a web address' });
    if (new URL(c.url).origin === origin) return patch(id, { url: c.url, loading: false, error: 'This address is part of Foldbase itself, so it is not shown inside a frame.' });
    t.frame.src = c.url;
    patch(id, { url: c.url, title: new URL(c.url).host, loading: true, error: null, ...nav(id) });
  }

  return {
    features: ['tabs', 'bookmarks', 'send'],
    surface: true,
    note: 'A page shown here is inside a frame, so a site that refuses to be framed stays blank: open it in a browser tab from the menu. The desktop app shows every site.',
    about: ['Pages are shown in sandboxed frames: no downloads, no camera, microphone or location, no top-level navigation.', 'Cookies and sign-ins are your browser\'s, not this app\'s. Find, zoom, printing and private tabs need the desktop app.'],
    mount(el) { hole = el; for (const t of tabs.values()) hole.append(t.frame); },
    open({ id, url }) {
      const frame = doc.createElement('iframe');
      Object.assign(frame, { referrerPolicy: 'no-referrer', allow: '', title: 'Page' });
      frame.setAttribute('sandbox', SANDBOX);
      frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;background:#fff;display:none';
      frame.addEventListener('load', () => { const t = tabs.get(id); if (t && here(t)) patch(id, { loading: false }); });
      tabs.set(id, { frame, trail: [], at: -1 });
      hole?.append(frame);
      if (visible === id) frame.style.display = '';
      if (url) { const t = tabs.get(id); t.trail.push(url); t.at = 0; load(id, url); }
    },
    close(id) { const t = tabs.get(id); if (!t) return; t.frame.remove(); tabs.delete(id); },
    show(id) { visible = id; for (const [k, t] of tabs) t.frame.style.display = k === id ? '' : 'none'; },
    navigate(id, url) { const t = tabs.get(id); if (!t) return; t.trail = [...t.trail.slice(0, t.at + 1), url]; t.at = t.trail.length - 1; load(id, url); },
    action(id, what) {
      const t = tabs.get(id);
      if (!t) return;
      if (what === 'back' && t.at > 0) { t.at--; load(id, here(t)); }
      else if (what === 'forward' && t.at < t.trail.length - 1) { t.at++; load(id, here(t)); }
      else if (what === 'reload' || what === 'hardReload') { if (here(t)) load(id, here(t)); }
      else if (what === 'stop') { t.frame.src = 'about:blank'; patch(id, { loading: false }); }
    },
    external(id) { const t = tabs.get(id); if (t && here(t)) openWindow(here(t)); },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
