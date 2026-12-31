# The relay on our own server

`app/relay.mjs` with a folder to keep things in (`app/relay-disk.mjs`), at `https://matrix.foldbase.org/relay`. It holds sealed bytes and cannot read them. A restart loses nothing; a box nobody uses for 30 days goes.

1. Copy the files listed in `FILES` from `app/` to `/opt/foldbase-relay/`, keeping their folders: `tar -C app -cf - -T app/deploy/relay/FILES | ssh <server> 'tar --no-same-owner -xf - -C /opt/foldbase-relay'`. Keep the version before beside it.
2. Install `relay.service` as `/etc/systemd/system/foldbase-relay.service`, then `systemctl daemon-reload && systemctl enable --now foldbase-relay`.
3. In Caddy, inside the site: `handle_path /relay/* { reverse_proxy 127.0.0.1:8854 }`. `caddy validate`, then reload.
4. Check: `https://<host>/relay/health` says `ok`.

What it holds is in memory too, so `EODB_RELAY_MB` stays well under the service's `MemoryMax`.

Tests and trials must not fill it: a browser a program drives never uses our relays unless it sets `window.EODB_LIVE=true` (`TRIAL` in `app/index.html`).
