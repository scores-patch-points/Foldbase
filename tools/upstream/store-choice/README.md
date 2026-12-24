# store-choice: a store is opened where it is, and a failed read is never shown as an empty store

Applied to pharos `lib/browser-store.mjs` after store-buffer and add-passphrase.

What was wrong (measured in Chrome, 23 Dec 2026):
- `opfsAvailable()` wrote and removed one file with one name. Twelve calls at once: eleven said "not available". A tab that lost that race opened the
  IndexedDB store of the same name, which is empty, and what was written there was not in the real one.
- `chunks()` answered "nothing" for any failure to open a stream, not only for one that does not exist.
- `putChunk()` took any failure to look for a chunk as "it does not exist", and would then have written over it.

What the patch does: each probe has a file of its own; `autoBackend()` opens a store where it already is and probes only for a new one; only
NotFoundError means "not there". Any other error is passed on, so the page says it could not open.

Checked by app/test/store-choice.test.mjs (with this fixture as the control) and app/test/vendor-patch.test.mjs. Not sent upstream.
