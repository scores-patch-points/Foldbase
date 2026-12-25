# full-disk: what is called saved opens at the next start, also after the disk was full

Applied to pharos `lib/browser-store.mjs` after store-buffer, add-passphrase and store-choice.

What was wrong (measured on an Android 16 emulator, WebView 133, 25 Dec 2026):
- A write to IndexedDB that fails on a full disk leaves half a record at the end of Chromium's log for the origin. The next opening goes on writing after it.
  Those writes are answered "done" and read back. At the next start the log does not check out and all of the origin's IndexedDB is gone: the device keys
  of every store with it, also of one saved long before. The chunk files stay and nothing opens them.
- With entries there and no key, `openBrowserStore()` made a new key, and the store looked empty.
- A connection the browser had closed was kept and used for ever.

What the patch does:
- After such a failure neither backend writes until IndexedDB is mended: once there is room, 9 MB is written and removed, which makes LevelDB leave the torn
  log behind. Until then a save rejects and stays in `unpersisted`. The doubt is also kept in localStorage and as an empty file, so a new start knows.
- Entries whose key is gone are refused (`NO_KEY`; `keyLost()` asks), and left as they are. Empty files from a first save that failed are not entries.
- Where nothing failed, nothing more is written. Stored bytes are the same.

Not covered: a failed write that only another user of IndexedDB saw while no store was open; a disk so full that neither mark could be made before the
program ended; a store kept wholly in IndexedDB that is already gone (there is nothing left to say so).

Checked by app/test/full-disk.test.mjs (with this fixture as the control) and app/test/vendor-patch.test.mjs. Not sent upstream.
