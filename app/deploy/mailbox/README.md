# Deploying the mailbox carrier

The mailbox (`app/mailbox/mailbox.mjs`) is a dumb pipe for the app's sealed segments and files: list, get, create-only put. Objects are sealed by the app before they arrive and encrypted again at rest under a server key. This folder is a kit for putting it on a Linux server with systemd. **Nothing here has been run on a real server**; the installer was tested only against a temporary directory prefix, and the server itself in Node tests and a real browser.

## What you decide
- **Quota.** `--quota` is set to 1 TB in the unit. Keep it below the free space of the disk it writes to (a quota larger than the disk cannot be enforced and can fill a shared disk).
- **Hostname.** Use a dedicated name (for example `mail.example.org`), not the apex of a site that already serves other things.
- **Reads.** The unit runs with `--private`: listing and reading need the token too, so nobody who finds the host can list writer ids and sizes. The app holds the token anyway to write.
- **Token and key.** Both are generated on the server into `/etc/mailbox/env` (root-only, never printed, never on a command line). Back up `MAILBOX_KEY`: without it stored objects cannot be read.

## Steps (as root, on the server)
1. Node 18+ must be installed (`node -v`).
2. Copy this repository's `app/` folder to the server, then from `app/deploy/mailbox` run `sudo ./install.sh`. It creates the `mailbox` user, `/mnt/mailbox`, `/opt/mailbox/app/` (the files in `FILES`: `mailbox.mjs` and what it loads), `/etc/mailbox/env`, and starts the service on `127.0.0.1:8792`.
3. Give it a public address that shields the box. For Cloudflare Tunnel:
   ```
   cloudflared tunnel login
   cloudflared tunnel create mailbox
   cloudflared tunnel route dns mailbox mail.example.org
   ```
   and point the tunnel at the service. Either straight at `http://127.0.0.1:8792`, or (to keep an existing nginx as the edge) install `nginx-mailbox.conf` as a new vhost listening on `127.0.0.1:8081` and point the tunnel at that. Add the vhost only; touch no existing one. Run `cloudflared` as a service.
4. Check: `curl https://mail.example.org/health` answers, and `curl https://mail.example.org/v1/list` answers `401`.

## Using it from the app
Put the route in `app/config.js` (not committed; see `config.example.js`):
```js
window.EODB_ROUTES = ['mailbox:https://mail.example.org#<the token from /etc/mailbox/env>'];
```
A share link does not carry that token. It carries one made from it, which opens only that space's room: it lists, reads and adds there. The device that made the space keeps a second one that also removes. If a token leaks, edit `/etc/mailbox/env`, `systemctl restart mailbox`, add the route again and share new links.

A space that was already using this mailbox still has the mailbox's own token in its links and its log, which opens every space here. To end that: update the server first, change the token, then in each space take the route off and add it again.

## A winter store
`node mailbox.mjs --datadir /srv/winter --winter 30000000000` holds sealed pieces for accounts that are not yours, 30 GB at most. It needs `commons-winter.mjs`, `commons-member.mjs` and `commons-dmd.mjs` beside `gate.mjs`. It takes nothing for its first quarter hour or so, while it learns how much this computer uses its own disk, and then takes pieces while there is room beyond that. Anyone running Hyphae may use it. A sender pays in computing work: to join, then for each piece, more as the store fills, and twice as much for each doubling of what it holds above the usual space (`commons-member.mjs`). Nothing on it is public: a space sees only its own box, opened by a pass made from its key, and `/health` says only that it is up. You, running it, can still see names and sizes (never contents). Add it to a space as `mailbox:https://<your host>`. Holding a piece is not a promise to keep it for ever: the space counts it only while it can read it back.

### Giving back
A member with a store of its own offers it: `node app/headless.mjs ... --my-store https://my.example#<my store's token>`. A store it uses then leaves a piece there and reads it back each round; what reads back is taken off what the member counts as holding, so it may hold that much more before paying extra. The token goes only to the member's own store. A store that is checked must be on https, port 443, at a public address. It needs `commons-reciprocity.mjs` beside the others.

## Limits to know
- One quota for every space on the server: anyone with a link can fill it to 80%. The rest is for the devices that made the spaces.
- "Shuffle the bits on delete" overwrites the file and unlinks it. On cloud disks, snapshots and copy-on-write storage keep old blocks, so treat it as removal from the server, not as a guarantee against backups.
- `list` walks the whole object tree on every call; fine for a small store, to be cached or prefixed later.
- Cloudflare (or any front) sees object names, sizes, IP addresses and timing, never contents.
- Objects live on one disk on one machine: that is one replica, not durability. Spaces keep other routes and each device keeps its own copy.
