# Kept view for the portable Pharos core: a patch for upstream, APPLIED in Foldbase as a stopgap

Foldbase vendors `pharos-prepublic/lib/core.mjs`. On the owner's word ("fix it", 10 Dec 2026) this patch is applied to the vendored copy as the one local exception, recorded in `app/vendor/README.txt` and proved by `app/test/vendor-patch.test.mjs` (upstream's core in `fixtures/` plus `core.patch` is the vendored file, byte for byte) and `app/test/kept-view.test.mjs` (the two cores say the same about the same random logs). It is not sent upstream: that is the owner's decision.
Everything below was run on 10 Dec 2026 on one machine. The speed figures are from an idle moment (load about 5); the first measurements, taken under a load of 100 to 220 from other sessions, are not used.

> **Read this as a bridge.** The owner's rule is to fold backward on a referent once the schema (what counts as latest, per kind) is known, not to keep a faster forward sort of the whole log (`app/hyphae/PHAROS.md` section 1b). This patch removes a measured cost today and its by-address index is a first referent lookup, but the portable core has no `schema()`, `askHeads` or `latestOf` yet; they exist only in the `pharos` lineage. Do not send this upstream as the answer without that decision.

> **Correction, 10 Dec 2026.** The speed tables below were taken on a one-kind mini space that wrote a fresh address on every write. On the app's own default space, writing ONE cell repeatedly was not flat: 0.8 ms of CPU a write at 250 edits, 9.9 ms at 4,000, 83% in `weave`'s duplicate check re-serializing every earlier entry at the address. The patch now also keeps what has been said at each address by content (`saidAt`), and `superseded` looks only at the entries at the address. On the default space the write is 0.11 to 0.24 ms at every size from 250 to 16,000 entries, for one hot cell and for spread edits. `app/test/write-cost.test.mjs` guards it (13.3 times worse on the code before this change).

## The problem (MEASURED, see `app/hyphae/PHAROS.md`)

`weave` asks for the view on every write, and the view sorts the whole log into causal order every time it is asked. A write cost 0.18 to 0.21 ms at 250 entries and 2.2 to 2.9 ms at 4,000 on an idle machine (about 12 times more); a profile under load put about 70% of it in `causalOrder`, `viewOf`, `preds` and `load`.

## What the patch does (`core.patch`, 136 lines of diff, `lib/core.mjs` only)

- The view is kept on the handle, with the name, `gen`, `size` and `stamp` of every stream it was built from. It is handed back while those still hold, and built again when any differ.
- After `weave` appends its own entry it extends the kept view in place instead of dropping it. Reason: a woven entry's `seen` is the whole frontier, so it comes after everything already there and is the new frontier by itself. The extension takes the entry as read back from the bytes, so it is exactly what a rebuild would hold.
- A retraction (it can revive an earlier one) and a frame are not extended: the view is built again.
- Other streams keep the stamps they had, so a peer's write that lands between the view and the append is noticed by the next call.
- Three things `weave` found by walking every entry (is there a frame, which kinds are declared, which entries share this address) are built on first use and kept current.
- `entries()` and `watch` hand out copies, because the kept list changes as the log grows.

## Evidence

| Check | Result |
|---|---|
| Upstream's own suite, unpatched, in a scratch copy | 263 of 263 |
| Same suite, patched and re-sealed (`node tools/seal-core.mjs`) | 263 of 263 |
| `kept-view.test.mjs` (here): the patched core and the original driven by the same 60 random logs of 80 steps under one fake clock, everything compared after every step (stream bytes, entries, fold, toJSON, status, frame, ground, a replay through `watch`) | passes; at least 80% of the writes take effect (a first version of this test threw on every write and proved nothing: it now checks) |
| The same, with a store that lets a peer write between my view and my append, 40 logs | passes; more than 100 peer writes landed inside a write |
| Breaks of the patch, each of which must turn the test red | frontier not replaced, retraction extended, view trusted without checking streams, writer count not kept, idx not kept, live stamps recorded for every stream, by-address index not kept current, kinds not kept current: **all caught**. A frame extended like any entry is **not** caught, and cannot be: a frame is always the first write of a stream, so there is never an extension to get wrong (an equivalent mutant; the guard stays as defence) |
| Foldbase's whole suite on a scratch copy with the patch and the engine change | 1,432 tests, 1,404 pass, 3 fail: the vendor hash test (the file really changed), a test of git state that a copy without `.git` cannot pass, and a timing test under a load of 220 |

## Speed (MEASURED on an idle machine, load about 5, three alternating rounds; milliseconds per write)

| Entries already held | unpatched | core patch | core patch and the engine change |
|---:|---:|---:|---:|
| 250 | 0.18 to 0.21 | 0.08 to 0.13 | 0.10 to 0.13 |
| 4,000 | 2.2 to 2.9 | 0.35 to 0.45 | 0.25 to 0.27 |

Growth from 250 to 4,000 entries: unpatched about 12 times, the core patch alone about 4 to 5 times, both changes about 1.9 to 2.7 times. **Writes at 4,000 entries are about 9 to 11 times faster than unpatched.**
The earlier figures in this file and in `PHAROS.md` (1.1 ms to 13.5 ms) were taken while other sessions had the machine at a load average of about 100, which inflated every number; the shape was right and the milliseconds were not.
**The stated falsifier was "within twice the 250-entry time at 4,000". Borderline:** met in one of three rounds (1.9), missed in the others (2.2, 2.7). What is left grows with the log: `viewAll`, `shape`, and the browser store concatenating a stream's whole buffer on every append (`browser-store.mjs:23`).

## The engine change, and a trap that is why the two go together

The engine's `append` re-walked every stream and kept a Set of every id to count the app entries held (39% of a write at 4,000 entries); it now counts them in one pass over `core.entries(h)` (`app/engine.mjs`, tested by `app/test/append-seq.test.mjs`, which passes on the old engine too). **On its own that change is slower** (measured under load: 20.7 ms and 20.9 ms against about 13 at 4,000 entries): with the unpatched core, `core.entries` forces a second full sort on every write. The two only make sense together, and both are in the tree.

## Not done

- Sending the patch upstream (the owner's decision).
- A real-browser store under load (IndexedDB or OPFS). The browser store bumps a stream's stamp on every append and on every chunk loaded from another tab (`browser-store.mjs:155-216`), which is what the kept view relies on.
- Whether `pharos` main (the other lineage, with its own kept view) should take this too.
- The principled fix: schema first, then a backward fold on a referent (`app/hyphae/PHAROS.md` section 1b). This patch is a bridge to it.

## To adopt upstream

In `pharos-prepublic`: apply `core.patch`, add `kept-view.test.mjs` as `test/kept-view.test.mjs` and `fixtures/core-before-kept-view.mjs` as `test/fixtures/core-before-kept-view.mjs`, run `npm run seal`, then `npm test`. When upstream has it, re-vendor as `app/vendor/README.txt` says and delete the patch, the fixture and `app/test/vendor-patch.test.mjs`.
