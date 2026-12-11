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
- `kinds.mjs`: the entry kinds Hyphae writes itself, and `kindTable`, which joins them to an app's (the engine takes `openSpace({ kinds })`). Foldbase's are in `app/kinds.mjs`. Thirteen are Hyphae's own, the newest being `head=`: a writer's signed newest head (the Witness's second step: `app/witness.mjs`, tests `app/test/witness-head.test.mjs`). It is the first kind to DECLARE what counts as latest (`latest: 'at'`: the greatest number, because causal descent cannot be read when a piece is gone: `PHAROS.md` 1b).
- `bulk.mjs`: which entries hold bytes outside the log and where those bytes are kept, answered from each kind's `bulk` hook (`bulkOf(table)`), so the engine names no app kind to do it.
- `index.mjs`, the door. `SEAM.md`, what the check of the engine found.
- `test/`: `node --test app/hyphae/test/*.test.mjs`. Needs only Node 20 or later. This folder sits under `app/`, next to `vendor/pharos`, because the page server serves only `app/`: a browser cannot load a module outside it (`/hyphae/index.mjs` returned 404 when the folder was at the top of the repo).
- `pair.mjs`: how a node of the person's asks another pocket's founder to remove a node of the same account, with proof that names only that pocket's own keys. `pairText`, `halfPair`, `completePair`, `askBody`, `isPair`, `isAsk`, `pairs`, `asksThatCount`. Authority runs one way: from the node whose device let the other in.
- `splice.mjs`: the Splicer (SYN·Ground), two pockets become one: both founders sign one record, the two logs stay two, and a joined view lists both pockets' people, both histories and the clashes where the founders disagree. Design, PICKs and typed gaps: `SPLICE.md`. Foldbase's side: `app/splice-pockets.mjs`, `app/splice-ui.mjs`. Reached as `H.splice` (its names collide with account.mjs and pair.mjs).
- `reseal.mjs`: the Resealer (REC·Figure), pure: lock ONE object under a key of its own, wrapped to the readers named for it in a card that names no one, and lock it again for fewer readers without changing the network's key (`lockObject`, `openLocked`, `relock`, `cardWhy`, `heads`, `readersOf`, `mayFrom`, `mayRelock`, `deviceWrap`). A Steward's lease (DEF·Pattern) is read from `access.mjs`, not built again. The design, what it does not do and what the engine would have to change: `SCOPES.md`. Not exported by `index.mjs` (it needs `../envelope.mjs`), and nothing in the engine calls it yet. Tests: `test/reseal.test.mjs`, `app/test/reseal-space.test.mjs`.
- `recovery.mjs`: a way back when every device is lost, pure. `nodeFromPhrase`, `addRecoveryNode`, `recoveryNodes`, `endRecoveryNodes`, `recoverRecords`, `isPhrase`. Foldbase's side is `app/account-recovery.mjs` (spaces, and a box a new device can find) and `app/recovery-ui.mjs` (the words and screens). See the section below.
- `prune.mjs`: the Pruner's closure, pure. `samePerson(pairBodies)` and `pruneSet(seeds, { nodes, sponsorsOf, kin })`: a person's nodes, the nodes proved to be theirs, and everything any of them let in, to a fixed point. How the engine feeds it, and its limits, are in the section below.
- `rules.mjs`: a pocket's RULES LIST, pure. `RULES` (who may add others: only the founder / members may pass a link on and each new device needs a yes / members may add; what a new device may do: look only / look and change), `readRules` (newest of each rule by causal descent, the founder's word only, a guest's entry skipped), `effectiveRules`, `copyPlan`, and what the rules do: `linkRights`, `memberLinks`, `arrivalOf`, `waitingDevices`. The kind `rule=` declares `latest: 'descent'` (`kinds.mjs`). The engine reads it in three small places (the link it makes, `sponsorLink`, and a read-only arrival that the founder's grant lets write: `letIn`, `renewLinks`). Beside it, outside this folder: `app/rules-space.mjs` (read, change, defaults in the account's log, copy into a new pocket, the devices waiting) and `app/rules-ui.mjs` (the screens, in plain words). Tests: `app/hyphae/test/rules.test.mjs`, `app/test/rules.test.mjs`, `app/test/rules-ui.test.mjs`. What it closed and did not: `MEMBER-INVITE.md`, last section.
- `app/account-store.mjs` keeps the log: it lives in an ACCOUNT SPACE that only the person's own devices belong to, so the engine's own save and sync carry it and nothing new is stored. A device is added by the step Foldbase already asks for, marking it as theirs after comparing its code: `createAccount`, `offerJoin`, `sponsorJoins`, `bindPocket`, `revokeDevice`, `devices`, `tendAccount`. Tests: `app/test/account-store.test.mjs`.
- Outside this folder, on Foldbase's side of the line: `app/account-pockets.mjs` (`bindNode`, `tend`, `honorAsks`, and the steps inside them) joins an account to a pocket, and `signStatement` in `app/engine.mjs` is the one thing a pocket key signs for it (a binding, a pair or an ask about itself, and nothing else). Its tests are `app/test/account-pockets.test.mjs`.

## Where M1 stands against its gate

| Gate item | State |
|---|---|
| Add a second device, revoke it, and every node rejects its later events | **Holds in the account** (`account.test.mjs` 2, 3, 4, 6, 16), **in a pocket the account's own device founded** (`account-pockets.test.mjs` 1) **and in a pocket someone else founded** (3), on real spaces over a relay, and **end to end from a saved, synced account log**: a device added by marking it, revoked, taken out of a pocket someone else founded (`account-store.test.mjs` 5). In the second case a node of the person's asks and the founder, who is not in the account, removes the node. Where no pair exists the person tells the founder by hand (`needsHand`, test 7) |
| The commons lists exactly the accounts that share a pocket with this one | **Holds** over pockets given as lists of pocket node keys (`commons.test.mjs` 1) |
| Hyphae loads with no Foldbase file in its imports | **Holds for what is in this folder** (`seam.test.mjs`). The engine itself is not split: see `SEAM.md` |
| CI runs the app tests | **Not done.** CI runs this folder's tests and the parse check; the app suite is not in it |

## The recovery phrase: a way back when every device is lost (INS·Pattern)

**Status: option A of the plan's recovery choices, chosen by the main session, NOT confirmed by the owner. Opt-in: nothing changes until a person asks for a phrase. Built and tested here on real spaces over a real relay; nothing has run on two real devices or in a page.**

What it is. The person is shown a written phrase once (`FBRK-` and eight groups of four, the form `app/recovery.mjs newRecoveryKey` already writes). The phrase makes one signing key, the same key every time (`nodeFromPhrase`), and a device adds that key to the account as one more node (`addRecoveryNode`: an ordinary `add`, agreed to by the key itself, labelled `recovery phrase`). The person never uses it. If every device is lost, a new device given the phrase finds the account (below), makes that key again, lets itself in, and puts out every earlier device (`recoverRecords`: one `add` by the phrase's node, then one `revoke` by the new device for each device that was in). The earlier devices stay out: a revocation reaches whatever its writer had not seen, so a lost phone that comes back and adds a key from the records it had does not count (`account-recovery.test.mjs` 2).

Where the new device finds the account. The link to the account's space is locked under the phrase and put in a box that only the phrase can find (`app/keylogin.mjs`, the same box-and-lock that a recovery key makes for a list of spaces, so a person may keep other spaces under the same phrase and the new device is told of them). A new device opens the box with the phrase, joins the account's space with the link, reads the account's records, and the steps above follow. The box comes first: if it cannot be written, nothing in the account changed.

Said plainly in the words (`recovery-ui.mjs`): whoever holds the phrase can lock out every device and take the account over; it is shown once; Foldbase does not keep it on this device, on any other or in any place. The test reads every entry, every store (opened with its passphrase: each stream and each secret) and every name and byte the relay holds, for the phrase in each way it might be written, and what it makes (its private key, its seed, the secret and lock of the box); it first shows the reading finds a phrase put in an entry, in storage, in a secret and on a relay.

What it does not do, each a typed test (a `todo`) or a line in `account-recovery.mjs`:
- Only the device that made the account's space can make a phrase (only it can make a link to that space).
- The link is kept as it was. Removing a device from the account's space itself (not revoking it in the account) gives the space a new key and ends the link; the person then ends the phrase and makes a new one on a device that still works. Revoking a device in the account does not do this.
- A recovered device is not the maker of the account's space, so it cannot mark another device as the person's: a further device comes in by the phrase too. And a lost device that was the maker, if it comes back, can still remove devices from the space and so cut the recovered device off from the records (the account's state stays what the records say).
- A recovered device holds no pair over the lost devices' nodes in pockets someone else founded, so those pockets still list them in `needsHand`.
- Ending the phrase revokes its node. The locked link stays in its box (a device without the phrase cannot reach the box to take it out), so whoever still has the phrase can read the list of devices and change nothing.
- The phrase still works after it was used, until it is ended (a second new device needs it). A second recovery with it puts out the device the first one made.
- Two recoveries at once, or a recovery and an ending at once, are two nodes revoking each other: `account.mjs` puts both out. (A phrase's node that was not itself revoked is the way back out of two devices that revoked each other: test 11.)
- A recovery node is found by its label. A stolen device could add a node and call it that; a screen that hides recovery nodes from the list of devices (`devices()` marks them: `recovery`) would hide it too.
- Which box a new device looks in is the page's: today the page's own relay. Not wired into `index.html`.

## The Pruner: take a person out with everything they let in (SEG·Pattern)

**Status: one design, chosen by the main session as the safest, NOT confirmed by the owner. Small and reversible: nothing is written to the pocket's log, no new kind of entry. Nothing here has run on two real devices.**

Why a record had to be made. A pocket keeps no record of who let whom in. Every guest enters through a bearer link that the FOUNDER made, a guest's grant says only which link it came through, and the link passes through any number of hands. A removal (`removeDevices`) then re-grants every device that stays directly from the root, which overwrites even that. So the record cannot be read off the grants afterwards.

How it works: ONE LINK PER SPONSOR, MADE BY THE FOUNDER.
- `space.sponsorLink({ for: <member's node key> })` (engine) makes a link for a member who is already in. Asking again gives the same one. `for` left out is the founder's own link (`share`), and so are the mirror and assistant links: a device that comes in by those is the founder's, and pruning never touches the founder's.
- A device is attributed to a link by the link's own key, not by who clicked. Its grant leads back, key by key, to a link the founder made (a holder who makes a link from a link is followed up to the founder's), and the founder's record says whose that link is. So X gives the link to Y and Y gives it to Z, and all three are X's.
- Just before a removal re-grants the devices that stay, their attribution is written down (`entered`), so it survives the removal. A device that holds two links is attributed to both: it goes if either sponsor does.
- `space.lineage()` says who let each device in: `[{ pub, sponsors: [pub | null], known }]` (`null` is the founder). A device the record cannot place is `known: false` and is never guessed at.
- `space.prune(pubs, { kin })` takes `pubs`, the nodes `kin` says are the same person's, and every device that came in by a link made for any of them, again and again until nothing is new (`pruneSet`, `prune.mjs`, pure), and hands them to `removeDevices` as ONE batch: one new key, every link made before ends, and what a removed device wrote while it belonged stays (as `removeDevices` keeps it). Nothing left to remove makes no new key, so pruning twice does nothing more. It returns `{ removed, kept, pruned, unattributed }`; `unattributed` are devices that stay and that nothing says who let in, so they may have come in through the person pruned.
- `prunePerson(space, node)` (`account-pockets.mjs`) is the call: it reads the pocket's pairs (`samePerson`, from `acct-pair+` entries both nodes signed) as `kin`.
- Where it is kept: the founder's device, in the engine's `share` secret (`share.sponsors = { links, entered }`, saved by `saveShare` with the invite, the mirror link and the assistant links). It is not in the pocket's log, is not synced, and is read by nobody else. `unshare` ends the links made for members as it ends the assistant links.
- Tests: `app/test/prune.test.mjs` (the falsifier first: X's link forwarded X to Y to Z, a founder's own entrant W, Y's second device, a link made for Y and for Y's second device), `app/hyphae/test/prune.test.mjs`.

Limits, said plainly:
- Only the founder's device can do it. A pocket someone else founded cannot be pruned through this path. The ask path (`acct-ask+`) carries one node at a time, so a branch needs a new ask kind: a typed gap, not built.
- If the founder's device is lost, the record is lost. A pocket pruned before this existed, or a conversation that closed (every device is then granted from the root), has no record: `lineage()` says `known: false`, and `prune` names those devices in `unattributed` instead of guessing.
- It is only as good as the links used. A person who forwards the FOUNDER's own link (or the mirror or an assistant link) brings in devices that are the founder's and are not pruned with them. A link for a member must be made before the people it admits come in, and the member must already be in (a person not yet in has no key to name). One link per sponsor means everyone who comes in by it is that sponsor's, innocent or not: that is the design, not a defect.
- A person's other devices are found only through pairs, which the person's own devices write (`offerPairs`, `completePairs`). The founder cannot see an unpaired device of the same person, and a person's device the founder does not know is theirs stays.
- What a removed device already read it keeps (the new key protects what is written afterwards). Everything it wrote while it belonged stays.
- No screen yet, and `index.html` is not touched. `prune` and `sponsorLink` are engine calls.

## Typed gaps

- The Devices screen has a card for it (`accountHtml` in `network-ui.mjs`, wired in `index.html`): start the account, add another device (a link to open there), see the devices, remove one; a timer runs `tendAccount` every 8 s. Checked in two real browsers (`127.0.0.1` and `localhost` as two devices): start, add, join, mark, automatic add, one-click remove, the removed device learning of it, and the account coming back after a reload. Not yet: the card shows only once the main network is shared (the account needs somewhere to meet); the new device pastes the link into a browser prompt (no QR); the account's network appears in the space list as "My devices …"; a device in the account can remove any other (below).
- Only the device that made the account space can mark another as the person's (engine `markMine`), so a new device is let in only after that device has done it; the others then sponsor it. If the first device is lost before a second is marked, a recovery phrase made before then adds one (see the recovery phrase section); without one, nothing here does.
- Any device in the account space can write an entry that names another: each record and each agreement checks itself by signature, and a junk entry never stands in the way of a real one, but a device that was marked as the person's and is then stolen is the account's own gap (below).
- Only the device that founded a pocket can remove a device from it (engine `removeDevices`). In a pocket another account founded, a paired node writes an ask and the founder's device has to run `honorAsks`. The page calls `tend` and `honorAsks` every 8 s (`accountTick` in `index.html`); a device with no page (the command line, the MCP server) does not.
- A pair is made when the younger node joins, and needs the elder's device online at some point afterwards to countersign. If it never was, or if the elder is the node that was lost, nothing in the pocket can prove the two are one person, and the person tells the founder by hand.
- A stolen elder can ask for its younger nodes to be removed. That is the account's own gap (a stolen device can lock the person out) at pocket scale. A lost younger node cannot remove the elder.
- A pocket sees that two of its nodes are one person's, and that one was removed at its sibling's request. It sees nothing of any other pocket, the device keys or the account id.
- What a pocket keeps of a removed node's earlier entries is the pocket's own rule (the founder vouches for what it had seen). The account's `keptThrough` governs only the device's own key.
- Any active node may revoke any other. A stolen device can lock the person out. The way back is the recovery phrase, which exists only if the person made one; it has no delay the other devices can cancel (the plan's design), so a stolen phrase takes the account at once. The delay is not built.
- Two nodes that revoke each other at once are both out, because nobody can tell which was right.
- A node that was revoked is revoked for good. A device that returns comes back as a new node with a new key.
- `keptThrough` is the revoker's word; with two revokers the smaller is used. That a node's entries up to that number are the ones the revoker saw is the per-writer hash chain's job, not read here.
- A device label is an opaque string the caller sealed. Hyphae does not seal or open it.
- Nothing here has run on two real devices.
