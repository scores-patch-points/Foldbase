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

- **First:** add `--to second.example.org:443` and take `--sites` away. It then cannot be asked for a site at all. Gmail still goes through it.
- **Second:** `--sites --from <the first's public address> --origin https://foldbase.org`, on its own HTTPS name, access logs off, its proxy setting `X-Real-IP`. It answers nobody else. Sites see its address, so complaints come to its owner.
- **App:** `window.EODB_PIPE_SECOND = 'wss://second.example.org/pipe/'` in `app/pipe-address.js`. Web sites and Feeds then use both. If either is down the page says so; it never goes on with one.

## Install on hyphae
1. Add a DNS record: type A, name `pipe`, in `hyphae.social`, pointing to the server.
2. Copy `app/pipe/server.mjs` and this folder's `pipe.service`, `nginx-pipe.conf`, `install.sh` to one folder on the server.
3. `sudo ./install.sh`, then `sudo certbot --nginx -d pipe.hyphae.social`.
4. Check: `https://pipe.hyphae.social/health` says `ok`.

The app's address for it is in `app/pipe-address.js`. The one with `--sites` is `EODB_PIPE_WIDE`, in the same file: since 25 Dec 2026 at `wss://matrix.foldbase.org/pipe/` (service `pipe`, port 8794, `handle_path /pipe/*` in the Caddyfile with `header_up X-Real-IP {remote_host}`). Serve the app from somewhere else, never from this machine: whoever
serves the setup page could change it, and then the sealing protects nothing. To take the pipe down: `systemctl disable --now pipe` and remove the site.

To Cloudflare every browser setup appears to come from this one address, so its limits on new accounts may refuse people if many sign up at once. The
desktop app and the setup command are not affected.
