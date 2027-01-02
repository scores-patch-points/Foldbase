// installs.mjs: every kind of app you can install or run around one eodb space, as DATA, and what makes them commensurable.
//
// Each kind is a different body (a browser tab, an extension, a headless node, a server, a carrier, a bridge), but they all hold the
// same thing: one pharos log, verified the same way, sealed the same way, reached through the same three-call carrier, folded the
// same way. So a row written in a phone's browser, a webhook landed by a server and a feed pulled by a headless worker are the same
// kind of entry, in the same order, answerable by the same SQL. This file names each kind, how to install and run it, which routes it
// can dial, and what it writes; `app/INSTALL.md` is generated from it (`node app/installs.mjs --write`) and `test/installs.test.mjs`
// holds both to the code (every file exists, every route scheme the engine builds in is named, the contract below is read from code).
//
// Status words: `tested` (a test in this repo exercises it), `kit` (written, not run where it is meant to run), `gap` (named, not built).
import { OPS } from './engine.mjs';
import { PROJECTORS } from './project.mjs';
import { CONNECTORS, NODE_TYPES } from './automation.mjs';

/** Routes: how two apps reach each other. A route is `<scheme>:<address>`; every route carries the same list/get/putNew calls on sealed bytes. */
export const ROUTES = [
  { scheme: 'relay', carrier: 'HTTP blind relay (list, get, create-only put)', runtimes: ['browser', 'node'], file: 'app/net.mjs', test: 'app/test/share.test.mjs', status: 'tested',
    address: 'relay:https://host  (app/relay.mjs, or app/serve.mjs which serves the page and the relay on one origin)' },
  { scheme: 'http', carrier: 'the same HTTP relay calls, named by plain scheme', runtimes: ['browser', 'node'], file: 'app/net.mjs', test: null, status: 'kit',
    address: 'http:https://host  (the relay URL after the scheme name; no test yet)' },
  { scheme: 'mailbox', carrier: 'mailbox server: token in a header, encrypted again at rest', runtimes: ['browser', 'node'], file: 'app/net.mjs', test: 'app/test/mailbox.test.mjs', status: 'tested',
    address: 'mailbox:https://host#<token>' },
  { scheme: 'lora', carrier: 'an HTTP relay behind a LoRa-class gateway: small frames, paced to a duty cycle', runtimes: ['browser', 'node'], file: 'app/net.mjs', test: 'app/test/lora.test.mjs', status: 'tested',
    address: 'lora:https://gateway?mtu=200&duty=0.01' },
  { scheme: 'outlook', carrier: 'your own Microsoft 365 or Outlook.com mailbox, as sealed messages in a folder that never reaches the inbox, through Microsoft Graph (needs your Microsoft application id and sign-in)', runtimes: ['browser', 'node'], file: 'app/outlook.mjs', test: 'app/test/mailstore.test.mjs', status: 'kit',
    address: 'outlook:<tenant>/<application id>  (tested against a stand-in only, not yet against Microsoft itself)' },
  { scheme: 'jmap', carrier: 'your own Fastmail mailbox (or another listed JMAP host), as sealed messages in a folder that never reaches the inbox (needs an API token)', runtimes: ['browser', 'node'], file: 'app/jmap.mjs', test: 'app/test/mailstore.test.mjs', status: 'kit',
    address: 'jmap:api.fastmail.com  (tested against a stand-in only, not yet against Fastmail itself)' },
  { scheme: 'gmail', carrier: 'your own Gmail, as sealed messages in a folder that never reaches the inbox (needs your address and a Google app password)', runtimes: ['browser', 'node'], file: 'app/gmail-store.mjs', test: 'app/test/mailstore.test.mjs', status: 'kit',
    address: 'gmail:<16 random hex>  (this device\'s own: never in the log or a link. Tested against a stand-in, and against Google itself only as far as being refused)' },
  { scheme: 'gdrive', carrier: 'your own Google Drive, as sealed files in the hidden folder Google keeps for the app (only that folder, never the rest of the Drive), through your own Google app (needs its client id and a Google sign-in)', runtimes: ['browser'], file: 'app/gdrive.mjs', test: 'app/test/gdrive.test.mjs', status: 'kit',
    address: 'gdrive:<client id>.apps.googleusercontent.com  (tested against a stand-in only, not yet against Google itself; signs in from a browser tab or the desktop app)' },
  { scheme: 'matrix', carrier: 'your own Matrix server, as sealed bytes in one private room shared by every device signed into the same account (needs your Matrix id and sign-in on each device; the password is never kept)', runtimes: ['browser', 'node'], file: 'app/matrix-shelf.mjs', test: 'app/test/matrix-shelf.test.mjs', status: 'kit',
    address: 'matrix:<host>  (tested against a stand-in only, not yet against a live homeserver)' },
  { scheme: 'direct', carrier: 'peer to peer over TCP, no relay', runtimes: ['node'], file: 'app/tcp.mjs', test: 'app/test/tcp.test.mjs', status: 'tested',
    address: 'direct:tcp://host:port' },
  { scheme: 'reticulum', carrier: 'Reticulum (LoRa, Wi-Fi, TCP, I2P mesh) through a local Python bridge', runtimes: ['node+python'], file: 'app/tcp.mjs', test: 'app/test/reticulum.test.mjs', status: 'tested',
    address: 'reticulum:<32-hex destination hash>' },
  { scheme: 'lxmf', carrier: 'LXMF store-and-forward over Reticulum (members need not be online together) through a local Python daemon', runtimes: ['node+python'], file: 'app/tcp.mjs', test: 'app/test/lxmf.test.mjs', status: 'tested',
    address: 'lxmf:<32-hex LXMF address of a member>?tag=<32 hex>  (share link only, never announced in the log)' },
  { scheme: 'nearby', carrier: 'phone to phone over Bluetooth, no internet and no server (the Android app)', runtimes: ['android'], file: 'app/nearby.mjs', test: 'app/test/nearby.test.mjs', status: 'kit',
    address: 'nearby:  (nothing to type: a shared space in the Android app syncs with any phone beside it that holds the space key; not yet run on two phones)' },
  { scheme: 'webrtc', carrier: 'browser to browser over a data channel: devices of a space meet through its relay (sealed and signed), then send straight to each other', runtimes: ['browser'], file: 'app/peers.mjs', test: 'app/test/webrtc.test.mjs', status: 'tested',
    address: 'webrtc:peers  (OFF until turned on, on each device, under Settings > Straight between devices: connected devices see each other\'s network address; the same network only, unless the space has a video relay; the test uses a stand-in, and it has run between two browser origins on one computer, never between two devices)' },
  { scheme: 'webdav', carrier: 'a folder on any WebDAV server: Nextcloud, ownCloud, a NAS', runtimes: ['browser', 'node'], file: 'app/webdav-carrier.mjs', test: 'app/test/webdav-carrier.test.mjs', status: 'tested',
    address: 'webdav:https://<host>/<folder>  (each device gives its own sign-in with setDavSignIn; no screen adds one yet, and a page can use it only where the server allows other sites to ask)' },
  { scheme: 'nostrbox', carrier: 'a public Nostr relay that keeps events, as a place for sealed pieces of up to 128 KB: no account, run by somebody else', runtimes: ['browser', 'node'], file: 'app/nostr-shelf.mjs', test: 'app/test/nostr-shelf.test.mjs', status: 'tested',
    address: 'nostrbox:wss://<relay>  (Settings > Copies and files > Public relays; on by itself for a space that already goes over the internet; its secret is in the log and never in a link; tried once against four public relays on 2026-12-24, with invented data: one refused for sending too fast; what a relay was given it cannot be made to delete)' },
  { scheme: 'others', carrier: 'other people\'s devices: sealed pieces, each with three strangers who are found through public Nostr relays and spoken to straight', runtimes: ['browser'], file: 'app/others-place.mjs', test: 'app/test/others.test.mjs', status: 'tested',
    address: 'others:devices  (Settings > Copies and files > Other people\'s devices; never tried between networks, only on one computer; strangers come and go, so it is never counted as a copy); others:people  (the same, only with devices of people in a space shared with them)' },
  { scheme: 'file', carrier: 'the whole space sealed into one file you move yourself: USB stick, AirDrop, email', runtimes: ['browser'], file: 'app/space-file.mjs', test: 'app/test/space-file.test.mjs', status: 'tested',
    address: 'file:by-hand  (Settings > Move by file; a password lets a device not yet linked open it; run between two browser origins on one computer, never between two devices or through a real share sheet)' },
];

/** The kinds of app. `speaks`: route schemes it can dial. `serves`: route schemes it hosts for others. `files`/`tests`: repo paths, checked to exist. */
/** the routes a page dials (the web app's, which is also the Mac app window's and the desktop app's: the same page) */
const PAGE_ROUTES = ['relay', 'http', 'mailbox', 'lora', 'outlook', 'jmap', 'gmail', 'gdrive', 'matrix', 'webrtc', 'nostrbox', 'webdav', 'file'];

export const APPS = [
  {
    id: 'web-app', label: 'Web app (any browser)', role: 'surface', runtime: 'browser', status: 'tested',
    what: 'The full app: tables, files, documents, automations, chat, the log. Data is sealed in the browser (OPFS or IndexedDB) and synced over routes.',
    needs: ['a browser with WebCrypto (Chromium verified; Firefox and Safari not run)', 'one URL that serves the page, and one route both devices can reach (a file carried between them counts)'],
    install: ['nothing to install: open the page (add it to the home screen on a phone)'],
    run: ['node app/serve.mjs 8852            # the page and a blind relay on one origin', 'ngrok http 8852                     # or any HTTPS tunnel: one URL reaches both'],
    speaks: PAGE_ROUTES, serves: [],
    writes: 'every op in the contract below, from its screens', joins: 'opens a share link (#join=...) as a guest, or a sealed file with its password; stored under the space name the link carries',
    files: ['app/index.html', 'app/styles/00-tokens.css', 'app/styles/01-base.css', 'app/styles/10-shell.css', 'app/styles/11-overlays.css', 'app/styles/20-controls.css', 'app/styles/21-lists.css', 'app/styles/30-home.css', 'app/styles/31-documents.css', 'app/styles/32-data.css', 'app/styles/33-notes.css', 'app/styles/34-media.css', 'app/styles/35-chat.css', 'app/styles/36-mail.css', 'app/styles/37-browse.css', 'app/styles/38-devices.css', 'app/styles/39-settings.css', 'app/styles/40-website.css', 'app/styles/41-portals.css', 'app/styles/42-maker.css', 'app/styles/90-utilities.css', 'app/serve.mjs', 'app/engine.mjs', 'app/bulk-lane.mjs', 'app/big-folder.mjs', 'app/big-folder-ui.js', 'app/bulk-places.mjs', 'app/webdav-carrier.mjs', 'app/big-ui.js', 'app/peers.mjs', 'app/space-file.mjs', 'app/browser-core.mjs', 'app/page-doing.mjs', 'app/browser-ui.mjs', 'app/browser-host-framed.mjs', 'app/browser.html', 'app/syncmap.mjs', 'app/pacing.mjs', 'app/syncmap-ui.mjs', 'app/devmap.mjs', 'app/route-activity.mjs', 'app/exposure.mjs', 'app/logins.mjs', 'app/matrix-shelf.mjs', 'app/oauth-callback.html', 'app/branches.mjs', 'app/BRANCHES.md', 'app/contested.mjs', 'app/contested-ui.mjs', 'app/hyphae/rules.mjs', 'app/rules-space.mjs', 'app/rules-ui.mjs', 'app/hyphae/recovery.mjs', 'app/keys/ins-pattern/account-recovery.mjs', 'app/recovery-ui.mjs', 'app/hyphae/splice.mjs', 'app/splice-pockets.mjs', 'app/splice-ui.mjs', 'app/witness-ui.mjs', 'app/prune-ui.mjs', 'app/keys/con-figure/account-pockets.mjs'], tests: ['app/test/share.test.mjs', 'app/test/engine.test.mjs', 'app/test/webrtc.test.mjs', 'app/test/space-file.test.mjs', 'app/test/browser-core.test.mjs', 'app/test/syncmap.test.mjs', 'app/test/exposure.test.mjs', 'app/test/logins.test.mjs', 'app/test/matrix-shelf.test.mjs', 'app/test/notes.test.mjs', 'app/test/stay-in-page.test.mjs', 'app/test/branches.test.mjs', 'app/test/branch-engine.test.mjs', 'app/test/devices-wiring.test.mjs', 'app/test/witness-prune-wiring.test.mjs', 'app/test/prune-ui.test.mjs', 'app/test/private-spaces.test.mjs'],
    limits: ['the Google Drive route signs in through a popup, so it works in a browser tab and not yet in the desktop app window (Google refuses a sign-in there); it has run only against a stand-in for Drive', 'the Browser shows a page in a sandboxed frame, so a site that refuses to be framed stays blank (it can be opened in a browser tab), and find, zoom, printing, downloads and private tabs need the desktop app', 'every member with the link reads everything (no per-person read scopes yet)', 'two libraries (parsing, formulas) still load from a CDN', 'a direct connection is off until turned on on both devices, needs a relay to introduce them (there is no introduction by hand), and does not carry a file over 64 MB', 'a sealed file holds the whole space every time, and is built in memory', 'branches: a device on a version from before branches shows what was written on a branch as ordinary changes in main, so update every device of a space before branching in it (app/BRANCHES.md)'],
  },
  {
    id: 'mac-app', label: 'Mac app window (Brave, Chrome or Edge)', role: 'surface', runtime: 'browser', status: 'tested',
    what: 'The web app as an app of its own on a Mac: Foldbase.app starts Foldbase\'s own server on this computer and opens the page in an app window of Brave first, then Chrome, then Edge (the default browser if none is installed). It asks GitHub for a newer copy each time it opens and keeps the old one if the new one will not start.',
    needs: ['a Mac with Node.js 18 or later', 'Brave, Chrome or Edge (the first of them that is installed is the window)', 'a copy of this repository to run the installer from'],
    install: ['node app/local/install-mac.mjs          # makes ~/Applications/Foldbase.app and opens it', 'node app/local/install-mac.mjs --relay https://your-relay.example   # with a relay for sharing', 'node app/local/install-mac.mjs --uninstall   # removes the app and its folder, not the data'],
    run: ['open ~/Applications/Foldbase.app       # updates if GitHub has moved, starts the server on port 8890, opens the window'],
    speaks: PAGE_ROUTES, serves: [],
    writes: 'every op in the contract below, from its screens', joins: 'opens a share link (#join=...) as a guest, or a sealed file with its password; stored under the space name the link carries',
    files: ['app/local/install-mac.mjs', 'app/local/update.mjs', 'app/serve.mjs'], tests: ['app/test/local-install.test.mjs', 'app/test/local-update.test.mjs'],
    limits: ['Mac only: there is no installer for Windows or Linux (install the page as an app from the browser\'s own menu instead)', 'the data is kept in the storage of the browser that opens the window, for the address 127.0.0.1:8890: opening it later in a different browser (Brave installed after Chrome, say) is a different, empty copy', 'the Browser inside it shows pages in a sandboxed frame like the web app does: a real Chromium Browser is the desktop app', 'it needs the repository only to install; after that it updates itself from GitHub'],
  },
  {
    id: 'desktop-app', label: 'Desktop app (its own Chromium, a real Browser inside)', role: 'surface', runtime: 'electron', status: 'kit',
    what: 'Foldbase in a window of its own (desktop/ in this repository): its own server runs inside the app, and Browse is a real Chromium, one native view per tab (sign-ins that stay, downloads, find, zoom, private tabs, every site), through window.foldbaseHost.browser, the place the page looks for it.',
    needs: ['Node.js 18 or later and npm', 'Electron, installed once into desktop/ (about 100 MB)'],
    install: ['cd desktop && npm install      # Electron, once'],
    run: ['cd desktop && npm start'],
    speaks: PAGE_ROUTES, serves: [],
    writes: 'every op in the contract below, from its screens', joins: 'opens a share link (#join=...) as a guest, or a sealed file with its password; stored under the space name the link carries',
    files: ['desktop/README.md', 'desktop/package.json', 'desktop/main.cjs', 'desktop/preload.cjs', 'app/running.mjs', 'app/hyphae/load.mjs', 'app/hyphae/worth.mjs', 'app/hyphae/left.mjs', 'app/running-ask.mjs', 'app/running-ui.mjs', 'desktop/browser-host.cjs', 'desktop/browser-rules.cjs', 'desktop/signins.cjs', 'desktop/page-watch.cjs', 'desktop/system-info.cjs', 'desktop/net-status.cjs', 'desktop/passwords.cjs', 'desktop/extensions.cjs', 'desktop/updates.cjs', 'desktop/server-port.cjs', 'app/index.html', 'app/browser-ui.mjs', 'app/browser-core.mjs', 'app/page-doing.mjs'], tests: ['app/test/desktop-host.test.mjs', 'app/test/desktop-signins.test.mjs', 'app/test/page-doing.test.mjs', 'app/test/desktop-passwords.test.mjs', 'app/test/desktop-updates.test.mjs', 'app/test/net-status.test.mjs', 'app/test/browser-core.test.mjs', 'app/test/desktop-port.test.mjs', 'app/test/desktop-argv.test.mjs'],
    limits: ['written and run by hand (a window opened, a tab loaded a site, the bridges answered); the Electron parts cannot run in this repository\'s tests, which hold the rules, the host contract and the window\'s promises', 'no installer yet (electron-builder), and the Mac launcher does not choose it over a browser window', 'its data is its own, not the browser\'s: link the devices or move a space by file', 'third-party cookies are not blocked', 'saved logins are sealed with this computer\'s own key and filled only into their site; unpacked extensions only, a subset of the extension platform, and a restart applies a change'],
  },
  {
    id: 'android-app', label: 'Android app (phone to phone, no internet)', role: 'surface', runtime: 'android', status: 'kit',
    what: 'The web app inside a native shell that adds a Bluetooth radio: two phones that hold the same space sync with each other with no internet and no server.',
    needs: ['Android 10 or later with Bluetooth Low Energy, on both phones', 'to build: the Android SDK and a JDK, as Android Studio installs them (no Gradle, no downloads)'],
    install: ['on the phone, open https://github.com/scores-patch-points/Foldbase/releases/latest/download/foldbase.apk', 'or build it: android/build.sh --release   # android/build/foldbase.apk'],
    run: ['open it on both phones; share the space on one and open its code on the other (android/README.md)'],
    speaks: ['relay', 'http', 'mailbox', 'lora', 'outlook', 'jmap', 'gmail', 'nearby'], serves: [],
    writes: 'every op in the contract below, from its screens', joins: 'opens a foldbase://link code from another phone\'s screen, or a pasted link',
    files: ['android/README.md', 'android/build.sh', 'app/nearby.mjs', 'app/nearby-ui.js'], tests: ['app/test/nearby.test.mjs', 'android/test/shell.test.mjs'],
    limits: ['run on an emulator (Android 14), not yet on a phone; phone to phone not yet run', 'it updates itself (Android asks the first time; on Android 10 and 11, every time)', 'syncs nearby only while the app is on screen', 'saving files out of the app, recording voice notes and one-file links do not work in it yet'],
  },
  {
    id: 'extension', label: 'Browser extension', role: 'surface', runtime: 'browser', status: 'tested',
    what: 'The same engine in a background service worker, a content script that reads the page you are on when asked, and a browser panel (tabs, address bar, bookmarks, history, downloads) that is the same screen the web app and the desktop app show. It is what lets the web app, in a browser tab, search and browse: in Foldbase tabs only, sites may show inside the app\'s own Browser.',
    needs: ['A Chromium browser on a computer (Chrome 114 or later, Edge, Brave and the rest), or Firefox 140 or later (its own package: extension/README.md)'],
    install: ['node extension/package.mjs          # writes extension/dist/eodb-extension.zip', 'unzip it, then chrome://extensions > Developer mode > Load unpacked'],
    run: ['open the browser panel (Alt+Shift+B, or the toolbar button): tabs, bookmarks, history, downloads', 'paste a link from the app (Devices, add a device) at the foot of the panel to join your space'],
    speaks: ['relay'], serves: [],
    writes: 'page readings, and the browser\'s bookmarks, settings, site decisions and pages sent between devices, into the space it holds', joins: 'a link from the app, pasted into the panel: it then holds that space instead of one of its own (boot.js connect)',
    files: ['extension/manifest.json', 'extension/background.js', 'extension/boot.js', 'extension/mount.js', 'extension/frames.js', 'extension/app-bridge.js', 'app/extension-gate.js', 'extension/package.mjs', 'app/browser-host-chrome.mjs', 'app/browser-core.mjs', 'app/page-doing.mjs', 'app/browser-ui.mjs'], tests: ['extension/package.test.mjs', 'extension/boot.test.mjs', 'extension/frames.test.mjs', 'extension/browsers.test.mjs', 'app/test/browser-host-chrome.test.mjs', 'app/test/extension-gate.test.mjs'],
    limits: ['joining is by pasting a link, and was tried against a relay in a test, not against a second browser or a phone; only the relay route was tried from here', 'Chrome does not let an extension replace its own code: a newer build is found by comparing stamps and offered as a download to load again', 'find in page, private tabs, permission prompts and cookie settings are the browser\'s own: the panel does not offer them', 'the full app UI is not mounted in the side panel: the browser is'],
  },
  {
    id: 'headless-node', label: 'Headless node (always on, no screen)', role: 'peer', runtime: 'node', status: 'tested',
    what: 'A space on disk, sealed under a passphrase, syncing for as long as it runs. With --worker it also runs automations that are due. It is the one app here that can use Tor, or use nothing but Tor ([A node on Tor](#tor)).',
    needs: ['Node 18+', 'a directory and a passphrase'],
    install: ['git clone the repo (no npm install: no dependencies)'],
    run: ['node app/headless.mjs --dir ./node --passphrase "$PW" --join "eodb-join:1:..."          # join a space', 'node app/headless.mjs --dir ./node --passphrase "$PW" --routes relay:https://host   # found one and print its link', 'add --worker to claim and run due automations', 'add --tor to also reach .onion addresses, or --tor-only to reach nothing except through Tor', 'add --infer [--infer-model gemma2:2b] to run a model on this computer for the space\'s other devices (Ollama at 127.0.0.1:11434; --infer-api openai for llama.cpp, LM Studio, vLLM)', 'add --work kinds.mjs to take parts of your own devices\' jobs while this computer has room (app/work-net.mjs, app/hyphae/load.mjs)', 'add --running to see what runs on this computer from your own other devices, and stop it there (Devices, What is running); typing it says this Foldbase is yours', 'add --infer-proxy [11435] to answer as an Ollama on this computer only, with the models the space\'s devices serve: point the Ask chat at it with FOLD_MOUTH_URL=http://127.0.0.1:11435 (app/infer-proxy.mjs)', 'add --infer-agents to that so OpenCode and other agent tools can work through it (app/OPENCODE.md): the files and command output they read are then written into the space'],
    speaks: ['relay', 'http', 'mailbox', 'lora', 'direct', 'reticulum', 'lxmf', 'outlook', 'jmap', 'gmail', 'gdrive', 'matrix', 'nostrbox', 'webdav'], serves: [],
    writes: 'automation runs, node results and landed rows (with --worker); --note writes one marker entry; notes from allow-listed LXMF senders (with --lxmf-bot); with --infer, what models it serves, its claim on a request and the answer; with --infer-proxy, what is asked of it, as requests', joins: 'yes (--join)',
    files: ['app/headless.mjs', 'app/local/stay.mjs', 'app/fs-backend.mjs', 'app/peek.mjs', 'app/tor.mjs', 'app/infer.mjs', 'app/work.mjs', 'app/work-net.mjs', 'app/work-keep.mjs', 'app/hyphae/queue.mjs', 'app/running.mjs', 'app/hyphae/load.mjs', 'app/hyphae/worth.mjs', 'app/hyphae/left.mjs', 'app/running-ask.mjs', 'app/infer-seal.mjs', 'app/keys/con-figure/pq-wrap.mjs', 'app/keys/seg-figure/sealed.mjs', 'app/infer-proxy.mjs', 'app/agent-door.mjs', 'app/agent-fold.mjs'], tests: ['app/test/headless.test.mjs', 'app/test/stay.test.mjs', 'app/test/worker.test.mjs', 'app/test/tor.test.mjs', 'app/test/infer.test.mjs', 'app/test/infer-seal.test.mjs', 'app/test/infer-headless.test.mjs', 'app/test/infer-proxy.test.mjs', 'app/test/agent-door.test.mjs', 'app/test/agent-fold.test.mjs'],
    limits: ['started from a download or an unchanged main, it keeps itself at the newest version, in <dir>/.foldbase-code (local/stay.mjs); --no-update keeps this one; Tor only does not update itself', 'a space it founds is named "eodb" unless --name is given (a joined space takes the link\'s name)', 'with --infer: a request and its answer are entries of the space, sealed so that only the asking device and the device running the model read them; members see which device asked which, the model, when and how long, and the log keeps the sealed copy (a withdrawal hides it, it does not erase); the answer arrives whole, not word by word, and takes as long as the sync routes do (seconds, not milliseconds); a device too old to seal is not asked, and a request it writes is refused; with --infer-proxy, everything the Ask chat is asked to word (the passages it is working with) goes to the device that runs the model, which the chat\'s own local-only reader otherwise never does', 'with --infer-agents: an agent\'s prompt is built from what has been established, not from its whole transcript (agent-fold.mjs), and what is sent is read by the device running the model and kept, sealed, in the space; tool calls are asked for as structured output; nothing streams; with the small local models tried (1.5B to 2B) reading a file worked and editing one often did not'],
  },
  {
    id: 'projection-server', label: 'Projection server (tables, SQL, export, webhooks)', role: 'peer', runtime: 'node', status: 'tested',
    what: 'A peer that answers HTTP over the space, to callers with a lease and through the AI gate: counts, tables and stand-ins. Every look is recorded. Webhooks come in at POST /webhook/:path. Described at /openapi.json.',
    needs: ['Node 18+', 'a directory and a passphrase'],
    install: ['git clone the repo'],
    run: ['node app/server.mjs --dir ./srv --passphrase "$PW" --join "eodb-join:1:..." --port 8852 [--worker] [--write]', 'curl -H "Authorization: Bearer $LEASE" http://127.0.0.1:8852/api/overview   # from: foldbase lease --dir ./srv --agent NAME --for 2h', 'npx -y -p github:scores-patch-points/Foldbase foldbase serve   # the same, with no clone'],
    speaks: ['relay', 'http', 'mailbox', 'lora', 'outlook', 'jmap', 'gmail', 'gdrive', 'matrix', 'nostrbox', 'webdav'], serves: [],
    writes: 'auto-event entries from webhooks, and the runs they trigger', joins: 'yes (--join)',
    files: ['app/server.mjs', 'app/connect/api.mjs', 'app/connect/cli.mjs', 'app/relational.mjs', 'app/worker.mjs'], tests: ['app/test/server.test.mjs', 'app/test/api.test.mjs', 'app/test/relational.test.mjs'],
    limits: ['keeps itself at the newest version as the headless node does; --no-update keeps this one', 'no direct or reticulum routes (the headless node has them)', 'gives nothing out raw: a program that holds the space uses createServer(space, ctx, { raw: true })', 'answers only this computer unless started with --host; it is plain HTTP, so put TLS in front of it before it goes further', 'webhooks are not rate limited'],
  },
  {
    id: 'assistant', label: 'Assistant connection (MCP server)', role: 'peer', runtime: 'node', status: 'tested',
    what: 'A space for an AI assistant over the Model Context Protocol: tables with a stand-in for whatever could name someone. It holds no key: it shows a lease to the keeper the person unlocked. Read-only, and every look is recorded (foldbase audit).',
    needs: ['Node 18+ and git', 'an MCP client (Claude Desktop, Claude Code or another)', 'a person at the terminal: foldbase unlock, foldbase lease'],
    install: ['nothing: the client runs it with npx (see README.md)'],
    run: ['FOLDBASE_LEASE_TOKEN="fbl_..." npx -y -p github:scores-patch-points/Foldbase foldbase-mcp'],
    speaks: ['relay', 'http', 'mailbox', 'lora', 'outlook', 'jmap', 'gmail', 'matrix', 'nostrbox', 'webdav'], serves: [],
    writes: 'nothing', joins: 'no: the keeper has joined (foldbase join)',
    files: ['app/connect/mcp.mjs', 'app/connect/keeper.mjs', 'app/connect/leased.mjs', 'app/connect/tools.mjs', 'app/connect/session.mjs', 'app/connect/ai-run.mjs', 'app/hyphae/ai-wall.mjs', 'app/hyphae/ai-shapes.mjs', 'app/hyphae/ai-cleared.mjs', 'app/hyphae/ai-journal.mjs', 'app/hyphae/ai-judge.mjs', 'app/hyphae/ai-judge.py', 'app/hyphae/BOUNDARY.md', 'app/local/ai-login.mjs', 'app/local/ai-reader.mjs', 'app/local/ai-reader.lock', 'app/local/ai-sandbox.mjs', 'app/local/roles.mjs', 'app/local/vault-role.mjs'], tests: ['app/test/keeper.test.mjs', 'app/test/ai-wall.test.mjs', 'app/test/ai-login.test.mjs', 'app/test/ai-reader.test.mjs', 'app/test/vault-role.test.mjs', 'app/test/mcp.test.mjs', 'app/test/mcp-package.test.mjs'],
    limits: ['npx fetches the newest version each time the assistant starts it; one left running stays as it is until then', 'free text is withheld until `foldbase reader install` (about 560 MB; it needs Python 3.12 to 3.14)', 'run against a local relay and inbox on one computer, never against a hosted relay', 'tried with a test client, not yet inside Claude Desktop or another assistant'],
  },
  {
    id: 'relay', label: 'Blind relay', role: 'carrier', runtime: 'node', status: 'tested',
    what: 'Holds sealed objects for a space and never reads them: list, get, create-only put. Each space has its own box, opened by a pass made from its key (app/keys/def-ground/box.mjs). Memory only.',
    needs: ['Node 18+', 'an address every member can reach (an HTTPS tunnel is enough)'],
    install: ['git clone the repo'],
    run: ['node app/relay.mjs 8853 0.0.0.0     # relay only', 'node app/serve.mjs 8852             # the page plus a relay on one origin', 'EODB_RELAY_KEY=<long random value> node app/serve.mjs 8852   # new spaces only from the holder of that value'],
    speaks: [], serves: ['relay', 'http', 'lora'],
    writes: 'nothing: it stores ciphertext and does not hold the key', joins: 'n/a',
    files: ['app/relay.mjs', 'app/serve.mjs', 'app/keys/def-ground/box.mjs'], tests: ['app/test/share.test.mjs', 'app/test/relay-access.test.mjs'],
    limits: ['memory only: a restart empties it (the members still hold everything)', 'one process', 'without EODB_RELAY_KEY anyone who knows the address can start a box of their own and fill it (they see nobody else\'s)'],
  },
  {
    id: 'mailbox', label: 'Mailbox server', role: 'carrier', runtime: 'node', status: 'kit',
    what: 'A durable relay: token-guarded, encrypted again at rest under a server key, quota-bounded, with real deletion.',
    needs: ['a Linux server with systemd and Node 18+', 'a hostname behind HTTPS'],
    install: ['copy app/mailbox/mailbox.mjs and app/deploy/mailbox/ to the server, then sudo ./install.sh'],
    run: ['systemctl status mailbox; put the route in app/config.js: mailbox:https://host#<token>'],
    speaks: [], serves: ['mailbox'],
    writes: 'nothing: ciphertext only', joins: 'n/a',
    files: ['app/mailbox/mailbox.mjs', 'app/deploy/mailbox/install.sh', 'app/deploy/mailbox/README.md'], tests: ['app/test/mailbox.test.mjs'],
    limits: ['the server is tested in Node and a browser; the deploy kit has not been run on a real server'],
  },
  {
    id: 'reticulum-bridge', label: 'Reticulum bridge (mesh, radio)', role: 'carrier', runtime: 'node+python', status: 'tested',
    what: 'Carries the same sealed frames over Reticulum, so a space can span LoRa, Wi-Fi and internet links with no IP or DNS.',
    needs: ['Python with pip install rns', 'a Reticulum interface both sides share: a LAN, a reachable TCP transport node, an RNode radio, or I2P'],
    install: ['pip install rns; configure ~/.reticulum/config (interfaces need enabled = yes)'],
    run: ['node app/reticulum/serve.mjs --rns-config ~/.reticulum      # the side that holds a store: prints reticulum:<hash>', 'python3 app/reticulum/bridge.py connect --listen 127.0.0.1:7770   # every joining machine, then a headless node'],
    speaks: ['reticulum'], serves: ['reticulum'],
    writes: 'nothing: frames pass through unread', joins: 'through a headless node',
    files: ['app/reticulum/bridge.py', 'app/reticulum/serve.mjs', 'app/reticulum/README.md'], tests: ['app/test/reticulum.test.mjs'],
    limits: ['a browser cannot dial it directly: it reaches it through the mailbox bridge below', 'tested on one machine over loopback, never over radio or two hosts'],
  },
  {
    id: 'reticulum-mailbox-bridge', label: 'Reticulum for the web app (a bridge on this computer)', role: 'carrier', runtime: 'node+python', status: 'tested',
    what: 'Lets the web app in a browser sync over Reticulum. A program on this computer takes the Reticulum link and speaks to the page as a mailbox, so the page needs no Reticulum code: its route is mailbox:http://127.0.0.1:<port>#<token>, kept for this device only (never in the log or a link).',
    needs: ['Python with pip install rns', 'the Reticulum address of a store (printed by serve.mjs on the machine that holds it)', 'a browser that lets a page reach 127.0.0.1 (Chrome and Firefox; Safari may refuse: run the app from this computer)'],
    install: ['pip install rns'],
    run: ['node app/reticulum/mailbox-bridge.mjs --dest <hash> --spawn --cors <the address the app is opened from>   # prints mailbox:http://127.0.0.1:8854#<token>', 'then, in the app: Settings > Copies and files > Bridge on this computer, and paste that line'],
    speaks: ['reticulum'], serves: ['mailbox'],
    writes: 'nothing: it passes sealed objects through', joins: 'through the web app',
    files: ['app/reticulum/mailbox-bridge.mjs', 'app/carrier-http.mjs', 'app/index.html'], tests: ['app/test/reticulum-mailbox.test.mjs', 'app/test/carrier-http.test.mjs', 'app/test/local-route.test.mjs', 'app/test/bridge-card.test.mjs'],
    limits: ['not on a phone: there is no Python or Reticulum in a phone browser, and the Android app has no Reticulum (its radio is Bluetooth)', 'tested over real Reticulum on one machine (rns 1.6.2, loopback; test 6 in reticulum.test.mjs) and against a stand-in for the Python side; never over radio or a second host. The first connection takes 25 to 110 s while the path to the store is found, and until then the bridge answers "try again"', 'no delete: the store at the far end is create-only, and it lives in memory', 'a page on https reaches 127.0.0.1 in Chrome and Firefox; Safari may refuse'],
  },
  {
    id: 'lxmf-daemon', label: 'LXMF daemon (store-and-forward sync, phone remote control)', role: 'carrier', runtime: 'node+python', status: 'tested',
    what: 'One per node: its own LXMF address, a sealed object store per space, delivery to every member (through an LXMF propagation node when one is offline), and an inbox that a headless node with --lxmf-bot answers for allow-listed Sideband users.',
    needs: ['Python with pip install rns lxmf', 'a Reticulum path to the other members or to a shared LXMF propagation node'],
    install: ['pip install rns lxmf'],
    run: ['python3 app/reticulum/lxmf_bridge.py --storage ~/.eodb/lxmf [--propagation-node <hash>]   # prints its LXMF address', 'node app/headless.mjs ... --lxmf-bridge 127.0.0.1:7772 [--lxmf-bot --bot-allow <your LXMF address>]', 'python3 app/reticulum/lxmf_send.py --identity ~/.eodb/me --to <node address> --text status   # or use Sideband'],
    speaks: ['lxmf'], serves: ['lxmf'],
    writes: 'nothing itself: it stores and forwards sealed objects; the headless node writes the notes', joins: 'through a headless node (a join retries until the backfill arrives)',
    files: ['app/reticulum/lxmf_bridge.py', 'app/reticulum/lxmf_send.py', 'app/lxmf-bot.mjs', 'app/reticulum/README.md'], tests: ['app/test/lxmf.test.mjs'],
    limits: ['browsers cannot use it', 'tested on one machine with real processes, never with Sideband itself or over radio', 'LXMF proof-of-work stamps use every CPU core while they run'],
  },
  {
    id: 'radio', label: 'Radio (LoRa) through Reticulum, turned on by a person', role: 'carrier', runtime: 'node+python', status: 'tested',
    what: 'Turns on Reticulum for a headless node (--radio), serve.mjs (--radio) or the desktop app (Settings > Radio). After a yes to its licence, the pinned rns and lxmf are fetched into a folder of its own, checked by sha256. A home node with --read-for reads web pages for the person\'s own devices and sends the words back in small pieces.',
    needs: ['Python 3.11 or newer on the computer', 'a yes to the Reticulum License (never in anything able to purposely harm people, never to make AI training data). What comes over Reticulum is never used to make AI training data, and Elinor does not read it.', 'for LoRa: an RNode radio (EU 868 settings are written; other regions in Reticulum\'s own config)'],
    install: ['nothing by hand: fetched on the first --radio --reticulum-licence yes, into <dir>/.foldbase-rns; --radio off removes it, with the yes to the licence'],
    run: ['node app/headless.mjs --dir ~/foldbase --passphrase "$PW" --radio --reticulum-licence yes [--rnode /dev/ttyACM0 --region eu868] [--read-for <your device\'s LXMF address>]', 'desktop app: Settings > Copies and files > Radio (LoRa)'],
    speaks: ['lxmf', 'reticulum'], serves: ['lxmf'],
    writes: 'nothing: pages read for one\'s own devices are not kept, and their addresses are not logged', joins: 'through the lxmf: routes of a share link',
    files: ['app/reticulum/radio.mjs', 'app/reticulum/rns-pins.json', 'app/page-words.mjs', 'app/lxmf-bot.mjs', 'desktop/radio.cjs', 'app/index.html'], tests: ['app/test/radio.test.mjs', 'app/test/radio-rns.test.mjs'],
    limits: ['never run with a real radio: tested over a loopback link held to 2000 bit/s', 'not in a browser or the Android app (Settings says so)', 'only EU 868 radio settings; US 915 waits on a rules question', 'with no radio named it only joins a Reticulum already running on the computer (rnsd, Sideband, MeshChat)', 'pages: one at a time per device, about 5 KB of words an hour for the whole node (not measured on air)', 'reticulum: sync routes still need bridge.py connect started by hand', 'the first page read took 270 s on a loaded machine, mostly finding the path'],
  },
  {
    id: 'mesh-radio', label: 'Mesh radio (MeshCore), from the page', role: 'tool', runtime: 'browser', status: 'tested',
    what: 'Connects a MeshCore companion radio over Bluetooth, shows the network it hears (TennMesh, or another), and keeps its channels and direct messages as talks in Messages. A message written on any of the person\'s devices is sent by the one that has the radio.',
    needs: ['a LoRa radio with MeshCore\'s Bluetooth companion firmware (flasher.meshcore.io)', 'Chrome or Edge on a computer, or the desktop app: Safari, Firefox and the Android app have no Web Bluetooth'],
    install: ['nothing: it is part of the page'],
    run: ['Settings > Connected apps > Mesh radio > Connect a radio, then type the PIN on the radio\'s screen'],
    speaks: [], serves: [],
    writes: 'mesh+ (heard), mesh-out+ (to send), mesh-done+ (what the radio did), mesh-key+ (the keys messages between Foldbases are locked with), mesh-shake+ (what each side packs them with)', joins: 'n/a (it carries messages, not a space)',
    files: ['app/meshcore.mjs', 'app/mesh-chat.mjs', 'app/mesh-seal.mjs', 'app/mesh-shake.mjs', 'app/mesh-ui.js', 'app/few-bytes.mjs', 'app/mesh-referents.mjs', 'app/few-bytes-worker.mjs', 'app/few-bytes-en1.json', 'app/small-lm.mjs', 'desktop/mesh-pick.cjs'], tests: ['app/test/meshcore.test.mjs', 'app/test/few-bytes.test.mjs', 'app/test/mesh-shake.test.mjs'],
    limits: ['messages only: a space does not sync over it', 'direct messages between two Foldbases are packed small by a reader taught English: in other languages less is saved', 'with a 145 MB download from huggingface.co (SmolLM2-135M, Apache 2.0; asked for by a press, its sum checked) they are about a third smaller again; packing then takes about a tenth of a second a word on a Mac, and phones were not measured', 'the radio talks to one app at a time, and a message read here is no longer in the radio for another app', 'after the page is reloaded the radio is connected again by hand', 'direct messages between two Foldbases are locked by Foldbase too (mesh-seal.mjs): with the secret of their private talk once one of them says whose radio it is, and until then with a key that came by radio, whose first message is locked by the radio alone. No ratchet: who gets the keys out of a Foldbase reads what was sent before. That something was sent, and when, is seen. Nobody outside has checked it', 'a person who goes from Foldbase back to the plain MeshCore app cannot read what is locked for them', 'the network (who was heard) is shown where the radio is, and is not kept in the log', 'a channel gives no receipt: "sent" means the radio took it', 'two devices with a radio each could both send a waiting message'],
  },
  {
    id: 'coding-agent', label: 'Coding agent (OpenCode) through the app', role: 'tool', runtime: 'node', status: 'tested',
    what: 'The app drives an OpenCode server; serve.mjs starts it, kept by the system to its project\'s files (project-box.mjs), and proxies /oc/* so a phone reaches it through the same origin with the password kept on the server. One started any other way is not used.',
    needs: ['OpenCode: installed, or a copy at app/vendor/opencode/bin/opencode, or named in EODB_OPENCODE_BIN; nothing has to be started by hand', 'macOS: on other systems there is no box yet, so it is not started'],
    install: ['node app/vendor/opencode/install.mjs --from /path/to/opencode   # optional: a copy to use instead of the installed one', 'node app/serve.mjs 8852   # starts OpenCode when Code first asks', 'once in each browser that should use it, open the /pair/bridge link serve.mjs prints (or /pair/bridge, and paste what is in ~/.foldbase/bridge-token)'],
    run: ['EODB_OPENCODE_DIRS=/path/to/project node app/serve.mjs 8852   # more folders it may work in', 'FOLDBASE_ALLOW_ORIGIN=https://app.example node app/serve.mjs 8852   # a copy of the page on another origin may use this device\'s /oc'],
    speaks: [], serves: [],
    writes: 'chats and replies as chat/chatmsg entries (askSend), so other apps can read them; the server-session link per thread lives in this browser (oc-session.mjs), since a session id is meaningful only to the server that holds it', joins: 'n/a (it is reached through a surface)',
    files: ['app/opencode.mjs', 'app/oc-local.mjs', 'app/project-box.mjs', 'app/oc-find.mjs', 'app/oc-session.mjs', 'app/serve.mjs', 'app/connect/guard.mjs', 'app/OPENCODE.md', 'app/vendor/opencode/README.txt', 'app/vendor/opencode/install.mjs', 'app/term-bridge.mjs', 'app/term-pty.mjs', 'app/term-pty.py', 'app/term-screen.mjs', 'app/term-ui.mjs'], tests: ['app/test/opencode.test.mjs', 'app/test/oc-local.test.mjs', 'app/test/oc-find.test.mjs', 'app/test/oc-session.test.mjs', 'app/test/ocproxy.test.mjs', 'app/test/bridge.test.mjs', 'app/test/vendor-opencode.test.mjs', 'app/test/term.test.mjs', 'app/test/serve-oc-discovery.test.mjs', 'app/test/project-box.test.mjs'],
    limits: ['the server-session link is per browser, not in the log: another device resumes the words, not the server thread', 'the terminal bridge (/term/*, term-bridge.mjs) is off unless serve.mjs is started with EODB_TERMINAL=1 and the request holds the bridge key; an OpenCode started there is not used by the chat; the bridge key is removed from the shell environment', 'the key to the mail and OpenCode bridges is one for the whole server, and travels in plain HTTP unless the address is HTTPS: do not use them over a network without a tunnel that encrypts', 'a page with no server of its own cannot start OpenCode: it reaches only another device\'s /oc', 'a device in the pocket is reached by its link (#oc=<url>/oc#<key>), and an address on another machine is refused unless it is https or an .onion: plain http off this computer would send the prompts in the clear'],
  },
  {
    id: 'browser-agent', label: 'Coding agent in the page (no server)', role: 'tool', runtime: 'browser', status: 'tested',
    what: 'A coding agent that runs in the page: it calls a model over fetch and changes files in this browser\'s workspace (OPFS). No binary, no server, no install — the page and the agent are one version, so it updates when the app does.',
    needs: ['a model that speaks the OpenAI chat-completions shape with tools, and its key: OpenAI, Ollama on this computer, Groq, OpenRouter… or a model another device of the space shares'],
    install: ['open the app and press Agent in the chat header', 'give it the model address, the model name and the key (kept in this browser only)'],
    run: ['ask in the chat: it reads, searches, writes and edits files in this browser\'s workspace and lists each change under the answer'],
    speaks: [], serves: [],
    writes: 'text files in this browser\'s OPFS workspace (agent-fs.mjs), sealed at rest (agent-seal.mjs); each change is listed under the answer and can be put back from the Agent panel, or kept in the space as versioned files', joins: 'n/a',
    files: ['app/agent.mjs', 'app/agent-fs.mjs', 'app/keys/ins-figure/agent-seal.mjs', 'app/keys/ins-ground/agent-key.mjs', 'app/keys/sig-ground/agent-want.mjs', 'app/keys/def-pattern/agent-lease.mjs', 'app/keys/seg-ground/agent-gate.mjs', 'app/agent-door.mjs', 'app/agent-fold.mjs', 'app/agent-gary.mjs', 'app/agent-egress.mjs', 'app/agent-frontier.mjs', 'app/BROWSER-AGENT.md'], tests: ['app/test/agent.test.mjs', 'app/test/agent-fs.test.mjs', 'app/test/agent-seal.test.mjs', 'app/test/agent-key.test.mjs', 'app/test/agent-lease.test.mjs', 'app/test/gate-falsify.test.mjs', 'app/test/gate-falsify-wire.test.mjs', 'app/test/leak-oracle.mjs', 'app/test/agent-door.test.mjs', 'app/test/agent-gary.test.mjs', 'app/test/agent-egress.test.mjs', 'app/test/agent-frontier.test.mjs', 'app/test/shared-model-page.test.mjs'],
    limits: ['no shell, tests, git or compiler: a browser has no process', 'with a model from the space, what it reads goes to the device running the model, written into the space sealed to it: the panel asks for a tick first; the page\'s chat keeps the question, the answer and a line per tool as ordinary entries every member reads', 'a model on another machine is used only over https or an .onion (a plain address is refused, not warned about)', 'the workspace is this browser\'s OPFS: another browser or device has a different one', 'sealed against file-level snooping, not against anyone holding the unlocked device — until a space opens, when the key wraps under the space key; adding a password re-seals everything under a fresh key', 'the model key is kept in this browser\'s storage'],
  },
  {
    id: 'udhr-provenance', label: 'Grounded code provenance (UDHR reading capacity)', role: 'tool', runtime: 'both', status: 'tested',
    what: 'The Declaration is the reading capacity: its 30 articles are parsed into Panini roles plus the deontic roles a bill of rights forces (holder, duty-bearer, prohibition, permission, condition, purpose, remedy, derogation), and the closed inventory is the capacity. Each frame compiles to an immune receptor, and Article 29(2) gates expression receptors so a legitimate limitation fires and an illegitimate one is suppressed and counted. Generated code carries a creation chain (source, capacity, requirements, task, generator, edits, gates, artifact) that a verifier rebuilds link by link and replays from the recorded base.',
    needs: ['nothing installed: the corpus is embedded from the Unicode Consortium rendering'],
    install: ['nothing to install: import app/udhr.mjs, app/udhr-receptors.mjs, app/udhr-attest.mjs'],
    run: ['P.provenance({ task, generator, edits, base, artifact, bits }) then P.verifyProvenance(s, { artifact })', 'P.reproduce(s) replays the recorded edits and must yield the attested artifact'],
    speaks: [], serves: [],
    writes: 'nothing: the modules are pure. A caller may record the statement beside the artifact.', joins: 'n/a',
    files: ['app/udhr.mjs', 'app/udhr-receptors.mjs', 'app/udhr-attest.mjs', 'app/UDHR.md'], tests: ['app/test/udhr.test.mjs', 'app/test/udhr-provenance.test.mjs', 'app/test/udhr-frontier.test.mjs'],
    limits: ['the frames are an editor parse, not an automatic derivation; each is held to a verbatim quote', 'one rendering is the corpus; another rendering is another capacity with another digest', 'work is a speed bump against re-labelling, never Sybil resistance and never proof of ethics', 'frontier work may waive replay and nothing else: the waiver is a declared, chained link with a reason, and a broken manifest is never excused by it', 'without a transparency log the signer is named but not witnessed', 'gates are recorded with verdicts; re-running them needs the harness'],
  },
  {
    id: 'voice', label: 'Reading answers aloud (open voices)', role: 'tool', runtime: 'both', status: 'tested',
    what: 'A play button on each chat answer reads it aloud: Kokoro or Piper, spoken on the machine serve.mjs runs on. Audio is cached, sealed, in this browser, so a replay is free and offline.',
    needs: ['installed open voices: node app/vendor/tts/install.mjs --from <voice pack>'],
    install: ['open the app and press the speaker chip in the chat header', 'pick Kokoro (quality) or Piper (tiny)', 'for open voices: node app/vendor/tts/install.mjs --from <folder or https tarball>, --check to see what is there'],
    run: ['press play on an answer: the server speaks it (sherpa-onnx here) and the browser caches the audio'],
    speaks: [], serves: [],
    writes: 'cached audio in this browser OPFS audio workspace, keyed by provider, voice and words; installed voices under app/vendor/tts/ (gitignored)', joins: 'n/a',
    files: ['app/tts.mjs', 'app/tts-local.mjs', 'app/VOICE.md', 'app/vendor/tts/install.mjs', 'app/vendor/tts/README.txt'], tests: ['app/test/tts.test.mjs', 'app/test/tts-local.test.mjs', 'app/test/vendor-tts.test.mjs', 'app/test/tts-route.test.mjs'],
    limits: ['a cloud voice (Speechify) is refused: it would hear the words', 'local voices need installing first, and answer plainly with the command when missing', 'Kokoro has fixed voices (numeric); Piper names come from installed packs'],
  },
  {
    id: 'email-bridge', label: 'Email bridge (IMAP/SMTP)', role: 'tool', runtime: 'node', status: 'tested',
    what: 'serve.mjs sends and fetches mail with a service password it holds; the browser only names "send" or "fetch". The email automation node uses it.',
    needs: ['a service password from the mail provider (not the main sign-in password)'],
    install: ['set the environment, then start serve.mjs', 'once in each browser that should use it, open the /pair/bridge link serve.mjs prints (or /pair/bridge, and paste what is in ~/.foldbase/bridge-token)'],
    run: ['EODB_MAIL_USER=you@example.com EODB_MAIL_PASS=<service password> node app/serve.mjs 8852'],
    speaks: [], serves: [],
    writes: 'fetched messages as rows, through an automation', joins: 'n/a',
    files: ['app/mail.mjs', 'app/serve.mjs', 'app/connect/guard.mjs'], tests: ['app/test/connectors.test.mjs', 'app/test/bridge.test.mjs'],
    limits: ['tested against a mock mail server, not a real provider', 'the key to the mail and OpenCode bridges is one for the whole server, and travels in plain HTTP unless the address is HTTPS: do not use them over a network without a tunnel that encrypts'],
  },
  {
    id: 'mail-helper', label: 'Mail, calendar and contacts helper (a headless node with --pim)', role: 'tool', runtime: 'node', status: 'tested',
    what: 'A device of yours that stays on reads and sends your mail (IMAP/SMTP) and syncs calendars and contacts (CalDAV/CardDAV), and writes them into the space as entries; messages, events and contacts you add are requests it carries out and answers. In the app: Comms and events -> Mail -> Accounts opens the provider\'s password page, takes the password and seals it to each helper you have approved, so it is never in the log in the clear and is typed once; a helper that is started from the app\'s own link is approved once, in the same sheet, before it holds anything, and an approved helper passes the accounts on to one approved later. Many accounts; iCloud, Fastmail, Yahoo, Outlook.com or any IMAP/SMTP server. Mail can be sent plain or encrypted (OpenPGP, to a key or a password, files too). Small attachments are kept as files; conversations, archive, rules by sender and person pages are folded from the log. The same device follows calendars by their web address (.ics or webcal, looked at again every hour) and fetches web links added to Files when the browser cannot read the site (never an address inside a private network; at most 20 MB). In Files, one Add window takes files, folders, links, pasted text, and sources found in open catalogs (Open Textbook Library, Open Library public-domain books, Wikipedia); searching a catalog tells that catalog what was searched for.',
    needs: ['a service password from the provider (not the main sign-in password)', 'a device that stays on, joined to the space, and approved as a helper by the device that made the space'],
    install: ['join the space as a headless node (see above), then in the app: Mail -> Accounts (or `node app/pim-setup.mjs --dir ./node` on the helper itself)'],
    run: ['node app/headless.mjs --dir ./node --passphrase "$PW" --join "eodb-join:..." --pim'],
    speaks: [], serves: [],
    writes: 'mail, events, contacts, attachments (as files), account status; sends the mail and adds the events and contacts the space asks for', joins: 'yes (--join)',
    files: ['app/pim.mjs', 'app/pim-trust.mjs', 'app/pim-setup.mjs', 'app/mail.mjs', 'app/mime.mjs', 'app/dav.mjs', 'app/fetchurl.mjs', 'app/headless.mjs', 'app/people.js', 'app/mail-summary.mjs', 'app/drive.js', 'app/viewmode.js', 'app/tableviews.js', 'app/presence.js', 'app/apps.js', 'app/contextmenu.js', 'app/spacetint.js', 'app/sidehide.js', 'app/enginepin.js', 'app/webcache.js', 'app/pageread.js', 'app/pagekinds.js', 'app/livepage.js', 'app/wordat.js', 'app/readings.mjs', 'app/elinor-bridge.mjs', 'app/elinor-worker.mjs', 'app/wikiprofile.js', 'app/panini.js', 'app/searchpage.js', 'app/search-bridge.mjs', 'app/canon-bridge.mjs', 'app/vlc-bridge.mjs', 'app/setuppaths.js', 'app/explore.js', 'app/vlc.js', 'app/capture.js', 'app/bookmarks.js', 'app/sources.js'], tests: ['app/test/pim.test.mjs', 'app/test/pim-trust.test.mjs', 'app/test/mail.test.mjs', 'app/test/dav.test.mjs', 'app/test/crypto.test.mjs', 'app/test/fetchurl.test.mjs'],
    limits: ['tested against stand-in mail and calendar servers on one machine, not a real provider', 'a space has one key: anyone linked into the space can read its mail, so keep mail in a space of its own', 'only the device that made the space can approve a helper, so only it can connect an account (who owns which device is not modelled yet)', 'taking an approval back asks a helper to forget what it was given; a device that does not obey keeps it, so for a lost device make a new service password', 'a device is named in the space by the first 8 characters of its key, and an account an approved helper passes on is recognised by that name (the approval itself pins the whole key)', 'two helpers that cannot reach each other can both send the same request', 'new mail is looked for about once a minute, not pushed', 'a followed calendar shows repeating events but not changes to single occurrences of them', 'events on a CalDAV server can be added from the app, not edited or deleted there'],
  },
  {
    id: 'node-red-flows', label: 'Node-RED flows', role: 'tool', runtime: 'browser', status: 'tested',
    what: 'Import a Node-RED flow export; its nodes map onto the app\'s automation nodes and its wires become edges. Function-node JavaScript is not run.',
    needs: ['a flow exported from Node-RED or flows.nodered.org'],
    install: ['nothing: paste the JSON into Automations > import'],
    run: ['the imported flow runs like any automation (by hand, or by a --worker node)'],
    speaks: [], serves: [],
    writes: 'an auto definition, then runs like any other', joins: 'n/a',
    files: ['app/nodered.mjs', 'app/automation.mjs'], tests: ['app/test/nodered.test.mjs'],
    limits: ['unknown node types fall back to the http node'],
  },
];

/** What makes every app above commensurable. Each item names where the code holds it; the ops, formats and connectors are read from code. */
export function contract() {
  return [
    { what: 'One log', how: 'Every app holds the same pharos log: content-addressed entries with a cell, a kind, an address and the causal frontier its writer had seen. The log is the database; tables, indexes and exports are deletable folds of it.', where: 'app/vendor/pharos/core.mjs' },
    { what: 'One vocabulary of writes', how: `Every surface writes the same ${Object.keys(OPS).length} ops, each a pharos kind: ${Object.entries(OPS).map(([op, [kind]]) => `${op} (${kind})`).join(', ')}.`, where: 'app/kinds.mjs and app/hyphae/kinds.mjs' },
    { what: 'One identity', how: 'An account key grants each device a capability; every entry is signed by its device and counts only if a grant chain reaches the account. A guest device is granted through the invite in the link.', where: 'app/engine.mjs, app/vendor/pharos/access.mjs' },
    { what: 'One seal', how: 'Everything leaves a device AES-256-GCM sealed under the space key, bound to its object name. Relays, mailboxes and bridges carry ciphertext and never hold the key.', where: 'app/net.mjs sealedCarrier' },
    { what: 'One carrier contract', how: `Every route is the same three calls (list, get, create-only putNew), so a device writes to all its routes at once and repairs one that fell behind. Schemes: ${ROUTES.filter((r) => r.status !== 'gap').map((r) => r.scheme).join(', ')}.`, where: 'app/net.mjs, app/direct.mjs, app/tcp.mjs' },
    { what: 'One link', how: 'eodb-join:1:<...> carries the space name, routes, space key, account key and invite. Any app that can open a space can join from it, whatever it calls the space locally.', where: 'app/engine.mjs share, parseJoin' },
    { what: 'One fold', how: `The log folds to named tables answerable by SQL, and projects to any of ${Object.keys(PROJECTORS).length} formats (${Object.keys(PROJECTORS).join(', ')}); each projection is itself recorded as an entry.`, where: 'app/relational.mjs, app/project.mjs' },
    { what: 'One automation shape', how: `An automation is data: ${Object.keys(NODE_TYPES).length} node types and ${CONNECTORS.length} ready connectors. Any peer can run it; the claim, the run and every node result are entries, so who did what is in the log.`, where: 'app/automation.mjs, app/worker.mjs' },
  ];
}

/** A node on Tor: only the headless node offers it, because only there can the whole process be held to it (app/tor.mjs). */
export const TOR = {
  intro: [
    'Only the headless node offers this. The web page, the projection server and the extension have no Tor setting (a page opened in Tor Browser is on Tor because the browser is). The node needs Tor running on the same computer; it uses its SOCKS port, 127.0.0.1:9050 unless `--tor-socks` says otherwise (Tor Browser\'s port is 9150).',
    'The choice is made on each node, for that node: its command line, kept in `<dir>/tor.json` for later starts. Nothing in the shared log, a link, a file or from another device changes it. `--tor off` removes it. A flag about Tor that is misspelled stops the node: it never starts without what was asked.',
  ],
  run: [
    'node app/headless.mjs --dir ./node --passphrase "$PW" --join "eodb-join:..." --tor-only   # nothing except through Tor',
    'node app/headless.mjs --dir ./node --passphrase "$PW" --join "eodb-join:..." --tor        # can also reach .onion addresses',
    'node app/headless.mjs --dir ./node --passphrase "$PW" --tor off                           # no Tor again',
  ],
  modes: [
    '**Can use Tor (`--tor`).** Addresses ending in `.onion` go through Tor and are never looked up from this computer. Everything else connects as before. This does not hide the node: anyone who can write to the space can have it contact a server of theirs.',
    '**Tor only (`--tor-only`).** Every connection goes through Tor or does not happen, and names are looked up by Tor. While Tor is down the node waits, and does not start worker, mail or inbox passes. Refused, by name: direct links, WebRTC, nearby, Reticulum and LXMF (the bot too), UDP, listening for connections, addresses on this computer or the local network (the email step\'s usual bridge on 127.0.0.1 is one), and starting other programs.',
    'A Tor only node syncs with ordinary nodes through a relay both can reach. An ordinary https relay is enough: it sees a Tor address.',
  ],
  limits: [
    'Start a Tor only node with a new `--dir`. A device that has ever synced without Tor has shown that relay its address beside its device id, which is in the name of everything it sends.',
    'Tor hides where a connection comes from, not who is making it: signing in to your mail account over Tor tells that provider it is you. Many providers refuse or question sign-ins from Tor.',
    'Over plain `http://` to an ordinary (not `.onion`) address, the Tor exit can read what is not already sealed: tokens and sign-ins included. Use https.',
    'All connections share Tor circuits (no isolation per destination), so one exit may see both the relay and, say, the mail server.',
    'The node cannot tell whether the port it was given is Tor. Another SOCKS proxy there would be used in its place.',
    'Other programs are not held. `server.mjs` and `peek.mjs` refuse a Tor only directory; anything else you point at it connects directly.',
    'Tried against a stand-in SOCKS port in the tests, and by hand against real Tor (`node app/test/tor-live.mjs`: check.torproject.org, and three nodes on one computer through an onion service). Not tried: mail or calendar providers over Tor, long running, or Linux and Windows.',
  ],
  onion: [
    'To publish the relay as an onion service, run it on this computer only and let Tor bring visitors to it. Shut its bridges: the mail and OpenCode bridges act with the logins of this computer and ask for a key, and an onion service hands every visitor on from this computer, so they are better not there at all.',
  ],
  onionRun: [
    'EODB_NO_BRIDGES=1 EODB_RELAY_KEY=<long random value> node app/serve.mjs 8852     # 127.0.0.1 only',
    '',
    '# in torrc (Linux: /etc/tor/torrc, Homebrew: /opt/homebrew/etc/tor/torrc), then restart tor',
    'HiddenServiceDir /var/lib/tor/foldbase/',
    'HiddenServicePort 80 127.0.0.1:8852',
    '# the address is then in /var/lib/tor/foldbase/hostname; the route is  relay:http://<that address>',
  ],
  onionAfter: [
    'Only nodes started with `--tor` or `--tor-only` use a `.onion` route. A relay keeps a space apart for each address it is reached by, so members meet only if they name it the same way, or if one device uses both addresses and carries between them: for ordinary and Tor members of one space, give a `--tor` node both, `--routes relay:http://<address>.onion,relay:https://<host>`. With an owner key, each address needs it once, and `--relay-key` goes to the first route only: start once with each address first. Keep `HiddenServiceDir` private: whoever holds it can be that address.',
  ],
  firewall: [
    'The guard inside the program is not as strong as the machine\'s firewall. It holds what this program does through Node; it does not hold code that breaks out of it, a fault in Node itself, or any other program. For a stronger hold, run the node as a user of its own and let that user reach nothing but Tor\'s port (Tor runs as another user). Linux with nftables (an example, not tried here):',
  ],
  firewallRule: [
    'table inet foldbase {',
    '  chain out {',
    '    type filter hook output priority 0; policy accept;',
    '    meta skuid "foldbase" ip daddr 127.0.0.1 tcp dport 9050 accept',
    '    meta skuid "foldbase" reject',
    '  }',
    '}',
  ],
  firewallAfter: ['This does not cover a name looked up for the program by another service, such as systemd-resolved asked over its local socket.'],
};

const code = (s) => '`' + s + '`';
/** INSTALL.md, generated. */
export function renderMarkdown() {
  const L = [];
  L.push('# Installing eodb: the kinds of app, and what they share', '');
  L.push('> Generated from `app/installs.mjs` by `node app/installs.mjs --write`. Do not edit by hand: change the catalog; `app/test/installs.test.mjs` fails when they drift.', '');
  L.push('Every app below opens the same kind of space. They differ in where they run and which routes they can use, not in what they hold: a row typed in a phone\'s browser, a webhook landed by a server and a feed pulled by a headless worker are the same kind of entry, in one order, answered by the same SQL. The smallest working setup is **two browsers and one route both can reach** (`node app/serve.mjs` behind any HTTPS tunnel).', '');
  L.push('Status: **tested** means a test in this repo exercises it; **kit** means written but not run where it is meant to run; **gap** means named but not built.', '');
  L.push('## Pick one', '');
  L.push('| App | Runs on | Role | Dials | Hosts | Status |', '|---|---|---|---|---|---|');
  for (const a of APPS) L.push(`| [${a.label}](#${a.id}) | ${a.runtime} | ${a.role} | ${a.speaks.join(', ') || '-'} | ${a.serves.join(', ') || '-'} | ${a.status} |`);
  L.push('');
  for (const a of APPS) {
    L.push(`## ${a.label}`, `<a id="${a.id}"></a>`, '', a.what, '');
    L.push(`- **Needs:** ${a.needs.join('; ')}`);
    L.push(`- **Joins a shared space:** ${a.joins}`);
    L.push(`- **Writes:** ${a.writes}`);
    L.push(`- **Files:** ${a.files.map(code).join(', ')}; **tests:** ${a.tests.map(code).join(', ')}`);
    if (a.limits.length) L.push(`- **Limits:** ${a.limits.join('; ')}`);
    L.push('', 'Install:', '```', ...a.install, '```', 'Run:', '```', ...a.run, '```', '');
  }
  const fence = (lines) => ['```', ...lines, '```'], bullets = (lines) => lines.map((x) => `- ${x}`);
  L.push('## A node on Tor', '<a id="tor"></a>', '', ...TOR.intro.flatMap((x) => [x, '']), ...fence(TOR.run), '', ...bullets(TOR.modes), '');
  L.push('### What it does not do', '', ...bullets(TOR.limits), '');
  L.push('### A relay as an onion service', '', ...TOR.onion, '', ...fence(TOR.onionRun), '', ...TOR.onionAfter, '');
  L.push('### The firewall', '', ...TOR.firewall, '', ...fence(TOR.firewallRule), '', ...TOR.firewallAfter, '');
  L.push('## Routes', '', 'A route is how two apps reach each other. Each is the same three calls on sealed bytes, so any mix works: a space can use several at once and every device writes to all of them.', '');
  L.push('| Scheme | Carrier | Runs in | Address | Status |', '|---|---|---|---|---|');
  for (const r of ROUTES) L.push(`| ${code(r.scheme)} | ${r.carrier} | ${r.runtimes.join(', ')} | ${r.address} | ${r.status} |`);
  L.push('', '## Why they are commensurable', '');
  for (const c of contract()) L.push(`- **${c.what}.** ${c.how} (${code(c.where)})`);
  L.push('', '## Connectors an automation can pull from', '');
  L.push('| Connector | Category | Credential |', '|---|---|---|');
  for (const c of CONNECTORS) L.push(`| ${c.label} | ${c.cat} | ${c.note} |`);
  L.push('');
  return L.join('\n');
}

/** the commands the page's terminal offers (term-commands.mjs), as a file of their own */
export const renderCommands = async () => `// term-list.mjs: written by \`node app/installs.mjs --write\` from the catalog there. Do not edit by hand.\nexport const LIST = [\n${(await import('./term-commands.mjs')).pick(APPS).map((c) => `  ${JSON.stringify(c)},\n`).join('')}];\n`;
if (typeof process !== 'undefined' && process.argv && process.argv[1] && process.argv[1].endsWith('installs.mjs')) {
  const { writeFileSync } = await import('node:fs');
  const out = new URL('./INSTALL.md', import.meta.url);
  if (process.argv.includes('--write')) { writeFileSync(out, renderMarkdown()); writeFileSync(new URL('./term-list.mjs', import.meta.url), await renderCommands()); console.log('wrote app/INSTALL.md and app/term-list.mjs'); }
  else process.stdout.write(renderMarkdown());
}
