# The Splicer (SYN·Ground): two pockets become one

Status: the agreement and the key exchange are built and tested on real engines in Node. No screen runs the key exchange yet, and nothing here has run on two real devices. The owner has not confirmed the PICKs below.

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
- **Keys.** Each pocket keeps its own space key and root key. The agreement moves no key; the key exchange after it does (below).
- **History.** Both histories are kept whole, ids unchanged, and listed together. Whether an entry counts is still decided by its own pocket, so an entry from a device that was removed stays refused. Order across pockets is by each device's own clock, then id: it proves nothing about what was seen first.

## How each side's devices come to read the other (app/splice-keys.mjs)
A device of B reads A as a view-only member of A, in a store of its own. Nothing is copied between the logs.

1. **A handout** is a `splice-key+` entry: a view-only link into A, made from an invitation of its own, sealed to ONE device of B and signed by A's founder device (`signStatement` signs it only for its own pocket). A reader opens it only if the signature is the founder's named in a counted agreement, it is addressed to that device, and what opens is a read-only link into that pocket by that invitation.
2. **The first one is by hand**, founder to founder (`offerKey`, `takeKey`), because until then neither can read the other's log. It is sealed to the box key the other founder's device signed for itself.
3. **The rest travel as entries.** Each founder device runs `reconcile`: it reads who is in the other pocket from that pocket's own log (through its view-only copy, never from the other founder's say-so), gives each of those devices a handout, and copies what was given to its own devices into its own log, where each device finds its own (`readsFor`).
4. **One view** is `sharedView`: both logs' entries, each with the pocket it was written in.
5. **A removal shuts the device out of both.** B's founder removes b1 as always. At A's founder's next `reconcile` b1's grant is gone from B's log, so A's key changes without the device b1 read A by. If either founder says their pocket is for its own devices only, all of the other side's ways in close the same way.

Limits, plainly:
- Whoever can get into either pocket can read both.
- A removal reaches the other pocket when that pocket's founder device next runs `reconcile` with a fresh copy. Until then the removed device still reads the other pocket.
- A new key stops what is sealed under it. A member looks for a key change before it sends anything, so what it wrote while away goes out under the new key. One that can reach no place at all cannot hear of the change, and still sends to a device connected straight to it.
- What a device already read, it keeps.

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
- `app/splice-keys.mjs`: the key exchange. Tests: `test/splice-keys.test.mjs` (10, two pockets of real engines over two real relays, including removal in each direction).
- In the engine, small places: `signStatement` signs the splice text and a handout for the founder device of the pocket it names, `standing()` reads the grants in force, `readerLink()` makes a view-only link of its own. In `hyphae/kinds.mjs`, two kinds: `splice+` and `splice-key+`.

## Typed gaps (todo tests state each)
- A screen for the key exchange: passing the first key, running `reconcile` while the founder's device is open, and keeping each device's view-only copies open.
- The access journal does not record handouts.
- `keyPlan` in `hyphae/splice.mjs` states the same rule as `reconcile` over pure sides (tests 12-16); `reconcile` does not call it, because it has to read grants and dates from real logs.
- Where a new entry is written in the joined pocket, and how a page shows two logs as one list.
- A rules list: none exists in the engine, so only `audience` can clash from a real pocket.
- The founders' devices being sure whom they are signing with: an offer travels by hand and nothing compares codes yet.
- Taking a splice apart. The record is append-only and has no end.
- Three or more pockets: the view joins any chain of counted records, the screen shows pairs.
