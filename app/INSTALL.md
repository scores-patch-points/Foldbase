# Installing eodb: the kinds of app, and what they share

> Generated from `app/installs.mjs` by `node app/installs.mjs --write`. Do not edit by hand: change the catalog; `app/test/installs.test.mjs` fails when they drift.

Every app below opens the same kind of space. They differ in where they run and which routes they can use, not in what they hold: a row typed in a phone's browser, a webhook landed by a server and a feed pulled by a headless worker are the same kind of entry, in one order, answered by the same SQL. The smallest working setup is **two browsers and one route both can reach** (`node app/serve.mjs` behind any HTTPS tunnel).

Status: **tested** means a test in this repo exercises it; **kit** means written but not run where it is meant to run; **gap** means named but not built.

## Pick one

| App | Runs on | Role | Dials | Hosts | Status |
|---|---|---|---|---|---|
| [Web app (any browser)](#web-app) | browser | surface | relay, http, mailbox, lora, gdrive, filen, gscript, webrtc, file | - | tested |
| [Android app (phone to phone, no internet)](#android-app) | android | surface | relay, http, mailbox, lora, gdrive, filen, gscript, nearby | - | kit |
| [Browser extension](#extension) | browser | surface | - | - | tested |
| [Headless node (always on, no screen)](#headless-node) | node | peer | relay, http, mailbox, lora, direct, reticulum, lxmf, gdrive, filen, gscript | - | tested |
| [Projection server (tables, SQL, export, webhooks)](#projection-server) | node | peer | relay, http, mailbox, lora, gdrive, filen, gscript | - | tested |
| [Blind relay](#relay) | node | carrier | - | relay, http, lora | tested |
| [Mailbox server](#mailbox) | node | carrier | - | mailbox | kit |
| [Reticulum bridge (mesh, radio)](#reticulum-bridge) | node+python | carrier | reticulum | reticulum | tested |
| [LXMF daemon (store-and-forward sync, phone remote control)](#lxmf-daemon) | node+python | carrier | lxmf | lxmf | tested |
| [Coding agent (OpenCode) through the app](#coding-agent) | node | tool | - | - | tested |
| [Email bridge (IMAP/SMTP)](#email-bridge) | node | tool | - | - | tested |
| [Mail, calendar and contacts helper (a headless node with --pim)](#mail-helper) | node | tool | - | - | tested |
| [Node-RED flows](#node-red-flows) | browser | tool | - | - | tested |

## Web app (any browser)
<a id="web-app"></a>

The full app: tables, files, documents, automations, chat, the log. Data is sealed in the browser (OPFS or IndexedDB) and synced over routes.

- **Needs:** a browser with WebCrypto (Chromium verified; Firefox and Safari not run); one URL that serves the page, and one route both devices can reach (a file carried between them counts)
- **Joins a shared space:** opens a share link (#join=...) as a guest, or a sealed file with its password; stored under the space name the link carries
- **Writes:** every op in the contract below, from its screens
- **Files:** `app/index.html`, `app/serve.mjs`, `app/engine.mjs`, `app/peers.mjs`, `app/space-file.mjs`; **tests:** `app/test/share.test.mjs`, `app/test/engine.test.mjs`, `app/test/webrtc.test.mjs`, `app/test/space-file.test.mjs`
- **Limits:** every member with the link reads everything (no per-person read scopes yet); two libraries (parsing, formulas) still load from a CDN; a direct connection is off until turned on on both devices, needs a relay to introduce them (there is no introduction by hand), and does not carry a file over 64 MB; a sealed file holds the whole space every time, and is built in memory

Install:
```
nothing to install: open the page (add it to the home screen on a phone)
```
Run:
```
node app/serve.mjs 8852            # the page and a blind relay on one origin
ngrok http 8852                     # or any HTTPS tunnel: one URL reaches both
```

## Android app (phone to phone, no internet)
<a id="android-app"></a>

The web app inside a native shell that adds a Bluetooth radio: two phones that hold the same space sync with each other with no internet and no server.

- **Needs:** Android 10 or later with Bluetooth Low Energy, on both phones; to build: the Android SDK and a JDK, as Android Studio installs them (no Gradle, no downloads)
- **Joins a shared space:** opens a foldbase://link code from another phone's screen, or a pasted link
- **Writes:** every op in the contract below, from its screens
- **Files:** `android/README.md`, `android/build.sh`, `app/nearby.mjs`, `app/nearby-ui.js`; **tests:** `app/test/nearby.test.mjs`, `android/test/shell.test.mjs`
- **Limits:** not yet run on a phone or an emulator; syncs nearby only while the app is on screen; saving files out of the app, recording voice notes and one-file links do not work in it yet

Install:
```
android/build.sh                    # android/build/foldbase-debug.apk
adb install -r android/build/foldbase-debug.apk
```
Run:
```
open it on both phones; share the space on one and open its code on the other (android/README.md)
```

## Browser extension
<a id="extension"></a>

The same engine in a background service worker, with a content script that reads the page you are on when asked.

- **Needs:** Chrome, Edge or Firefox
- **Joins a shared space:** not yet: it opens a local space and never shares or joins
- **Writes:** page readings into its own local space
- **Files:** `extension/manifest.json`, `extension/background.js`, `extension/package.mjs`; **tests:** `extension/package.test.mjs`
- **Limits:** local only: no routes, so it does not yet sync with the other apps; the full app UI is not mounted in the side panel

Install:
```
node extension/package.mjs          # writes extension/dist/eodb-extension.zip
unzip it, then chrome://extensions > Developer mode > Load unpacked (Firefox: about:debugging > Load Temporary Add-on)
```
Run:
```
open the side panel: status, and "read this page"
```

## Headless node (always on, no screen)
<a id="headless-node"></a>

A space on disk, sealed under a passphrase, syncing for as long as it runs. With --worker it also runs automations that are due. It is the one app here that can use Tor, or use nothing but Tor ([A node on Tor](#tor)).

- **Needs:** Node 18+; a directory and a passphrase
- **Joins a shared space:** yes (--join)
- **Writes:** automation runs, node results and landed rows (with --worker); --note writes one marker entry; notes from allow-listed LXMF senders (with --lxmf-bot)
- **Files:** `app/headless.mjs`, `app/fs-backend.mjs`, `app/peek.mjs`, `app/tor.mjs`; **tests:** `app/test/headless.test.mjs`, `app/test/worker.test.mjs`, `app/test/tor.test.mjs`
- **Limits:** a space it founds is named "eodb" unless --name is given (a joined space takes the link's name)

Install:
```
git clone the repo (no npm install: no dependencies)
```
Run:
```
node app/headless.mjs --dir ./node --passphrase "$PW" --join "eodb-join:1:..."          # join a space
node app/headless.mjs --dir ./node --passphrase "$PW" --routes relay:https://host   # found one and print its link
add --worker to claim and run due automations
add --tor to also reach .onion addresses, or --tor-only to reach nothing except through Tor
```

## Projection server (tables, SQL, export, webhooks)
<a id="projection-server"></a>

A peer that folds the log into tables and answers HTTP: /api/tables, /api/query (SQL), /api/export, /api/automations. Its one write path is POST /webhook/:path.

- **Needs:** Node 18+; a directory and a passphrase
- **Joins a shared space:** yes (--join)
- **Writes:** auto-event entries from webhooks, and the runs they trigger
- **Files:** `app/server.mjs`, `app/relational.mjs`, `app/worker.mjs`; **tests:** `app/test/server.test.mjs`, `app/test/relational.test.mjs`
- **Limits:** no direct or reticulum routes (the headless node has them); the HTTP API has no auth of its own: put it behind one

Install:
```
git clone the repo
```
Run:
```
node app/server.mjs --dir ./srv --passphrase "$PW" --join "eodb-join:1:..." --port 8852 [--worker]
```

## Blind relay
<a id="relay"></a>

Holds sealed objects for a space and never reads them: list, get, create-only put. Each space has its own box, opened by a pass made from its key (app/box.mjs). Memory only.

- **Needs:** Node 18+; an address every member can reach (an HTTPS tunnel is enough)
- **Joins a shared space:** n/a
- **Writes:** nothing: it stores ciphertext and does not hold the key
- **Files:** `app/relay.mjs`, `app/serve.mjs`, `app/box.mjs`; **tests:** `app/test/share.test.mjs`, `app/test/relay-access.test.mjs`
- **Limits:** memory only: a restart empties it (the members still hold everything); one process; without EODB_RELAY_KEY anyone who knows the address can start a box of their own and fill it (they see nobody else's)

Install:
```
git clone the repo
```
Run:
```
node app/relay.mjs 8853 0.0.0.0     # relay only
node app/serve.mjs 8852             # the page plus a relay on one origin
EODB_RELAY_KEY=<long random value> node app/serve.mjs 8852   # new spaces only from the holder of that value
```

## Mailbox server
<a id="mailbox"></a>

A durable relay: token-guarded, encrypted again at rest under a server key, quota-bounded, with real deletion.

- **Needs:** a Linux server with systemd and Node 18+; a hostname behind HTTPS (e.g. Cloudflare Tunnel)
- **Joins a shared space:** n/a
- **Writes:** nothing: ciphertext only
- **Files:** `app/mailbox/mailbox.mjs`, `app/deploy/mailbox/install.sh`, `app/deploy/mailbox/README.md`; **tests:** `app/test/mailbox.test.mjs`
- **Limits:** the server is tested in Node and a browser; the deploy kit has not been run on a real server

Install:
```
copy app/mailbox/mailbox.mjs and app/deploy/mailbox/ to the server, then sudo ./install.sh
```
Run:
```
systemctl status mailbox; put the route in app/config.js: mailbox:https://host#<token>
```

## Reticulum bridge (mesh, radio)
<a id="reticulum-bridge"></a>

Carries the same sealed frames over Reticulum, so a space can span LoRa, Wi-Fi and internet links with no IP or DNS.

- **Needs:** Python with pip install rns; a Reticulum interface both sides share: a LAN, a reachable TCP transport node, an RNode radio, or I2P
- **Joins a shared space:** through a headless node
- **Writes:** nothing: frames pass through unread
- **Files:** `app/reticulum/bridge.py`, `app/reticulum/serve.mjs`, `app/reticulum/README.md`; **tests:** `app/test/reticulum.test.mjs`
- **Limits:** browsers cannot use it (it needs the bridge); tested on one machine over loopback, never over radio or two hosts

Install:
```
pip install rns; configure ~/.reticulum/config (interfaces need enabled = yes)
```
Run:
```
node app/reticulum/serve.mjs --rns-config ~/.reticulum      # the side that holds a store: prints reticulum:<hash>
python3 app/reticulum/bridge.py connect --listen 127.0.0.1:7770   # every joining machine, then a headless node
```

## LXMF daemon (store-and-forward sync, phone remote control)
<a id="lxmf-daemon"></a>

One per node: its own LXMF address, a sealed object store per space, delivery to every member (through an LXMF propagation node when one is offline), and an inbox that a headless node with --lxmf-bot answers for allow-listed Sideband users.

- **Needs:** Python with pip install rns lxmf; a Reticulum path to the other members or to a shared LXMF propagation node
- **Joins a shared space:** through a headless node (a join retries until the backfill arrives)
- **Writes:** nothing itself: it stores and forwards sealed objects; the headless node writes the notes
- **Files:** `app/reticulum/lxmf_bridge.py`, `app/reticulum/lxmf_send.py`, `app/lxmf-bot.mjs`, `app/reticulum/README.md`; **tests:** `app/test/lxmf.test.mjs`
- **Limits:** browsers cannot use it; tested on one machine with real processes, never with Sideband itself or over radio; LXMF proof-of-work stamps use every CPU core while they run

Install:
```
pip install rns lxmf
```
Run:
```
python3 app/reticulum/lxmf_bridge.py --storage ~/.eodb/lxmf [--propagation-node <hash>]   # prints its LXMF address
node app/headless.mjs ... --lxmf-bridge 127.0.0.1:7772 [--lxmf-bot --bot-allow <your LXMF address>]
python3 app/reticulum/lxmf_send.py --identity ~/.eodb/me --to <node address> --text status   # or use Sideband
```

## Coding agent (OpenCode) through the app
<a id="coding-agent"></a>

The app drives an OpenCode server; serve.mjs proxies /oc/* so a phone reaches it through the same origin, and the server holds the password.

- **Needs:** an OpenCode server
- **Joins a shared space:** n/a (it is reached through a surface)
- **Writes:** nothing yet: chats live in the page's memory, not in the log, so other apps cannot see them
- **Files:** `app/opencode.mjs`, `app/serve.mjs`; **tests:** `app/test/opencode.test.mjs`, `app/test/ocproxy.test.mjs`
- **Limits:** chat is not commensurable yet: it is page state, not entries

Install:
```
run OpenCode, then start serve.mjs with its address
```
Run:
```
EODB_OPENCODE_URL=http://127.0.0.1:4096 EODB_OPENCODE_PASSWORD=... node app/serve.mjs 8852
```

## Email bridge (IMAP/SMTP)
<a id="email-bridge"></a>

serve.mjs sends and fetches mail with an app password it holds; the browser only names "send" or "fetch". The email automation node uses it.

- **Needs:** an app password (Gmail with 2FA, or Outlook)
- **Joins a shared space:** n/a
- **Writes:** fetched messages as rows, through an automation
- **Files:** `app/mail.mjs`, `app/serve.mjs`; **tests:** `app/test/connectors.test.mjs`
- **Limits:** tested against a mock mail server, not a real provider

Install:
```
set the environment, then start serve.mjs
```
Run:
```
EODB_MAIL_USER=you@example.com EODB_MAIL_PASS=<app password> node app/serve.mjs 8852
```

## Mail, calendar and contacts helper (a headless node with --pim)
<a id="mail-helper"></a>

A device of yours that stays on reads and sends your mail (IMAP/SMTP) and syncs calendars and contacts (CalDAV/CardDAV), and writes them into the space as entries; messages, events and contacts you add are requests it carries out and answers. In the app: Comms and events -> Mail -> Accounts opens the provider's app-password page, takes the password and seals it to the helper's key, so it is never in the log in the clear. Many accounts; Gmail, iCloud, Fastmail, Yahoo, Outlook.com or any IMAP/SMTP server. Mail can be sent plain or encrypted (OpenPGP, to a key or a password, files too). Small attachments are kept as files; conversations, archive, rules by sender and person pages are folded from the log. The same device follows calendars by their web address (.ics or webcal, looked at again every hour) and fetches web links added to Files when the browser cannot read the site (never an address inside a private network; at most 20 MB). In Files, one Add window takes files, folders, links, pasted text, and sources found in open catalogs (Open Textbook Library, Open Library public-domain books, Wikipedia); searching a catalog tells that catalog what was searched for.

- **Needs:** an app password (Gmail needs 2-step verification first); a device that stays on, joined to the space
- **Joins a shared space:** yes (--join)
- **Writes:** mail, events, contacts, attachments (as files), account status; sends the mail and adds the events and contacts the space asks for
- **Files:** `app/pim.mjs`, `app/pim-setup.mjs`, `app/mail.mjs`, `app/mime.mjs`, `app/dav.mjs`, `app/fetchurl.mjs`, `app/headless.mjs`, `app/people.js`, `app/drive.js`, `app/sources.js`; **tests:** `app/test/pim.test.mjs`, `app/test/mail.test.mjs`, `app/test/dav.test.mjs`, `app/test/crypto.test.mjs`, `app/test/fetchurl.test.mjs`
- **Limits:** tested against stand-in mail and calendar servers on one machine, not a real provider; Gmail calendars and contacts need OAuth, so they are not offered with an app password; a space has one key: anyone linked into the space can read its mail, so keep mail in a space of its own; anyone who can write to the space could send an account to the helper (the app shows which device it seals to); two helpers that cannot reach each other can both send the same request; new mail is looked for about once a minute, not pushed; a followed calendar shows repeating events but not changes to single occurrences of them; events on a CalDAV server can be added from the app, not edited or deleted there

Install:
```
join the space as a headless node (see above), then in the app: Mail -> Accounts (or `node app/pim-setup.mjs --dir ./node` on the helper itself)
```
Run:
```
node app/headless.mjs --dir ./node --passphrase "$PW" --join "eodb-join:..." --pim
```

## Node-RED flows
<a id="node-red-flows"></a>

Import a Node-RED flow export; its nodes map onto the app's automation nodes and its wires become edges. Function-node JavaScript is not run.

- **Needs:** a flow exported from Node-RED or flows.nodered.org
- **Joins a shared space:** n/a
- **Writes:** an auto definition, then runs like any other
- **Files:** `app/nodered.mjs`, `app/automation.mjs`; **tests:** `app/test/nodered.test.mjs`
- **Limits:** unknown node types fall back to the http node

Install:
```
nothing: paste the JSON into Automations > import
```
Run:
```
the imported flow runs like any automation (by hand, or by a --worker node)
```

## A node on Tor
<a id="tor"></a>

Only the headless node offers this. The web page, the projection server and the extension have no Tor setting (a page opened in Tor Browser is on Tor because the browser is). The node needs Tor running on the same computer; it uses its SOCKS port, 127.0.0.1:9050 unless `--tor-socks` says otherwise (Tor Browser's port is 9150).

The choice is made on each node, for that node: its command line, kept in `<dir>/tor.json` for later starts. Nothing in the shared log, a link, a file or from another device changes it. `--tor off` removes it. A flag about Tor that is misspelled stops the node: it never starts without what was asked.

```
node app/headless.mjs --dir ./node --passphrase "$PW" --join "eodb-join:..." --tor-only   # nothing except through Tor
node app/headless.mjs --dir ./node --passphrase "$PW" --join "eodb-join:..." --tor        # can also reach .onion addresses
node app/headless.mjs --dir ./node --passphrase "$PW" --tor off                           # no Tor again
```

- **Can use Tor (`--tor`).** Addresses ending in `.onion` go through Tor and are never looked up from this computer. Everything else connects as before. This does not hide the node: anyone who can write to the space can have it contact a server of theirs.
- **Tor only (`--tor-only`).** Every connection goes through Tor or does not happen, and names are looked up by Tor. While Tor is down the node waits, and does not start worker, mail or inbox passes. Refused, by name: direct links, WebRTC, nearby, Reticulum and LXMF (the bot too), UDP, listening for connections, addresses on this computer or the local network (the email step's usual bridge on 127.0.0.1 is one), and starting other programs.
- A Tor only node syncs with ordinary nodes through a relay both can reach. An ordinary https relay is enough: it sees a Tor address.

### What it does not do

- Start a Tor only node with a new `--dir`. A device that has ever synced without Tor has shown that relay its address beside its device id, which is in the name of everything it sends.
- Tor hides where a connection comes from, not who is making it: signing in to your mail, Google or Filen account over Tor tells that provider it is you. Many providers refuse or question sign-ins from Tor.
- Over plain `http://` to an ordinary (not `.onion`) address, the Tor exit can read what is not already sealed: tokens and sign-ins included. Use https.
- All connections share Tor circuits (no isolation per destination), so one exit may see both the relay and, say, the mail server.
- The node cannot tell whether the port it was given is Tor. Another SOCKS proxy there would be used in its place.
- Other programs are not held. `server.mjs` and `peek.mjs` refuse a Tor only directory; anything else you point at it connects directly.
- Tried against a stand-in SOCKS port in the tests, and by hand against real Tor (`node app/test/tor-live.mjs`: check.torproject.org, and three nodes on one computer through an onion service). Not tried: mail or calendar providers over Tor, long running, or Linux and Windows.

### A relay as an onion service

To publish the relay as an onion service, run it on this computer only and let Tor bring visitors to it. Shut its bridges: an onion visitor arrives from this computer, so the check that keeps the mail and OpenCode bridges to this computer cannot tell it apart.

```
EODB_NO_BRIDGES=1 EODB_RELAY_KEY=<long random value> node app/serve.mjs 8852     # 127.0.0.1 only

# in torrc (Linux: /etc/tor/torrc, Homebrew: /opt/homebrew/etc/tor/torrc), then restart tor
HiddenServiceDir /var/lib/tor/foldbase/
HiddenServicePort 80 127.0.0.1:8852
# the address is then in /var/lib/tor/foldbase/hostname; the route is  relay:http://<that address>
```

Only nodes started with `--tor` or `--tor-only` use a `.onion` route. A relay keeps a space apart for each address it is reached by, so members meet only if they name it the same way, or if one device uses both addresses and carries between them: for ordinary and Tor members of one space, give a `--tor` node both, `--routes relay:http://<address>.onion,relay:https://<host>`. With an owner key, each address needs it once, and `--relay-key` goes to the first route only: start once with each address first. Keep `HiddenServiceDir` private: whoever holds it can be that address.

### The firewall

The guard inside the program is not as strong as the machine's firewall. It holds what this program does through Node; it does not hold code that breaks out of it, a fault in Node itself, or any other program. For a stronger hold, run the node as a user of its own and let that user reach nothing but Tor's port (Tor runs as another user). Linux with nftables (an example, not tried here):

```
table inet foldbase {
  chain out {
    type filter hook output priority 0; policy accept;
    meta skuid "foldbase" ip daddr 127.0.0.1 tcp dport 9050 accept
    meta skuid "foldbase" reject
  }
}
```

This does not cover a name looked up for the program by another service, such as systemd-resolved asked over its local socket.

## Routes

A route is how two apps reach each other. Each is the same three calls on sealed bytes, so any mix works: a space can use several at once and every device writes to all of them.

| Scheme | Carrier | Runs in | Address | Status |
|---|---|---|---|---|
| `relay` | HTTP blind relay (list, get, create-only put) | browser, node | relay:https://host  (app/relay.mjs, or app/serve.mjs which serves the page and the relay on one origin) | tested |
| `http` | the same HTTP relay calls, named by plain scheme | browser, node | http:https://host  (the relay URL after the scheme name; no test yet) | kit |
| `mailbox` | mailbox server: token in a header, encrypted again at rest | browser, node | mailbox:https://host#<token> | tested |
| `lora` | an HTTP relay behind a LoRa-class gateway: small frames, paced to a duty cycle | browser, node | lora:https://gateway?mtu=200&duty=0.01 | tested |
| `gdrive` | your own Google Drive, in the app's private folder (needs your Google client id and sign-in) | browser, node | gdrive:<client id>.apps.googleusercontent.com | kit |
| `filen` | one folder of your own Filen account (you sign in once; every device of the space uses it) | browser, node | filen:foldbase  (tested against a stand-in only, not yet against Filen itself) | kit |
| `gscript` | a folder in your own Google Drive, through a small script you put in your account | browser, node | gscript:foldbase  (tested against a stand-in only, not yet against Google itself) | kit |
| `direct` | peer to peer over TCP, no relay | node | direct:tcp://host:port | tested |
| `reticulum` | Reticulum (LoRa, Wi-Fi, TCP, I2P mesh) through a local Python bridge | node+python | reticulum:<32-hex destination hash> | tested |
| `lxmf` | LXMF store-and-forward over Reticulum (members need not be online together) through a local Python daemon | node+python | lxmf:<32-hex LXMF address of a member>?tag=<32 hex>  (share link only, never announced in the log) | tested |
| `nearby` | phone to phone over Bluetooth, no internet and no server (the Android app) | android | nearby:  (nothing to type: a shared space in the Android app syncs with any phone beside it that holds the space key; not yet run on two phones) | kit |
| `webrtc` | browser to browser over a data channel: devices of a space meet through its relay (sealed and signed), then send straight to each other | browser | webrtc:peers  (OFF until turned on, on each device, under Settings > Straight between devices: connected devices see each other's network address; the same network only, unless the space has a video relay; the test uses a stand-in, and it has run between two browser origins on one computer, never between two devices) | tested |
| `file` | the whole space sealed into one file you move yourself: USB stick, AirDrop, email | browser | file:by-hand  (Settings > Move by file; a password lets a device not yet linked open it; run between two browser origins on one computer, never between two devices or through a real share sheet) | tested |

## Why they are commensurable

- **One log.** Every app holds the same pharos log: content-addressed entries with a cell, a kind, an address and the causal frontier its writer had seen. The log is the database; tables, indexes and exports are deletable folds of it. (`app/vendor/pharos/core.mjs`)
- **One vocabulary of writes.** Every surface writes the same 71 ops, each a pharos kind: ws+ (ws), tb+ (tb), fld+ (fld), fld= (fld-set), row+ (row), rows+ (rows), cell= (cell-set), file+ (file), doc+ (doc), doc= (doc-set), keep= (kept-at), cmt+ (cmt), cmt= (cmt-set), share+ (share), blk+ (blk), blk= (blk-set), tomb+ (tombstone), voice+ (voice), voice-t= (voice-transcript), read (read), map (map), retract (retract), form+ (form), form= (form-set), gscript= (gscript-set), filen= (filen-set), inbox+ (inbox), inbox= (inbox-set), auto+ (auto), place+ (place), auto-run+ (auto-run), auto-node+ (auto-node), auto-trigger+ (auto-trigger), auto-event+ (auto-event), auto-claim+ (auto-claim), project+ (project), chat+ (chat), chatmsg+ (chatmsg), chat= (chat-set), vfile+ (vfile), media+ (media), ws= (ws-set), tb= (tb-set), blkm= (blk-move), shc= (sheet-cells), shs= (sheet-tabs), ice= (ice-set), space= (space-set), mail+ (mail), mail-out+ (mail-out), cal+ (cal), cal-out+ (cal-out), ct+ (contact), ct-out+ (contact-out), pim-claim+ (pim-claim), pim-done+ (pim-done), pgp+ (pgp-key), pgp-me= (pgp-mine), mail-st+ (mail-state), rule+ (mail-rule), calsrc+ (calendar-source), folder+ (folder), folder= (folder-set), in= (placed-in), pos= (placed-at), ficon= (folder-icon), url-in+ (url-in), pim-cred+ (pim-cred), pim-acct= (pim-acct), pim-helper= (pim-helper), dev= (device-set). (`app/engine.mjs OPS`)
- **One identity.** An account key grants each device a capability; every entry is signed by its device and counts only if a grant chain reaches the account. A guest device is granted through the invite in the link. (`app/engine.mjs, app/vendor/pharos/access.mjs`)
- **One seal.** Everything leaves a device AES-256-GCM sealed under the space key, bound to its object name. Relays, mailboxes and bridges carry ciphertext and never hold the key. (`app/net.mjs sealedCarrier`)
- **One carrier contract.** Every route is the same three calls (list, get, create-only putNew), so a device writes to all its routes at once and repairs one that fell behind. Schemes: relay, http, mailbox, lora, gdrive, filen, gscript, direct, reticulum, lxmf, nearby, webrtc, file. (`app/net.mjs, app/direct.mjs, app/tcp.mjs`)
- **One link.** eodb-join:1:<...> carries the space name, routes, space key, account key and invite. Any app that can open a space can join from it, whatever it calls the space locally. (`app/engine.mjs share, parseJoin`)
- **One fold.** The log folds to named tables answerable by SQL, and projects to any of 7 formats (csv, json, jsonl, sqlite, postgres, mysql, markdown); each projection is itself recorded as an entry. (`app/relational.mjs, app/project.mjs`)
- **One automation shape.** An automation is data: 103 node types and 13 ready connectors. Any peer can run it; the claim, the run and every node result are entries, so who did what is in the log. (`app/automation.mjs, app/worker.mjs`)

## Connectors an automation can pull from

| Connector | Category | Credential |
|---|---|---|
| RSS / Atom feed | Feeds | blog, Substack, podcast, YouTube, GitHub releases |
| Calendar (.ics URL) | Feeds | Google / Outlook private calendar link |
| Hacker News | Feeds | stories via the Algolia API (no key) |
| GitHub issues | Dev | fine-grained PAT |
| JSONPlaceholder | Dev | fake users/posts for testing (no key) |
| Crypto prices | Finance | CoinGecko markets (no key) |
| Notion | Productivity | internal integration secret |
| Airtable | Productivity | personal access token |
| Todoist | Productivity | API token |
| Weather (Open-Meteo) | Weather | no key needed |
| Email (IMAP/SMTP) | Comms | app password; server holds the secret |
| Slack webhook | Comms | incoming-webhook URL |
| Discord webhook | Comms | webhook URL |
