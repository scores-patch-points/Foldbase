# The sync map and branching histories

Two things the log already made possible, now shown and used: **how far in step this device is with each other one**, and **lines of work that go their own way and can be merged back**. Both are read from the log alone. Neither adds a server, a clock or a setting.

Where to see them: **Devices** (the sync map, at the top) and **Branches** (in the sidebar). While a branch is open, a bar at the bottom of every screen says so.

## The sync rows (`syncmap.mjs`, worded by `syncmap-ui.mjs`)

A sentence and one row per other device, by the owner's choice: there is no picture of the devices as a network. A view-only mirror is listed as a mirror and is not measured (it writes almost nothing, so what it has seen cannot be read from here).

Every entry records `seen`, the frontier its writer had observed when it wrote. So what a device wrote proves, for good, what it had seen by then. For each other device the map counts:

- **lag**: entries I hold that its words do not show it had seen (it is *behind*);
- **missing**: entries its words name that I do not hold (it is *ahead*).

| level | means |
|---|---|
| in step | lag 0, missing 0 |
| behind | lag > 0: it needs my newer entries |
| ahead | missing > 0: I need its newer entries |
| apart | both: we may each have changed what the other has not got |
| silent | it has never written, so nothing can be read (a device let in and never used, or a read-only mirror) |

No line is typed in: there is no "stale after N minutes". The time a device was last heard is shown as data; the verdict is only ever about entries.

**What it cannot know.** It is a lower bound: a device that received more since it last wrote has not said so yet, so everything is *as of its last change*. A device's words can be read only through entries I hold: where one points at an entry I lack, what lies behind it is out of reach, and its lag is then an upper bound (syncing settles it). Changes made on a device nobody I have heard from has seen are invisible until something I hold names them.

## Branching histories (`branches.mjs`, the engine's `space.branch`)

A **branch** is a line of work that starts from where the space was, goes its own way, and may be merged back. Nothing is copied: it is a way of reading the one log.

- `branch+` is written when a branch begins; its `seen` *is* the fork point. A branch can be made on a branch.
- Data written while a branch is open carries its id in the entry's own `basis` field (`basis: { br }`), so no operation's body changes. An untagged entry is main's.
- **What a view holds:** the branch's own entries; the line it was made on, as it stood at the fork (cut by what the fork's writer had seen), and so up to main; and what merges have brought in. Nothing else of the data.
- **Machinery belongs to no branch:** automation claims and runs, devices, inference, mail, forms and the rest are in every view. Only the person's data (databases, tables, fields, rows, cells, documents, files, folders, deletions) is branched. See `BRANCHABLE` in `branches.mjs`.
- A **merge** (`branch-merge+`) adopts what the branch had when the merge was written: its entries in the merge's causal past, a snapshot, as a merge commit is. Work done on the branch afterwards is not main's until merged again. Merging main into a branch brings the branch up to date.
- **Merging never guesses.** Where both sides changed the same thing it stops and lists the places. Naming a side for each writes that side again on the target, causally after both and after the merge, so every device settles it the same way.
- Deleting on a branch hides it there only; merging brings the deletion. Taking a branch back hides it everywhere (what was merged stays) and puts it in the recycle bin, from where it can be restored.
- Which line is open is **this device's own choice**, kept on the device and never in the log. A device that has never heard of a branch writes untagged entries, which are main's.

```js
const b = await space.branch.create({ name: 'Budget draft' });   // opens it
space.append('cell=', { tb, rid, fid, v: 150 });                  // written on it
space.branch.checkout('main');                                    // main is as it was
space.branch.compare(b.id, 'main');                               // { adds, theirs, conflicts }
await space.branch.merge({ from: b.id, into: 'main' });           // throws CONFLICTS (with the places) if both changed one
await space.branch.merge({ from: b.id, into: 'main', resolve: { [addr]: 'from' | 'into' } });
space.syncMap(); space.historyMap();
```

### Safety rules (each has a test that fails without it)

- An entry tagged with a branch that is not in the log, or was never verified, is shown **nowhere**; it is never main's by accident.
- Only verified entries make or merge a branch, so a device that was never let in, or whose link was turned off, changes no one's view.
- A file's bytes are kept while **any** line still holds it: deleting main's copy for good does not destroy what a branch needs. (Everything that decides what to keep, place or destroy reads every line, whichever is open.)
- A retraction made inside a branch is that branch's own and cannot take the branch back for everyone.

## Limits

- **Older devices see branch work as ordinary changes.** A device on a version from before branches does not know the tag, so it shows what was written on a branch in main. Update every device of a space before starting a branch in it.
- **Delete forever is global.** A deletion for good (tombstone) destroys the bytes on every device; it is not branched.
- **Unsaved spaces:** like any change, starting or merging a branch asks to save first.
- **No per-branch permissions.** Anyone who may write may branch and merge.
- A branch that is open on a device when another device takes it back sends that device to main the next time it reads.
- Merge conflicts are found per address (one cell, one field name...). Two edits to different cells of one row do not conflict; an edit on one side and a delete of the row on the other does not stop the merge: the deletion wins, and can be undone.

Tests: `app/test/syncmap.test.mjs`, `branches.test.mjs`, `branch-engine.test.mjs` (real devices over a real relay, the page's own fold as the oracle), `syncmap-ui.test.mjs`.
