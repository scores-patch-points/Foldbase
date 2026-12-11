# Foldbase desktop

Foldbase in a window of its own, where **Browse is a real web browser**: Chromium, one native view per tab, with sign-ins that stay, downloads, find, zoom, private tabs and every site (not a frame, so no blank pages).

It is a small Electron project of its own, so Electron is installed here and nowhere else (the app's folder still has no dependencies).

```sh
cd desktop
npm install        # once: Electron, about 100 MB
npm start
```

What it does, and does not do:

- It runs Foldbase's own server inside the app (`app/serve.mjs`, this computer only, port 8893, or the next free one up to 8902) and shows the page in the window. The page's data is kept per address, so keep the port: `FOLDBASE_PORT=<n>` changes it.
- The window is given the server's key for the bridges (VLC, search, canon, Panini), so nothing has to be paired. The key is `EODB_BRIDGE_TOKEN`, else the one in `~/.foldbase/bridge-token`.
- The page finds the Browser's host as `window.foldbaseHost.browser` (preload.cjs), which is where Foldbase looks for it; anywhere else Browse is the framed browser.
- The window shows Foldbase and only Foldbase: a link meant for elsewhere opens in your own browser. Each tab is sandboxed; a page asks (through Foldbase's screen) before it may use the camera, microphone, location or notifications, and USB, serial and HID are never offered.
- Its data is its own: a profile in this app's folder, not Brave's or Chrome's. To bring a space over, link the devices or move it by file.
- Not done yet: an installer (`electron-builder`), blocking third-party cookies, the Mac launcher choosing this app over a browser window.

`FOLDBASE_DEBUG_PORT=<n>` opens Chromium's debugging port on this computer, for checking what a window shows. Leave it unset otherwise.

The host (`browser-host.cjs`, `browser-rules.cjs`) is a port of the one in the foldbase-app project, which is an OpenCode app that only embeds Foldbase.
