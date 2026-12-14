# EODB browser extension

The app as a browser extension: a sealed, signed, local database that runs in a background service worker, with content scripts that can read any page you're on.

## Install (load unpacked)

1. Build the package: `node extension/package.mjs` — this writes `extension/dist/eodb-extension.zip` containing the extension plus the engine it runs on.
2. Unzip it.
3. Chrome/Edge: `chrome://extensions` → enable **Developer mode** → **Load unpacked** → pick the unzipped folder.
4. Firefox: `about:debugging` → **This Firefox** → **Load Temporary Add-on** → pick `manifest.json` from the unzipped folder.

## What's inside

- `background.js` — the service worker that boots `engine.mjs` (the same engine the web app and headless node run), backed by IndexedDB, always syncing. Which space it holds is `boot.js`'s to say.
- `boot.js` — what every page of the extension shares: opening the space (its own, or the one you joined), joining one from a link, and asking the app whether a newer build exists.
- `mount.js`, `sidepanel.html` — the **browser panel**: the app's own `browser-ui.mjs` and `browser-core.mjs` (the same files the web app and the desktop app load; the package copies them in by following the imports, so there is one source) over `browser-host-chrome.mjs`, a host that drives this browser's real tabs, history and downloads. Open it with `Alt+Shift+B`, the toolbar popup, or as a tab.
- `content.js` — injected into every page; reads the page *only when asked* and hands its text/title/url back (the popup's "Read this page").
- `popup.html` — status, open the panel, read this page.
- The engine and everything it imports are copied in at package time (found by following the imports), so the extension is self-contained.
- Licences: the package includes the Filen client (`filen.mjs`), which is AGPL-3.0, with its licence and notice in `vendor/filen/`. Whoever hands the
  package to someone else has to offer the matching source under that licence.

## Sharing your space

On its own the extension keeps a space of its own in this browser. To have its bookmarks, settings and decisions about sites match the web app and the desktop app, paste a link from the app (Devices, add a device) into the line at the foot of the panel. The extension then holds that space instead; from then on a bookmark made in any of the three shows in the other two as it syncs.

History is never in the space: a visit written to an append-only log could be hidden but not un-written. The panel shows the browser's own history.

## Permissions, and why

`storage`, `unlimitedStorage` (the sealed store and what the extension remembers), `activeTab`, `scripting` (read the page when asked, print, stop a load), `sidePanel`, `clipboardWrite`, **`downloads`** (the panel's downloads list: progress, cancel, show), **`history`** (the panel's history list and its clear button), **`declarativeNetRequestWithHostAccess`** and **`webNavigation`** (sites inside the web app, below), and the host permission for every site (so the panel can read tab titles and addresses, and the page reader can run where you ask it to).

## Sites inside the web app

In a browser tab, Foldbase can only show another site in a frame, and most sites refuse to be framed. In a tab that is showing Foldbase, and in no other, the extension takes that refusal off what loads into Foldbase's frames, so its Browser shows them (`frames.js`). Nothing is added to any site or drawn over one. Foldbase is the published addresses listed in `frames.js`, and the address this package was downloaded from.

The cost: that refusal is a site's protection against being framed, so inside a Foldbase tab a page you browse could frame another site and try to draw clicks from you. Browsers keep most sign-in cookies out of frames, which limits what that reaches, and also means sites there treat you as signed out.

## Updates

Chrome does not let an extension replace its own code, so there is no hot reload. What can follow the rest of the app live is the data (through the space) and the knowledge that a newer build exists: each package carries a stamp of its files (`build.json`) and the address it was downloaded from, and the panel compares it with `/extension.json` on that app. If they differ it offers the download; unzip over the old folder and reload it on `chrome://extensions`.

## Notes

- The extension stores everything locally and sealed, exactly like the web app. Nothing is sent anywhere automatically.
- Chrome does not say whether a tab can go back, so Back and Forward are always available and do nothing when there is nowhere to go.
- Find in page, private tabs, permission prompts and cookie settings are the browser's own and the panel does not offer them.
- Mounting the full app UI (files, tables, chat) in the side panel is not done: the browser is.

## Browsers

| Browser | Package | State |
|---|---|---|
| Chrome, Edge, Brave, Opera, Vivaldi, Arc and other Chromium browsers on a computer | `/extension.zip` (the manifest as it is here) | Sites inside the web app: seen working in Brave and Chrome 158. The others have not been tried. |
| Firefox 140 or later on a computer | `/extension-firefox.zip` (`manifestFor('firefox')` in `package.mjs`) | Seen working in Firefox 162 (headless, loaded as a temporary add-on): sites inside the web app, the popup, the sidebar page and the background store. Not tried: 140 itself, or opening the sidebar from its button. Release Firefox keeps an unsigned add-on only until it closes: to keep it, sign it at addons.mozilla.org (self-distribution is allowed). Check the data declaration before submitting. |
| Safari on a Mac | `node extension/package.mjs --safari <dir>`, then `xcrun safari-web-extension-converter <dir> --macos-only` | Only the part that shows sites inside Foldbase. The project compiles; **whether Safari lets it remove the framing refusal is not yet tried**. Handing it to others needs an Apple Developer account. The web app does not ask Safari users to install it. |

The frames rule names the tab and who may start a frame in it: Foldbase, and sites already shown in its frames. So a page the tab moves on to gets nothing, even in the moment before the rule is removed.

