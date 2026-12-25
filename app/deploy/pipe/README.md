# The blind pipe

`app/pipe/server.mjs` lets `app/cloud-setup.html` set up a person's own inbox from a browser. It carries bytes the browser has already sealed (TLS) to `api.cloudflare.com:443`, and to `imap.gmail.com:993` so a person can read their Gmail with an app password. With `--sites` it also goes to public web sites (port 443 only, never an address inside a network), so Feeds can be read in a browser. Nowhere else. **In use since 23 Dec 2026 at `wss://hyphae.social/pipe/`** (service `foldbase-pipe`, port 8796, a `location /pipe/` in that site with `access_log off` and `error_log /dev/null crit`). The steps below are for putting one on its own name.

- **It cannot** read the temporary account key or the claim link, or change what is installed. The browser checks Cloudflare's certificate itself.
- **It cannot** read the app password, the mail or the articles.
- **It can** see a visitor's address, which host they asked for, when they connected and how many bytes moved; and it can refuse to carry them.
- **Not protected:** whoever serves the app's pages could serve altered ones, which could read anything. The pipe changes nothing about that.
- **With `--sites`** the sites see this server's address, not the visitor's. `--origin` stops other web pages from using it, not other programs; the limits are what stop those.
- `--origin https://appassets.androidplatform.net` is the Android app.
- It writes no log. Limits are typed in, not measured (`LIMITS` and `MAILBOX` in `server.mjs`): lines open at once in all and for each address, new lines in ten minutes, and how much and how long one line may carry. A line to a mailbox may carry more, since a person's locked copies go through it. IPv6 is counted by /64.
- A copy of Foldbase that runs on your own computer (desktop app, `serve.mjs`) carries its own lines and does not use this one.

## Caddy's own log
The site's name is in the address of the request. With no access log, Caddy still writes a request it could not pass on (the pipe is down or restarting) to its error log, with the person's address and the site's name. At the top of the Caddyfile: `{ log default { exclude http.log.error } }`. Not tried on a server.

## Two relays
With one relay, whoever runs it could match a person to a site. With two, the first sees the person and the second relay's name; the second sees the site and the first relay's address. **Only if different people run them**: one owner of both can put the halves together. Someone who watches both can too, by timing.

The app takes both from the list in `app/relays.mjs`, once it has relays of **two operators**. Today it has one, so there is one relay, as before.

- **The first is kept** on the device while it is listed, even when it is down; **the second** is drawn again for each page, always from another operator. A second that does not answer is replaced once by another; with none left, it fails. Never one alone.
- **A relay in both parts:** `node server.mjs --relays relays.mjs --me <its name> --origin https://foldbase.org`. A person can go through it only to another operator's listed relay; only those relays can go through it to a site, and nowhere else. Neither part can take more than three quarters of its lines.
- **It knows a listed relay by address**, looked up from its listed name every minute, IPv4 only. If a relay goes out from another address than its name leads to (a proxy, a second address), give that to the others with `--from`.

**Adding a second operator:** they follow [SECOND-RELAY.md](SECOND-RELAY.md). Check that it is really somebody else, with another hosting company, and that none of us has a login. Then, in this order:
1. Add `{ at: 'wss://their.name/pipe/', by: 'who runs it' }` to `app/relays.mjs`. Do not publish yet.
2. Our relay: put the new `server.mjs` and `relays.mjs` on it and run it with `--relays relays.mjs --me matrix.foldbase.org --to imap.gmail.com:993 --to api.cloudflare.com:443 --sites`. `--sites` still serves copies of the app that have the old list: until it goes, our relay can be asked for a site directly.
3. Publish the app. The other relays run their set-up line again.
4. When old copies are gone, take `--sites` away.

**What it does not do:**
- A first relay can refuse to go to some seconds, and so steer people to one it works with. The list is the protection.
- With few people, or by timing, either can still guess.
- Gmail, and our mailbox and pages, stay with our own server: it sees that a person is there, though not which sites they read.
- A person whose first relay is gone for good reads no sites until it leaves the list.

**By hand, for a copy of your own:** `window.EODB_PIPE_SECOND = 'wss://second.example.org/pipe/'` (or a list, `window.EODB_RELAYS`) in `config.js`. The relays then take `--to second.example.org:443` (first) and `--sites --from <the first's public address>` (second), or `--relays` as above. A copy with its own `EODB_PIPE_WIDE` and neither of these uses that one alone.

## Install on hyphae
1. Add a DNS record: type A, name `pipe`, in `hyphae.social`, pointing to the server.
2. Copy `app/pipe/server.mjs` and this folder's `pipe.service`, `nginx-pipe.conf`, `install.sh` to one folder on the server.
3. `sudo ./install.sh`, then `sudo certbot --nginx -d pipe.hyphae.social`.
4. Check: `https://pipe.hyphae.social/health` says `ok`.

The app's address for it is in `app/pipe-address.js`. The one with `--sites` is `EODB_PIPE_WIDE`, in the same file: since 25 Dec 2026 at `wss://matrix.foldbase.org/pipe/` (service `pipe`, port 8794, `handle_path /pipe/*` in the Caddyfile with `header_up X-Real-IP {remote_host}`). Serve the app from somewhere else, never from this machine: whoever
serves the setup page could change it, and then the sealing protects nothing. To take the pipe down: `systemctl disable --now pipe` and remove the site.

To Cloudflare every browser setup appears to come from this one address, so its limits on new accounts may refuse people if many sign up at once. The
desktop app and the setup command are not affected.
