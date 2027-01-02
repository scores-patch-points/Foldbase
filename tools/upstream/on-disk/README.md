# on-disk: what the disk itself holds of one stream

Applied to pharos `lib/browser-store.mjs` after store-buffer, add-passphrase, store-choice and full-disk.

What was missing: a stream's name on the disk is made with the store's own key, so nothing outside the store could find the sealed records of one file,
and a person could not be shown them.

What the patch does: `onDisk(name)` gives the records as the backend holds them (`iv`, `ct`) and the name they have there. It reads only, opens nothing,
and gives no key. null when nothing of the stream is saved yet.

Checked by app/test/file-homes.test.mjs and app/test/vendor-patch.test.mjs. Not sent upstream.
