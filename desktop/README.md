# Foldbase desktop

Foldbase in a window of its own, where **Browse is a real web browser**: Chromium, one native view per tab, with sign-ins that stay, downloads, find, zoom, private tabs and every site (not a frame, so no blank pages).

It is a small Electron project of its own, so Electron is installed here and nowhere else (the app's folder still has no dependencies).

```sh
cd desktop
npm install        # once: Electron, about 100 MB
npm start
```

What it does, and does not do:

- It runs Foldbase's own server inside the app (`app/serve.mjs`, this computer only) and shows the page in the window. The page's data is kept per address, port included, so the first launch takes 8893 or the next free one up to 8902 and keeps it (`server-port.cjs`); later launches use only that port, and if another program holds it the app says so, with Try again and Quit. `FOLDBASE_PORT=<n>` uses another port once.
- The window is given the server's key for the bridges (VLC, search, canon, Panini), so nothing has to be paired. The key is `EODB_BRIDGE_TOKEN`, else the one in `~/.foldbase/bridge-token`.
- The page finds the Browser's host as `window.foldbaseHost.browser` (preload.cjs), which is where Foldbase looks for it; anywhere else Browse is the framed browser.
- The window shows Foldbase and only Foldbase: a link meant for elsewhere opens in your own browser. Each tab is sandboxed; a page asks (through Foldbase's screen) before it may use the camera, microphone, location or notifications, and USB, serial and HID are never offered.
- Its data is its own: a profile in this app's folder, not Brave's or Chrome's. To bring a space over, link the devices or move it by file.
- **Every tab keeps its cookies to itself** (a jar, in memory; `browser-host.cjs`). A page opened from a tab shares that tab's jar, and the jar is emptied when the last of them closes. Sign in to a site and you are asked once whether to keep the sign-in; a kept one is held apart (`signins.cjs`: one persistent partition for each site, `persist:foldbase-lane-<site>`), and is copied into a tab only when you press "Use my sign-in here", or always for a site you chose that for. "Sign out and forget" is in the Browser's Settings. What this costs: a site may sign you out if two tabs use one sign-in; only cookies are copied, so a sign-in kept in local storage has to be made again; the cache is not shared between tabs. What it does not do: hide that two tabs are one person, since both have this computer's address and this browser's look.
- A jar is on Tor or it is not, for its whole life. A tab that leaves Tor, to use a sign-in or because you said go on without it, starts a new, empty jar.
- **What this page is doing** (in the Browser's menu) opens a panel on one tab: who listens for what you type, session recorders, fingerprinting, who the page contacts, what is stored, what it asked for. `page-watch.cjs` attaches Chromium's debugger to that tab only while the panel is on the screen; `app/page-doing.mjs` puts what was seen into words and holds the short hand-made list of which address is whose. It takes names, addresses and counts, never values, text or keys, and keeps nothing. Fingerprinting is seen only on a page loaded with the panel open. Scripts a site serves from its own address count as the site's.
- Extensions load into Foldbase's own window, not into the pages in tabs.
- Not done yet: a signed and notarized installer, blocking third-party cookies.

## What is running

Devices, "What is running" lists the programs on this computer and on your other devices that run the desktop app or `app/headless.mjs --running`, and stops them there. Only your own devices are answered, and only while nobody else is in the Foldbase. What is normal is learned from a log each computer keeps of itself (`app/running.mjs`); more than a program ever used, a job that keeps failing, or a script left behind is set apart. While there is more work than processors, scripts that serve nobody go to the lowest priority, and ones left behind are paused, longer each time; they always go on again. "It's fine" ends that for one program. Nothing is ended unless you press Stop. Windows cannot be looked at yet.

## The vault

Data kept by a hidden login that your programs cannot read: `vault/README.md`. Off unless installed.

## One file to give someone

```sh
node desktop/pack-mac.mjs --out Foldbase-mac.zip
```

A Mac app with Electron and a copy of the committed code inside, for the chip of that Electron (Apple silicon or Intel). Whoever gets it needs nothing installed. Each time it opens it brings the code up to GitHub's `main` with the Mac launcher's updater (`app/local/update.mjs`), and goes back if the new copy does not start. While it is open it looks every ten minutes, and starts again on a new copy once nobody is at the window and nothing typed, in Foldbase or in a tab, would be lost. Electron and `packed-boot.cjs` change only with a new download: when Electron is a whole number behind `package.json`, the app says so.

It is signed only ad hoc, so macOS blocks it once: System Settings, Privacy & Security, Open Anyway. Nothing proves who wrote a commit, so whoever can push to `main` runs code on every computer with this app.

`FOLDBASE_DEBUG_PORT=<n>` opens Chromium's debugging port on this computer, for checking what a window shows. Leave it unset otherwise.

The host (`browser-host.cjs`, `browser-rules.cjs`) is a port of the one in the foldbase-app project, which is an OpenCode app that only embeds Foldbase.

## The icon beside the clock

The menu bar on a Mac, the tray on Windows and Linux (`tray.cjs`). It says whether this computer is connected, which places answer, which devices are yours, and who is controlling this computer now, with **End it now**. A faint icon is not connected; a dot (and on a Mac a number) is somebody in.

With it, closing the window hides Foldbase and it goes on working; Quit ends it. That can be unticked in its menu. On Linux closing still quits, because some desktops (GNOME without its AppIndicator extension) show no such icon and do not say so.

**Let my devices control this computer** is off until ticked there, at the computer. Then your own linked devices, and nobody else's, can reach its own login: by SSH (`node app/remote.mjs ssh DEVICE USER`), by a terminal in Foldbase (My devices, Control it), or by its own screen sharing. Its user name and password are still asked, by the computer itself. `app/remote-end.mjs` says exactly who can get in and what is written down.

Seen running on a Mac only. On Windows and Linux: not yet tried.

## This computer as a server

Once a space is shared, the app gives this computer a public address by itself, so the space's other devices can reach it with no server of ours. It is in Settings, Copies and files, with an off switch. macOS only for now.

A code shown to add a device names this address first and the relays after it, so either is enough. A slow address goes last. A link that lasts never names it, because the address is a new one each time.

What is public is a relay of its own (`app/reach-door.mjs`), run in a sandbox the system keeps (`app/reach-box.mjs`). It holds locked data in memory and has no key. It can open no file of yours, start no program and reach no network, and it shows that each time before any address is opened; if it cannot, no address is opened. The tunnel program is in a sandbox too: it can write only in its own folder and reach only the relay and, outside, the ports it needs. On those ports it could still reach other machines on your own network. Both end when the app does.

The tunnel is Cloudflare's (fetched once, exactly the version named in `app/reach.mjs`) or, when that does not answer, localhost.run over ssh, which is slow. Their operators see locked data, its size and times, and your network address.

## Project disk

A project opens as a disk after Touch ID, for a set time. While open, any program of this login can read it.
Everything is under `~/FoldbaseProjects` (sealed images in `.sealed/`, open disks in `open/`): a sandbox denies that one folder.
In Premiere, point cache and previews at `Scratch`.
