# Buffered streams for the browser store: a patch for upstream, APPLIED in Foldbase as a stopgap

The second local exception to "vendored, never edited" (`app/vendor/README.txt`), after the kept view (`../kept-view/`). Applied on the owner's word ("do it", 10 Dec 2026).

## The problem (MEASURED)
`browser-store.mjs` kept each stream as one `Uint8Array` and copied the whole stream into a new array on every `append` (and on every chunk loaded from another tab). A profile of the tree after the kept view put that `concat` at 25% of the time of a write at 4,000 entries; 2,000 appends of 100 bytes copied 200,100,000 bytes to write 200,000.

## The patch (`store.patch`, 49 lines of diff, `browser-store.mjs` only)
A stream is a buffer with room to spare (`buf`, of which `len` bytes are the stream). An append fills the room and, when it is full, copies once into a buffer twice as large (at least 1 KiB). `stat` reports `len`, `read` copies only the requested range and never the spare room, and the stamp moves exactly as before, because the kept view and the parse cache trust it.

## Evidence
| Check | Result |
|---|---|
| `app/test/store-buffer.test.mjs`: the patched store and upstream's (the fixture) driven by the same 30 random runs of 70 operations over two tabs: appends that straddle the doublings, flushes, refreshes, reads of any range (past the end, to the end, empty), and a store opened afresh from the same backend; sizes, gen, stamps and every byte compared after every step | passes. An earlier version appended nothing at all (a typo made every append empty), so every comparison was of empty streams; it now fails if a run wrote under 5,000 bytes |
| The same file, bytes copied by 2,000 appends of 100 bytes | upstream's store 200,100,000; the patched store under 2,000,000 (the bar of 10 times what is written is typed in: a declared gap, not a measure) |
| Breaks of the patch, each of which must turn it red | a read that returns the spare room, a size that counts it, a doubling that loses the old bytes, an append that does not move the stamp, no doubling, chunks loaded from another tab that lose a byte: **all six caught** |
| `app/test/vendor-patch.test.mjs` | upstream's file plus this patch is the vendored file, byte for byte |
| Whole Foldbase suite | 1,455 tests, 1,430 pass, 0 fail, 20 skipped, 5 typed gaps |

## Not done
- A real browser (IndexedDB or OPFS) was not rerun after this patch; the change is in the in-memory buffer only, persistence and the chunk queue are untouched, and `load()` (what a reopened store reads) is in the oracle.
- Not sent upstream: the owner's decision.

## To adopt upstream
In `pharos-prepublic`: apply `store.patch` to `lib/browser-store.mjs`, add the oracle as a test with the fixture beside it, run `npm test`. When upstream has it, re-vendor as `app/vendor/README.txt` says and delete the patch, the fixture, and this folder's entry in `app/test/vendor-patch.test.mjs`.
