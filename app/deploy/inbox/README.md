# The blind inbox

`app/inbox/server.mjs` is a public drop box. Anyone can leave something at an address; only the inbox's owner can open it; it is shredded once the owner has saved it. **Nothing here has been run on a real server.**

## What it keeps, and what it could see
The server says both on its own front page, and publishes its counts at `/log`, one hour behind. In short:
- **Kept:** sealed items until collected (or 30 days), the address each was left at, the hour it came; per inbox a public key and a fingerprint of the owner's secret.
- **Never written:** visitors' IP addresses or browser names, and no request log (see the nginx file).
- **Could see, if changed to watch:** IP addresses, which address, exact times and sizes, and anything not sealed before sending. A changed server could serve a changed form page.
- The log shows what is recorded. It cannot prove that nothing else is.
- The log is hash-chained, but nothing outside the server keeps a copy of it, so the operator could rewrite the whole chain. Publishing each day's last hash somewhere you do not control would close that.

Do not promise more than this. Get legal advice before saying anything about subpoenas; deleting under a standing, published schedule is not the same as deleting after you have been told to keep something.

## Steps (as root)
1. Node 18+. Make a user `inbox`, folders `/opt/inbox` and `/mnt/inbox` (owned by `inbox`, mode 700).
2. Copy the files listed in `FILES` (the server and what it loads) from `app/` to `/opt/inbox/`, keeping their folders. From `app/`: `while read -r f; do install -D -m 644 "$f" "/opt/inbox/$f"; done < deploy/inbox/FILES`.
3. `/etc/inbox/env` (root-only, mode 600): `INBOX_OPERATOR_TOKEN=<openssl rand -hex 32>`.
4. Install `inbox.service`, then `systemctl enable --now inbox`.
5. Install `nginx-inbox.conf` as a new site with your hostname, add TLS, `nginx -t`, reload.
6. Check: `https://<host>/about` answers.

Turn off disk snapshots for `/mnt/inbox`. The host's own network logs are outside this server's control.

## The collector at home
A computer you leave on empties the inbox within seconds and passes everything to your other devices by the space's own routes:

    EODB_PASSPHRASE=... node app/headless.mjs --dir ~/foldbase-node --join "<your space link>" --collect --worker

To make a webhook address (anything posted to it lands in the space's **Inbox** table, and automations with that path run):

    EODB_PASSPHRASE=... EODB_INBOX_TOKEN=... node app/headless.mjs --dir ~/foldbase-node --inbox-server https://<host> --inbox-address payments

## Not built yet
Several addresses per inbox are supported, but there is no screen for managing webhook addresses. No cover traffic (dummy fetches). No sending from one space to another's inbox.

## Limits (typed in, not measured)
5 MiB a webhook, 5000 items or 500 MiB waiting per inbox, 30 sends per connection (an IPv6 line counts as one) per 10 minutes, 128 MiB held for sends on their way in, no CAPTCHA.
