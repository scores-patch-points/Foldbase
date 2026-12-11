# What the suite already knows that Hyphae does not use yet

Written 10 Dec 2026 after reading how Pharos is built and how the suite around it keeps work cheap and honest. Each item says how it is known:
**MEASURED** (run here, with the setup), **READ** (read here, in a file named), **REPORTED** (a reading agent's report on the Pharos repo at `fdf17a1`, not re-read here). Anything else is marked **INFERRED**.
Two lineages exist: Foldbase vendors `pharos-prepublic` at `af74a4f` (`app/vendor/README.txt`); the `pharos` repo (Node entry, sealed folders, kept view) is a different history. They have not been reconciled.

## 1. A write costs more as the log grows (MEASURED)

Setup: one fresh in-memory space, a one-kind mini app, 40-character bodies, one run, on a machine at load average about 98 from other sessions. So the shape is trustworthy and the milliseconds are not.

| entries already in the log | ms per append |
|---:|---:|
| 250 | 1.12 |
| 500 | 2.47 |
| 1,000 | 2.33 |
| 2,000 | 7.46 |
| 4,000 | 13.5 |

A profile of 3,000 appends (9.2 s sampled) put about 70% in the vendored core's `causalOrder`, `viewOf`, `preds`, `load` and the closures in them; the engine's own `append` was 8%.
Cause (READ, `app/vendor/pharos/core.mjs:429-453`): `viewOf` loads every stream and re-sorts the whole log into causal order on every call, and `weave` calls it. A woven entry's `seen` is the whole frontier, so it always lands last: an incremental update is O(1).
The Node entry of the `pharos` repo does that (REPORTED, `lib/pharos.mjs:587-617`, "kept view"; the commit that added it records no number).
The fix belongs upstream in the portable core, because the vendored copy is never edited. **Falsifier:** per-append time at 4,000 entries within twice the time at 250, on the same machine and setup.
**Applied, 10 Dec 2026, on the owner's word ("fix it", then "do it"), and now flat.** Three changes, in order. (1) A kept view in the vendored core (`tools/upstream/kept-view/`): the view is kept on the handle and extended by the writer's own entry. (2) The engine's per-write count of held app entries is incremental (each stream is read only past where it was last read, an id counted once, a replaced stream counted again), where it was a pass over every entry (17% of a write at 4,000) and before that a Set of every id (39%). (3) The browser store keeps each stream in a buffer that doubles (`tools/upstream/store-buffer/`), where it copied the whole stream on every append (25% at 4,000). The two vendored files are the only exceptions to "never edited", recorded in `app/vendor/README.txt` and proved by `app/test/vendor-patch.test.mjs` (upstream's file plus the patch is the vendored file, byte for byte), `app/test/kept-view.test.mjs` and `app/test/store-buffer.test.mjs` (each drives the patched and upstream's code through the same random operations and compares everything; every break tried turns them red), and `app/test/append-seq.test.mjs` (the count, against two devices, two tabs and an entry carried by two streams). **Measured on an idle machine, three alternating rounds, milliseconds per write: unpatched 0.18 to 0.21 at 250 entries and 2.2 to 2.9 at 4,000; with the kept view alone 0.09 to 0.10 at 250, 0.21 to 0.22 at 4,000 and 0.81 to 0.93 at 16,000; with all three 0.059 to 0.082 at every size from 250 to 16,000, 0.78 to 1.0 times the 250-entry cost, so the falsifier (within 1.2 times) is met in all three rounds.** Whole suite 1,455 tests, 0 fail. Not sent upstream. Not done: a real browser after the buffer patch; reads (the page's `fold()` still replays the whole log on every render) and open (the whole log is still read into memory); neither is flat. The flat write is a bridge to the schema-first backward fold below. **CORRECTION, found the same day (10 Dec 2026): that "flat" was measured on a one-kind mini space whose every write used a fresh address, and on the app's OWN default space it was not flat.** Editing one cell over and over cost 0.8 ms of CPU a write at 250 edits and 9.9 ms at 4,000 (83% of it in `weave`'s duplicate check, which re-serialized every earlier entry at that address: a write cost the length of the history of the referent, which is the thing the schema-first backward fold is for). The kept-view patch now also keeps what has been said at each address by content (`saidAt` in the vendored core), so the check is a lookup. **Re-measured on the app's default space, CPU time, a loaded machine: 0.11 to 0.24 ms a write at every size from 250 to 16,000 entries, for one hot cell and for edits spread over 1,000 cells** (`app/test/write-cost.test.mjs`: 13.3 times worse on the old code, passes on the new). The page's fold got the same kind of fix: it found a table, row, field, document or block by scanning, so a cell edit cost the rows in its table; it now uses by-id maps (`app/test/page-fold.test.mjs`, the old fold kept as the oracle): by CPU time on a generated log of 80,000 entries with 10 tables of 3,000 rows, 315 to 365 ms before and 46 to 117 ms after. The engine's `view()` is linear and cheap (about 0.3 to 0.5 microseconds an entry: 10 ms at 32,000).

## 1b. Fold backward, schema first (the owner's rule, 10 Dec 2026, with where it is written down)

"We can fold backwards if we find schema first, to know what to do with write history on a referent." In Pharos's words: "We only need the latest definition of a node, but we do need the schema that defines what counts as latest."
- READ, `pharos` repo `lib/pharos.mjs` ("WHAT COUNTS AS LATEST IS DECLARED BY THE KIND"): a kind's own declaration says `schema: { latest: "descent" | "at" | "all" }`. `descent`: the head or heads by causal descent, read backward (`askHeads`) and stopped on proof, so the cost is the history of the referent and not of the log. `at`: newest by the entry's own clock, for entries written with no frontier. `all`: no latest, every live entry stands. A kind that has not said is a typed gap (`no_latest_rule`), not a guess.
- READ, `pharos-prepublic` `docs/SYNC-CLOUD.md`: a pull is schema first (frame, kinds, holons, views, outside the budget), then scope keys, then data newest first, stopping at a segment already held, then the retractions of what is held. The build plan says the same of storage: keep "the latest entry for each address" and "the entries that say how to read the rest (kinds, grounds)"; a new device "goes back only as far as a question needs".
- READ: **the portable core Foldbase vendors has none of it** (no `schema()`, `askHeads`, `latestOf`, `weaveUnchained`); it keeps `schema` on a kind's body and never reads it. It is all in the other lineage. So today Foldbase can only fold forward and whole, which is what the measured write cost in section 1 is, and what `index.html fold()` did on every render (READ: it replayed the whole log through a switch). MEASURED, 10 Dec 2026: it now applies only the entries added at the end when that is all that happened (no new retract or tomb+, the old part the same entries in the same places) and folds the whole log otherwise (`app/test/page-fold-incremental.test.mjs`); making the entries safe (`refreshLog`) is kept the same way. What is left O(entries) per action is the engine's `view()` (0.3 to 0.5 microseconds an entry) and a pass over the view that compares it with the last one.
- MEASURED (`app/test/latest.test.mjs`, `hyphae/latest.mjs`): Foldbase's kind descriptors already say enough to derive a rule: of 86 kinds, 72 have one address per referent (`descent`) and 14 give each entry an address of its own (`all`); none is underivable; nothing is `at` (that needs a declaration and a reader that honours it). The operation's name is not a safe guide: 41 `+` kinds are addressed by the id of what they create. **Typed gap:** `shc=` replaces a sheet cell but its address has no cell in it, so no backward reader can find a cell's history.
- What this changes in my own work: the kept view (`tools/upstream/kept-view/`) is a forward cache of the whole causal order. It removes the measured cost and its `byAddr` index is a first referent lookup, but it is not the principled answer; the schema-first backward fold is, and the patch should be read as a bridge until the portable core has it. Not built: declaring the rule in the kind's entry in the log (a kind declared once keeps its first declaration, so adding `schema` to existing logs needs a rule for that), and a backward reader.

## 2. Pharos modules Foldbase does not vendor, and the open work they match (READ: `pharos-prepublic/lib/`)

- `durability.mjs`: `replication`, `publishAll`, `canWipe`. How many places hold each entry is derived from what the carriers hold, with no in-memory queue. Matches the file-row and "Connected" gaps in `test/sync-gaps.test.mjs`, and `docs/LESSONS-AB.md` lessons 1 and 4 ("here but unreadable" must look different from "nothing here").
- `recovery.mjs`: a recovery key (Crockford base32 with a checksum) and Shamir helper shares; the log records only that recovery exists. Matches the M1 recovery-key item. Foldbase's accounts have no root seed (one key per device), so this needs a decision before it is copied.
- `pairing.mjs`: commit-then-reveal six digits, payload that may be shown as a QR. Matches the M1 QR item. Foldbase's own code is an 80-bit fingerprint (`app/welcome.mjs:23-25`, a stated size, "not measured"); that is a different design and needs no commit step, so compare before adopting either.
- `status.mjs`: a summary built on `replication`.

## 3. Vendored but called by nothing outside the vendor folder (MEASURED, by script over `app/`, tests included)

`sync.reconcile` and `sync.heldMap`, `identity.verifyLog`, `core.toJSONL`/`exportLines`/`invalidEntry`/`jsonSafe`, `access.canGrant`/`canRead`, `carrier.ownEntries`.
`reconcile` compares fingerprints of id-prefix ranges and recurses only where they differ; its own test says the bytes for 3+3 differing entries stay flat as the log grows from 40 to 300 (`docs/SYNC.md`, READ; not re-run here).

## 4. Habits worth keeping, and where each now lives here

| Habit (source) | Here |
|---|---|
| A ratchet: red may not grow, gains are locked in (`nexus/guards`, REPORTED) | `test/engine-ratchet.test.mjs` |
| An oracle: the old code copied verbatim beside the new, compared over random inputs, then the new code broken on purpose | `test/bulk.test.mjs` |
| A typed gap with a reason, never a silent pass ("nothing was checked, which is not a pass") | `todo` tests in `test/sync-gaps.test.mjs` |
| A fresh-process oracle for any cache (`test/kept-view.test.mjs`, REPORTED) | to do when a cache is added |
| Say what was NOT done at the top of a change (`pharos-prepublic/CHANGES.md`, READ) | commit messages |
| A prereg with a falsifier per claim, stamped by hash before any run (`research/sig-device-cache/PREREG.md`, READ) | to do for the next measured claim |
| Judge by a command's exit code, not a self-report (`fold-suite/suite.mjs:513`, REPORTED) | `tools/box-guard.mjs` end-to-end run |
| A test always closes what it opens (found here: one failed assertion left a space open and hung the runner) | `using()` in `test/space-app.test.mjs` |

Correction to the brief that started this reading: the `fold-suite` repo does not use Pharos (REPORTED, `suite.mjs:5-9`). It coordinates AI sessions through khora's worknotes. The repos that write to Pharos are khora, janus and penelope, and proteus reads it.
