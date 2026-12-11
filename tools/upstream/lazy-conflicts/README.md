# Conflicts found when asked for: a patch for upstream, APPLIED in Foldbase as a stopgap

The third local exception to "vendored, never edited" (`app/vendor/README.txt`), after the kept view (`../kept-view/`, applied first: this patch is made on its result) and the buffered streams (`../store-buffer/`). Written 11 Dec 2026 on the owner's standing ask that reading the log should cost no more because the log is bigger. Not sent upstream: that is the owner's decision.

## The problem (MEASURED, `tools/measure-read-cost.mjs`, `app/hyphae/PHAROS.md` section 1c)

`fold()` and `status()` found the conflicts of the whole log every time they were called. Finding them walks back, from the newest entry of every address whose bodies differ, through every ancestor down to the oldest entry written there. With each write's `seen` the whole frontier, that is every entry in between: the length of the log, for each address, so the cost of one `fold()` followed the square of the log (addresses times entries).
Twelve call sites ask `core.fold(h)` for the live entries, the retractions or the frontier and never read `conflicts`: nine in `engine.mjs` (the check that this device is granted and named, run when a space is opened; `people()`, `profile()`, `deviceNames()`, `frontier()` and others), and one each in `contact.mjs`, `identity.mjs` and `locator.mjs`. Only `engine.conflicts()` reads them. Opening a stored log on the app's own default space (CPU time, interleaved, median of 3 on a loaded machine): **1.7 s at 8,000 entries and 26 s at 32,000 (21 to 43 s), and 243 s at 64,000 (one run)**, over 90% of it in `walkBack`, `preds` and `findConflicts` at 32,000.

## What the patch does (`core.patch`, 27 lines of diff, `lib/core.mjs` only)

`conflicts` on what `fold()` returns, and on what `status()` returns, is a getter that finds them the first time it is read and keeps the answer. Everything else is as it was: the same keys in the same order, the same values (an enumerable property, so `JSON.stringify`, `{...x}`, `Object.entries` and `jsonSafe` read it), over the live entries `fold()` took at the call and the view it took (which the kept view extends in place but never in a way that changes what lies between two older entries: a woven entry's `seen` and `of` can only name entries before it).

## Evidence

| Check | Result |
|---|---|
| `app/test/lazy-conflicts.test.mjs` 1: the vendored core and the core as it was (`fixtures/core-before-lazy-conflicts.mjs`, eager) through the same 40 random logs of 70 steps as `kept-view.test.mjs` (another writer between mine, a merge, a foreign stream, retractions and retractions of retractions, duplicates, a reopened handle), five filters; **results of `fold()` and `status()` are HELD and read later, after the log has grown**, and must say what the eager core said at the time of the call | passes; floors typed below the first run (8,902 held reads, 1,519 with conflicts, 7,962 read after the log had grown) |
| the same, 2: `fold()` costs a small part of reading its conflicts, a second read is free | CPU time, typed bars 5 and 20 times; about 1 to 3 ms against about 300 ms on 2,400 entries over 120 addresses |
| the same, 3: **ten breaks** of the patch, each a text change to the vendored core loaded as a module of its own: nothing kept, found at read time over the entries then live, over every entry (retracted ones too), the filter dropped, never found, status says none, status found at read time, the answer kept in the view, the property under another name, and the patch undone | **all ten caught**, each for the reason it was made (a read of the message is in the test with `SHOW_BREAKS=1`) |
| `app/test/vendor-patch.test.mjs` | the fixture is pinned, this patch is pinned, and the fixture plus the patch is the vendored file, byte for byte |
| Foldbase's own tests that read `fold()` or `status()` | unchanged |

Opening after this patch (and the kept list in `app/viewkept.mjs`), same machine, interleaved with the code before: 0.27 s at 8,000 entries, 0.37 s at 32,000 and about 0.6 s at 64,000 (546 to 1,552 ms in three runs). What is left of opening is one linear pass: the check that every entry is its own hash (sha256, `val`, `canonical` in `core.mjs`), which is an integrity check and was not touched.

## Not done

- `findConflicts` itself is as it was: asked for, it still costs addresses times entries. Only `engine.conflicts()` and `status().conflicts` ask. A reader that answers it per referent, backward, and stops on proof is `askHeads` in the `pharos` repo (`lib/pharos.mjs`), which reads PHB files from a folder with `fs` and cannot be called on this store; plugging it in means giving it the store seam (`list`, `stat`, `read`) first.
- Sending the patch upstream (the owner's decision).

## To adopt upstream

In `pharos-prepublic`: apply `core.patch` to `lib/core.mjs` (after the kept view if that is taken first), add `app/test/lazy-conflicts.test.mjs` (its two imports and the `cells.json` path change) as a test with `fixtures/core-before-lazy-conflicts.mjs` beside it, run `npm run seal` and `npm test`. When upstream has it, re-vendor as `app/vendor/README.txt` says and delete the patch, the fixture, this folder, and its entry in `app/test/vendor-patch.test.mjs`.
