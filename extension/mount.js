// mount.js: puts the shared browser (app/browser-ui.mjs) on a page of the extension: the side panel, and the same page opened in a tab.
// The screen and the rules are the app's own files, the same ones the web app and the desktop app load; only the host here is the browser's own tabs.
import { mountBrowser } from './browser-ui.mjs';
import { chromeHost } from './browser-host-chrome.mjs';
import { openExtensionSpace, connect, joinedSpace, newerBuild } from './boot.js';

export async function start(root) {
  const joined = await joinedSpace();
  const space = await openExtensionSpace().catch(() => null);
  const ui = mountBrowser({ root, host: chromeHost(), space: space || undefined, device: space ? space.devicePub : '', name: space ? space.deviceName : 'This browser' });
  // one line above the browser while it is not connected to a space, or a newer build exists; each goes when it no longer applies
  const bar = document.createElement('div');
  bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:20;font:13px system-ui;background:#1c1c20;color:#f4f4f6;border-top:1px solid #2e2e33;padding:8px 12px;display:none';
  document.body.append(bar);
  const say = (...parts) => { bar.replaceChildren(...parts); bar.style.display = parts.length ? 'flex' : 'none'; bar.style.gap = '8px'; bar.style.alignItems = 'center'; };
  const text = (t) => Object.assign(document.createElement('span'), { textContent: t, style: 'flex:1' });
  const button = (t, f) => Object.assign(document.createElement('button'), { textContent: t, onclick: f, style: 'font:inherit;padding:4px 10px' });
  if (!joined) {
    const input = Object.assign(document.createElement('input'), { placeholder: 'Paste the link from Foldbase: Devices, add a device', style: 'flex:1;font:inherit;padding:4px 8px', ariaLabel: 'Link to your space' });
    say(text('Bookmarks and settings stay in this browser until it joins your space.'), input, button('Join', async () => {
      try { await connect(input.value.trim()); await chrome.runtime.sendMessage({ t: 'rejoin' }); location.reload(); } catch (e) { say(text(`Could not join: ${e.message || e}`), button('Try again', () => location.reload())); }
    }));
  }
  const newer = await newerBuild();
  if (newer) say(text('A newer version of this extension is available.'), button('Download', () => chrome.tabs.create({ url: newer.download })), button('Later', () => say()));
  return ui;
}
