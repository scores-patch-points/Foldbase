# foldbase.org Matrix server

A small Synapse server whose job is **introductions and short-lived accounts**, not storage (`foldbase-transport-addendum.md`, section 4, Matrix; decided 2026-12-11). Built 2026-12-11.

| | |
|---|---|
| Server name (permanent) | `foldbase.org` (accounts look like `@name:foldbase.org`) |
| Address | `https://matrix.foldbase.org` (A and AAAA records at Squarespace; the website records were not touched) |
| Machine | Hetzner Cloud `matrix`, CPX12 (1 vCPU, 2 GB, 40 GB), Helsinki, Debian 13; $11.59 a month excluding VAT with its IPv4; no paid backups; project "Default", firewall `matrix-fw` |
| Software | Synapse (Element's package source), PostgreSQL, Caddy (TLS), coturn (TURN) |
| Federation | **off**: the server-to-server API is not served. Turn it on later by serving it and adding a DNS record; the server name needs no change |

## Open to the internet
TCP 22 (key login for `admin` only), 80 and 443 (Caddy), 3478 TCP and UDP (TURN), UDP 49152 to 50151 (TURN relay). Everything else is dropped by the Hetzner firewall. Caddy passes only `/_matrix/client/*` and `/_matrix/media/*` to Synapse; federation, keys and admin paths answer 404.

## What it keeps, and for how long (ceilings are the owner's policy, set in `90-foldbase.yaml` and `sweep.json`)
| What | How long | How |
|---|---|---|
| Messages in any room | 7 days | Synapse retention, purge every 6 hours (state events and a room's last message stay) |
| Uploads (sealed replies, form definitions, files in transit) | until delivered, else 7 days since last use; at most 1 GB held per account | `foldbase_transit.py`, `media_retention` |
| Throwaway accounts named `form-…` | 7 days, then deactivated with erase; their rooms purged; their uploads deleted | nightly `sweep.py` (03:17 UTC); never admins, never an account that owns a form (an inbox), never a room named `Form` |
| Devices not used | 2 days | `delete_stale_devices_after` |
| Address records | 10 minutes (1 day until deployed); each device's last address stays with it until it is unused for 2 days | `user_ips_max_age` |
| Logs | web server: no requests (until deployed, a request it could not pass on is in its error log, with the address); Synapse and system: warnings only, in memory, 1 day | |
| TURN credentials | 1 hour each | made by Synapse from a shared secret |

What stays after a sweep: a deactivated-account row with its creation time, and the form rooms of live inboxes. Nothing on this server is a backup; it can be rebuilt from this folder.

## Rebuild
1. Create the server and firewall (ports above); then `ssh root@<ip> 'sh -s' < 01-base.sh`.
2. `scp -r . admin@<ip>:matrix-deploy`, then `sh 02-lockdown.sh` as admin (after proving `ssh admin@<ip>` works).
3. Point `matrix.foldbase.org` at the server, then `sh 03-install.sh`, then `sh 04-sweeper-account.sh` (makes the cleanup's admin token; the admin-mint secret exists only while it runs), then `sh 05-check.sh`.

## Transit storage, the cold store and key rotation (added 2026-12-11)
The owner's rules are in `foldbase-transport-addendum.md` section 7. In short: 1 GB held per account, a delivered upload is deleted, a 500 GB pool, and a full pool means "connect live".

| Piece | File | What it does |
|---|---|---|
| Transit rules | `foldbase_transit.py`, `95-transit.yaml`, `07-transit.sh` | per-account limit of held bytes; refuses everything when the full flag is set; `POST /_synapse/client/foldbase/delivered` deletes received uploads |
| Offload job | `offload.py`, `foldbase-offload.service/.timer` | every 6 hours: copy uploads older than 24 h to the cold store, remove the local copy, drop cold copies Synapse no longer lists, write an encrypted backup (database and secrets, newest 3), set or clear the full flag. Counts only in the log |
| Cold store, far end | `hyphae-setup.sh` | one account that can only transfer files into one folder it cannot leave, a key that works only from this server, optionally a fixed-size partition (`COLD_IMAGE_SIZE=500G`) |
| Cold store, this end | `06-offload.sh`, `foldbase-sshfs@.service`, `foldbase-gocryptfs@.service` | an encrypted view (gocryptfs) over the far folder (sshfs); Synapse's own file provider copies new uploads in and reads missing ones back |
| Keys | `offload-keys.sh` | `rotate-store` (new key; the old store drains as uploads are delivered or expire, then `retire`), `rotate-ssh`, `rotate-turn`, `rotate-secrets`, `rotate-sweeper`, `escrow`, `housekeeping` (daily), `status` |

Order on a fresh machine: `06-offload.sh`; on the far machine `COLD_IMAGE_SIZE=500G hyphae-setup.sh install <this server's public key> <this server's address>`; copy the far machine's host key into `/etc/foldbase-offload/known_hosts` from a machine you trust and write `remote.env` (`COLD_HOST`, `COLD_PORT`, `COLD_USER`); put the owner's public key in `/etc/foldbase-offload/escrow.pub`; then `sudo offload-keys init`. Then `07-transit.sh`.

Rehearsed on 2026-12-11 against a stand-in on this server (loopback sshd with the same chrooted account, a 1 GB partition): copy on upload, offload, serving from the cold store, ciphertext at the far end, rotating the store key and retiring the old store only after delivery, rotating the SSH key with the far side adding and removing keys, rotating the relay secret while both work, rotating the cleanup token, the store being unmounted (nothing written locally, uploads still accepted), and the full flag. 30 checks passed in the final run, after fixes (one of them, the cleanup-token rotation, had a test that matched its own error text; the rotation was then fixed and checked by hand twice). **Not tested:** the real far machine (its sshd, its disk, the network between them), and a cold store holding hundreds of gigabytes.

## Known limits and gaps
- Typed gaps (owner's policy, not measured): the 7-day ceilings, the TURN quotas (`turnserver.conf.tmpl`), the sign-up limits.
- Inboxes are recognised by owning a form, not by name. Naming them `inbox-…` in `forms-matrix.mjs` would make that explicit.
- TURN over TLS (port 443 or 5349) is not set up, so a network that blocks UDP and odd TCP ports still cannot use it.
- No monitoring, no off-site backup (by design: there is nothing to keep). Automatic security updates reboot the machine at 04:30 UTC when needed.
- The test suite for the cleanup uses a fake admin API (`test/matrix-sweep.test.mjs`); it was also run for real on this server on 2026-12-11.
