// background.js — the EODB service worker: the sealed store + sync engine, always on, in the browser.
// This is the same engine the web app and the headless node run (engine.mjs), backed by IndexedDB in the worker. Which space it holds (its own, or the one
// the person joined from the side panel) is boot.js's to say, the same for every page of the extension.
import { openExtensionSpace, newerBuild } from './boot.js';
import { watchFrames } from './frames.js';

// sites shown inside Foldbase's own Browser, in Foldbase tabs only. Listened for from the start: a worker woken by a tab must already be listening.
watchFrames(chrome);

// Nothing here may `await` at the top level: Chrome refuses to start a service worker that does.
let space = null;
const boot = async () => { space = await openExtensionSpace(); return space; };
// an extension loaded by hand cannot replace itself: a newer one is a mark on the button, and the popup says where it is
const newer = newerBuild().then((n) => { chrome.action?.setBadgeText({ text: n ? '!' : '' }); return n; }).catch(() => null);
let ready = boot().catch((e) => { console.error('eodb background boot failed', e); return null; });

// the keyboard shortcut for the browser panel (a side panel opens only from a person's own action, and this is one)
chrome.commands?.onCommand?.addListener((command, tab) => { if (command !== 'open-browser' || !tab) return; if (chrome.sidePanel) chrome.sidePanel.open({ windowId: tab.windowId }); else chrome.sidebarAction?.toggle(); });   // Firefox has a sidebar, not a side panel

// Only this extension's own pages (popup, side panel) may drive the store: not a content script running in a tab, not another extension.
const fromOwnPage = (sender) => !sender || (sender.tab === undefined && (!sender.id || sender.id === chrome.runtime?.id) && (!sender.url || /^(?:chrome|moz)-extension:\/\//.test(sender.url)));   // regex-ok: an extension page's scheme, not language

// The store is the one place that survives page loads; the popup / side panel / content scripts talk to it here.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (String(msg?.t).startsWith('foldbase:')) return false;   // frames.js answers these
  if (!fromOwnPage(sender)) { sendResponse({ ok: false, error: 'not from this extension page' }); return false; }
  if (msg?.t === 'newer') { newer.then((n) => sendResponse(n)); return true; }
  (async () => {
    const s = await ready; if (!s) return sendResponse({ ok: false, error: 'not booted' });
    if (msg && msg.t === 'status') return sendResponse({ ok: true, role: s.role, device: s.deviceName, peers: s.peers(), entries: s.report().entries, routesUp: s.report().share ? s.report().share.routesUp : null });
    if (msg && msg.t === 'page') return sendResponse({ ok: true, page: msg.page });   // the popup hands us page context; we hold it for the chat
    if (msg && msg.t === 'rejoin') { s.close(); ready = boot().catch(() => null); return sendResponse({ ok: !!(await ready) }); }   // the person joined their space from the side panel: hold that one now
    sendResponse({ ok: false, error: 'unknown message' });
  })();
  return true;   // async sendResponse
});
