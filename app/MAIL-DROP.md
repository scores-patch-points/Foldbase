# Mail delivery: sending a network's data to each other by email (prototype)

Written 2026-12-09. A prototype, tested against a stand-in for Gmail with several accounts (`test/mail-world.mjs`, `test/maildrop.test.mjs`). **Never tried against Google.** Code: `maildrop.mjs`, the arrival step in `gmail.mjs`, the sender in `gmail.mjs` (`gmailSender`).

## The idea in plain words

Not a shared place. Each person keeps their own mailbox and the others *mail* them the locked pieces. Each member has a **drop address**: their own address with a random tag after a plus (`name+k3x9q2m7p4v8c2dw@gmail.com`). To write to a member, send them each piece. To read, your own device files the mail that arrived for your tag into your own label and reads it like any other mailbox of yours.

What this buys over a shared Gmail:

- Nobody holds anyone else's login, and **nobody can delete what another member holds**: the sender can only add mail.
- A device that only writes needs Google's send-only permission (`gmail.send`: Google's words, "send messages only, no read or modify privileges on mailbox"). The reading side still needs the broad one, because Gmail has nothing narrower.
- It still works when a person is offline: the mail waits in their inbox.

## What it is not

**It is not a hidden place.** Gmail delivers whatever follows the plus to the same inbox, so the tag is not a lock: it only tells your device which mail is the network's. Anyone who knows the address can fill the inbox; anyone who knows the tag can also get junk filed (the sealed layer refuses it; it costs space). Google sees who writes to whom, when, and how big each piece is. The sender's own Sent folder keeps a copy of every piece.

## What was attacked

| Claim | Result | Test |
|---|---|---|
| Two people on two Google accounts share a space with neither holding the other's login | **Held.** Both write, both converge, through mail alone. | `two members on two Google accounts` |
| Only sealed data travels and is kept | **Held.** No word of any entry in the inbox, the label or Sent, on either side. | same |
| A sender can write and do nothing else | **Held in the stand-in, which follows Google's documentation.** A send-only token is refused on every read, list, change and delete. | `the stand-in keeps to what Google documents`, `a member who only drops` |
| Nobody can delete what another member holds | **Held.** Alice's broad permission on her own account cannot reach Bob's messages; Bob tidying his own mailbox leaves the others alone. | `nobody can delete what another member holds` |
| The address is a place others cannot find | **Falsified.** Any tag reaches the inbox. Strangers without the tag fill the inbox with mail that is left alone; strangers with it get junk filed and refused. | `strangers` |
| Only the founder decides where everyone's data is sent | **Held where it is written** (`peersFromLog` ignores a guest's entry, a malformed address, and anything past 50), **not yet in the engine**: nothing there makes the kind founder-only, so a guest's entry still reaches everyone. | `who is sent to` |
| A member added later gets the history, and the others do not get it again | **Held.** No piece of any object is delivered twice. | `three members mesh` |
| A resend (a device forgot what it had sent) is harmless | **Held.** It arrives twice and is read once, by the old device and by a new one. | `a piece sent again` |
| Mail from the pieces is found even if Google calls it spam | **Held in the stand-in**; whether Google does is not known. | `arrival` |
| It fits a normal day's sending | **Not by default, and now it can.** Sent one by one, 20 separate edits with two other members is 40 messages from the sender's account, each also kept in its Sent. With batching on (`windowMs`), the same twenty edits wait and go as ONE pack to each member: 2 messages. The price is delay (up to the window), and a change waits where nobody else has it. The first thing sent to someone goes at once. | `batching is off unless it is asked for`, `batching: edits made inside the window` |
| What is waiting survives a failure and a restart | **Held.** A pack that failed halfway is finished as the same pack, its pieces not sent twice, even if more was queued meanwhile; the queue is kept in the device's memory map (in a real build it must be kept with its secrets, or a reload loses it). | `batching: what is waiting is kept`, `a pack that failed halfway` |
| The sender knows when a piece did not arrive | **Falsified, and cannot be fixed with a send-only permission.** A mistyped address is accepted by Google and the pieces are lost; the bounce lands in the inbox, which that permission cannot read. | `typed gap: an address that does not exist` (todo) |

## What it needs from Google (documentation, not measured)

- `messages.send` accepts `gmail.send`, `gmail.compose`, `gmail.modify` and the full-mail scope. `gmail.send` is classed as sensitive; `gmail.modify` and `gmail.compose` as restricted, which for an app hosted by someone else means an annual security assessment (Nylas's summary of Google's page; confirm on Google's). Foldbase has each person make their own client, so this may not apply: not checked.
- Plus addressing is described in Google's 2008 Gmail blog, not in a current help page.
- Sending limits for ordinary Gmail were not found. Google Workspace: 2,000 messages a day (500 on a trial), 500 outside recipients per message.
- Whether a search for `subject:"Foldbase locked data"` finds the pieces, whether a filter of the person's own can hide them from both the inbox and spam so that they are never found, and whether Gmail ever folds two of them into one conversation (the subject carries a short random mark to stop it) are all unverified.

## Prior art (opened, not re-run)

- hyphae `4b0dd35` (2026-10-13), "hmail": Gmail-send app, `gmail.send` only; each message sealed under a fresh key, the key delivered by an encrypted Matrix message; the encrypted-mail design was parked on 2026-10-13, and by 2026-10-22 nothing had been submitted to Google for it. Different from this: it sends mail between people; this sends the pieces of a shared log, and the key is the network's.
- hyphae `3906a67` (2026-10-22): its own cap of 100 sends a day per account (default 25) is that product's anti-spam policy, not Google's limit.
- Foldbase `app/mail.mjs`, `email-bridge`: mail as the *content* of a space (a helper device reads and sends the person's mail). Not mail as the transport.

## What is not built

- The wizard, the plan (`network-plan.mjs` does not know the kind), the engine making the announcing kind founder-only, and a place for each device's own drop address and the record of what was sent (the prototype keeps it in a map).
- **Batching is built but off**: nothing chooses a window yet (`windowFor({ peers, perDay })` works one out from a limit, and Google's limit for ordinary Gmail was not found), nothing keeps the queue with the device's secrets, nothing calls `flush()` when the person leaves, and nothing tells the person that changes are waiting (`pending()`).
- **The inbox**: until a device runs, the pieces sit in the inbox, and a phone will announce each. Two ways out: a Gmail filter that files mail for the tag out of the inbox at once (a second permission, `gmail.settings.basic`, or by hand), or a Gmail kept for this.
- **Bounces**: only a member with a mailbox of its own can see them.
- **A real Gmail account.**

The cube read this as a new role: the **Dropper** (writes and reads nothing; `NODE-ROLES.md`).
