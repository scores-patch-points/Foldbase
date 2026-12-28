// frames.js: sites shown INSIDE Foldbase. A web page can only show another site in a frame, and most sites refuse to be framed. In a tab that is
// showing Foldbase, and in no other, this takes that refusal off what loads into its frames. Nothing is added to any site and nothing on screen is
// drawn over one: the person sees Foldbase's own Browser. A page on any other address is left exactly as it was, frames and all.
//
// What this costs, said plainly: the refusal it removes is a site's protection against being framed. Inside a Foldbase tab, a page browsed there
// could frame another site and try to draw clicks from the person. Browsers keep most sign-in cookies out of frames, which limits what that reaches.

/** where Foldbase is published. A copy served from somewhere else is trusted only by the extension downloaded from it (build.json). */
export const HOSTED = ['https://foldbase.org', 'https://www.foldbase.org', 'https://foldbase.prometheoid.workers.dev', 'https://eodb.prometheoid.workers.dev'];
export const HEADERS = ['x-frame-options', 'content-security-policy', 'content-security-policy-report-only'];
const KEPT = 'foldbaseTabs', OWN = 'foldbase-own';

const originOf = (url) => { try { return new URL(url).origin; } catch { return ''; } };
/** an address that may be trusted as Foldbase: https, or a server on this computer (plain http off it could be rewritten on the way) */
const safe = (origin) => { let u; try { u = new URL(origin); } catch { return false; } return u.origin === origin && (u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))); };
export const originsOf = (built) => [...new Set([...HOSTED, ...(built && safe(built) ? [built] : [])])];

const hostOf = (url) => { let u; try { u = new URL(url); } catch { return ''; } return (u.protocol === 'https:' || u.protocol === 'http:') && !u.hostname.startsWith('[') ? u.hostname : ''; };

/**
 * The one rule for one tab. It matches frames in this tab only, and only those STARTED by Foldbase or by a site already shown in one of its frames
 * (so links followed inside a site work). The second part is what makes leaving safe: the rule is removed when the tab goes elsewhere, but removing
 * takes a moment, and in that moment the next page's frames are started by an address this rule does not name.
 */
export const rule = (tabId, hosts) => ({
  id: tabId, priority: 1,
  condition: { tabIds: [tabId], resourceTypes: ['sub_frame'], initiatorDomains: hosts },
  action: { type: 'modifyHeaders', responseHeaders: HEADERS.map((header) => ({ header, operation: 'remove' })) },
});

/** run inside a frame of a Foldbase tab, and nowhere else: tells the Browser around it where the frame now is, so its address and title are right */
export function sayWhere(app) {
  const say = () => window.parent.postMessage({ foldbase: 'frame', url: location.href, title: document.title }, app);
  say();
  const title = document.querySelector('title');
  if (title && !window.foldbaseSaying) { window.foldbaseSaying = true; new MutationObserver(say).observe(title, { childList: true, characterData: true, subtree: true }); }
}

export function watchFrames(api = globalThis.chrome, { built = async () => (await (await fetch(api.runtime.getURL('build.json'))).json()).origin } = {}) {
  if (!api.declarativeNetRequest?.updateSessionRules || !api.webNavigation) return null;   // a browser that cannot do this: the page is told nothing, so it offers nothing
  const origins = async () => originsOf(await built().catch(() => undefined));
  const trusted = async (url) => (await origins()).includes(originOf(url));
  const kept = async () => (await api.storage.session.get(KEPT))[KEPT] || {};
  // one change at a time, in the order asked: a tab leaving and arriving must not cross
  let queue = Promise.resolve();
  const inOrder = (f) => (queue = queue.then(f, f).catch(() => {}));

  const put = async (tabId, tab) => {
    await api.declarativeNetRequest.updateSessionRules({ removeRuleIds: [tabId], addRules: [rule(tabId, [...new Set([hostOf(tab.origin), ...tab.hosts])])] }).catch(() => {});   // no host permission yet: still a Foldbase tab, headers just stay on
    await api.storage.session.set({ [KEPT]: { ...(await kept()), [tabId]: tab } });
  };
  const add = (tabId, origin) => inOrder(() => put(tabId, { origin, hosts: [] }));
  /** a site now shows in one of the tab's own frames: what it starts may be shown there too */
  const shows = (tabId, url) => inOrder(async () => {
    const tab = (await kept())[tabId], host = hostOf(url);
    if (tab && host && !tab.hosts.includes(host)) await put(tabId, { ...tab, hosts: [...tab.hosts, host] });
  });
  const forget = (tabId) => inOrder(async () => {
    const tabs = await kept();
    if (!(tabId in tabs)) return;
    await api.declarativeNetRequest.updateSessionRules({ removeRuleIds: [tabId] }).catch(() => {});
    delete tabs[tabId];
    await api.storage.session.set({ [KEPT]: tabs });
  });

  api.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg?.t !== 'foldbase:hello') return false;
    (async () => {
      const tabId = sender.tab?.id;
      // the browser's word for who is asking, never the page's (Safari gives the address and not the origin)
      const who = sender.origin || originOf(sender.url);
      if (tabId == null || sender.frameId !== 0 || !(await origins()).includes(who)) return reply({ ok: false });
      await add(tabId, who);
      reply({ ok: true, version: api.runtime.getManifest().version });
    })().catch(() => reply({ ok: false }));
    return true;
  });

  // the moment the tab sets off for anywhere else, its rule goes
  const left = async (d) => { if (d.frameId === 0 && !(await trusted(d.url))) await forget(d.tabId); };
  api.webNavigation.onBeforeNavigate.addListener(left);
  api.webNavigation.onCommitted.addListener(left);
  api.webNavigation.onCommitted.addListener((d) => (d.parentFrameId === 0 && d.frameId !== 0 ? shows(d.tabId, d.url) : undefined));
  // it set off and did not go (a download, a stopped load): the tab still shows Foldbase
  api.webNavigation.onErrorOccurred.addListener(async (d) => {
    if (d.frameId !== 0) return;
    const url = (await api.tabs.get(d.tabId).catch(() => null))?.url;
    if (url && await trusted(url)) await add(d.tabId, originOf(url));
  });
  api.tabs.onRemoved.addListener((tabId) => forget(tabId));

  const report = async (d) => {
    if (d.parentFrameId !== 0 || d.frameId === 0) return;
    const app = (await kept())[d.tabId]?.origin;
    if (app) await api.scripting.executeScript({ target: { tabId: d.tabId, frameIds: [d.frameId] }, func: sayWhere, args: [app] }).catch(() => {});
  };
  api.webNavigation.onCompleted.addListener(report);
  api.webNavigation.onHistoryStateUpdated?.addListener(report);   // not every browser has these two
  api.webNavigation.onReferenceFragmentUpdated?.addListener(report);

  // a Foldbase served from the person's own address gets the bridge too, and tabs already open need no reload after installing
  const install = async () => {
    const all = await origins(), own = all.filter((o) => !HOSTED.includes(o));
    const pattern = (o) => `${new URL(o).protocol}//${new URL(o).hostname}/*`;
    await api.scripting.unregisterContentScripts({ ids: [OWN] }).catch(() => {});
    if (own.length) await api.scripting.registerContentScripts([{ id: OWN, matches: own.map(pattern), js: ['app-bridge.js'], runAt: 'document_start' }]);
    for (const tab of await api.tabs.query({ url: all.map(pattern) })) await api.scripting.executeScript({ target: { tabId: tab.id }, files: ['app-bridge.js'] }).catch(() => {});
  };
  api.runtime.onInstalled.addListener(() => install().catch((e) => console.error('foldbase frames', e)));

  return { origins, settled: () => queue };
}
