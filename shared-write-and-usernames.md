# Usernames, and several people writing to one place (proposal, not built)

Asked by the owner, 2026-12-14. Nothing here adds a credential scheme; each part that would is marked **decide**.

## What a username would add

A personal account (your own mailbox, drive, bucket) today holds locked copies of a space's link, opened by a passphrase (`app/recovery.mjs`, each with its own random salt).

| A username would | |
|---|---|
| make guessing harder | no. A username is guessable and often public; the per-copy salt already stops one guess being reused |
| prove who you are | no. Proof is the device's signing key and the grant it holds |
| find your copy among many people's | **yes**. Without it, every copy in a shared place must be tried against your passphrase (600,000 rounds each) |
| let one person change their passphrase without touching anyone else's | **yes**, in a shared place |

**Recommendation.** No username for a personal account. For a place several people share, use the username as an **address, not a second secret**: the object's name is derived from username and passphrase together, so only someone with both can find it and nobody can list who has one. It is never stored readable. **Decide** before this is built.

## Shared write: one folder, one file per writer

Do not let several people write one file. A pharos already gives each writer its own file, merges by union and never overwrites, and a route holds sealed segments whose names are sealed too (`app/net.mjs`). So a shared Drive folder or bucket needs no locking: each writer only adds objects.

What the storage still allows: anyone with write access to the folder can **delete** another's objects. Signatures stop forgery, not deletion. Other devices keep their own copies.

## Encryption partitioning

Today **one key opens a whole space**. What someone must not read, they must not get the key for (`sharing-levels.md`).

| Way | Cost | Gives |
|---|---|---|
| **A. One pharos per audience** (recommended) | small: exists today, as Portals does it | each person's locked entry lists the pharoses they may open (their own, the team's). One shared folder holds them all side by side |
| **B. A key per part of one pharos** (database, table, document) | large: engine work, not started (`sharing-levels.md`) | items can be shared finely and searched across |

Start with A. Go to B only when something must be shared that cannot be its own space.

## What a shared folder cannot hide

Anyone who can list a shared folder sees how many objects there are, their sizes and times. They cannot read them, but they learn that *something* is there. So the rule "an account without access must not learn that a pharos exists" holds for a shared folder only against people who cannot list it. Where members must not learn of each other, use the relay's boxes (an address made from a secret), not a listable folder.

## Decide

1. Username as an address for shared places: yes or no.
2. Partitioning: A now, B later.
3. Decided 2026-12-14: a space opened with its account passphrase, passkey or recovery key **may make changes at once** (the engine's `ownLink`). Removing a device, ending the links or stopping sharing cuts it off. Copies kept before this stay view only until kept again.
