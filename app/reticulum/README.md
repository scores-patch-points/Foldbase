# Reticulum as an eodb route

A route `reticulum:<32-hex destination hash>` lets spaces sync over [Reticulum](https://reticulum.network) (`pip install rns`): addresses are hashes of keys (no IP, no DNS), and the same space can span LoRa, Wi-Fi and an internet tunnel. It is a second layer of encryption under eodb's own: every segment is AES-256-GCM sealed (`sealedCarrier`) before it reaches Reticulum.

```
engine - sealedCarrier - directCarrier - tcp (loopback) - bridge.py == Reticulum Link == bridge.py - tcp - directServer (store)
         (app/net.mjs)   (app/direct.mjs) (app/tcp.mjs)    connect                        serve        (app/reticulum/serve.mjs)
```

`bridge.py` is the whole Reticulum seam. It moves length-prefixed frames, byte for byte, and reads none of them; eodb imports nothing from Reticulum, and Reticulum knows nothing of eodb. Each frame is one `RNS.Resource` (reliable, chunked, retried), not a bare Packet.

## Use
```
# the machine that holds the store (reachable by hash, no open port needed)
node app/reticulum/serve.mjs --rns-config ~/.reticulum --identity ~/.eodb/rns-identity
#   {"route":"reticulum:ba8981b9..."}        <- put this in a share link

# every machine that joins: a local bridge, then a normal node
python3 app/reticulum/bridge.py connect --listen 127.0.0.1:7770
node app/headless.mjs --dir ./d --passphrase "$PW" --join "eodb-join:1:..."
```
`?bridge=host:port` on the route, or `EODB_RNS_BRIDGE`, names a different local bridge. `--allow <identity hex>` (serve) with `--identify` (connect) admits only listed identities. Reticulum interfaces (LoRa/RNode, AutoInterface, TCP, I2P) are configured in the usual `~/.reticulum/config`, not here.

## Licence of what this runs
What comes over Reticulum is never used to make AI training data, and Elinor does not read it. (Foldbase's own pages carry `<meta name="foldbase-reader" content="never">`, and the desktop app's Browse refuses to hand such a page to Elinor: `desktop/page-text.cjs`, tested in `app/test/radio.test.mjs`.)

`rns` and `lxmf` are under the Reticulum License (MIT-style, read 2026-12-09 from the project's LICENSE), with two conditions: they may not be used in any system that includes, among its functions, the ability to purposefully do harm to human beings, and may not be used, directly or indirectly, in creating an AI, machine-learning or language-model training dataset, including any use that contributes to the training or development of such a model. Foldbase is not used for AI training (the owner, 2026-12-09), so this stays an optional dependency: nothing in the repo or any package carries them. They are fetched only when a person turns radio on and says yes to the licence (below), and the Python side is only run then. The word "indirectly" is the part to respect: keep data that travels over Reticulum out of any training set. This is not legal advice.

## Turning radio on (`radio.mjs`)
- Headless node: `--radio --reticulum-licence yes [--rnode <port> --region eu868] [--read-for <your device's LXMF address>]`. Without the yes it prints the licence and stops. `--radio off` removes it all, the yes to the licence too.
- `serve.mjs --radio --dir <dir> [--reticulum-licence yes]`: the same fetch, rns only.
- Desktop app: Settings > Copies and files > Radio (LoRa). The browser and the Android app say it is not there.
- The fetch: a venv in `<dir>/.foldbase-rns`, `pip --require-hashes --only-binary=:all:` with the exact versions and sha256 in `rns-pins.json` (rns 1.6.2, lxmf 1.3.2 and their dependencies, read from pypi.org 2026-12-25). Needs Python 3.11 or newer on the computer.
- Settings live in `<dir>/.foldbase-rns/rns/config`, never `~/.reticulum`. A named radio gets its settings there; only EU 868 is preset (869.525 MHz, SF9, 125 kHz, 25 mW, airtime held to 1%). With none named, the config has no interfaces and the daemon only joins a Reticulum already running on the computer (`--require-shared`), or stops.
- Pip and the daemon run with none of the person's `PYTHON*` or `PIP_*` settings, so nothing on `PYTHONPATH` stands in for the checked copy. The daemon announces with no name, but under a fixed address, about every 15 minutes.
- Status (printed every 5 min, and on the Settings card): interfaces, bytes each way, airtime where an RNode reports it, last heard.
- Reading a page: a home node with `--read-for` answers `read <url>` from those addresses only, and that is all they may ask (unless also on `--bot-allow`). It fetches with `fetchurl.mjs` (no private addresses, checked again when dialled), keeps the words (at most 4 KB), and sends them back as `[id i/n]` LXMF pieces of at most 280 bytes; `id` is from the address, so a late piece of another read is not mixed in. One page at a time per device, and about 5 KB of words an hour for the whole node (EU 868's 1% airtime; not measured on air). It keeps no copy and logs no address. Anyone else on `--bot-allow` is told no; strangers get nothing.
- `reticulum:` sync routes still need `bridge.py connect` started by hand; run it with `<dir>/.foldbase-rns/venv/bin/python`.

Tested (2026-12-25, one Mac, load 30-110): `app/test/radio.test.mjs` 9/9 (test 6 run apart, with `EODB_RNS_WHEELHOUSE` naming wheels fetched from pypi.org: they install under the pins and import). `app/test/radio-rns.test.mjs` 1/1 (rns 1.6.2, lxmf 1.3.2, Python 3.15.2): two instances over a loopback link held to 2000 bit/s each way (`app/test/pace-link.mjs` in a PipeInterface). 846 bytes of words came back in 4 pieces; 5.7 KB crossed the link both ways; 270 s, mostly finding the path. One run.
After the review fixes it failed twice, at load 135-200: the device took 148 s and 343 s to learn the home node's address, and the test's 360 s ran out before any page was read. Not yet run at lower load, so not known whether a change caused it.
Found: rns 1.6.2's `force_shared_instance_bitrate` cannot stand in for LoRa. Below 62,500 bit/s it leaves the interface MTU unset (`Interface.optimise_mtu`), and the first packet in kills the client (`TypeError` in `Transport.preprocess_inbound`). Seen once at 2000 bit/s.
Not tested: any real radio; the desktop card in the app; headless `--radio` fetching from pypi.org (the refusal is tested, the fetch from a local folder is tested).

## The first connection to a new address can take minutes, once
Reticulum 1.6.1 makes every new address do a one-time proof-of-work before it may announce (`Transport.DESTINATION_VALUE`, 25.0), and nobody can find the address until it is done. Exploratory, one machine, loopback, Python 3.15, 2026-12-09, a fresh address each time: the first dial took 2 s (once), 17 s, 19 s, 28 s, 129 s, and three times it was still working at the bridge's 30 s dial limit, which answered "no path". Reticulum keeps the finished stamp by address in its storage folder, so it is paid once per identity: with the same identity and folder the next dials took 0.42, 0.44, 0.45 and 0.52 s.

So the address has to survive a restart. `serve` now keeps its identity in the `--rns-config` folder it was given (`eodb-identity`, private key, owner only), or in `--identity FILE`, and says while it waits ("announced: the one-time proof-of-work took N s"). With neither, the address is new on every start, so it waits every time and a route made from it stops working at the next restart: `serve` says that too, and nothing is written to the person's own `~/.reticulum`. A first-ever dial can still answer "no path" (the `connect --timeout` of 30 s is shorter than a first stamp can take): it now says to try again shortly, and the engine's route memory does. Test 7 checks that the address survives a restart.

## Tested (`app/test/reticulum.test.mjs`, `rns` 1.6.1, one machine)
Run: `EODB_RNS_PYTHON=<python with rns> node --test --test-force-exit app/test/reticulum.test.mjs` (`--test-force-exit` so a dead link fails at the 60 s test timeout instead of holding the process open).

Falsified (2026-11-28): each mutant was applied, the suite run, the file restored. Bridge drops every frame from the link -> test 1 fails (timed out after 60 s). Sealing removed from `sealedCarrier` -> test 1 fails (plaintext seen at the far store). Adapter ignores the bridge's refusal -> test 3 fails. Route gate bypassed (engine dials every announced locator) -> `route-policy.test.mjs` test 2 fails (13 connections reached the bait listener).

Two separate Reticulum instances joined by a loopback TCP interface; the real bridges; eodb's own engine: a founder shares, a joiner reads the founder's entry, and the serving store holds only ciphertext. A route with no bridge, and a destination nobody announced, fail with a stated reason. With `rns` absent the two bridge tests skip with `rns-absent`.

## Video (`app/reticulum/bench-video.mjs`; exploratory, one run, 2026-11-28, one machine, Reticulum over a loopback TCP interface)
H.264 clips (640x360, ffmpeg testsrc2) added to a space by a founder and synced to a joiner; every copy hashed back equal and decoded with no ffmpeg error.

| clip | MB | direct:tcp arrive s (x realtime) | reticulum arrive s (x realtime) | reticulum publish s |
|---|---|---|---|---|
| 10 s @ 800k | 1.14 | 0.33 (30) | 0.66 (15.2) | 13.0 |
| 30 s @ 2M | 7.82 | 1.97 (15.2) | 3.57 (8.4) | 34.1 |
| 60 s @ 2M | 15.65 | 4.07 (14.7) | 6.87 (8.7) | 21.2 |
| 120 s @ 2M | 31.2 | 11.39 (10.5) | 13.49 (8.9) | 13.2 |

Read it this way: a file is ONE sealed object, so playback can start only once the whole file has arrived; "x realtime" is clip length over arrival time, not a streaming rate. Publish includes the first dial (path request and Link setup), which varied 13 to 34 s across runs. Before parts were added, a 15.7 MB clip never arrived: one frame of it exceeded the bridge's 16 MiB cap. The adapter now sends objects in 1 MiB parts (`?mtu=` to change), and the 31 MB clip crosses. Falsifier for the table: a clip whose received hash differs or that ffmpeg cannot decode (the script exits 1). Loopback numbers say nothing about LoRa: at LoRa rates (hundreds of bytes per second to a few kB/s) a 1 MB clip takes minutes to hours; video belongs on the Wi-Fi/TCP/I2P segments of a Reticulum network.

## Using the Reticulum a person already runs (shared instance)
Started without `--rns-config`, `bridge.py` and `lxmf_bridge.py` use `~/.reticulum`. If `rnsd`, Sideband or MeshChat is already running there, they ATTACH to it and use every interface it has (Wi-Fi discovery, TCP hubs, an RNode radio). `--require-shared` makes that a requirement: with no running instance the bridge exits 3 and says what to start. Each bridge logs `instance: attached | shared-host | standalone`. Tested (`reticulum.test.mjs` 4-5): two real `rnsd` daemons, both bridges attached, a space synced through them; and the refusal. Not tested: Sideband or MeshChat as the host (rnsd stands in for them); on Android apps are sandboxed, so Sideband's instance is likely not reachable by another app.

## LXMF: store-and-forward sync, and the phone as a remote control
`lxmf_bridge.py` is one daemon per node with its own LXMF address (the message layer of Sideband, MeshChat and NomadNet). Route: `lxmf:<a member's LXMF address>?tag=<32 hex>`, taken only from a share link (`route-policy.mjs` refuses it from the log). The tag is a secret (`newLxmfTag()` in `app/tcp.mjs`); a daemon stores an object only if it carries a tag the node holds, a valid signature, and fits the limits (`--max-object` KiB, `--max-store` MiB). Objects go in 128 KiB parts (LXMF propagation carries 256 KB per message).
- **Many members.** A member's first contact introduces it (`eodb-hi/1`); the receiver sends everything the space holds. A newly stored object is forwarded once to every other known member, and create-only storage stops loops. Members reach each other through anyone.
- **Offline members.** With `--propagation-node <hash>`, objects for an offline member wait at an LXMF propagation node and are collected when it returns (`--sync-every`). Any LXMF propagation node works; `--propagation-node-enable` makes this daemon one.
- **Remote control.** `node app/headless.mjs ... --lxmf-bot --bot-allow <your LXMF address>`. From Sideband (or `lxmf_send.py`), message the node: `help`, `status`, `recent [n]`, `note <text>` (a paragraph in a "Notes from LXMF" document, attributed to the sender). It answers only listed addresses and is silent to everyone else. The commands are a fixed table: the first word must match exactly, and the rest is stored verbatim, never interpreted.
- **Signatures.** A message from a sender we have not yet heard announce is held, not accepted: the daemon asks for the sender's identity, verifies the same bytes again, and drops them after 120 s if it cannot.
- **Joining** over LXMF retries until the backfill arrives ("not published yet" until then); measured 37-73 s on loopback.

Tested (`app/test/lxmf.test.mjs`, `rns` 1.6.1, `lxmf` 1.3.1; four real processes on one machine: a propagation node and transport hub P, members A and B, an outsider O):
1. B joins A's space over LXMF; objects arrive in B's own store, ciphertext only on disk.
2. B's daemon is stopped; A writes; B restarts and collects the entry from P (16-22 s after restarting).
3. O, without the tag, sends objects to A: dropped, no new directory. An object over the size limit: refused.
4. An allow-listed client gets `status`, adds a `note` (an entry in the space, attributed), and an unknown command is named; a stranger reaches the node and gets no reply.

Run the whole app gate serially: `EODB_RNS_PYTHON=<python with rns, lxmf> node --test --test-force-exit --test-concurrency=1 app/test/*.test.mjs` (163/163, 192 s on 4 cores, 2026-11-28). In parallel, LXMF's proof-of-work stamps use every core and starve the Reticulum suite into timeouts; that is a finding about stamping, not a flaky test to retry.

Falsified (2026-11-28; each mutant applied, the suite run, the file restored): daemon accepts objects for a space it does not hold -> test 3 fails; daemon never collects from the propagation node -> test 2 fails (and 1, since every object goes through the node); bot answers anyone -> test 4 fails; no object size limit -> test 3 fails; the bridge's refusal without a shared instance broken -> reticulum test 5 fails. One mutant SURVIVED: disabling the bridge's post-start "not attached" check, because Reticulum 1.6.1 already raises before it; that line is marked in bridge.py as untested backup.

Bugs found while making these pass, all fixed: Reticulum logged to stdout and corrupted the bridges' machine-read first line (now stderr); announces sent before an interface was up reached no one (now repeated at 2, 5, 10, 20, 35 s and on each new client); LXMF fails a propagated message for good if the propagation node's stamp cost is not yet known (now held until its announce is heard); replies to a phone went through the propagation node that the phone never collects from (text now goes direct first).

## Not tested, not built
- True streaming (play while arriving): parts arrive in order, but the engine delivers a file only when complete. Not built.
- Any real radio or multi-hop path: no LoRa/RNode, no transport node, no second host. Frame sizes and latency over a slow link are unmeasured; a frame is one Resource with its handshake, which is likely costly at LoRa speeds. `politeCarrier`/`chunkedCarrier` are not composed here.
- Announce load as the network grows (the bridge re-announces every 900 s by default).
- The store is in memory (a restart empties it) and is a single serving peer, not a mesh of equals. Many-to-many is the next step: each node serving and dialing the others, with announced routes recorded as locator entries.
- `--allow` (bridge.py) is written but has no test.
- LXMF: no forged-signature test (an unverifiable message is held and then dropped, but no test forges one); no test with Sideband itself (`lxmf_send.py` stands in); propagation-node stamp costs at default (16) were fast here, slower on a phone; no measure of many members (only two plus an outsider).
- Python is required beside Node; a browser cannot dial this route itself. For the web app there is `mailbox-bridge.mjs`, below.
- The phone: no Python or Reticulum runs in a phone browser, and the Android app's radio is Bluetooth, not Reticulum. Not wired.

## For the web app: a bridge on this computer
A browser cannot open a Reticulum link, so `mailbox-bridge.mjs` runs on the same computer, holds the link, and speaks to the page as a mailbox (`app/carrier-http.mjs`, the same layer `rclone-bridge.mjs` uses):
```
node app/reticulum/mailbox-bridge.mjs --dest <32-hex hash of the store> --spawn --cors https://your-app-address
#   route (keep it private; shown once): mailbox:http://127.0.0.1:8854#<token>
```
`--spawn` starts the Python side (`bridge.py connect`) too. In the app, Settings > Backup & Sharing > Bridge on this computer: paste the route. The engine keeps it for this device only (`addLocalRoute`): it is never written to the log, put in a link or shown to another member, because they could not use a 127.0.0.1 address and the token is nobody else's. Deleting is not offered (the store is create-only).

Tested (2026-12-09). Against a stand-in for the Python side that speaks the same dial-and-frames protocol (`app/test/reticulum-mailbox.test.mjs`): the real adapter, the chunked carrier, the HTTP layer, the app's own mailbox client and engine (a founder writes, a joiner reads, the far store holds only ciphertext), the page card in headless Chrome, and each safeguard broken on purpose. And over REAL Reticulum (`reticulum.test.mjs` test 6; `rns` 1.6.2, Python 3.15.2, macOS arm64, two instances over a loopback TCP interface, one machine): a 3 MiB object put and read back through the bridge, arriving at the far store in parts.

The real run found a bug the stand-in could not: the first dial over a real mesh took 25 to 110 s (the path to the store has to be found) while the app's mailbox client gives up after about 5 s, so early calls aborted and then came back as 502. The bridge now dials at startup and keeps trying, and answers 503 "try again" at once while it is not connected; the page adds a bridge that is still connecting and says so. Reticulum's path discovery is slow and varies from run to run on this machine (test 1 alone took 5, 25 and 8 s; in whole-file runs it took 12 s and, more than once, over 57 s, past its 60 s limit; test 4 alone took 72 and 30 s). A first connection can take well over a minute. Test 5 needs no shared instance to be running, and on macOS a shared instance is one fixed local port, so test 4 now stops the ones it started.
