# WIRE: a private network of your own devices

Hyphae says who is in it and hands out keys and meeting places. WireGuard carries the packets. Any program can use it: SSH, a file share, a database, a local web page.

## Use

On each computer that runs a node (`app/headless.mjs`) in your account:

1. Install WireGuard. Linux: `wireguard-tools`, `nftables`. macOS: `brew install wireguard-tools wireguard-go`.
2. Once: `sudo node app/wireguard.mjs install --dir FOLDER`

It joins by itself from then on. Nothing on it can be reached until you say so there: `wireguard.mjs on --open 22 --dir FOLDER`.

Devices in different houses need a computer of yours with a public address to meet at: `wireguard.mjs on --hub ADDRESS`. Two, at different companies, so that one can fail.

## Only this way

`wireguard.mjs require on`: your devices reach this computer, and it them, over WireGuard or not at all. Off unless you say so. It refuses `--remote` and `--way-out` on this computer. A damaged settings file counts as on.

The sealed log still travels by its own routes. Keys, and the news that a device was put out, come that way.

## When it does not work

Nothing else in Hyphae needs it. A program that was using the tunnel is not moved to another way; for SSH and screen there is `remote.mjs`.

| | |
|---|---|
| WireGuard missing, or no filter | no tunnel; `status` says why |
| a hub is down | the next one is tried: noticed after 75 s, then a try every 30 s. Back after 166 s in the one run measured |
| every hub is down | only devices in one house, or with a public address, connect |
| a network that blocks UDP | no tunnel there |
| the node stops | the tunnel closes: at once if it ended properly, else after 10 minutes |

## Who can do what

| | |
|---|---|
| A device not in your account | is in nobody's plan, and cannot read the cards |
| A device you put out | leaves every plan when the others hear of it |
| One of your devices, taken over | cannot speak for another. It can reach what you opened |
| A hub | sees two addresses, sizes and times. Not the content |
| Someone recording now, with a quantum computer later | each pair's preshared key was sealed with X-Wing. No pair connects without it |

## Not built, not known

- Tried with real WireGuard on Linux only: four computers in one container, two of them behind strict routers (`app/e2e/wire-tunnel.mjs`, 30 December 2026, 9 of 9). Never on macOS, nor between real houses.
- The desktop app and phones do not join. Windows: no.
- `require` does not cover what the desktop app's own page asks of other computers; a computer that requires it refuses them.
- On macOS, Node and WireGuard from Homebrew can be changed by your own login, and here run as administrator.
- The node must be in a Foldbase that holds only your own devices when it joins the network. While other people are in it, a device that joined by link cannot tell the others anything new (a new address, a new device's half); it still drops a device you put out.
- IPv6 addresses inside the tunnel only. A service that listens on IPv4 alone is not reached.
- Two devices that met through a hub stay on it when they are later in one house.
- A hub has room for 200 pairs of other devices.
