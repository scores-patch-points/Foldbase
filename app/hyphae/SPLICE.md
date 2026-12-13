# The Splicer (SYN·Ground): two pockets become one

Status: a design note and the part of it that needs no new path through the engine. Nothing here has run on two real devices. The owner has not confirmed the PICKs below.

## What a pocket is in this code
One log. One space key (it changes when a device is removed). One root key, which every grant in the log traces back to. One founder device, which holds the root key and is the only one that can remove a device. The log's name is part of every signature and every grant in it.

## What "become one" can mean here
It cannot mean one log. Tested (`splice.test.mjs` 1): pour pocket B's entries into pocket A's log with pharos' own `merge`, trust both roots, and every entry of B is refused as "bad signature", because B's signatures name B's log. Only A's founder could re-sign them, which would make A's founder the author of everything B wrote. `app/merge.mjs` (two roots cross-granting full rights inside one log) has the same limit and also gives each founder write and grant power over the other's people.

So the two logs stay two. What becomes one is how the pocket is read and who answers for it:
- **One agreement**, signed by both founders, written into both logs (kind `splice+`).
- **One view** over both logs: the people of both, the history of both, the clashes between them.
- **Two founders**, each still the only one who can change their own side. Nothing is merged into a winner.

## Who must sign
Both founders, each with the node key their pocket granted from its root (the one non-guest grant). The signed text names both pockets: root, log name and founder. One signature is a half, and a half counts for nothing. A member, a guest, or the founder of some third pocket cannot make either signature: the engine signs this statement only for the founder device of the pocket it names (`signStatement`, one line).
A pocket is proved to exist by the grant the root signed to its founder, which travels with the offer. Joining a pocket to itself, or to one that cannot show such a grant, is refused. A record counts in a view only if each named founder is the founder that pocket's own log shows.

## Devices, keys, history
- **Devices.** A device keeps its grant in its own pocket. After a splice the view lists the members of both, each with the pocket it belongs to. A founder removes a device from its own pocket only (PICK: the minimal reading of "either founder can still remove"; a founder cannot remove the other pocket's people). Removal is the engine's, unchanged.
- **Keys.** Each pocket keeps its own space key and root key. The splice moves no key.
- **History.** Both histories are kept whole, ids unchanged, and listed together. Whether an entry counts is still decided by its own pocket, so an entry from a device that was removed stays refused. Order across pockets is by each device's own clock, then id: it proves nothing about what was seen first.
- **What is not built: letting each side's devices read the other's log.** That needs a key handed to every device of the other pocket, and every later removal must hand the new key on. See typed gaps.

## What a clash is
Something both founders have stated, with different values: today who the network is for (me or others). A rules list (for example, may members add other people) will use the same list when it exists. A clash is listed as open, with both sides' words. Nothing picks a side, not the older pocket, not the one named first. It stays open until a founder changes their own side to match, by the setting they already have; then it is no longer a clash. Until it is settled each pocket keeps its own rule for its own people (PICK).
**One open clash holds the door.** If the two disagree on who the network is for, no device of a pocket that said "me" is opened to the other's people. This follows the existing rule that a private pocket never admits others. `mayOpen` is the check the key exchange must ask first.

## Words reused
`conflicts`, an address per clash and a person naming a side are the words of branch merge (`branches.mjs`, `BRANCHES.md`). Here the sides are two pockets, and naming a side is a founder changing their own setting. The pairing words (half, whole, both signed) are those of `pair.mjs`.

## PICKs (the owner has not confirmed any)
1. Two founders who disagree: keep both as an open clash. Never the older founder.
2. Each founder governs only their own pocket's people.
3. While a clash is open each pocket keeps its own rule; only an `audience` clash holds the door.
4. Two logs, not one. The splice is a record, not a copy.

## Built and tested
- `hyphae/splice.mjs` (pure): the record and its two halves, `sideFrom`/`sideOfLog`, `joined`, `clashes`, `mayOpen`, `keyPlan`, `validPartyBoxes`, text for passing an offer by hand. Tests: `hyphae/test/splice.test.mjs` (17, on real pharos logs).
- `app/splice-pockets.mjs`: Foldbase's side. A real space as a side; `offer`, `answer`, `accept`; `giveWay` (settle `audience`); `partyOf` bundles the pocket's device box keys as the log holds them. Tests: `test/splice-pockets.test.mjs` (6, real spaces over relays, the engine's own removal).
- `app/splice-ui.mjs`: the sheet and its words. Tests: `test/splice-ui.test.mjs` (6).
- In the engine, two small places: `signStatement` signs the splice text for the founder device of the pocket it names, and `standing()` reads the grants in force. In `hyphae/kinds.mjs`, one kind: `splice+`.

## Typed gaps (todo tests state each)
- Who receives a key is decided (`keyPlan` in `hyphae/splice.mjs`, tests 12-16): for a counted link with the door open, every member device of each side with a verified box key; a member with no known box is named `unready`, never skipped silently; a side that has not said `audience: others` hands nothing, even with no open clash — agreement is not admission. Full blur by key, never by filter. The other founder's box keys travel bundled in its party details (`partyOf`), each verified under its own device's signature (`validPartyBoxes`, test 17; `splice-pockets` test 6).
- A device of A reading what B's devices write still needs the engine half: each founder wrapping its pocket key for `keyPlan`'s list (a sealed invitation to each device, the `sinv+` shape that exists for conversations, but across pockets where the device is no member of the founder's space), the access journal recording what was handed out, and every later removal handing the new key to the stayers on both sides.
- Where a new entry is written in the joined pocket, and how a page shows two logs as one list.
- A rules list: none exists in the engine, so only `audience` can clash from a real pocket.
- The founders' devices being sure whom they are signing with: an offer travels by hand and nothing compares codes yet.
- Taking a splice apart. The record is append-only and has no end.
- Three or more pockets: the view joins any chain of counted records, the screen shows pairs.
