# Shared space, and storage of one's own

**What Foldbase gives: 300 MB a person** (`EODB_POOL_MB` in `app/deploy/relay/relay.service`), for passing things between devices. All the spaces, apps, portals and devices of one person are counted together (`app/relay-pools.mjs`); merging devices adds none.
Each of a person's devices holds one pool key (`app/pool.mjs`), sealed in the log for their own devices only. It counts; it opens nothing.

**What is one's own has no limit.** A relay or mailbox somebody runs counts nobody by person unless told to (`EODB_POOL_MB`, `--pool BYTES`). A relay also stops each space at 512 MB, to stay standing when strangers use it: `EODB_BOX_MB=0` lifts that.

**Choosing.** Storage > Where files go: press one. Small files follow with **Small files too**; without it they go the shared way, so that everybody in the space can open them. What is over the 300 MB goes to the chosen place, or asks.

| Way | How |
|---|---|
| A folder or drive, also one that Dropbox, OneDrive or iCloud keeps in step | pick it |
| Own server | `app/mailbox/mailbox.mjs --big FOLDER` |
| AWS S3, Cloudflare R2, Google Cloud, Backblaze, Wasabi, Hetzner, DigitalOcean, Scaleway, OVH, Linode, Vultr, Exoscale, IBM | own keys |
| MinIO, Garage, Ceph, Storj, any other S3 | address and own keys |
| Azure | a container's SAS link |
| Nextcloud, a NAS | WebDAV |
| Anything else (OneDrive, SFTP, Box, pCloud…) | [rclone](https://rclone.org), MIT, run by the person: `rclone serve webdav` |

None of them is run, paid for or registered by Foldbase. **Set it up** on each gives the commands; for AWS, a key that opens that one bucket and nothing else. A place is tried (put, read back, taken away) before it is kept. Keys stay on the device.

**Nothing unlocked goes.** `openPlace` (`app/bulk-places.mjs`) is the one door to every such place, and takes only bytes the sealer itself made, or opened with their key (`isSealed`, `app/keys/seg-figure/sealed.mjs`). The provider sees sizes, times and counts.

## Typed gaps
- A place is connected on one device. The person's other devices are asked to sign in to it once.
- No service has been tried with a real account: the signing and the browser's rules were tried against stand-ins, and rclone itself (1.76.1) for real, over a local folder.
- A relay cannot know that one person made two pool keys. Each new box costs work; `LOOSE_MB` limits boxes in no pool; an owner key closes a relay to strangers.
- The pool tells a relay which boxes belong to one person.
- "Send copies to a place" (`app/places.mjs`) writes files that can be read, because that is what it is for. Not part of this, and not held to it.
- 300 MB and the minute between looks are hand-set.

## A terminal, to set these up
Apps > Terminal, from any of a person's devices, a phone too (`app/terminal-ui.js`). It lists their own computers. **Commands** types an install or set-up command at the prompt; nothing runs until Enter. **Set it up** on a storage service can go straight there.
**What it installs stays in a box** (`app/term-box.sh`): one folder, `~/FoldbaseBox`, that the installed programs cannot see or write out of. macOS holds it with its own sandbox, Linux with bubblewrap; where there is neither, nothing runs. In their reach: the internet and the local network, and on Linux services on the same computer. Remove it all deletes the folder, and the files stored in it. On a Mac everything in the box is kept in one sealed `.phr` file, `box.phr`, every piece of bytes once and packed while nobody is using it (trial of 2027-01-02, exploratory: Node, Foldbase and 70 npm packages, 374 MB, in 98 MB). It shows as the folder `inside` while something uses it. What opens that file cannot be in it: a Node and the part of Foldbase that reads it, 136 MB, in `opener`, in a sandbox that reaches this folder and nothing beyond the computer. Not yet: on Linux only root may show a file as a folder, so there `inside` is a plain folder. The Mac app and the desktop app need windows of their own, so they are not in the list: see `app/INSTALL.md`.

The computer has to let it in once, and only somebody at it can: in the Foldbase app, its icon near the clock > Let my devices control this computer > By a terminal in Foldbase; or `node app/remote.mjs on term` beside a node started with `--remote`. Its SSH server must be on (Mac: Remote Login). It asks for its own user name and password each time.

A phone that locks or changes network does not end what is running: the shell waits 30 minutes for the same device to come back (`KEEP`, `app/remote-end.mjs`). Close, turning it off, or removing the device ends it at once.

- Typed gap: what was tried is a plain shell in place of the login in the page, the login itself in `app/test/remote.test.mjs`, and one line through the live relay with throwaway keys. Not yet a real phone.
- Typed gap: of the commands, every one was checked for form and for the files it names; they were not run on a clean computer.
