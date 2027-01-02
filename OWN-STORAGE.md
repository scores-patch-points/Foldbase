# Shared space, and storage of one's own

**One person, one share.** A relay's disk is for passing things between devices. All the spaces, apps, portals and devices of one person are counted together (`app/relay-pools.mjs`), 1 GB by default (`POOL_MB`). Merging devices adds none.
Each of a person's devices holds one pool key (`app/pool.mjs`), sealed in the log for their own devices only. It counts; it opens nothing.

**More than that is one's own.** Storage > Connect storage. What is over the limit, or has no room left in the shared space, goes there instead.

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
- No service has been tried with a real account: the signing and the browser's rules were tried against stand-ins, and rclone itself (1.76.1) for real, over a local folder.
- A relay cannot know that one person made two pool keys. Each new box costs work; `LOOSE_MB` limits boxes in no pool; an owner key closes a relay to strangers.
- The pool tells a relay which boxes belong to one person.
- The mailbox server has limits for each box, and no pool.
- "Send copies to a place" (`app/places.mjs`) writes files that can be read, because that is what it is for. Not part of this, and not held to it.
- 1 GB and the minute between looks are hand-set.
