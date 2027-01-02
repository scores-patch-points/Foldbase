# The relay on our own server

`app/relay.mjs` with a folder to keep things in (`app/relay-disk.mjs`), at `https://matrix.foldbase.org/relay`. It holds sealed bytes and cannot read them. A restart loses nothing; a box nobody uses for 30 days goes.

1. Copy the files listed in `FILES` from `app/` to `/opt/foldbase-relay/`, keeping their folders: `tar -C app -cf - -T app/deploy/relay/FILES | ssh <server> 'tar --no-same-owner -xf - -C /opt/foldbase-relay'`. Keep the version before beside it.
2. Install `relay.service` as `/etc/systemd/system/foldbase-relay.service`, then `systemctl daemon-reload && systemctl enable --now foldbase-relay`.
3. In Caddy, inside the site: `handle_path /relay/* { reverse_proxy 127.0.0.1:8854 }`. `caddy validate`, then reload.
4. Check: `https://<host>/relay/health` says `ok`.

**What people get here: 300 MB each** (`EODB_POOL_MB`), all their devices and spaces together. What they bring themselves has no limit. `EODB_RELAY_MB` is for everyone together and is a matter of the disk: memory holds only where each object lies. Look at `df` for the disk `EODB_DIR` is on before setting it.

Tests and trials must not fill it: a browser a program drives never uses our relays unless it sets `window.EODB_LIVE=true` (`TRIAL` in `app/index.html`).

## The one at hyphae.social

The same relay, behind nginx. Since 2027-01-01 its code and what it keeps are in `/mnt/work/foldbase-relay` (that server's root disk is for the system only), set by `hyphae.conf`, which is `/etc/systemd/system/foldbase-relay.service.d/new-code.conf` there. To update it, copy the `FILES` into `app/` there and restart `foldbase-relay`.

nginx needs a place of its own for the notices ("something new"), or devices ask again and again instead:

```
location = /relay/watch {
    proxy_pass http://127.0.0.1:8853/watch;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_read_timeout 90s;
    access_log off;
}
```
