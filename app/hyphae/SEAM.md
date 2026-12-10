# The seam between Hyphae and Foldbase, checked in the source

The build plan (M1) said: check the engine seam before promising the split. This is that check. Read from `app/engine.mjs` and `app/pim-seal.mjs` at `db3d692` (main, 10 Dec 2026); the counts are from running code, not from the docs. The app test suite was not run for this note (see "Not done").

## Verdict

**The split is not clean today, and it does not follow a file boundary.** `app/engine.mjs` is 2,090 lines, and 1,800 of them (`openSpace`, lines 289 to 2089) are one function whose closure holds the log, the keys, the routes, the pacing and every app thing at once. Moving the file or splitting it by line ranges would not separate the two; each piece has to be pulled out on its own. What is already separate is the vendored pharos (`app/vendor/pharos`), and now the new code in this folder, which was written on the Hyphae side and is held there by `test/seam.test.mjs`.

## What is mixed, measured

| Where | What it shows | Side |
|---|---|---|
| `engine.mjs` imports | 41 relative imports. 8 are vendored pharos. 15 are routes and carriers (`gmail`, `gdrive`, `outlook`, `jmap`, `filen`, `gas`, `nostr`, `peers`, `route-policy`, `route-memory`, `net`, `box`, `space-file`, `beside`, `inbox/client`): Hyphae's by the plan. 10 are about what the bytes mean (`tabular`, `relational`, `graph`, `automation`, `project`, `branches`, `history`, `naming`, plus `syncmap`, `welcome` for the Devices screen): Foldbase's. 8 are neither clearly (`sealed`, `network-id`, `network-plan`, `commons-*`, `pacing`) | Mixed in one file |
| `OPS`, `engine.mjs:54` | 82 operation names, each mapping to an entry kind. Almost all name a thing a person looks at or types: workspace, table, field, row, cell, file, doc, comment, block, form, chat, mail, calendar, contact, folder, browser bookmark. The kinds Hyphae itself needs are a short separate list, `INFRA` (12 kinds: frame, kind, signature, capability, device-key, recovery, locator, safe-copy, ack, device-name, box-key, rekey) | App kinds declared next to the log and sync code. **The app should declare them and Hyphae should carry them unseen** |
| `pim-seal.mjs` | One file holds the key that only an account's own devices have (`put`, `maintain`, `rotate`, `holdsKey`: Hyphae's) and `CLEAR`, the list of which mail fields stay readable (`mail+: id, blobs`, and so on: Foldbase's) | Two jobs, one file |
| `engine.mjs:229, 1566-1580` | "A space that holds mail is not opened to other people (setAudience)." A Hyphae rule written about mail. It should read: an account-private pocket never admits other accounts | Hyphae rule, app word |
| `markMine`, `members()`, `memberCode`, `verifyMember` and the Devices screen words | The device marks are Hyphae's; their words on the Devices page are Foldbase's. Both sit in the same `space` object | Mixed |
| `pim.mjs` (the mail helper) | A node, but one that speaks IMAP and SMTP, so Foldbase's | App, doing a node's job |

The plan's five "wrong side" pieces all check out. The numbers above are new.

## What was done in M1 on the right side of the line

`account.mjs` (the Convener) and `commons.mjs` (the Cartographer) are new and import only the vendored pharos. Nothing in them knows what a file, a folder or a mail is. `test/seam.test.mjs` walks the imports reachable from `index.mjs` and fails on any file under `app/` other than `app/vendor`, any package name, or any `import()` it cannot read. It was tested against an engine import it must refuse.

## What would move, in the order that costs least

Each is a change to `openSpace` or its neighbours, and each needs the app suite to pass before and after. None is done here.

1. **Entry kinds.** Let `openSpace` take the kinds from the app (`kinds: OPS`), keep `INFRA` in Hyphae. The 82 stay where they are; the dependency flips.
2. **`pim-seal.mjs`.** Move the key-holding half behind a name that says "account-private"; leave `CLEAR` in the app and pass it in.
3. **The audience rule.** Rename it for what it protects, and let the app say which of its kinds make a pocket account-private.
4. **Device marks.** Keep the marks and the code check in Hyphae; leave the words in the Devices screen.
5. **Routes.** Move the 15 carriers behind the shelf contract's own folder. They already arrive as adapters; this is a rename and a move.

## Not done

- The full app suite (192 test files) was not run, so its baseline on this machine is unknown. `pim-trust` and `accounts` were run and pass.
- Accounts reach the engine in four small places in `engine.mjs`: `signStatement` (one method: a key signs a binding, a pair, an ask, an agreement to join, or its own account record, and nothing else), four entry kinds that are Hyphae's own (`acct-pair+`, `acct-ask+` in shared pockets and naming pocket nodes only; `acct-rec+`, `acct-join+` in the account space), and the audience rule: a space holding `acct-rec` or `acct-join` joins mail and contacts in `PERSONAL_KINDS`, so it is never opened to other people. That is the "account-private pocket never admits other accounts" rule, still carried under the old code `HOLDS_MAIL`. They are in `OPS`, the table this note says should flip to the app; four more entries there is a small step the wrong way, and the one reason it is not done yet is that the table has no app-declares path to flip to. The rest is `app/account-pockets.mjs`, which calls the existing `removeDevices`. The account log itself is never written into a pocket (`account-pockets.test.mjs` 10).
- Node IDs are still made by `network-id.mjs` from the device key and the network's root key. The account lists node keys, not these short IDs.
