# Carrier

A machine that stays on and carries sealed cells for people it does not know, for a few hours. It is the always-on end of the common carry (`../carry-store.mjs`): two calls, `POST /carry` and `GET /carry`. It holds no key, has no names or accounts, writes nothing about who calls, and cannot open or attribute what it holds. It is not the helper node of `feature/helper-node` (a store for your own networks, behind a token) and not the mailbox; it runs beside them.

## Install (not done by anything in this repo: you run it)
From a checkout on the server, as root:

    sh app/carrier/install.sh          # undo: sh app/carrier/uninstall.sh

It needs Caddy already answering for the host (`CARRIER_HOST`, default `matrix.foldbase.org`), with the line `matrix.foldbase.org {` on its own. It adds only a `handle /carry` block between markers. Caddy is restarted once. No firewall rule is added: it listens on 127.0.0.1 and is reached through 443.

## Switch and meter
    foldbase-carrier on | off | status

`status` shows totals for the day: bytes in and out, posts, takes, refusals, errors, cells held.

## Which carriers the app knows
`CARRIERS` in `../cover.mjs`. A copy of the app can name its own in `window.EODB_CARRIERS` (config.js), or `[]` for none. Shared traffic stays off until a person turns it on under Settings.

## Limits (defaults; set with the variables in install.sh)
| what | default | at the limit |
|---|---|---|
| disk | one 2048 MB file, taken at start | the oldest cell is overwritten |
| free disk left to you | 5000 MB | it takes nothing more (507) |
| lifetime | at most 3 hours, then zeroed | |
| intake | one turn of the ring in two hours, at most | 429 |
| bytes a day, in and out | 20000 MB | 429 |
| memory, processor | 384 MB, 30% of one | systemd |
| one request | 8 cells of 4 KiB | 413 |
| one network address | 600 cells an hour | 429 |

## For strangers to reach it
A public DNS name, TLS on 443 (a page served over https cannot call plain http), and the address in the app's list of default places, the same list for everyone. Until it is in that list nothing uses it. Anyone on the internet can then post and take.

## What that shows
The server's address and the domain's owner are public. The machine and Caddy see each caller's network address while the request is open; neither writes it down as set up here (the carrier keeps, in memory for an hour, how many cells each address posted, under a salt that changes with the hour, to stop one sender filling it), but the hosting company can watch the network. The bytes on disk are sealed cells, but they are bytes strangers sent, and nothing stops a stranger from sending readable ones: they sit for at most three hours, cannot be fetched by name, and go out mixed in order to whoever asks next.

A machine at home can be a carrier only with a public address or a forwarded port, a name and a certificate, and that shows your home's address to everyone: not recommended.
