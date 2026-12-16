# The envelope: one-use content keys, wrapped under the network's epoch key

Written 2026-12-09. Code: `envelope.mjs` (pure), wired in `net.mjs` (`sealedCarrier`, `sealBytes`, `openBytes`, `importKey`) and in `engine.mjs` (introductions, codes carried by hand). Tests: `test/envelope.test.mjs`, `test/envelope-carrier.test.mjs`, and the existing suite.

## What is now always true

Everything sealed under the network's key is written as

    tag (8) | wrap IV (12) | wrapped content key (32+16) | IV (12) | ciphertext+tag

A **fresh random content key for every object**, and that key **wrapped under the network's current key** (the epoch key). Nothing in front of it is in the clear: the tag is a hash of the wrap IV under a key made from the epoch key, so a holder of the key tells its objects from others without decrypting, and anyone else sees random bytes. Until 15 Dec 2026 an object began `FBE2` and then the epoch's 16-byte id, which sorted a place's objects by key and by file and joined the same key across places (`test/no-keys.test.mjs` is the standing list of what is left); those objects still open. Nothing is written the old way any more (a bare IV and ciphertext under the network key). That covers log segments, files' pieces and lists, the one-time introductions a relay holds, and the codes a person carries between devices.

What an attacker can do to an object was tried one byte at a time: every byte of an object flipped, one at a time, makes it unreadable; an object moved to another name or read as another kind does not open; a wrap lifted from one object onto another opens neither; a changed tag does not open it (the tag is part of what the wrap proves); 300 seals of one payload share no tag, wrap, IV or ciphertext.

## What it buys

- **A leak is one object.** A content key opens one object. No key is used for many objects, so the limit on how many random IVs one key may see is gone, and the epoch key touches only 48-byte wraps.
- **One object can be shared.** `exportKey` hands over one object's content key; it opens that object and nothing else. This is the base the narrower shares of `sharing-levels.md` need (a document, a file, a row), and what retracting one thing will need.
- **A key change need not touch the object.** `rewrap` (tested: a 250,000-byte object needs a 68-byte record) lets someone with only the new key open an old object, and is kept for what it will be needed for: letting someone read some history but not all, and handing over one object. The engine does not use it: it keeps the old keys instead (see below), which turned out simpler and is what removes the cost.

## What it does not do

- **It takes nothing back.** Someone who held the old epoch key and copied the object (or its wrap) can still open it. Rewrapping does not change that. Only never having had the bytes does.
- **It is not Signal's ratchet.** The ratchet deletes each message key after use, which is right for messages nobody keeps and wrong for a log people must be able to catch up on. No key is deleted here. The hybrid in the note we were given (a key per object, wrapped under a group key, rotated on membership change) is what this is.
- **It is not MLS.** MLS needs the group to agree on exactly one commit per epoch (RFC 9750 gives that job to a delivery service), and a decentralised version is still an individual IETF draft. Here the founder orders epochs, as it already did: a new key is made and wrapped to each remaining device (a few dozen bytes a device, so about 100 KB for a thousand devices). OpenMLS builds for the web only with a `js` feature and officially supports Linux, Windows and macOS, so it is not a drop-in either. What MLS adds that this does not: log-sized key updates for very large groups, and a member updating its own key to heal after a compromise nobody noticed. Neither is needed at the sizes we have; both are a reason to look again later.

## The cost, one way

**An older build cannot read what this one writes.** Every device has to run a build that reads envelopes before the first one writes them (this build reads both). Old data still opens (tested). A device on an older build will see nothing newer until it is updated. Pushing to main deploys the relay only: the app's own update is separate, so the order matters.

An object is 68 bytes larger than before envelopes (96 over its payload, 28 before): a thousand small objects is 68 KB.

## The key new writing is wrapped under changes on a schedule (15 Dec 2026)

Code: `keys/rec-pattern/eras.mjs`. There are two keys where there was one. The space key still names things, opens a relay's box and changes when a device is removed. New pieces of the log are wrapped under an **era key**, which the founder's device replaces every 30 days (hand-set) and leaves for each admitted device in one small record wrapped to that device. Nothing already stored is sealed again or sent again; each file's key record (below) is made again under the new era. In `test/eras.test.mjs` a change of era wrote under 3 KB where a change of the space key on the same space wrote 123,737 (12 rows, one 120,000-byte file, one other device).

So a link made before the last change gives what was written before it and no more, until the founder's device has seen whoever used it. It is not forward secrecy, and a device that is taken over holds every era key.

## A file's key is in a record of its own (15 Dec 2026)

Code: `keys/seg-figure/file-record.mjs`. A file (whole, or its pieces and the list of them) is sealed under 32 random bytes made for that file, and those sit at each place in one small `key/` record. Deleting the file for good removes the record; what is left there does not open with the space key, whether or not the place lets the file's own objects go (a relay removes a `key/` name and nothing else). It takes nothing back from whoever opened the file, was sent a link to it, or copied the record first. Files written before this have no record and open as they did.

## Taking a device out no longer sends the history again (built, for routes that are an account)

I had planned to rewrap every object's key and said the obstacle was names (they are sealed under the key that changes). The better way round it: **keep the old keys.** A device that stays already has them; a link made after a change carries them (`oldKeys`, up to 32; a link grows by about 90 characters a change); a device that follows a key change keeps the one it leaves. Names under an old epoch are then listed with the old key, and objects opened with it, so what is already on the route is read where it lies and is not sent again. Measured, in one test (a mailbox, a founder and three devices, thirty entries of 15 KB, one device removed; `test/rotation-ring.test.mjs`):

| | wrote for the removal |
|---|---|
| before | 2,742,720 bytes in 169 messages (the history twice: once under the new key, once handed over under the old) |
| now | 10,969 bytes in 2 messages |

Also tested: the removed device keeps what it had and reads nothing after; a device that joins after the removal reads the whole history from the route alone (and after two changes, three epochs of it); a link from before this change still joins; a removed device that writes under the old key before it learns it was removed gets nothing into the other devices' views.

**That last one was a hole this change opened, and is closed.** Reading the old epoch means reading what a removed device writes there. Its entry is not counted (its signer is no longer allowed) but `view()` showed uncounted entries, so it appeared. Now an entry whose signer is KNOWN not to be allowed (a grant taken away, a key that may not speak as that writer, a capability expired or not yet valid) is not shown; one that is only not yet signed is shown as before. That is a change to what every device shows, not only after a removal.

**Not covered, said so:**
- **A relay with boxes still sends the history again.** A new key opens a new box there, which is how a removed device is kept out of the relay; the old box stays open to anyone with the old key, so history is copied into the new one. It is free for our own relay and the same as before.
- **Someone who had the old key and copied the data still reads it.** Nothing here changes that.
- **If the old objects are gone from the route** (deleted by a person, or by the provider), a device that joins later has no history, and nothing yet notices and sends it again.
- The cap of 32 earlier keys is a typed gap, hand-set.
