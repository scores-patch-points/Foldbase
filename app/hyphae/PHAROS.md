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
The fix belongs upstream in the portable core, because the vendored copy is never edited. **Falsifier:** per-append time at 4,000 entries within twice the time at 250, on the same machine and setup. Not fixed here.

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
