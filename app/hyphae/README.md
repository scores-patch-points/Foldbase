# Hyphae

The substrate under Foldbase: how devices become nodes, nodes become accounts, accounts share pockets, and sealed bytes travel over anything that can hold them. Foldbase is the first app on it. The plan is the "Hyphae and Foldbase build plan" (claude.ai doc); this folder is its M1.

The rule: nothing here knows what a file or a folder is. Hyphae speaks pocket and commons. Hyphae decides who can read bytes and how they get there; an app decides what the bytes mean and what a person sees.

## Words

| Word | Meaning | State |
|---|---|---|
| Device | Physical hardware | Built |
| Node | A device's identity in one pocket, with its own key. One computer shows a different ID in each pocket | Built (`app/network-id.mjs`) |
| **Account** | A person's signed set of nodes. It is signed by one DEVICE key per device (kept in the account's own log, never in a pocket), and each pocket node is bound to its device by a `bind` record | **Built here**: `account.mjs`. Saved and shared between the person's devices in a private space of their own (`app/account-store.mjs`), and read by pockets only through `app/account-pockets.mjs` |
| Pocket | Accounts that share data directly. A DM is a pocket of two | Built under another name (network, space) |
| **Commons** | The web of who one account shares pockets with. Derived, never stored, private to the account that derives it, one hop wide | **Built here**: `commons.mjs` |
| Route | Anything that carries or stores sealed bytes: a relay, Drive, Nostr, a radio link | Built |

The app's own copy keeps saying "network" until a decision is made; these words are for the design docs and for this folder.

## What is here

- `account.mjs`, the Convener. `found`, `add` (the new device signs its own consent; the sponsor is written down), `bind` (a device says a pocket node is its own, with that pocket key's consent), `revoke` (one record; ends the device and so every node bound to it; `keptThrough` says how much of the device's own chain still counts), `fold` (the same answer from the same set of records, in any order), `nodeStatus`, `acceptsEvent`, `sponsees`.
- `commons.mjs`, the Cartographer. `commons(me, states, pockets)`, `overlap`, `accountOf`.
- `kinds.mjs`: the entry kinds Hyphae writes itself, and `kindTable`, which joins them to an app's (the engine takes `openSpace({ kinds })`). Foldbase's are in `app/kinds.mjs`.
- `bulk.mjs`: which entries hold bytes outside the log and where those bytes are kept, answered from each kind's `bulk` hook (`bulkOf(table)`), so the engine names no app kind to do it.
- `index.mjs`, the door. `SEAM.md`, what the check of the engine found.
- `test/`: `node --test app/hyphae/test/*.test.mjs`. Needs only Node 20 or later. This folder sits under `app/`, next to `vendor/pharos`, because the page server serves only `app/`: a browser cannot load a module outside it (`/hyphae/index.mjs` returned 404 when the folder was at the top of the repo).
- `pair.mjs`: how a node of the person's asks another pocket's founder to remove a node of the same account, with proof that names only that pocket's own keys. `pairText`, `halfPair`, `completePair`, `askBody`, `isPair`, `isAsk`, `pairs`, `asksThatCount`. Authority runs one way: from the node whose device let the other in.
- `app/account-store.mjs` keeps the log: it lives in an ACCOUNT SPACE that only the person's own devices belong to, so the engine's own save and sync carry it and nothing new is stored. A device is added by the step Foldbase already asks for, marking it as theirs after comparing its code: `createAccount`, `offerJoin`, `sponsorJoins`, `bindPocket`, `revokeDevice`, `devices`, `tendAccount`. Tests: `app/test/account-store.test.mjs`.
- Outside this folder, on Foldbase's side of the line: `app/account-pockets.mjs` (`bindNode`, `tend`, `honorAsks`, and the steps inside them) joins an account to a pocket, and `signStatement` in `app/engine.mjs` is the one thing a pocket key signs for it (a binding, a pair or an ask about itself, and nothing else). Its tests are `app/test/account-pockets.test.mjs`.

## Where M1 stands against its gate

| Gate item | State |
|---|---|
| Add a second device, revoke it, and every node rejects its later events | **Holds in the account** (`account.test.mjs` 2, 3, 4, 6, 16), **in a pocket the account's own device founded** (`account-pockets.test.mjs` 1) **and in a pocket someone else founded** (3), on real spaces over a relay, and **end to end from a saved, synced account log**: a device added by marking it, revoked, taken out of a pocket someone else founded (`account-store.test.mjs` 5). In the second case a node of the person's asks and the founder, who is not in the account, removes the node. Where no pair exists the person tells the founder by hand (`needsHand`, test 7) |
| The commons lists exactly the accounts that share a pocket with this one | **Holds** over pockets given as lists of pocket node keys (`commons.test.mjs` 1) |
| Hyphae loads with no Foldbase file in its imports | **Holds for what is in this folder** (`seam.test.mjs`). The engine itself is not split: see `SEAM.md` |
| CI runs the app tests | **Not done.** CI runs this folder's tests and the parse check; the app suite is not in it |

## Typed gaps

- The Devices screen has a card for it (`accountHtml` in `network-ui.mjs`, wired in `index.html`): start the account, add another device (a link to open there), see the devices, remove one; a timer runs `tendAccount` every 8 s. Checked in two real browsers (`127.0.0.1` and `localhost` as two devices): start, add, join, mark, automatic add, one-click remove, the removed device learning of it, and the account coming back after a reload. Not yet: the card shows only once the main network is shared (the account needs somewhere to meet); the new device pastes the link into a browser prompt (no QR); the account's network appears in the space list as "My devices …"; a device in the account can remove any other (below).
- Only the device that made the account space can mark another as the person's (engine `markMine`), so a new device is let in only after that device has done it; the others then sponsor it. If the first device is lost before a second is marked, nothing here adds one. The recovery key above the device keys is the plan's answer and is not built.
- Any device in the account space can write an entry that names another: each record and each agreement checks itself by signature, and a junk entry never stands in the way of a real one, but a device that was marked as the person's and is then stolen is the account's own gap (below).
- Only the device that founded a pocket can remove a device from it (engine `removeDevices`). In a pocket another account founded, a paired node writes an ask and the founder's device has to run `honorAsks`. The page calls `tend` and `honorAsks` every 8 s (`accountTick` in `index.html`); a device with no page (the command line, the MCP server) does not.
- A pair is made when the younger node joins, and needs the elder's device online at some point afterwards to countersign. If it never was, or if the elder is the node that was lost, nothing in the pocket can prove the two are one person, and the person tells the founder by hand.
- A stolen elder can ask for its younger nodes to be removed. That is the account's own gap (a stolen device can lock the person out) at pocket scale. A lost younger node cannot remove the elder.
- A pocket sees that two of its nodes are one person's, and that one was removed at its sibling's request. It sees nothing of any other pocket, the device keys or the account id.
- What a pocket keeps of a removed node's earlier entries is the pocket's own rule (the founder vouches for what it had seen). The account's `keptThrough` governs only the device's own key.
- Any active node may revoke any other. A stolen device can lock the person out. The way back is a recovery key above the device keys, with a delay the other devices can cancel, which is not built.
- Two nodes that revoke each other at once are both out, because nobody can tell which was right.
- A node that was revoked is revoked for good. A device that returns comes back as a new node with a new key.
- `keptThrough` is the revoker's word; with two revokers the smaller is used. That a node's entries up to that number are the ones the revoker saw is the per-writer hash chain's job, not read here.
- A device label is an opaque string the caller sealed. Hyphae does not seal or open it.
- Nothing here has run on two real devices.
