# The order of a log with entries missing: a patch for upstream, APPLIED in Foldbase as a stopgap

The sixth local exception to "vendored, never edited" (`app/vendor/README.txt`), and the third to `core.mjs`: this patch is made on the result of the kept view (`../kept-view/`) and lazy conflicts (`../lazy-conflicts/`). Written 15 Dec 2026. Not sent upstream: that is the owner's decision.

## The problem

`causalOrder` sorts by what each entry names in `seen` and `of`, and `preds` drops the names that are not held. An entry that came after a missing one was therefore ready as if it had come after nothing, and sorted in front of older entries. It takes one writer and three writes, none of them concurrent: A sets x, M is unrelated, B sets x. Hold A and B without M and latest-wins shows A. A relay or storage place that withholds one object does this.

Exploratory, 15 Dec 2026, core at `ca75f6c`: the old value was shown in **172 of 200** in-memory logs, and in **9 of 12** runs against a real relay with that one object deleted, by a device that joined afterwards. With the patch: 0 of 200 and 0 of 12.

The same gap reached `weave`: with M missing, setting x back to A's value returned A as "already said" and wrote nothing.

## What the patch does (`core.patch`, `lib/core.mjs` only)

An entry is **cut** if something it came after, at any distance, is not held.

- An entry that is not cut is placed exactly as the whole log places it, before every cut entry.
- A cut entry comes after those: by the links that are held, then by its own `at`, then by cell and id as before.
- So an entry written after another is placed after it whatever is withheld, unless **both** have a gap behind them and their writers' clocks say otherwise.
- `weave` returns an existing entry as "already said" only if it came after every gap and after every other value held at its place.
- New export `unsettled(h)`: the places whose shown value may not be the whole log's, each with the held entries that may be newer (`rivals`) and whether something that is not held may have come later (`behind`).

With nothing missing nothing is cut and every path is the one it was. No entry, id, signature or stored byte changes.

Not chosen: holding cut entries back until their history arrives. A device that joins after another device was removed is short of two entries for good (measured here, exploratory), and most of what it holds is cut: it would show next to nothing.

## Evidence

| Check | Result |
|---|---|
| `app/test/held-order.test.mjs` 1 | the three writes above, 120 logs: the newer value every time |
| the same, 2 to 4 | 30 random logs written by three devices, 12 parts of each with entries taken out anywhere: every held pair where one was written after the other is in that order; the entries with their whole history are exactly where the whole log has them; every place that shows something else than the whole log shows is named by `unsettled()` (as a rival when the newer value is held, `behind` when it is not) |
| the same, 7 to 9 | a value set back with entries missing is written; the kept view equals a rebuild; a log with a third of its entries gone takes writes and is the whole log again once they arrive |
| the same, 10 | whole logs: `core.mjs` and `fixtures/core-before-held-order.mjs` through 30 random sessions of 80 steps, identical in every weave, fold, status, frame, ground, replay and stored byte |
| the same, 11 and 12 | real engine, real relay, one object deleted there, a device that joins: it shows the newer value; with the newer edit itself deleted, `space.unsettled()` names the cell |
| the same, 13 | eight breaks of the patch, each a text change to the vendored core loaded as a module of its own: all caught |
| `kept-view.test.mjs`, `lazy-conflicts.test.mjs` | both appended the last three entries of another log without what those came after. They now append them with it, so they go on comparing whole logs, which is what their patches promise |
| Cost, 4,000 entries | exploratory, CPU time, median of 9 interleaved rounds on a loaded machine. Whole log: open 270 ms before and 279 after, a write 0.228 ms and 0.247. One entry missing: open 289 and 299 ms, a write 0.222 and 0.223. `unsettled()` on that log: 655 ms, and nothing calls it by itself |

## Not done

- **The newest entries withheld, with nothing held that came after them**, is the log of a moment earlier. Nothing in the log can tell (test 6 pins it). That takes evidence from outside it, as `app/witness.mjs` heads do.
- A withdrawal or a revocation that is withheld is not in force until it arrives. `unsettled()` says `behind`; `access.mjs` does not ask it.
- The page does not draw `unsettled()`, and nothing that acts on a latest value by itself (rules, where a file is kept, relay settings) refuses on it. They get the better order and no more.
- Two cut entries from the same millisecond, or from devices whose clocks disagree, can still be in the wrong order. They are reported as rivals.

## To adopt upstream

In `pharos-prepublic`: apply `core.patch` to `lib/core.mjs` (after the other two core patches if those are taken first), add tests 1 to 10 and 13 of `app/test/held-order.test.mjs` with `fixtures/core-before-held-order.mjs` beside them (11 and 12 are this app's), run `npm run seal` and `npm test`. When upstream has it, re-vendor as `app/vendor/README.txt` says and delete the patch, the fixture, this folder, and its entry in `app/test/vendor-patch.test.mjs`.
