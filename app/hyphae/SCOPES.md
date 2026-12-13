# Scopes: one lock for one thing (the Resealer), and an area run for the owner (the Steward)

Plan M4 (Reach). Roles: REC·Figure "Resealer" (lock one object again) and DEF·Pattern "Steward" (run an area under a limited lease). Code: `reseal.mjs` (pure). Tests: `test/reseal.test.mjs`, `app/test/reseal-space.test.mjs`.
**Status: the owner chose a log entry (11 Dec 2026), so the `lock=` kind is in the table (kinds.mjs) and a reader learns of a new lock from the log alone. The lock, its card and the lock-again are built and tested on their own and on real devices. Nothing in the engine calls them yet: the reader, the signing, and the sweep are not built (last section). Nothing here has run in a page or on two real machines.**

## How things are locked today
- One key, the **epoch key** (`share.key`), covers the network. Every object (a piece of the log, a file piece, a list, an introduction) is written in an envelope (`envelope.mjs`): a fresh random key for that object, wrapped under the epoch key. A file's key is made from the epoch key and the file's hash, so a file link opens one file.
- `removeDevices(pubs)` (the founder's device only) makes a new epoch key and seals it to each device that stays, by its box key, in a `rekey` entry the founder signs. It grants the devices that stay again, ends every link made before, revokes the removed device's grant, and keeps what that device wrote while it belonged.
- `oldKeys` (up to 32) are the earlier keys. Devices that stay keep them and a link made later carries them, so old objects are read where they lie and are not sent again. `handOver` sends the founder's own entries under each old key, so a device that has not moved yet still hears of the change.
- **A removed device keeps** the keys it had and everything under them that it holds or can still fetch. It never gets the new key, so it reads nothing written after. This takes nothing back.
- So there is no way to take ONE thing from ONE person who stays. The tools are all or nothing: remove the person, or (mail only) replace the mail key, which has its own list of holders (`pim-seal.mjs`: its wraps are `pim-key+` entries, with a number for each generation, and `rotate`).

## What a per-object key is
- Every object already has a random key of its own. What it lacks is a second way to it that does not run through the epoch key.
- A **lock key** `L`: 32 random bytes, made when an object is locked or locked again. The object is an ordinary envelope whose epoch is its own: the same shape as any other object, opened by the same code when it is given `L` by the lock's id (the `ring` that `open` already takes).
- `L` is never written anywhere. It exists only as **wraps**, one small sealed copy for each reader, sealed to that reader's own key: a device's box key through the engine's `sealFor` and `openSealed` (what `rekey` uses), or a person's own secret (`recovery.mjs`, as `keylogin.mjs` does).
- The wraps travel in a **card**: the lock's id (a hash of `L`), a number (1, 2, ...), the lock it replaces, the object's name and address, the time, the wraps, and a signature. The wraps are sorted and carry no names: a reader tries each. The card shows how many readers there are and no names. That hides who from someone who holds only the card; it is no promise of anonymity: the count, the time, who signed it and the address it is for are all in the clear.

## How an object gets one, and who it is wrapped to
- The readers are worked out from the log: `readersOf` asks `canRead` in `access.mjs`, written for this ("the question key distribution asks before sealing a scope key to a device") and called by no code in the app until now. A reader holds a read capability that covers the object's address, now.
- **Today that returns every device.** The engine gives each device it lets in read (and write, unless the founder's rule says look only) on `*`. `canRead` leaves someone out only if the owner gives members capabilities for some areas only, or the owner's device names the readers itself. The lock does not care which: it takes a list.
- A device that can open the object today makes `L`, seals the same bytes under it at a new name, wraps `L` to each reader, and signs the card. That is number 1. An object nobody locked has no card and is read as before.

## What locking again does, and does not do
- **Does.** The same steps with the readers as they are now: a fresh `L`, the object sealed again, a card that cites the old lock. A reader whose access was withdrawn gets no wrap. It still holds the epoch key and is still in the network, and it cannot open the new object. Every other reader can. No other object is touched and there is no `rekey`.
- **Does NOT.** Take back anything it already holds. If it opened the old lock it still has the old key and bytes, and they open. If it copied the words it has them. The old object stays on every place that holds it until it is erased (only places that can delete; a mailbox or drive folder can only trash). **The first lock of an object that is under the epoch key leaves that original where it is, and everyone with the epoch key still opens it until it is erased.** A re-lock protects what is locked next, as a key change does. The screen has to say so: "This does not take back what they already have."
- A device that cannot open the old lock cannot lock it again. Two locks made at once from the same one are two newest cards; a reader opens whichever it has a wrap in. To be sure someone is out of both, lock again from the newest cards seen.

## What a Steward lease is, in what `access.mjs` already has
- A lease is a `capability` entry: a subject (a device key), a writer pattern, a **scope** (address prefixes: the area), **rights** among read, write and grant, `from`, `until`, who granted it, and a signature.
- A Steward is a member device holding read, write and grant on an area, until a date, granted by the owner. It may write there and hand on narrower capabilities. A grant can only narrow: a scope inside, rights within, `until` no later, `from` no earlier. One that does not fit is no grant at all, not even for the part that fits.
- Locking again decides who reads, which is the grant right. So: **a card counts if its signer is the owner, or held read and grant on the card's address at the card's own time** (`mayFrom`, `cardWhy`). If the card is a log entry, the log's own gate asks for write as well. Outside the area, or after `until`, it does not count.
- **Expiry and revocation differ.** A card made while the lease was live still counts after `until`, since time is judged when it was written (a device's own clock: this bounds mistakes, not a writer who lies). Revoking the lease takes the grant itself away, and with it every card the Steward signed and everything it handed on: the lock falls back to the owner's last. That is the safe way round. What the Steward already unwrapped stays with it.
- Not built: nothing locks again when a lease ends. The owner's device needs a sweep and a private list of who each lock was made for, kept off the log because the card hides it on purpose. The facade's `enforceLeases` is the same job for key files.

## Beacon and read scopes, only as far as this needs
- A Beacon (SIG·Ground) says which prefix a device wants. `readersOf` already matches by prefix, so a declaration would be one more input to who is wrapped. Not built: the declaration entry.
- A folder key (one key, wrapped once for each reader, with each object's lock key wrapped under it) is the same card over a prefix, and the nearest key above an address wins (the older EO-DB `encryption-scope.ts`). Not built.

## Old data, and what an older build does
- An object never locked again has no card and this code never touches it. Tested: its bytes are the same after a sibling is locked, and it opens as before. The envelope itself is not changed.
- An older build sees a locked object as an envelope of an epoch it does not know, and shows it as unreadable (`ENVELOPE.md`, "the cost, one way"). Update devices before the first lock is written.
- A key change does not lock locked objects again, since they are not under the epoch key. A removed device keeps its wraps. A full removal has to lock again each locked object that person could read.

## The cost
- One re-lock writes the object once (its own size and the envelope's 108 bytes) and a card: about 390 bytes, and 213 for each device reader (a 157-byte wrap, written as text). A card of three device readers is about 1,030 bytes. It reads and writes nothing else: the log and every other object are not touched, so what it costs is that one object and the number of readers, not the size of the log. A 250,000-byte object is over 99% of what one re-lock writes.
- A whole-network key change writes about 100 bytes a device and no objects. This is the other trade: more for one object, but only for the people who stay. A reader tries each wrap until one opens.

## What the engine would have to change (not done)
1. **A place for the card — done.** The owner picked the log entry (not a route object): `lock=` is now in `kinds.mjs` (`LOCK_KIND`, `latest: 'descent'`, cell `REC·Figure`), the pins moved 90 to 91 and `app/INSTALL.md` is regenerated. Two things this buys that a route object would not: (a) **the re-lock trajectory is first-class** — because the log is append-only and the head is a projection, the whole chain of cards (each `gen`/`prev`/`at`/`by`, how the reader set shrank or grew) is kept and queryable, and only `descent` is thrown away in the projection; a route object would overwrite exactly that history. (b) A reader learns from the log alone, with no extra fetch or name to guess. **Write gate:** a card written as a log entry must also pass the log's own gate, so a re-lock that lands counts only if its signer held *write* there too — `mayRelock`/`cardWhy` check read+grant, and the entry's counting adds write, so in the log the effective rule is read+grant+write. A read+grant-only helper (the `fits` case in the tests) may sign a card that validates but cannot put it in the log.
2. **The reader — done.** The engine reads the `lock=` cards in its log into a lock ring (`lockRing()`: lock id to the key this device unwrapped from a card, via `deviceWrap` and `Reseal.lockRing`), and `readLocked(cardName)` fetches the bytes at the card's name off the routes that hold them and opens the lock it holds. Proven on real devices and a relay (`app/test/reseal-space.test.mjs`): a device reads a locked object its wrap opens, and not one it was withdrawn from.
3. **Signing.** `signStatement` signs a short fixed list of statements (a binding, a pair, an ask, a join, a splice, an account record); a card would be one more, one line. The tests sign with a key of their own.
4. **The name of a locked object**, which has to look like any other object's name to a place that holds it. `reseal.mjs` takes the name as an argument and makes none.
5. **`removeDevices`** locks again each locked object the removed device could open; and the sweep, and the words for the screen.
Not exported by `index.mjs`: `reseal.mjs` needs `envelope.mjs`, Hyphae's by the plan but still in `app/`, and the seam test would refuse it.

## Primitives, none new
`envelope.mjs` (AES-256-GCM through WebCrypto), the engine's `sealFor` and `openSealed` (P-256 key agreement and AES-GCM, the one `rekey` uses), `recovery.mjs` `wrapLink` (a person's secret; in the tests only), and `vendor/pharos`: `access.mjs` (`verifyAccess`, `canRead`) and `identity` (Ed25519 signatures). No new package.
