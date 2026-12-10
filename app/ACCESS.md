# Who can see what, and how data gets to them: adding, retracting, mixed routes, admins and DMs

Written 2026-12-09. Tests: `test/access-over-mail.test.mjs` (mail and relay together, against a stand-in for Gmail and a real relay). Code: `welcome.mjs` (inviting over a channel that is not private), `maildrop.mjs`. Nothing here has met real Google. Outside prior art was gathered by reading sources on 2026-12-09; where a source could not be read the line says UNCONFIRMED.

## 1. Adding someone: not by mailing the link

The link that invites a person holds the network's key. Mailed as it is, it gives the key to whoever can read that mailbox: Google, or anyone with the person's login. **Tested: a device that was never invited joined from the mailed link and read everything.**

What works, and is tested: the invitee's device makes a key and says so (`request`: its key and its drop address, with a short code made from both). The founder is told the code another way (read aloud, a QR, in person) and refuses a request that does not match it (`invite`). Only then is the link sealed to that key and sent by mail (`accept` opens it). **Tested: a device that was not the one asked cannot open it; a swapped key and a swapped address are both caught by the code; without the code check, the swap wins.** The code is 80 bits (a stated size, not measured).

So "send it by email" is right for the sealed invitation and wrong for the link. The check that makes it safe is a person comparing a code on a channel the mailbox does not carry.

## 2. Retracting

There are three different things, and only the first is built.

| What | How | What it cannot do |
|---|---|---|
| **Take a person out** | The founder removes the device: a new network key is made, sealed to each device that stays, and everything after uses it. Tested over mail. Over an account route (a mailbox) it no longer sends the history again: 10,969 bytes instead of 2,742,720 (`ENVELOPE.md`). | Take back what they already hold. A mailed piece cannot be deleted from their mailbox by anyone but them (the same property that stops a colleague deleting yours). |
| **Stop sending to them** | The founder retracts the entry that names their drop address; `peersFromLog` stops including it. Tested: until then, pieces still go to their mailbox, sealed under a key they no longer have, so they can count them and read nothing; after, nothing is sent. | |
| **Retract one thing** | A tombstone entry (the log's `retract`). | Un-read it. A real retraction of one item needs that item under a key of its own, rotated on retract. Every object now has one (`ENVELOPE.md`: a content key per object, which can be handed over alone), but nothing yet rotates or withholds a single object's key: the narrower shares of `sharing-levels.md` are still to build on it. |

## 3. Members who connect in different ways

A network is a list of routes, and every member uses whichever of them its device can. **Tested: Alice by mail only, Bob by a relay only, Carol with both. Each of the three ends with all three people's changes; no piece reaches Alice twice, and nothing she wrote comes back to her.** Carol carries between the two without being asked: the engine copies what a route lacks from the others (`T.bridge`).

The limit, tested: with **no** member who can use both ways, the two halves never meet, and a member who can reach only a route that holds nothing cannot even join. A network with mixed ways needs at least one device, always on or often on, that has both: that is what a server is for.

## 4. Admins who can read everything, and DMs that stay private

**Where we stand.** One key opens a whole network, so every member, admins included, already reads everything in it. There is no way today to keep something from one member and not another: that needs a space of its own (its own key). So the question is only about what lives outside the shared space: a member's own notes and mail, and DMs.

**What the outside systems do.**
- *Visible, with consent:* Wire's legal hold adds an extra device to a person's account; they must accept it, and a red dot shows to them and to everyone they talk to, in 1:1 chats as well as groups. Element's AuditBot is a bot account that joins rooms and holds their keys; it shows in the member list and cannot be hidden. MLS's own architecture says an auditor can only read by being a member, and that adding or removing a member must be visible to the others.
- *Hidden:* the 2018 "ghost user" proposal (a silently added participant) drew an open letter with 47 signers, because the app would have to show false security codes and hide key-change warnings. Slack, Teams and Google Vault read server-side plaintext: the pages read mention no notice to the people read, and no carve-out for DMs in any of them.
- *The carve-out is policy, not cryptography, everywhere it exists:* AuditBot skips DMs by a setting (its Cloud documentation says it joins them; its on-premise defaults leave them out). Keybase says one-to-one messages are not visible to team admins; how that is enforced is UNCONFIRMED.

**What is built (prototype, `dm.mjs`, `oversight.mjs`, tests in `test/dm.test.mjs`; no screen yet):** the first three of the four points below, in the engine. Every member device now publishes a key to be written to with (the person who made the network too), `members()` lists them for anyone in the network, `sealInvite` puts an invitation sealed to one device in the log, and `invitesForMe` opens the ones for this device. A conversation is a space made with `dm: { expect }`: it closes itself when that many devices are in (taking the invitation back and giving each device a grant of its own), and after that refuses `share` and `mirrorLink`. `grantOversight` refuses a conversation; an administrator's device accepts only invitations made for oversight. What is tested, with real engines and a relay: only the invited device can open a conversation; two devices of one person both get in, and it closes when both are; the network's log shows that an invitation exists, for which device, by whom and when, and nothing it says (the administrator's copy holds not a word of the conversation); a link that leaks after it closes **reads but cannot write**, and `removeDevices([])` locks it out of what comes next; an administrator reads a work space by being let in as one more device that everyone in it can see, and cannot be let into a conversation.

**What is not covered, said plainly:**
- **The metadata is not hidden.** Who invited which device, and when, is in the network's log, so an administrator sees that two people started a conversation. Hiding it means delivering the invitation by a route the network does not carry (the two people's own drop addresses, for instance). Not built.
- **A leaked link reads.** Closing stops a writer being added; the link is still the key. The remedy (a new key) exists and is tested, but nothing tells the people that a link leaked.
- **Anyone in a conversation can hand it on, or invite an administrator in.** It would show (a new device appears in the list) and it is their choice; nothing stops it.
- **Who is who is not checked.** A device's key is the one it published. A malicious founder of the network could publish a key for a device that is not Bob's, and Alice would seal to it. The code that `welcome.mjs` compares by voice is the answer; it is not wired in here.
- **Nothing yet creates a work space for the organisation or adds the administrators to it by itself:** `grantOversight` is the step, and a person or the app calls it.

**What we would build** (the rest):
1. **Two kinds of space.** A *work* space (the organisation's) and a *DM* space (two members, a key only they hold). A DM is just a network of two: it needs nothing from the organisation, and over mail its only peer is the other person.
2. **Oversight is a visible member, never a copy of keys.** The founder's setting (a signed entry in the log) says admins read work spaces. Then the admin devices are members, shown in the member list with a plain banner ("admins can read this space"). Prior art above is all on this side. The stronger form is the lease of `owner-authority.md` (a purpose, an expiry, an entry for every read), already prototyped.
3. **The DM carve-out in three layers.** (a) *Keys:* a DM key is sealed to the two people's devices only, so an admin has nothing to read even if the organisation's log and relay are theirs. (b) *The app:* it refuses to add an admin device to a DM space and offers no setting to change that, which is stronger than AuditBot's setting. (c) *Seeing:* each DM's member list is in its own log, visible to both people.
4. **Over mail, a Workspace admin still sees who writes to whom and when, and the size of each piece, and nothing else.** That is what the tests measured for a mailbox holder.

**The limits, said plainly.** Whoever controls which version of the app people run could ship one that leaks DMs: every system above has this limit, and the answer is visibility, not cryptography. A malicious founder can mint a device that claims to be Bob and invite it into Alice's DM: only people comparing a code (the same idea as `welcome.mjs`; Signal's safety numbers) catch that. The DM is still visible as a fact if it is announced in the organisation's log: avoid it by setting a DM up over the two people's own drop addresses and not in the log. None of that is built.

**What retracting needs.** Taking an admin back out is a new key for the space they read, so one key for a whole organisation makes it the whole organisation. Keys per space make it cheap. That is the argument for per-space keys (`sharing-levels.md`, steps 2 and 4) before the admin setting.

## 5. Prior art outside our work

Read on 2026-12-09 by four research passes; three claims I then checked myself with a search (Wire, AuditBot, Securejoin: confirmed). MLS's details came from the research pass and were not re-checked. Anything a source did not say is UNCONFIRMED, not assumed.

| Question | System | What it shows | Source |
|---|---|---|---|
| Email as the transport | Delta Chat (Autocrypt, Securejoin) | The closest thing there is: end-to-end encrypted chat over ordinary mail. An invite is a QR or link carrying the inviter's key fingerprint and a secret, out of band, so a mail provider cannot swap the key; the same idea as our code. Any member can remove any member, with no forward secrecy; a 2024 USENIX study found real attacks (forged removals, key injection) that were fixed. Operators still see sender, recipient, date and size. Rate limits delayed updates, so it batches: updates are merged up to about 100 KiB, at least 10 s apart. A 2023 relay allows 60 messages a minute per user. Its own provider table rates Gmail "prepare" and Outlook "broken" (old). Addresses are random per profile, not per member. | https://securejoin.readthedocs.io/en/latest/new.html, https://usenix.org/system/files/usenixsecurity24-song-yuanming.pdf, https://webxdc.org/docs/spec/sendUpdate.html, https://providers.delta.chat/ |
| | Autocrypt | Keys ride in mail headers; defends only against passive collection, so a man in the middle is not prevented. | https://docs.autocrypt.org/level1.html |
| | Others | No system found that syncs shared data or a CRDT over IMAP. Mailpile halted. Git send-email shows providers pushing app passwords and OAuth. | https://git-send-email.io/ |
| Adding over an open channel | MLS (RFC 9420, 9750) | The Welcome is encrypted to the newcomer's own key, so it is safe even if the server shows it to others. Our `welcome.mjs` is that shape. | https://www.rfc-editor.org/rfc/rfc9750.html |
| | Tahoe-LAFS | The invite itself holds the key, so an eavesdropper reads. This is what we measured when the link was mailed. | https://tahoe-lafs.readthedocs.io/en/latest/architecture.html |
| Taking out | MLS, Matrix, Keybase, Keyhive | All the same: a new key for what follows; nothing taken back from what was already read. MLS also says protection assumes members delete old keys, and apps often keep plaintext. Signal's 2019 group paper accepted no rekey on removal (current behaviour UNCONFIRMED). | https://www.rfc-editor.org/rfc/rfc9750.html, https://book.keybase.io/docs/teams/crypto, https://www.inkandswitch.com/keyhive/notebook/01/ |
| Retracting one thing | Lazy revocation (Plutus 2003), Peergos, Keybase exploding messages | The nearest real mechanisms: re-key a file on its next write; or per-day keys deleted a week later, which makes messages unreadable even from a stolen device, best effort, with copies not covered. "Delete for everyone" in WhatsApp is a request: recipients may read first and failure is not reported. | https://www.ccs.neu.edu/home/alina/papers/LazyRevocation.pdf, https://book.keybase.io/docs/chat/ephemeral, https://faq.whatsapp.com/1370476507114859/ |
| Mixed ways of connecting | Secure Scuttlebutt, Nostr, NNCP, DTN, Reticulum, Matrix bridges | One key, many addresses; a signed content-hashed item is the same item on any route, so duplicates are harmless. A gateway member or a relay carries between members who share no route. Failures seen: Nostr found about 20% of relays down more than 40% of the time and mostly redundant downloads; Briar's contact request lapses after 48 hours without a mailbox. Nobody had a group-wide list of transports: each member chooses. | https://ssbc.github.io/scuttlebutt-protocol-guide/, https://arxiv.org/html/2402.05709v1, https://www.rfc-editor.org/rfc/rfc9171.html, https://reticulum.network/manual/understanding.html |
| Admins and DMs | Wire legal hold, Element AuditBot, MLS | Visible admin read: a consenting device with a red dot for everyone (Wire, 1:1 included, so no carve-out); a visible bot that skips DMs by a setting (Element). | https://docs.wire.com/latest/developer/reference/team/legalhold.html, https://docs.element.io/latest/element-server-suite-pro/configuring-components/auditbot/ |
| | Ghost user; Slack, Teams, Vault | The covert side: criticised for exactly what a hidden read needs; the server-side ones have no carve-out. | https://www.lawfaremedia.org/article/open-letter-gchq-threats-posed-ghost-proposal, https://slack.com/help/articles/204897248 |

## 6. What this changes in what we built

- The mailed invitation: **do not mail the link.** `welcome.mjs` and its tests are the replacement; nothing in the wizard uses it yet.
- Delta Chat's batching numbers (about 100 KiB, at least 10 s apart, after providers delayed updates) are a second source for the batching we built; its provider table says Gmail needs preparing, which fits the sending limits we could not find.
- Mixed networks need one device with both ways. The wizard should say so when a network has members on different routes.
- **Open, each its own piece of work:** screens for a conversation and for the administrator setting; hiding who invited whom; checking a code before sealing to a device (so a swapped key is caught); keys narrower than a space (one document, one table: `sharing-levels.md`, and the per-object keys the envelope already has); the wizard step that does the sealed invitation by mail; a device that bridges and tells people it is the bridge.
