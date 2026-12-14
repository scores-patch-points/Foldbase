# A passphrase for a store that has none: a patch for upstream, APPLIED in Foldbase

The fifth local exception to "vendored, never edited" (`app/vendor/README.txt`), and the second to `browser-store.mjs`, applied to the result of the store buffer (`../store-buffer/`). It was made on 14 Dec 2026, when the owner chose to build "add a password" to an existing space. That choice did not name this vendored file, so **this exception still waits for the owner's yes by name**. Until then, treat it as proposed.

## The problem
- **What the probe found.** A store opened without a passphrase makes a random AES and HMAC key the browser will not export, and keeps it in the same storage as the data (meta `devicekeys`). A probe on 14 Dec 2026 (exploratory, one run, Chromium under Playwright) read that key's raw bytes from the profile's IndexedDB files, so a copy of the profile opens the store.
- **Why the app could not fix it.** The store had no way to change its key: a passphrase could only be chosen when the store was made. Foldbase makes its spaces in device mode at the first save, so most spaces could never get one.

## The patch (`store.patch`, 196 lines of diff, 8 hunks: 112 lines added, 11 removed; `browser-store.mjs` only)

**New backend operations.** Three operations are added to the memory, IndexedDB and OPFS backends:
- `deleteStream(stream)`
- `deleteMeta(key)`
- `metaKeys()`

A backend without them is refused with `NO_REKEY` and is left unchanged. The Node file backend is passphrase-only already, and is not touched.

**`store.addPassphrase(passphrase)`** works in this order:
1. **Stage.** It saves what is queued, then writes every saved stream as one chunk under keys derived from the passphrase. Those chunks go under new stream ids, which are themselves derived from the new key. Every secret is staged too, as `rekey:secret:<n>`, beside a new salt, iteration count and check. A `rekey` record naming the old ids, the new ids and what was staged is written first, before any of this.
2. **Switch.** One write, `keymode = 'passphrase'`, is the switch.
3. **Settle.** It moves what was staged into place, then removes the device key and the old streams.

**A stop.**
- **Before the switch.** The staged copies are removed at once, if the backend still works. Otherwise the next open removes them.
- **After the switch.** The next open finishes the change.

Both are done by `settleRekey`. It needs no key and is safe to run again.

**Other tabs.**
- The change runs under the Web Lock `pharos-key:<name>`. Device-mode writes take that lock shared.
- A tab that still holds the device key checks `keymode` before each write.
- After the switch, that tab writes nothing, is retired, and is told once through `onRekeyed()`. If it tries to set a passphrase of its own, it gets `REKEYED`.

`report()` now has `keymode` and `retired`.

The header comment is corrected too. It used to say the device key keeps the files safe against reading. The probe shows it does not.

## Evidence (14 Dec 2026, dev; exploratory unless a test pins it)
| Check | Result |
|---|---|
| **`app/test/add-password.test.mjs`** (11 tests). Store-level tests: the change, refusals, a stop before and after the switch, a refused write undone at once, other tabs, and a secret written after a stop. Engine-level tests: `addPassword` keeps entries, device and files, and a change that stopped halfway is finished only with the same password. Plus the nudge. | all 11 pass. The first 8 were written first and failed on 5c08297 for the intended reasons (no `addPassphrase`, no `keymode` in the report). |
| **Breaks of the patch**, each of which must turn that file red:<br>• keeping the device key after the switch<br>• keeping the old copies<br>• an undo that leaves the staged copies<br>• no switch<br>• no undo at the moment a write fails before the switch<br>• an open that does not settle a stopped change<br>• a second tab writing on after the switch<br>• a re-key over another tab's passphrase<br>• a staged older secret kept over a newer write | **First run: 6 of 9 caught. That was a finding**: the last three named here were missed. The tests stopped the backend at the cut and never let it go on, so the undo, the other tab's check and the newer write could not show. Three tests were added that fail one call only (`failOnce`). **Second run: 9 of 9 caught.** |
| **`app/test/store-buffer.test.mjs`**: upstream's store and this file, driven by the same 30 random runs of 70 operations over two tabs | passes. Ordinary reading and writing did not change. |
| **`app/test/vendor-patch.test.mjs`** | upstream's file, plus `../store-buffer/store.patch`, plus this patch, is the vendored file, byte for byte. |
| **Chromium, OPFS backend**, the app's sample space (113 entries), one run | **The change:**<br>• It took 414 ms.<br>• Both stores ended with `keymode` passphrase.<br>• `devicekeys` was gone from both.<br>• Nothing staged was left.<br><br>**Reopening:**<br>• A reload asked for the password.<br>• A wrong one was refused.<br>• The right one opened all 113 entries. |
| **Chromium, two tabs**, one run | the second tab reloaded, asked for the password, and opened the same data. |
| **Chromium, IndexedDB-only backend**, one run | **Meta keys:**<br>• before: `devicekeys`, `keymode`, `secret:seed`<br>• after: `check`, `iterations`, `keymode`, `salt`, `secret:seed`<br><br>**Reopening:**<br>• Without the password: `NEEDS_PASSPHRASE`.<br>• With it, the text and the secret were intact, and nothing was damaged. |

## Not done, said plainly
- **Erasure.** Deleting the device key and the old copies does not erase them. The browser's files can keep deleted records until it compacts them, and whether the key's bytes were still on disk after the change was **not measured**.
- **Locks in Node.** Node has no Web Locks. So in the Node tests two stores on one backend are not serialized: only the one-after-the-other case is tested there. The two-tab case under real locks was seen once, in Chromium.
- **Rounds.** The PBKDF2 rounds are upstream's default, 600,000, a typed-in number this patch inherits and does not measure. The app's 8-character minimum for a password is also inherited, typed in and not measured.
- **Upstream.** Not sent upstream: that is the owner's decision. Typed gap: `app/vendor/README.txt` names `pharos-prepublic`, which this session cannot reach, and `scores-patch-points/pharos` has no `browser-store.mjs` on `main` (3381452). So where it would land upstream is unknown.

## To adopt upstream
1. Apply `store.patch` to `lib/browser-store.mjs` after the store-buffer patch.
2. Bring the store-level tests of `app/test/add-password.test.mjs` (the ones above the engine section) as a test.
3. Run `npm test`.
4. When upstream has it, re-vendor as `app/vendor/README.txt` says. Then delete this folder, its README lines, and its entry in `app/test/vendor-patch.test.mjs`, and take away the store buffer's `produces`.
