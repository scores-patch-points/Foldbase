# The blind pipe

`app/pipe/server.mjs` lets `app/cloud-setup.html` set up a person's own inbox from a browser. It carries bytes the browser has already sealed (TLS) to `api.cloudflare.com:443`, and nowhere else. **In use since 23 Dec 2026 at `wss://hyphae.social/pipe/`** (service `foldbase-pipe`, port 8796, a `location /pipe/` in that site with `access_log off` and `error_log /dev/null crit`). The steps below are for putting one on its own name.

- **It cannot** read the temporary account key or the claim link, or change what is installed. The browser checks Cloudflare's certificate itself.
- **It can** see a visitor's address, when they connected and how many bytes moved; and it can refuse to carry them.
- **Not protected:** whoever serves the app's pages could serve altered ones, which could read anything. The pipe changes nothing about that.
- It writes no log. Limits are typed in, not measured.

## Install on hyphae
1. Add a DNS record: type A, name `pipe`, in `hyphae.social`, pointing to the server.
2. Copy `app/pipe/server.mjs` and this folder's `pipe.service`, `nginx-pipe.conf`, `install.sh` to one folder on the server.
3. `sudo ./install.sh`, then `sudo certbot --nginx -d pipe.hyphae.social`.
4. Check: `https://pipe.hyphae.social/health` says `ok`.

The app's address for it is in `app/pipe-address.js`. Serve the app from somewhere else, never from this machine: whoever
serves the setup page could change it, and then the sealing protects nothing. To take the pipe down: `systemctl disable --now pipe` and remove the site.

To Cloudflare every browser setup appears to come from this one address, so its limits on new accounts may refuse people if many sign up at once. The
desktop app and the setup command are not affected.
