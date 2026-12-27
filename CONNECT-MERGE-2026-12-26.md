# Connect, then merge (2026-12-26)

Asked for by the owner, 2026-12-26. Follows SHARING-MODEL-2026-12-22.md and PQ-FOLD-2026-12-22.md; changes nothing written there.
Dated notes are added at the end as parts are built. Until a part has its note, this page says what is planned, not what is true.

## The two steps

1. **Connect.** One device shows a code, the other scans it. The two get a small Foldbase of their own (a *link*), made for that code: random name, random keys, nothing in it.
   Neither device's own Foldbase, key, name or devices is in the code or the link. What to share is chosen afterwards.
2. **Merge, "This is mine too".** The new device asks. The first shows the request with a number that must match, and its person says yes. The new device then proves the Foldbase password.
   Only after that does the first send its way in, sealed to a key only those two can have. Five wrong guesses for one link, ten a day in all (both typed gaps).
   With no device left, the recovery key opens the sealed box on the relay, as before (keylogin.mjs).

A code is taken by the first device that scans it; the link then shuts. A second scan is told it was used.

## The password check

- OPAQUE (RFC 9807), from `@serenity-kit/opaque` 1.1.0 (MIT; Facebook's opaque-ke compiled to wasm; reviewed by 7ASecurity). Vendored, not changed. The password is never sent, by either side.
- Beside it an X-Wing exchange (ML-KEM-768 and X25519, already vendored) with a fresh key each time.
- The key that seals the way in is HKDF-SHA256 of both secrets, with a hash of everything the two said, the link's id and both devices' keys. A relay that changes or swaps anything gets a key that opens nothing.
- OPAQUE itself is classical. Someone with a future quantum computer who recorded the traffic still meets X-Wing for the way in, and the link's own post-quantum seal around all of it.
- The record the check is made against is kept in the sealed list, so each of the person's nodes can check. A thief with one *unlocked* node can guess the password against it, slowly (Argon2id, 64 MB a guess); that thief already has the data.

## What only the person's own nodes read

The *sealed list*: which nodes are theirs, the password record, and the keys of their links. One entry kind, `own=`: a box of fixed sizes and a set of unnamed wraps, topped up with dummies to a multiple of eight.
Others see that such entries exist, not who opens them or how many. The device that made the Foldbase writes who is on the list.

## One identity for each person you connect with

A link has its own keys. All of a person's merged nodes open the same link with the same keys, so the other side sees one identity whichever node answers. Two people comparing find no shared key, id or name.

## Who learns or can do what

| Who | Before | After |
|---|---|---|
| Someone with a photo of the code | Everything: reads and writes the whole Foldbase, now and later | If quicker than the real device: an empty link, and the real device is told the code was used. Otherwise nothing |
| The relay | Boxes, sizes, times, network addresses | The same. It may guess from addresses and times that two boxes belong together |
| A person connected to me | Was a member of the whole Foldbase | One identity, what I chose to give, and when it changed |
| A member of a Foldbase shared the old way, whole | Which devices are mine, by `dev=` | Devices still show as separate members, unnamed as mine. **Old `dev=` entries stay in copies already made** |
| Two people I am connected with, comparing | The same keys and names | No shared key, name or id. The same words or file given to both still match, and so may the time |
| Google | The way in, unlocked unless an extra password was set: could open everything | The way in, always locked with the password. Google can guess at it offline; a weak password falls |
| A thief with one node, unlocked | Everything on it | Everything on it, and my links. Removal changes the keys; what was copied is gone |
| A thief with one node, locked | Can guess that device's password offline | The same |

## Not claimed

- Hidden timing or network addresses. A relay, or two people comparing notes, may still guess.
- Erasing. Neither a removed node nor someone I shared with can be made to forget.
- That codes and links handed out before this change are safer than they were: see the notes below as they are added.

---

## Note, 2026-12-26, evening: what is built

Both steps are on the screens (`app/connect.mjs`, `app/connect-copy.mjs`, `app/connect-ui.js`; the check in `app/keys/ins-figure/merge-auth.mjs`; the sealed list in `app/keys/con-figure/own-list.mjs`).

- **Connect.** Every picture the app draws for a camera is now an empty link. A link that opens a whole Foldbase is only ever text; the page refuses to draw one.
- **Merge.** Matching number, a yes, the password. Five wrong guesses a link, ten a day, counted on the device that answers. The recovery key opens the Foldbase with no other device.
- **The sealed list** replaces `dev=` marks. Old marks are read until the maker's device writes a list, then carried into it. `own-share.mjs` reads the list only and writes nothing that links.
  The account's own `acct-pair+` entries are written only where nobody else can read.
- **Google.** Nothing is kept there without the Foldbase password. A way in the password opened wins over an open one lying in the mailbox, which anyone who can write to that mailbox could have put there.
- **The slow code.** It waited for a full sync round over every place of the main Foldbase, dead ones included, then for the computer's public address. The link is met at the default relays and waits for neither.
  Fresh desktop app, real relays, one run each on one busy machine: 38.5 s before, 1.1 s after (112 and 118 s were measured earlier that day). The public address is left out of a link on purpose: it would name the computer to
  whoever scanned. Merged devices still get it, inside the Foldbase.

### Existing Foldbases

- They open as before. No device is cut off. The first merge asks for a password if there is none.
- A code from an older Foldbase, scanned by this one: refused, "update the other device". Codes last ten minutes. A code from this one, scanned by an older Foldbase: opens an empty Foldbase there.
- Full links already handed out go on working until the key is changed or that device is taken out.
- A Google way in saved without a password still opens with Google alone, with a warning, until the device that made the Foldbase sets one. Then the key is changed too. Copies Google kept are out of reach.
- By screen, with no network, now also needs the password.

### What still leaks

- **Old `dev=` entries**, and which door each device came in by (`grantedBy`), stay in every copy of a Foldbase that was shared whole. Members of such a Foldbase can still count its devices.
- **The relay** sees addresses, sizes and times, and which addresses use one box. It is also told a Foldbase's public root key by the device that made it, to keep others out of the box; so it can follow one Foldbase over a change
  of key. It is not told a device's key, name or code.
- **Two people comparing**: the same words or file match, and so may the times.
- **`own=` entries**: that there is a list, when it changed, and which device wrote it. In a Foldbase shared whole, only the maker's device writes them.
- **Guessing offline**: whoever has an unlocked device's sealed list (Argon2id, 64 MB a guess), or the locked copy at Google or the relay (PBKDF2, 600,000 rounds). A weak password falls.
- **A stolen, unlocked device** holds the links' identities until it is taken out, and in that time can speak as the person over them, and could move a link to itself first.

### Limits

- In a Foldbase shared whole, another member's device is no longer told which devices are the owner's. So a public page or form that only the owner's phone approved counts on the owner's devices, and not on that member's.
- Only the device that made a Foldbase can take devices out, or change the password where Google is used.
- The guess limits are kept by each device: a person with three devices online could be guessed at three times as often.

---

## Note, 2026-12-26, night: joined with Messages, files as pieces, the vault and the AI gate

### One way to connect with a person

A chat (`app/pairs.mjs`) and a link (`app/connect.mjs`) are two halves of one connection.

- **Met by an invite:** the chat is there. The link is made the first time something is shared, and its way in goes over the chat.
- **Met by a code:** "This is a person" begins the chat over the link. "This is mine too" merges, and a chat begun by then goes.
- **One identity for each relationship.** Each talk has its own secret, its own keys and its own link. The person's merged devices share them, so the other side sees one.
- **A device is taken out:** every link gets new keys, and every talk a new secret, sealed to a key the other side made for that talk and signed. Open invites end.
- **Disconnect** also stops the chat, and Block also ends the link. Unblocking brings the chat back.
- A contact is told only the relays the app uses for every phone, no longer the person's own list of places.

### What "the password" is

| Name on the screen | What it opens | Who checks it |
|---|---|---|
| Foldbase password | Merging, Google, the copy by screen | The person's own devices, by the sealed list |
| Password for Foldbase on this device | The files of this Foldbase on this device | This device |
| Vault passphrase | This Mac's vault | The vault |
| Recovery key | The Foldbase, with no device left | Whoever has it can open it |
| Vault recovery key | This Mac's vault, and nothing else | The vault |

The first Foldbase password is the device's own one, where that is long enough. A device that had a password and is merged opens with the Foldbase password from then on, and says so. The vault's two are named apart, since its key looks like the other.
In the vault, the links, the talks and the sealed list are kept as everything else is: `app/e2e/vault-desktop.mjs` moves them in, opens them there and searches the old profile for them.

### Files, and the person's own devices

`own-share.mjs` asks for a large file by its pieces, and a piece that failed is asked for again. A device that joined does nothing, whatever its switch says, until the sealed list names it.

### The AI gate

`app/test/ai-connect.test.mjs` tries every tool and every address with a lease for all of it. Talks, links, invites, codes, keys and the own list are in none of the answers, and none can be begun. No program that serves an AI imports them.

### Older Foldbases

`app/e2e/older-foldbase.mjs` makes them with the published app (d5c24fc) and opens them here: every entry is there word for word, an old code's device is still the person's, a link's friend is not, chats and open invites go on, and this app and the published one can write to each other.

### Limits

- **A talk with somebody on an older app** keeps its secret until they write once from a newer one. Taking a device out names them: that device can read those chats until then.
- **Until the other side has heard** of a new secret, the device taken out can still write as the person.
- **An introduction's number** is seen by both people introduced. A public link to a document given to two people is the same link, so they can match it.
- **A Foldbase other people can read** keeps no chats. A connection made from one has no chat.

### Correction, the same night

`app/e2e/vault-desktop.mjs` and `app/e2e/connect-merge.mjs` were extended for the above and have **not been run since**. So the screens of this join, and links kept in the vault, are not yet proven.
