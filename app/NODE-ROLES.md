# Node roles: what a device can be in a network

Written 2026-12-09. Everything here is checked by `test/node-roles.test.mjs` (the table and the cube) and `test/gmail-falsify.test.mjs` (the attacks). The data is `node-roles-data.mjs`; the rules that derive the rest are `node-roles.mjs`.

## What the cube teaches, in plain words

The cube has 27 cells: nine things you can do (cut, carry or make, at three depths: existence, structure, meaning) at three sizes (the whole space, one thing, the whole group). Read as jobs a device can have in a network, it says:

1. **There are 27 jobs, and they fall into three kinds by what they need to see.** Holding, carrying, cutting and counting locked pieces need no key. Reading what is inside them (the rules, who vouches for a change, who is linked to whom) does. So a device can be a useful part of your network without being trusted with any of it. That is the whole difference between a dead drop and a server: a server is a dead drop that also vouches.
2. **The first version of that rule was wrong, and the test caught it.** I said the key line was the third column of the cube (meaning). The network joiner broke it: all its jobs are in the structure column, and it still has to read what is inside to do them. The rule that holds: existence and structure jobs need no key *while they are done on locked pieces*; on the entries inside, they need it too. A role says which one it works on.
3. **More of the cube is built than the wizard shows.** Of the 18 roles below, 8 are built whole, 7 are half built and 3 are not built at all. The wizard names three of them (dead drop, server, personal storage).
4. **The empty cells are where the holes are.** The one that matters most is **Check the places agree** (`EVA·Pattern`). Until now nothing compared what different places hold, so when the newest piece was deleted from a place, nobody could tell. The attack below proves it. The *witness* closes the half it can: a device that already read that piece now says it is gone (`witness.mjs`), and a place that was behind (it was always topped up) is now named, with how many pieces it lacked. Since the second step, each writer also publishes a signed head, in a lane of its own beside its data, so a new device that never read the newest piece can say it too, when the head outlived the piece. Whoever deletes both leaves nothing to tell. No screen shows it yet (`witness-ui.mjs` builds the words).
5. **Not every role is public.** Only a dead drop and an eraser have to be somewhere others can reach. A server need not be: it can meet the others at a dead drop. Personal storage and the go-between are for your own devices only.

## The roles

A role is a set of jobs. "Needs the key" and "state" are worked out from the jobs, not typed.

| Role | What it does | Needs the key to read? | Where it has to be | Today |
|---|---|---|---|---|
| **Dead drop** | Holds locked updates until each device collects them. Cannot read them. | no: can be anyone’s computer | others come to it | built. The Foldbase relay, Gmail, Microsoft 365, Fastmail and Reticulum. Google Drive as a dead drop is not built. |
| **Personal storage** | Keeps a locked copy for one person. Nobody else collects from it. | no: can be anyone’s computer | only you | built. Google Drive, Gmail, or any place set to personal. |
| **Courier** | Carries locked pieces from one place to another without being able to open them. | no: can be anyone’s computer | goes out | partly It works only between places that name things alike. Two Google accounts do not, so only a device that is in the network can carry between them (test/gmail-falsify.test.mjs). |
| **Go-between** | Makes a place reachable from a device that could not reach it alone, such as a folder on this computer or a radio link. | no: can be anyone’s computer | only you | built. The Rclone and Reticulum links in the desktop app. |
| **Everyday device** | Writes and reads, keeps what it uses and gets the rest when it is opened. | yes: members only | goes out | built. Every device. |
| **Server** | A device that stays on and keeps a full copy, so the others can catch up from it. | yes: members only | either | built. A computer with Foldbase open in a browser, the desktop app, or the command line. |
| **Dropper** | Writes to the others and reads nothing. A send-only permission is enough, and it cannot see or delete anything in anyone’s mailbox. | yes: members only | goes out | partly Works only as a prototype, against a stand-in for Gmail (maildrop.mjs, test/maildrop.test.mjs); it is not in the app and never met Google. |
| **Mirror** | Reads everything and can change nothing. | yes: members only | goes out | built. A read-only link. |
| **Visitor** | Uses the network and leaves nothing behind on the device. | yes: members only | goes out | partly |
| **Slice keeper** | Keeps only the parts it wants and fetches the rest when asked. | yes: members only | goes out | partly |
| **Witness** | Compares what the places hold, and says when one is behind or something is missing. | yes: members only | goes out | partly |
| **Referee** | Settles it when two devices disagree. | yes: members only | goes out | partly |
| **Eraser** | Takes things out of the places they are kept, when asked. | no: can be anyone’s computer | others come to it | partly |
| **Network owner** | Starts the network, sets the rules, lets devices in and takes them out. | yes: members only | goes out | built. The device that made the network. |
| **Locksmith** | Gives the devices that stay a new lock when one leaves. | yes: members only | goes out | built. The network owner, when a device is removed. |
| **Resealer** | Changes the lock on one file or note. | yes: members only | goes out | not built |
| **Area manager** | Looks after one area on the owner’s behalf, and can add and remove people there. | yes: members only | goes out | not built |
| **Network joiner** | Links two networks so each can see what the other chooses to share. | yes: members only | either | not built |

## The 27 jobs

| Cell | Job | What it works on | Needs the key | State | Where to look, or what is missing |
|---|---|---|---|---|---|
| `NUL·Ground` | Keep nothing: Uses the network, then leaves nothing behind on the device. | names, sizes and times | no, on pieces | partly | `vendor/pharos/browser-store.mjs` `memoryBackend` A private window keeps nothing on the device, but nothing promises the browser does not. |
| `NUL·Figure` | Erase on request: Takes one thing out of the places it is kept, when asked. | names, sizes and times | no, on pieces | partly | `engine.mjs` `eraseFrom` A relay can be asked to forget. Gmail and Drive can only be asked to move it to the trash. |
| `NUL·Pattern` | Hold locked pieces: Keeps locked pieces it cannot open, for others to collect. | names, sizes and times | no, on pieces | built | `engine.mjs` `setPlaceRole` |
| `SIG·Ground` | Say what it wants: Tells the others which part of the network it wants. | names, sizes and times | no, on pieces | partly | `engine.mjs` `holdEverything` Applies to files. Every device still reads the whole record. |
| `SIG·Figure` | Only look: Reads and writes nothing. | names, sizes and times | no, on pieces | built | `engine.mjs` `mirrorLink` |
| `SIG·Pattern` | Keep what it uses: Keeps what this device uses and fetches the rest when it is opened. | names, sizes and times | no, on pieces | built | `cache.mjs` `activationIndex` |
| `INS·Ground` | Start the network: Makes the network and holds its first record. | names, sizes and times | no, on pieces | built | `engine.mjs` `export async function openSpace` |
| `INS·Figure` | Add changes: Writes new things and signs them as itself. | names, sizes and times | no, on pieces | built | `engine.mjs` `INS·Figure` |
| `INS·Pattern` | Make a group: Creates a team that people and devices can join as one. | names, sizes and times | no, on pieces | partly | `account-store.mjs` `export function createAccount` Your own devices are one account: added by a link and a short code, and cut off as one. If you make a written phrase, a new device can bring the account back after every device is lost. Not built: a team of different people. |
| `SEG·Ground` | Hold only a slice: Keeps only its own part and lets the rest go. | which pieces belong together and where they go | no, on pieces | partly | `engine.mjs` `holdEverything` Applies to files. Every device still reads the whole record. |
| `SEG·Figure` | Remove a device: Cuts one device off from the network. | which pieces belong together and where they go | no, on pieces | built | `engine.mjs` `removeDevices` |
| `SEG·Pattern` | Cut off a whole branch: Removes a person and everything they passed on, at once. | which pieces belong together and where they go | no, on pieces | partly | `engine.mjs` `async prune(` Works only in a network you made, with a link made for each member (a design the owner has not confirmed). Cutting a member off also cuts off their other devices that you can see are theirs, and everyone who came in by a link made for any of them. Not built: a screen for it, a network someone else made, and a device of theirs that was never paired. |
| `CON·Ground` | Link a place: Makes a place reachable that a browser cannot reach on its own. | which pieces belong together and where they go | no, on pieces | built | `engine.mjs` `addLocalRoute` |
| `CON·Figure` | Let one device in: Gives one new device its way into the network. | which pieces belong together and where they go | no, on pieces | built | `engine.mjs` `async share(` A link can be passed on by anyone who holds it: it is not single-use. With the founder’s rule set to only you, or to ask first, it gives read only until you let the device in. |
| `CON·Pattern` | Show who reaches what: Keeps a picture of who is in the network and where it is kept. | which pieces belong together and where they go | no, on pieces | partly | `engine.mjs` `networkSummary` Shows the devices and places this device knows of, not who can reach whom. |
| `SYN·Ground` | Join two networks: Merges two separate networks into one. | which pieces belong together and where they go | no, on pieces | partly | `hyphae/splice.mjs` `export function joined` Two networks stay two, and the founders of both sign one agreement to join them. A joined view lists both networks’ people, what each wrote, and the settings where the two founders disagree, kept as open clashes. Not built: a device of one network reading what the other writes, one place to write in both, and ending a join. |
| `SYN·Figure` | Merge clashing edits: Combines two edits made at the same time. | which pieces belong together and where they go | no, on pieces | built | `vendor/pharos/core.mjs` `findConflicts` |
| `SYN·Pattern` | Collect everyone’s copies: Takes in locked updates from many devices and hands them out again. | which pieces belong together and where they go | no, on pieces | built | `engine.mjs` `holdAll` |
| `DEF·Ground` | Set the rules: Decides who may do what. | what a thing means | yes | built | `engine.mjs` `FOUNDER_ONLY` Who may add people to a network is a list of rules the founder sets. With the rule set to only you, or to ask you first, a link gives read only until you let the device in; a device that arrived can still look until you remove it. Not on by default: a network with no rule written still lets a link write. |
| `DEF·Figure` | Shape things: Defines kinds of things and how they are laid out. | what a thing means | yes | built | `engine.mjs` `DEF·Figure` |
| `DEF·Pattern` | Run a part of the network: Looks after a whole area on the owner’s behalf. | what a thing means | yes | not built |  Leases and delegation are designed in owner-authority.md and not built. |
| `EVA·Ground` | Settle disputes: Decides between two claims when they clash. | what a thing means | yes | partly | `contested.mjs` `export function contested` Merging branches lists a clash and a person picks a side. Two devices changing the same paragraph or table cell at once are listed too, with a button for each version and a box for your own words. Not built: ticks, styles and titles changed at once, and combining two texts into one. |
| `EVA·Figure` | Vouch for a change: Checks that a change really came from who it says. | what a thing means | yes | built | `engine.mjs` `okSet` |
| `EVA·Pattern` | Check the places agree: Compares what different places hold and says when one is behind or something is missing. | what a thing means | yes | partly | `engine.mjs` `missing: core.status(h).dangling` A fresh device is told when a change cites one it cannot find. A device that has already read a writer’s newest piece says so when no place it can reach holds it any more (`witness.mjs`), and a place that was behind (it was always topped up) is now named, with how many pieces it lacked. A NEW device now can, from the writer's signed head (`head=`, in `<writer>.head/`, written at the end of a pass that put a new piece): it says so when the head is there and the piece is not. Detection, not a guarantee: a head deleted with its piece leaves nothing. |
| `REC·Ground` | Change the rules: Changes who may do what, from now on. | what a thing means | yes | built | `engine.mjs` `'dev='` |
| `REC·Figure` | Lock one thing again: Changes the lock on a single file or note. | what a thing means | yes | not built |  One file or note cannot be locked again on its own. |
| `REC·Pattern` | Change the lock for everyone: Gives the devices that stay a new lock after one leaves. | what a thing means | yes | built | `engine.mjs` `handOver` |

## What was attacked: keeping it in Gmail and opening it from another device

Real Gmail was never tried. Everything below ran the real engine on two devices against a stand-in for Gmail's calls (`test/mail-standins.mjs`). What Google does itself (that an inserted message skips the inbox, that the label is hidden from the label list) is read from its documentation, not measured.

| What was claimed or could be claimed | Result | Test |
|---|---|---|
| Nothing in the mailbox can be read | **Held.** No word of any entry, file name, file or profile; 7.997 bits a byte; no repeated 16-byte block in 5,000 identical letters; a different nonce on every piece; one subject on every message. | `nothing in the mailbox is readable` |
| Nothing about it can be learned | **Falsified, and now said.** The size of each change shows (correlation 1.000 between what was written and what is stored), and so do the count and the times. The wizard says nothing can be *read*, not that nothing can be counted. | `what the mailbox DOES show is pinned` |
| Another device can read and write through Gmail alone | **Held.** Both write at once, both end with the same state. | `a second device reads and writes` |
| Whoever holds the mailbox cannot change what a device reads | **Held.** A changed byte in each stored piece, a good piece served under another piece’s name (every pair), 40 junk pieces, and a forged entry from a read-only device: none was ever accepted. Each cost at most the piece it touched. | four tests, one each |
| They cannot cost you anything | **Falsified, then fixed.** A changed byte lost that piece for every new device, and the writer did not put it back: it saw the name still listed and took it to be held. A deleted piece did heal. Now the writer checks its own pieces again: at once when the mailbox says its messages are not the ones written (a message cannot be edited, only replaced), and for a place that cannot say, one piece a minute. A piece that no longer opens is sent again under a new name. The old name stays, unreadable, because nothing may be overwritten. | `a piece CHANGED in the mailbox is put back`, `a place that cannot say`, `a place that CAN say` |
| You would know if something were missing | **Half.** Deleting a middle piece leaves a later change pointing at it, so a new device can see the gap (it was always counted, and never shown: now the network window says so). Deleting the newest piece used to leave nothing pointing at it. Now the writer's signed head names it, in an object of its own, so a new device says it is gone when the head is still there (`witness.mjs`); a device that had already read it says so once it has asked every place. Deleting the head with the piece is still invisible to a device that read neither. | `a piece deleted from the mailbox shows as missing`, `the NEWEST piece deleted from the mailbox is told by a device that never read it`, `test/witness.test.mjs`, `test/witness-head.test.mjs` |
| Foldbase touches only its own label | **Held for what it does.** Across a whole two-device session every call names the label or a message it listed. It never searches and never lists the inbox. **But the permission it asks Google for is the broad one** (read and change all mail): Gmail has no narrower one. The wizard did not say so. It does now. | `every call Foldbase makes to Gmail stays in its own label` |
| The messages are hidden | **Falsified.** The *label* is hidden from the label list. The messages are still in All Mail and in search, under the subject "Foldbase locked data". The wizard said "hidden label" and "never show up". It now says "skip your inbox" and "you can find them in All Mail". | `network-ui.test.mjs` |
| A different Gmail with the same link reads it | **Held (it cannot).** Names are made with the address, so another account finds an empty mailbox and nothing is written into it. | `the same link with a different Gmail finds nothing` |
| A device with no key can carry the network from one place to another | **Half.** Between two places that name things alike (the same address), yes. Between two Google accounts, no: names are made with the address, so a copy made as-is reads as empty. Only a device in the network can carry between them. | `a courier that holds no key` |
| The copy kept in the mailbox so another device can find the link is safe | **Held for a long passphrase only.** Nothing readable, a changed byte is refused, an entry planted with one round of key stretching is refused, and each guess costs real work (about 0.2 s on this machine). But whoever holds the mailbox can try passphrases offline for as long as they like. The shortest allowed is 10 characters (`KEEP_MIN`, a typed gap). A generated recovery key (`FBRK-…`, 160 bits) cannot be guessed and is already built; the Gmail flow asks for a passphrase instead. | `the copy kept in the mailbox for another device` |

### What follows

- **Fixed now:** the missing-pieces line in the network window (`networkSummary().missing`); the Gmail words (own label, All Mail, what the sign-in allows, that someone who gets into that Gmail can delete but not read).
- **Fixed since:** a writer that notices its own piece no longer opens and sends it again (so corruption heals like deletion). The one-a-minute rate for places that cannot say what changed (`VERIFY_MS` in `engine.mjs`) is a typed gap, not measured.
- **Open, and each is its own piece of work:** a witness (compare places, so the newest piece cannot vanish unseen); the Gmail flow offering the generated recovery key before a typed passphrase.
- **Never done:** a real Gmail account. The things that depend on it are the inbox skip, the hidden label, the size of the largest insert, and Google’s quotas.

## Where this is used

Nothing calls `node-roles.mjs` yet: it is the table the wizard and the network window can draw from. The wizard still shows three roles (dead drop, server, personal storage), plus a Gmail card. The cube says the next to add, in order of what they would close, are the witness, the courier and the slice keeper.
