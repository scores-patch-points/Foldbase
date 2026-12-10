# The seam between Hyphae and Foldbase, checked in the source

The build plan (M1) said: check the engine seam before promising the split. This is that check. Read from `app/engine.mjs` and `app/pim-seal.mjs` at `db3d692` (main, 10 Dec 2026); the counts are from running code, not from the docs. The app test suite was not run for this note (see "Not done").

## Verdict

**The split is not clean today, and it does not follow a file boundary.** `app/engine.mjs` is 2,090 lines, and 1,800 of them (`openSpace`, lines 289 to 2089) are one function whose closure holds the log, the keys, the routes, the pacing and every app thing at once. Moving the file or splitting it by line ranges would not separate the two; each piece has to be pulled out on its own. What is already separate is the vendored pharos (`app/vendor/pharos`), and now the new code in this folder, which was written on the Hyphae side and is held there by `test/seam.test.mjs`.

## What is mixed, measured

| Where | What it shows | Side |
|---|---|---|
| `engine.mjs` imports | 41 relative imports. 8 are vendored pharos. 15 are routes and carriers (`gmail`, `gdrive`, `outlook`, `jmap`, `filen`, `gas`, `nostr`, `peers`, `route-policy`, `route-memory`, `net`, `box`, `space-file`, `beside`, `inbox/client`): Hyphae's by the plan. 10 are about what the bytes mean (`tabular`, `relational`, `graph`, `automation`, `project`, `branches`, `history`, `naming`, plus `syncmap`, `welcome` for the Devices screen): Foldbase's. 8 are neither clearly (`sealed`, `network-id`, `network-plan`, `commons-*`, `pacing`) | Mixed in one file |
| `OPS` and `addrOf` (were `engine.mjs:54` and `:118`) | **Moved (10 Dec 2026).** The 86 operations and the address of each entry are now descriptors: 76 in `app/kinds.mjs` (Foldbase's) and 10 in `app/hyphae/kinds.mjs` (retract, erase for good, where a file's bytes are kept, device marks, sealed invitations, the space's name, and the account's four). `openSpace({ kinds })` takes the app's list; with none it is Foldbase's. `test/kinds.test.mjs` pins all 86 kinds, their cells and 258 addresses from the engine as it was | Cut. 43 other lines in `engine.mjs` still READ kinds by name: see "What is still in the engine" |
| `pim-seal.mjs` | One file holds the key that only an account's own devices have (`put`, `maintain`, `rotate`, `holdsKey`: Hyphae's) and `CLEAR`, the list of which mail fields stay readable (`mail+: id, blobs`, and so on: Foldbase's) | Two jobs, one file |
| `engine.mjs:229, 1566-1580` | "A space that holds mail is not opened to other people (setAudience)." A Hyphae rule written about mail. It should read: an account-private pocket never admits other accounts | Hyphae rule, app word |
| `markMine`, `members()`, `memberCode`, `verifyMember` and the Devices screen words | The device marks are Hyphae's; their words on the Devices page are Foldbase's. Both sit in the same `space` object | Mixed |
| `pim.mjs` (the mail helper) | A node, but one that speaks IMAP and SMTP, so Foldbase's | App, doing a node's job |

The plan's five "wrong side" pieces all check out. The numbers above are new.

## What was done in M1 on the right side of the line

`account.mjs` (the Convener) and `commons.mjs` (the Cartographer) are new and import only the vendored pharos. Nothing in them knows what a file, a folder or a mail is. `test/seam.test.mjs` walks the imports reachable from `index.mjs` and fails on any file under `app/` other than `app/vendor`, any package name, or any `import()` it cannot read. It was tested against an engine import it must refuse.

## What is still in the engine

Measured after the second cut (10 Dec 2026): `engine.mjs` is 2,019 lines, and names an entry kind on 34 lines outside the table (43 after the first cut; the table and the address function were the first). What was cut and what is left:

| Group | Lines now | What it is | State |
|---|---|---|---|
| Which entries hold bytes outside the log, and where those bytes are kept | 0 (was about 9) | `referencedHashes`, `placements`, `bytesNamedBy`, `keyedContent`, the tombstone sweep | **Cut.** Each kind's descriptor says it in a `bulk` field (`named`, `keyed`, `scan`, `own`, `placedWith`) and `hyphae/bulk.mjs` answers from the table. `tomb+` moved to Hyphae's kinds. `test/bulk.test.mjs` carries the old code verbatim as an oracle and compares it with the new over 1,500 randomized logs and every kind |
| Kinds that are Hyphae's | about 9 (`retract`, `dev=`, `keep=`, `sinv+`, `tomb+`) | substrate behaviour that names its own kinds | Nothing to cut: they are Hyphae's, and are in its table |
| App-facing file features | about 9 (`file+` x5, `voice+` x2, `read`, `media+`) | naming a file in a list of problems, `holdings` by kind, opening a remote file, sharing one | Not cut: they are the app's, and move out with the next group |
| App features built into the space object | about 16 (`tb+`, `fld+`, `rows+`, `cell=`, the automation kinds, `branch+`, `branch-merge+`) | `landTable`, `importTable`, `landRows`, the automation log and runs, branches | **Next cut.** Move them to a wrapper the app puts around a space (`withApp(space)`), keeping `ENGINE.importTable` and the rest working for the page |

The 10 app-meaning modules the engine imports (`tabular`, `relational`, `graph`, `automation`, `project`, `naming`, `branches`, `history`, `syncmap`, `welcome`) go with the last two groups. Until they do, the engine cannot be loaded with no Foldbase file in its imports; the default table (`import './kinds.mjs'`) is one more, and goes when callers pass their own.

## What would move, in the order that costs least

Each is a change to `openSpace` or its neighbours, and each needs the app suite to pass before and after. None is done here.

1. **Entry kinds. Done, in two cuts.** The table and the address function left the engine first (it was 2,090 lines, then 2,031). The second cut took the questions about bytes held outside the log (it is now 2,019). What is left is in the next section.
2. **`pim-seal.mjs`.** Move the key-holding half behind a name that says "account-private"; leave `CLEAR` in the app and pass it in.
3. **The audience rule.** Rename it for what it protects, and let the app say which of its kinds make a pocket account-private.
4. **Device marks.** Keep the marks and the code check in Hyphae; leave the words in the Devices screen.
5. **Routes.** Move the 15 carriers behind the shelf contract's own folder. They already arrive as adapters; this is a rename and a move.

## Not done

- The full app suite (192 test files) was not run, so its baseline on this machine is unknown. `pim-trust` and `accounts` were run and pass.
- Accounts reach the engine in four small places in `engine.mjs`: `signStatement` (one method: a key signs a binding, a pair, an ask, an agreement to join, or its own account record, and nothing else), four entry kinds that are Hyphae's own (`acct-pair+`, `acct-ask+` in shared pockets and naming pocket nodes only; `acct-rec+`, `acct-join+` in the account space), and the audience rule: a space holding `acct-rec` or `acct-join` joins mail and contacts in `PERSONAL_KINDS`, so it is never opened to other people. That is the "account-private pocket never admits other accounts" rule, still carried under the old code `HOLDS_MAIL`. They are in `OPS`, the table this note says should flip to the app; four more entries there is a small step the wrong way, and the one reason it is not done yet is that the table has no app-declares path to flip to. The rest is `app/account-pockets.mjs`, which calls the existing `removeDevices`. The account log itself is never written into a pocket (`account-pockets.test.mjs` 10).
- Node IDs are still made by `network-id.mjs` from the device key and the network's root key. The account lists node keys, not these short IDs.
