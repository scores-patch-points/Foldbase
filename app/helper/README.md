# Helper node

A device you own that stays on and holds **locked pieces** for your networks: the dead drop of `../NODE-ROLES.md`. It is `../mailbox/mailbox.mjs`, the store the app already reaches as a `mailbox:` route, started locked down. A courier (carrying between two places) and a live relay (`relay.mjs`) are not part of it.

**It holds no key to your content.** No space key, passphrase, identity or join link is given to it, and it loads no code that opens a space. It can see object names, sizes and times. It has two secrets of its own: the **store token** (whoever has it can list, read, add and remove pieces; it travels inside any share link that names this route) and a key it uses to encrypt the pieces a second time on its disk.

## One device
Needs Node 18.17 or newer already on it. Linux needs systemd.

| | install | remove |
|---|---|---|
| Linux | `sudo sh app/helper/install.sh` | `sudo sh app/helper/install.sh --remove` |
| macOS (as yourself) | `sh app/helper/install.sh` | `sh app/helper/install.sh --remove` |

- Linux: a system service run by its own user `foldbase-helper`, sandboxed by systemd; starts at boot.
- macOS: a launch agent of your own. **It starts when you log in, not at boot.** It is not sandboxed: it runs as you.
- `--remove` keeps the token and what was stored, so installing again carries on. `--remove --purge` deletes them.
- `--route` prints the line the app uses: `mailbox:http://<device>:8792#<token>`. Treat it as a password.

## Your devices, from your own computer
Copy `devices.example`, list the devices, then:

```
node app/helper/enrol.mjs --list ~/helpers.txt            # dry run: looks at each listed device, changes nothing
node app/helper/enrol.mjs --list ~/helpers.txt --apply    # installs or updates
node app/helper/enrol.mjs --list ~/helpers.txt --only nas --remove --apply
```

Only listed devices are contacted. Nothing is scanned or discovered. ssh is run so that it never asks for or tries a password and refuses a host you have not already accepted, so set up each device's key first (`ssh user@device` once by hand). On Linux the ssh user is root or has password-free `sudo`.

A device that was off is reported `offline` and picked up by the next run; one already up to date and running is left alone; one that stopped running is installed again (its token and pieces stay). To make that automatic while you are on your own network, add a timer yourself, for example in `crontab -e`:

```
*/30 * * * * /usr/local/bin/node /path/to/Foldbase/app/helper/enrol.mjs --list /path/to/helpers.txt --apply >> /path/to/enrol.log 2>&1
```

A timer installs whatever is in that checkout, and needs an ssh key it can use without asking you. It contacts the listed addresses from whatever network the computer is on; ssh's host check stops it installing on a stranger's machine that has the same address.

## Limits (per device, in the list or on `install.sh`)
| list | install.sh | default | what happens at the limit |
|---|---|---|---|
| `disk=` | `--disk-mb` | 5000 | no more is stored (each object counts as whole 4 KiB blocks, plus one) |
| `memory=` | `--memory-mb` | 256 | Linux: systemd `MemoryMax` (needs the memory cgroup, off by default on some Raspberry Pi systems). Both: the helper ends and is started again |
| `daily=` | `--daily-mb` | 2000 | refused, then connections dropped, until midnight UTC. A refused upload already on its way still counts, so a day can end a little over |

Also fixed: 8 MiB an object, 16 connections. It writes one line when it starts and nothing about who calls (the system's own firewall or journal settings are yours).

## From where it answers
Only private and loopback addresses, unless that device says `public=yes` (`--public`). On Linux systemd refuses the others too. A Tailscale or other range is added with `allow=100.64.0.0/10`.

This looks at the address a connection **arrives from**. A reverse proxy or tunnel on the same device makes everyone arrive from itself, so it opens the helper to whoever the proxy serves. `public=yes` only stops refusing: it opens no router port. The helper speaks plain HTTP, so the token can be read by others on the same network and must not cross the internet without HTTPS in front.

## Using it from the app
For a space you made from a shell: `foldbase add-place "mailbox:http://nas.local:8792#<token>" --write`, then `foldbase link`. A node can also start with it (`node app/headless.mjs --routes "mailbox:..." ...`), or a copy of the page can name it (`window.EODB_ROUTES` in `app/config.js`). The app's screens have no box for typing a route like this.

**Devices you linked before you added it do not pick it up**: the engine does not take a private or local address from the log. Give them a new link. A page served over **https** (foldbase.org) cannot call a plain-http device on your network: browsers block it.

## What can be a helper
Something that runs Node under systemd or macOS: a Linux board, a NAS or router that allows it, a mini PC, an old laptop. Smart plugs, bulbs, cameras, speakers and TVs generally cannot, even ones you own.
