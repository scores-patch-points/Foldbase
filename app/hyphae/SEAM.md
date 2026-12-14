# The seam between Hyphae and Foldbase, checked in the source

The build plan (M1) said: check the engine seam before promising the split. This is that check. Read from `app/engine.mjs` and `app/keys/ins-figure/pim-seal.mjs` at `db3d692` (main, 10 Dec 2026); the counts are from running code, not from the docs. The app test suite was not run for this note (see "Not done").

## Verdict

**The split is not clean today, and it does not follow a file boundary.** `app/engine.mjs` is 2,090 lines, and 1,800 of them (`openSpace`, lines 289 to 2089) are one function whose closure holds the log, the keys, the routes, the pacing and every app thing at once. Moving the file or splitting it by line ranges would not separate the two; each piece has to be pulled out on its own. What is already separate is the vendored pharos (`app/vendor/pharos`), and now the new code in this folder, which was written on the Hyphae side and is held there by `test/seam.test.mjs`.

## What is mixed, measured

| Where | What it shows | Side |
|---|---|---|
| `engine.mjs` imports | 41 relative imports. 8 are vendored pharos. 12 are routes and carriers (`outlook`, `jmap`, `filen`, `nostr`, `peers`, `route-policy`, `route-memory`, `net`, `box`, `space-file`, `beside`, `inbox/client`): Hyphae's by the plan (three provider modules left in the Dec 2026 removal of outside-provider integrations). 10 are about what the bytes mean (`tabular`, `relational`, `graph`, `automation`, `project`, `branches`, `history`, `naming`, plus `syncmap`, `welcome` for the Devices screen): Foldbase's. 8 are neither clearly (`sealed`, `network-id`, `network-plan`, `commons-*`, `pacing`) | Mixed in one file |
| `OPS` and `addrOf` (were `engine.mjs:54` and `:118`) | **Moved (10 Dec 2026).** The 86 operations and the address of each entry are now descriptors: 76 in `app/kinds.mjs` (Foldbase's) and 10 in `app/hyphae/kinds.mjs` (retract, erase for good, where a file's bytes are kept, device marks, sealed invitations, the space's name, and the account's four). `openSpace({ kinds })` takes the app's list; with none it is Foldbase's. `test/kinds.test.mjs` pins all 86 kinds, their cells and 258 addresses from the engine as it was | Cut. 43 other lines in `engine.mjs` still READ kinds by name: see "What is still in the engine" |
| `pim-seal.mjs` | One file holds the key that only an account's own devices have (`put`, `maintain`, `rotate`, `holdsKey`: Hyphae's) and `CLEAR`, the list of which mail fields stay readable (`mail+: id, blobs`, and so on: Foldbase's) | Two jobs, one file |
| `engine.mjs:229, 1566-1580` | "A space that holds mail is not opened to other people (setAudience)." A Hyphae rule written about mail. It should read: an account-private pocket never admits other accounts | Hyphae rule, app word |
| `markMine`, `members()`, `memberCode`, `verifyMember` and the Devices screen words | The device marks are Hyphae's; their words on the Devices page are Foldbase's. Both sit in the same `space` object | Mixed |
| `pim.mjs` (the mail helper) | A node, but one that speaks IMAP and SMTP, so Foldbase's | App, doing a node's job |

The plan's five "wrong side" pieces all check out. The numbers above are new.

## What was done in M1 on the right side of the line

`account.mjs` (the Convener) and `commons.mjs` (the Cartographer) are new and import only the vendored pharos. Nothing in them knows what a file, a folder or a mail is. `test/seam.test.mjs` walks the imports reachable from `index.mjs` and fails on any file under `app/` other than `app/vendor`, any package name, or any `import()` it cannot read. It was tested against an engine import it must refuse.

## What is still in the engine

Measured after the third cut (10 Dec 2026), all by the counter in `test/engine-ratchet.test.mjs`: `engine.mjs` is 1,940 lines, and names an entry kind on **20** lines outside the tables (42 at `577c68f` after the first cut; 34 after the second). That count is now a ratchet: the test fails if it rises, and fails once if it falls, so that the gain is kept. What was cut and what is left:

| Group | State |
|---|---|
| Which entries hold bytes outside the log, and where those bytes are kept | **Cut (second).** A `bulk` field on the kind's descriptor, answered by `hyphae/bulk.mjs`; `tomb+` moved to Hyphae's kinds. `test/bulk.test.mjs` carries the old code verbatim as an oracle over 1,500 random logs |
| Tables, rows, SQL, export, and recording automations | **Cut (third).** `importTable`, `landTable`, `materialize`, `sql`, `convert`, `runAutomation`, `registerTrigger`, `automationLog` moved verbatim to `space-app.mjs` (`withApp(space)`), which `openSpace` applies by default. A space opened with its own `kinds` gets none of them; `extend` takes any list of such functions. The engine no longer imports `tabular`, `relational`, `automation` or `project`. `test/space-app.test.mjs` pins who has them |
| Hyphae's own kinds still named (`retract`, `dev=`, `keep=`, `sinv+`, `tomb+`) | Meant to stay: they are the substrate's |
| App-facing file features (`file+`, `voice+`, `read`, `media+`: naming a file in a list of problems, `holdings` by kind, opening a remote file, sharing one) | **Next.** The app's; they move to a wrapper with the file methods |
| Branches (`branch+`, `branch-merge+`) | **Harder.** They are woven into `append` and `view` themselves (`Br.isBranchable`, the open line), not added after: they need a hook in the substrate's append, not a wrapper |

The 6 app-meaning modules the engine still imports (`graph`, `naming`, `branches`, `history`, `syncmap`, `welcome`) go with the last three rows. Until they do, the engine cannot be loaded with no Foldbase file in its imports; the default table (`import './kinds.mjs'`) and the default `extend` (`import './space-app.mjs'`) are two more, and go when callers pass their own.

## What would move, in the order that costs least

Each is a change to `openSpace` or its neighbours, and each needs the app suite to pass before and after. None is done here.

1. **Entry kinds. Done, in three cuts, with the rest on a ratchet.** The table and the address function left the engine first (2,090 lines, then 2,031); the second cut took the questions about bytes held outside the log (2,019); the third took the table and automation methods (1,940). What is left is in the table above, and `test/engine-ratchet.test.mjs` keeps it from growing.
2. **`pim-seal.mjs`.** Move the key-holding half behind a name that says "account-private"; leave `CLEAR` in the app and pass it in.
3. **The audience rule.** Rename it for what it protects, and let the app say which of its kinds make a pocket account-private.
4. **Device marks.** Keep the marks and the code check in Hyphae; leave the words in the Devices screen.
5. **Routes.** Move the 15 carriers behind the shelf contract's own folder. They already arrive as adapters; this is a rename and a move.

## Not done

- The full app suite (192 test files) was not run, so its baseline on this machine is unknown. `pim-trust` and `accounts` were run and pass.
- Accounts reach the engine in four small places in `engine.mjs`: `signStatement` (one method: a key signs a binding, a pair, an ask, an agreement to join, or its own account record, and nothing else), four entry kinds that are Hyphae's own (`acct-pair+`, `acct-ask+` in shared pockets and naming pocket nodes only; `acct-rec+`, `acct-join+` in the account space), and the audience rule: a space holding `acct-rec` or `acct-join` joins mail and contacts in `PERSONAL_KINDS`, so it is never opened to other people. That is the "account-private pocket never admits other accounts" rule, still carried under the old code `HOLDS_MAIL`. They are in `OPS`, the table this note says should flip to the app; four more entries there is a small step the wrong way, and the one reason it is not done yet is that the table has no app-declares path to flip to. The rest is `app/keys/con-figure/account-pockets.mjs`, which calls the existing `removeDevices`. The account log itself is never written into a pocket (`account-pockets.test.mjs` 10).
- Node IDs are still made by `network-id.mjs` from the device key and the network's root key. The account lists node keys, not these short IDs.
