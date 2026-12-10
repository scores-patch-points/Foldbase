# Hyphae

The substrate under Foldbase: how devices become nodes, nodes become accounts, accounts share pockets, and sealed bytes travel over anything that can hold them. Foldbase is the first app on it. The plan is the "Hyphae and Foldbase build plan" (claude.ai doc); this folder is its M1.

The rule: nothing here knows what a file or a folder is. Hyphae speaks pocket and commons. Hyphae decides who can read bytes and how they get there; an app decides what the bytes mean and what a person sees.

## Words

| Word | Meaning | State |
|---|---|---|
| Device | Physical hardware | Built |
| Node | A device's identity in one pocket, with its own key. One computer shows a different ID in each pocket | Built (`app/network-id.mjs`) |
| **Account** | A person's signed set of nodes | **Built here**: `account.mjs`, as its own log. Not yet read by the engine |
| Pocket | Accounts that share data directly. A DM is a pocket of two | Built under another name (network, space) |
| **Commons** | The web of who one account shares pockets with. Derived, never stored, private to the account that derives it, one hop wide | **Built here**: `commons.mjs` |
| Route | Anything that carries or stores sealed bytes: a relay, Drive, Nostr, a radio link | Built |

The app's own copy keeps saying "network" until a decision is made; these words are for the design docs and for this folder.

## What is here

- `account.mjs`, the Convener. `found`, `add` (the new node signs its own consent; the sponsor is written down), `revoke` (one record; `keptThrough` says how much of the node's own chain still counts), `fold` (the same answer from the same set of records, in any order), `acceptsEvent`, `sponsees`.
- `commons.mjs`, the Cartographer. `commons(me, states, pockets)`, `overlap`, `accountOf`.
- `index.mjs`, the door. `SEAM.md`, what the check of the engine found.
- `test/`: `node --test hyphae/test/*.test.mjs`. Needs only Node 20 or later.

## Where M1 stands against its gate

| Gate item | State |
|---|---|
| Add a second device, revoke it, and every node rejects its later events | **Holds at the account level** (`account.test.mjs` 2, 3, 4, 6). Not yet wired into a pocket: no engine code reads an account |
| The commons lists exactly the accounts that share a pocket with this one | **Holds** over pockets given as lists of node keys (`commons.test.mjs` 1) |
| Hyphae loads with no Foldbase file in its imports | **Holds for what is in this folder** (`seam.test.mjs`). The engine itself is not split: see `SEAM.md` |
| CI runs the app tests | **Not done.** CI runs this folder's tests and the parse check; the app suite is not in it |

## Typed gaps

- Any active node may revoke any other. A stolen device can lock the person out. The way back is a recovery key above the device keys, with a delay the other devices can cancel, which is not built.
- Two nodes that revoke each other at once are both out, because nobody can tell which was right.
- A node that was revoked is revoked for good. A device that returns comes back as a new node with a new key.
- `keptThrough` is the revoker's word; with two revokers the smaller is used. That a node's entries up to that number are the ones the revoker saw is the per-writer hash chain's job, not read here.
- A device label is an opaque string the caller sealed. Hyphae does not seal or open it.
- Nothing here has run on two real devices.
