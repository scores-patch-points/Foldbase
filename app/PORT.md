# The page on the real stack

`index.html` is the page "Your database: everything folded from the pharos log", ported so its log is a real pharos instead of an in-memory array. It is **built from the original by `port-from-original.py`**, a fixed list of exact replacements (each must match once, or the build fails): the UI and fold code are the original's. `test/oracle-fold.js` is the original's `fold()` copied verbatim and is the oracle for the tests.

## What changed underneath
| Original | Now |
|---|---|
| `LOG`: an array of the page's own entries (`op`, `body`, `prev` chain, `Date.now()`) | `LOG` is a live **view** over real pharos entries (`engine.mjs`): content-addressed, with cell, kind, address, `of` and `seen`. Creating things is `INS`, setting a value is `DEF` (so concurrent edits are held as conflicts), a retraction is `NUL`, reading a file is `EVA`, linking a column to a vocabulary term is `CON`. |
| ECDSA P-256, `ok` verified against its own key | Ed25519 through a device-key grant from an account key; `ok` means the entry counts under the access rules |
| Everything in memory: a reload loses it | Saved **encrypted** (AES-GCM) on OPFS when the device has it, IndexedDB otherwise; file contents too |
| `sha()` fell back to a 32-bit non-cryptographic hash when WebCrypto was missing | Falls back to the real SHA-256 |
| One writer | One writer id per tab (`<device>.<tab>`); another tab's changes arrive live |
| Bodies with `undefined` fields hashed by dropping them | The same normalisation, applied before the entry is made (pharos refuses `undefined`) |

## What it does not do yet
- **Account key beside the device key:** the root seed is stored encrypted next to the device seed, so one stolen unlocked profile holds both. Recovery key, extra devices and sharing are engine work not yet wired to screens.
- **Conflicts** are kept and reported by pharos, but the page's fold shows the later edit and has no conflict screen.
- **Large files** are held in memory (all file contents load at open).
- **Verification cost:** the whole log is verified once at open; fine for hundreds of entries, to be made incremental for thousands.
- **Network:** the page still loads two libraries (parsing, spreadsheet formulas) from a CDN, as the original did.
- Run in one Chromium-based browser (OPFS and two live tabs verified); Firefox and Safari were not run.

## Narrow screens
Below 800 px the sidebar becomes a compact sticky top bar with a menu button (it filled the whole first screen of a phone), content gets phone-sized padding, tables scroll inside their frame, document side panels stack, touch targets grow, inputs stop triggering iOS zoom, and the status bar no longer covers content. Checked at 320, 390 and about 750 px wide across the main views: no horizontal overflow, and the menu closes after a choice.

## Starting data
There is no example data. A new space starts with one empty database ("My database"). The space menu can remove a space from this device.

## Sharing between browsers
A space has **routes**. A share link carries the first ones, the space itself carries any announced later (as locator entries), and the app uses all of them at once: it writes to every route, reads from every route, repairs a route that fell behind, and shrugs off one that is down. The person is never asked how devices connect; the page shows only "shared, connected" or "reconnecting…". Today the one kind of route is a **blind relay** (`relay.mjs`: list, get, create-only put); more kinds plug into `adapters` in `engine.mjs`.
- **Encrypted before it leaves the device.** Segments and files are AES-256-GCM sealed with a space key that lives in the share link; the relay sees object names, sizes and timing, never contents. Whoever runs a relay learns nothing about what is in it, and no relay is built in: routes come from the page's `window.EODB_ROUTES` (default: a relay on port 8853 of the page's own host, for local trying).
- **Each space has its own box on a relay** (`box.mjs`). A device opens it with a pass made from the space key it already holds, bound to that relay's address, so nothing is typed and links are unchanged. The relay keeps only a fingerprint of the pass. Without a pass nothing can be listed, read or put; the two exceptions are a shared file by its exact object name (what a file link carries) and a one-time pairing drop. Anyone who knows the address can still start an empty box of their own there and fill it, seeing nothing of anyone else's. Set `RELAY_KEY` (the Cloudflare Worker) or `EODB_RELAY_KEY` (`relay.mjs`, `serve.mjs`) to let only the holder of that key start new boxes. Removing a device changes the space key, so the space moves to a new box the removed device cannot open.
- **A person's own cloud takes new spaces only from them.** "My cloud" (`inbox-worker.mjs`) is one person's, and its address is in every form link, so a stranger cannot start a box there or leave a pairing drop. Connecting the cloud makes the owner's key from the connection code and keeps it inside that space; nothing is typed. Another space of theirs asks for it under Backup routes, where the connection code can be pasted; a headless or server node takes the setup secret as `--relay-key`. Spaces already syncing there, shared ones included, carry on without it. A cloud already set up keeps its program, and so stays open to new boxes, until it is set up again.
- **What boxes do not do.** Whoever holds a space's pass can put into its box: every linked device, view-only mirrors too (a mirror must publish its own grant and box key), and a removed device into the box from before its removal, which is where the others are told the new key. Junk there does not stop them getting the key (tested), though it costs them downloads. A real entry it writes there can reach one that has not moved yet, and stays there marked as not counted, as it did before this change. Closing a box for good would need a signature from the space's maker that the relay checks; that is not built. Nothing limits how much one box holds or how many are started. A pass is made for one address, so the same relay reached by two addresses holds two separate boxes, which meet only through a device that has both as routes. A file link is served the first thing put under its file's name, so on a relay whose memory has just been emptied (`relay.mjs` keeps nothing over a restart) someone holding the link could put junk there first and break that link.
- **Joining.** Opening a link on another device (or an incognito window) receives the founder's frame, schema and grants first, then takes its own grant from the invite key in the link. It never makes its own account, so everything it writes counts under the founder's account key.
- **Enforced on receipt.** Everything arriving from a route enters the log only if it counts (signed by a key the account granted); anything else waits in quarantine. Files are accepted only if their bytes hash to their name.
- **Stop sharing** revokes the link's invite. Devices already admitted lose their grants with it (revocation is strict, no time cut yet).

Try it with real separate browsers:
```
node app/relay.mjs 8853                       # a blind relay (memory only)
cd app && python3 -m http.server 8852         # serve the page
```
Open `http://127.0.0.1:8852` in a normal window, go to Pharos log, Create a share link, copy it, and paste it into an incognito window or another browser. In incognito the guest's local copy is discarded when the window closes (rejoining makes a new device); the founder's copy stays.

Tested: 12 Node tests against a real HTTP relay with fully separate storage per space (two spaces share nothing but the link), and in a real browser between two origins (`127.0.0.1` and `localhost`: separate storage, no shared state). **Not tested: actual incognito windows, other browsers, or a relay across a real network.** Limits: relay is in-memory and single-process; every member with the link can read everything (there are no per-person read scopes yet); two routes only if you run two relays; direct browser-to-browser (WebRTC), a shared folder and a file passed by hand are not built.

### Switching a deployed Cloudflare relay to boxes
Until these steps the deployed relay serves everything to anyone who knows its address.
1. Two things first. Check that `app/.assetsignore` is in what you deploy: `wrangler` publishes the whole of `app/` as public files. And land the large-file sync fix first: the new boxes start empty and are filled again, and as the engine is now, one file the relay refuses for its size stops every later file on that route from being sent or fetched, while the route still shows as working.
2. In `cloudflare/`, run `npx wrangler d1 migrations apply eodb --remote`, then `npx wrangler deploy`. The Worker closes at once; there is no half-open period.
3. Devices take the new app on their next load. Update headless and server nodes. A device held on an earlier version stops syncing until it updates; it loses nothing.
4. Open the app once on the device that made each space. It sends the space's history into the new box, and each device sends the files it holds. Join links and file links made before keep working.
5. Optional, so that strangers cannot start boxes: `npx wrangler secret put RELAY_KEY` with a long random value (`openssl rand -hex 32`). Boxes that exist carry on without it. A new space, or removing a device, makes a new box: the app then asks for the key under Backup routes, and the other devices wait until it is entered. A headless or server node takes `--relay-key` and gives it to the first relay in `--routes`.
6. Optional and not reversible, to free space once every space has done step 4: `npx wrangler d1 execute eodb --remote --command "DELETE FROM objects WHERE name NOT LIKE 'blob/%'"`. Nothing can read those rows any more; the shared files left in the table still open from their links.

One case needs linking again: a device that stayed through a device removal made before the switch, and has not synced since. The app tells it that nothing from the space's maker has arrived. Not tried against a deployed Worker: the tests run `cloudflare/src/index.js` with SQLite playing D1.

### A cloud of your own (My cloud)
Its relay has the same boxes. A cloud set up before this keeps serving everything to anyone who knows its address until it is set up again (or its code is uploaded again). Until then the new app still syncs with it: where the browser will not send a pass to it, the app asks the old way. It makes its own tables, so there is no migration to run. What it held before stays stored (and counts in what it says it uses) but can no longer be listed or read, apart from a shared file by its link. Setting `RELAY_KEY` on it works as above.

## Mailbox route
`mailbox:<url>#<token>` is a second kind of route (after `relay:`), for a mailbox server (`app/mailbox/mailbox.mjs`, with a Linux deploy kit in `app/deploy/mailbox/`). It adds CORS (`--cors`), a token from the environment, a refusal to read oversized uploads, and a start-up fix for symlinked paths to the original server file (six marked changes; provenance in the file header). File objects are named by a **keyed hash per space** (`blob/<hmac>`): two spaces on one server never collide, and the server cannot see file hashes. Tested in Node against the real server (10 tests) and in a real browser across two origins (cross-origin PUT with preflight and bearer token, private reads, both directions, files). Not tested: a real server behind Cloudflare.

## Reticulum route
`reticulum:<destination hash>` is a third kind of route, through a local Python bridge (`app/reticulum/`). Tested in Node against two real Reticulum instances on one machine; not tested over radio or a second host. Details and limits: `app/reticulum/README.md`.
