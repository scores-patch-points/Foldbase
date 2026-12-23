// browser-host-chrome.mjs: the browser's host for the extension. Here the page-showing is done by the browser itself: the tabs are Chrome's, so this host has no
// surface (`surface: false`) and the shared UI becomes a panel that lists, opens, moves and navigates the real tabs, with the same bookmarks, settings and new-tab
// page as the desktop app and the web app (they come from the space, not from here).
//
// It reports what Chrome reports, as it happens: every tab event is turned into a fresh list for the UI (`{ t: 'tabs' }`), every download into a progress row.
// What the extension API does not offer is left out of `features` and the UI does not show it, rather than faked: there is no find in page, no private tab
// (an incognito window needs the person's own "allow in incognito"), and Chrome does not say whether a tab can go back, so Back and Forward stay available and
// do nothing when there is nowhere to go. Third-party cookies and permission prompts are Chrome's own settings, not this panel's.
import { zoomStep } from './browser-core.mjs';

const num = (id) => (id != null && id !== '' && Number.isInteger(Number(id)) ? Number(id) : null); // ids made up by the UI before Chrome answers ("t1") are not Chrome's
const base = (path, url) => String(path || url || '').split(/[\\/]/).pop() || 'download'; // regex-ok: a file path, not language

/** one of Chrome's tabs, as the UI keeps it */
export const tabOf = (t) => ({
  id: String(t.id), url: t.url || t.pendingUrl || '', title: t.title || '', loading: t.status === 'loading', canBack: true, canForward: true,
  pinned: !!t.pinned, private: !!t.incognito, audible: !!t.audible, muted: !!t.mutedInfo?.muted, icon: t.favIconUrl || null, zoom: 1, error: null,
});

/** one of Chrome's downloads, as the UI keeps it */
export const downloadOf = (d) => ({
  id: String(d.id), name: base(d.filename, d.url), url: d.finalUrl || d.url || '', received: d.bytesReceived || 0, total: d.totalBytes > 0 ? d.totalBytes : 0,
  state: d.state === 'complete' ? 'done' : d.state === 'in_progress' ? 'progress' : d.error === 'USER_CANCELED' ? 'cancelled' : 'failed',
});

export function chromeHost(api = globalThis.chrome, { settleMs = 30 } = {}) {
  const listeners = new Set();
  const emit = (ev) => listeners.forEach((f) => f(ev));
  const run = (promise) => Promise.resolve(promise).catch(() => {}); // a tab that closed under a call is not an error worth showing

  async function list() {
    const tabs = await api.tabs.query({ currentWindow: true });
    return { tabs: tabs.map(tabOf), active: String(tabs.find((t) => t.active)?.id ?? '') || null };
  }

  // Chrome sends several events for one change (created, updated twice, activated): one fresh list after they settle is what the UI needs.
  let pending = null;
  const refresh = () => { clearTimeout(pending); pending = setTimeout(async () => emit({ t: 'tabs', ...(await list().catch(() => ({ tabs: [], active: null }))) }), settleMs); };
  for (const name of ['onCreated', 'onRemoved', 'onMoved', 'onAttached', 'onDetached', 'onActivated', 'onUpdated', 'onReplaced']) api.tabs[name]?.addListener(refresh);
  api.windows?.onFocusChanged?.addListener(refresh);

  const features = ['tabs', 'bookmarks', 'send', ...(api.downloads ? ['downloads'] : []), ...(api.history ? ['history'] : []), ...(api.tabs.setZoom ? ['zoom'] : []), ...(api.scripting ? ['print'] : [])];

  if (api.downloads) {
    api.downloads.onCreated.addListener((d) => emit({ t: 'download', item: downloadOf(d) }));
    api.downloads.onChanged.addListener(async (delta) => { const [d] = await api.downloads.search({ id: delta.id }).catch(() => []); if (d) emit({ t: 'download', item: downloadOf(d) }); });
  }

  return {
    features,
    surface: false,
    note: 'These are this browser\'s own tabs. Your bookmarks and settings are the ones in your Foldbase, so they match the desktop app and the web app as they change.',
    about: ['This panel drives the browser\'s own tabs, history and downloads.', 'Find in page, private tabs, permission prompts and cookie settings belong to the browser: use its own menus for those.'],
    list,
    open({ url }) { return run(api.tabs.create(url ? { url } : {})); },
    close(id) { const n = num(id); return n === null ? undefined : run(api.tabs.remove(n)); },
    show() {},
    select(id) { const n = num(id); return n === null ? undefined : run(api.tabs.update(n, { active: true })); },
    move(id, to) { const n = num(id); return n === null ? undefined : run(api.tabs.move(n, { index: to })); },
    pin(id, on) { const n = num(id); return n === null ? undefined : run(api.tabs.update(n, { pinned: on })); },
    navigate(id, url) { const n = num(id); return n === null ? undefined : run(api.tabs.update(n, { url })); },
    action(id, what) {
      const n = num(id);
      if (n === null) return undefined;
      if (what === 'back') return run(api.tabs.goBack(n));
      if (what === 'forward') return run(api.tabs.goForward(n));
      if (what === 'reload') return run(api.tabs.reload(n));
      if (what === 'hardReload') return run(api.tabs.reload(n, { bypassCache: true }));
      if (what === 'stop' && api.scripting) return run(api.scripting.executeScript({ target: { tabId: n }, func: () => window.stop() }));
      if (what === 'mute' || what === 'unmute') return run(api.tabs.update(n, { muted: what === 'mute' }));
      return undefined;
    },
    async zoom(id, dir) { const n = num(id); if (n !== null) await run(api.tabs.setZoom(n, zoomStep(await api.tabs.getZoom(n), dir))); },
    print(id) { const n = num(id); return n === null || !api.scripting ? undefined : run(api.scripting.executeScript({ target: { tabId: n }, func: () => window.print() })); },
    async history(q, limit = 200) {
      if (!api.history) return [];
      const rows = await api.history.search({ text: q || '', maxResults: limit, startTime: 0 });
      return rows.filter((r) => /^https?:/.test(r.url)).map((r) => ({ url: r.url, title: r.title || '', last: r.lastVisitTime || 0, count: r.visitCount || 1 })); // regex-ok: scheme
    },
    clearHistory() { return api.history ? run(api.history.deleteAll()) : undefined; },
    download(id, what) {
      const n = num(id);
      if (n === null || !api.downloads) return undefined;
      return run(what === 'cancel' ? api.downloads.cancel(n) : what === 'open' ? api.downloads.open(n) : api.downloads.show(n));
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
