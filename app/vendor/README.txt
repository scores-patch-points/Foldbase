Vendored, never edited: the portable modules of the pharos repository (scores-patch-points/pharos-prepublic), copied from its commit named below.
pharos/ holds them (from its lib/, and cells.json) and pharos/vendor/ is its lib/vendor copied whole: the parts of @noble/curves and @noble/hashes 2.4.0 (MIT, Paul Miller, each with its LICENSE) that ed25519.mjs signs and verifies with.
pharos/package.json is this app's, not pharos's: it marks noble's .js files as modules for Node. Keep it when copying.
Their sha256 hashes (that file's too) are in VENDOR.sha256, named from pharos/, and checked by app/test/vendor.test.mjs: a mismatch means a file was edited or the copy is out of date.
To update: copy the files and the lib/vendor folder from a newer pharos commit, replace the pharos lines of VENDOR.sha256 (cd app/vendor/pharos && find . -type f | sed 's|^\./||' | sort | xargs shasum -a 256 prints them; keep the other sections' lines), and change the commit below.
pharos commit: af74a4f881cf968d739c50cf5f6a733295a0cc48
ONE LOCAL PATCH, the only exception to "never edited": pharos/core.mjs is upstream's core at the commit above plus tools/upstream/kept-view/core.patch (10 Dec 2026). The patch keeps the view between writes: a write rebuilt the whole causal order, so it cost about 12 times more at 4,000 entries than at 250 (measured, app/hyphae/PHAROS.md); and it keeps what has been said at each address by content, so that writing to an address does not re-read the history of that address (on the app's own space, 250 edits of one cell cost 0.8 ms a write and 4,000 cost 9.9 ms).
Upstream's own core is kept unchanged as tools/upstream/kept-view/fixtures/core-before-kept-view.mjs.
pharos core.mjs upstream sha256 (before the patch): 3c5941c6cb8421646c8a231160e546648876e2b684ec97f0c4dfbf27bfa55a57
kept-view patch sha256: f0e387ea147320457692c3e2dbe50aefd0d7088e1168d296131e2419edd7a2d6
app/test/vendor-patch.test.mjs rebuilds core.mjs from that fixture and the patch and fails on any difference; app/test/kept-view.test.mjs drives the two through the same random logs, with a writer racing in between, and fails on any difference in what they say.
A SECOND LOCAL PATCH, pharos/browser-store.mjs (10 Dec 2026): upstream's browser store plus tools/upstream/store-buffer/store.patch. A stream is a buffer with room to spare that doubles when full, where it copied the whole stream into a new array on every append (25% of a write at 4,000 entries, measured).
Upstream's own is kept unchanged as tools/upstream/store-buffer/fixtures/browser-store-before.mjs (with a one-line core.mjs beside it so its import resolves).
pharos browser-store.mjs upstream sha256 (before the patch): 9fc091733f216a2cf5845ec5408e95343e1882a55415264ac791a5d1d7b5d496
store-buffer patch sha256: ac01cca68bd851596fc87a46e4ca6c439376fdefaea872de86891f89dc52640c
app/test/vendor-patch.test.mjs rebuilds browser-store.mjs from the fixture and the patch; app/test/store-buffer.test.mjs drives the two through the same random operations over two tabs and fails on any difference, and on a store that copies the stream again.
A THIRD LOCAL PATCH, pharos/core.mjs again (11 Dec 2026): tools/upstream/lazy-conflicts/core.patch, applied to the result of the first. fold() and status() found the conflicts of the whole log every time they were called (walking back from the newest entry of every address whose bodies differ, which is the length of the log for each: the square of it for the log), and nine callers in the engine ask fold() for the live entries and never read conflicts, among them the ones that run when a space is opened. The patch finds them when asked: `conflicts` is a getter that computes once. Measured (one profiled run, CPU time, a loaded machine): opening a stored log of 8,000 entries took 2.6 s and 32,000 took 48 s, over 90% of it there; with the patch 0.3 s and 0.4 s (app/hyphae/PHAROS.md section 1c).
The core as it was before this patch (upstream's plus the first patch only) is kept unchanged as tools/upstream/lazy-conflicts/fixtures/core-before-lazy-conflicts.mjs.
pharos core.mjs with the kept view only sha256 (the fixture above): 1443a3483747c6ef938e35dafafa99dd38fe06c73d7d3196f9df869c22ae81ec
lazy-conflicts patch sha256: 4b067d6045b88145bb8bfc538b357f8ea4367cffb08b83284e4939db9b5b1d29
app/test/vendor-patch.test.mjs applies the two patches in order to upstream's core and fails on any difference from core.mjs; app/test/lazy-conflicts.test.mjs drives core.mjs and the fixture through the same random logs and holds that what conflicts says is what it said, including when it is read after later writes.
To update: copy upstream's lib/core.mjs over the first fixture, apply the patches in order (drop one if upstream has taken it; the result of the first is the fixture of the third), and replace core.mjs, its line in VENDOR.sha256, and the hashes above. The patch is not sent upstream: that is the owner's decision.
A FOURTH LOCAL PATCH, pharos/access.mjs (11 Dec 2026): tools/upstream/effective-retractions/access.patch. verifyAccess took the target of EVERY counted retraction out of the counted set, effective or not, so a withdrawal of a withdrawal (how the bin restores a deleted thing) still left the entry gone: a restored branch was missing on a fresh engine, on every other device and after any recompute (branches.mjs counts a branch only if e.ok). The patch takes the target out only by an effective retraction, newest first, as core.mjs viewOf does.
Upstream's own is kept unchanged as tools/upstream/effective-retractions/fixtures/access-before.mjs.
pharos access.mjs upstream sha256 (before the patch): 41d2f2e96a28366ee4a48cd712fb1f6ba4cce44be8af8b53b22d4dc6d034bad8
effective-retractions patch sha256: 3fa6ae7b65796fad5b622eeae011a4f95e6ffd6debc21425a2c40c8a24fc78b3
app/test/vendor-patch.test.mjs rebuilds access.mjs from the fixture and the patch; app/test/withdrawal-restore.test.mjs drives verifyAccess through the withdrawal and restore cases and holds that what counts is what it counts.

Also vendored, never edited: @noble/post-quantum 0.8.0 (MIT, Paul Miller), in pharos/vendor/noble-pq/ (with its LICENSE), from its npm tarball registry.npmjs.org/@noble/post-quantum/-/post-quantum-0.8.0.tgz. It is the one place a post-quantum KEM is implemented in this app: hybrid.js's ml_kem768_x25519 is X-Wing (X25519 + ML-KEM-768) as draft-connolly-cfrg-xwing-kem names it, not a combiner of our own. app/pq-wrap.mjs uses it to seal a space key to a device. Nothing in the engine calls it yet. Its files are pinned under vendor/noble-pq/ in VENDOR.sha256 and checked by app/test/vendor.test.mjs like the rest.

Also vendored, never edited: the chat modules of The Fold (github.com/scores-patch-points/the-fold, folder foldbase-chat/), copied to chat/ from its commit named below.
Their hashes are in VENDOR.sha256 under the name chat/<file>. To update: copy the files from a newer commit of the-fold's foldbase-chat/, regenerate those lines (shasum -a 256 chat/*.mjs), and change the commit below.
Not vendored on purpose: serve-reader.mjs (the app runs its own backend at app/serve-reader.mjs) and index.mjs (the app's browser entrypoint is app/chat.mjs, which re-exports only the browser-safe modules; the upstream index also pulls node-only pipe/runChat).
foldbase-chat commit: 017eb0b67eb696246fc499798f3d8c64b14dee93

Also vendored, never edited: the universal web source of foldchat (github.com/scores-patch-points/foldchat, web.mjs: fetch a named URL or search via the no-record relay, plate it, cite by address; browser-safe, no node imports), copied to foldchat/ from its commit named below.
Its hash is in VENDOR.sha256 under the name foldchat/web.mjs. To update: copy web.mjs from a newer commit of foldchat, regenerate that line, and change the commit below. The app's search bar and research path import it from there.
foldchat commit: e2a44db0d441695d096e9b879ff009cdbf13dfbf

Also vendored, never edited: alhazen.js (the structural reader; MIT per its package.json) of the Alhazen repository, copied to alhazen/ from its commit named below.
It reads no scans itself (no OCR). It is carried for layout reading; the comparison view does not use it to decide what matches.
Alhazen commit: 5ca3278ec2079342cad6daeb102661843868fad4

Also vendored, never edited: the SurveyJS Form Library 3.3.0 (MIT, Devsoft Baltic OU), in forms/: survey-core 3.3.0 (survey.core.min.js, survey-core.min.css) and survey-js-ui 3.3.0 (survey-js-ui.min.js), from cdn.jsdelivr.net/npm. The two versions must match. Only the MIT Form Library: the SurveyJS Creator, Dashboard and PDF products are paid and are not used.

Also vendored, never edited: libcurl.js 0.7.5 (LGPL-3.0-or-later, github.com/ading2210/libcurl.js), in pipe/: libcurl.mjs, libcurl.wasm and its LICENSE, from cdn.jsdelivr.net/npm. It lets cloud-setup.html make its own TLS connection to Cloudflare through a blind pipe.

Also vendored, never edited: Papa Parse 5.5.3 (MIT, Matt Holt; papaparse/) and HyperFormula 3.5.0 (GPL-3.0-only, Handsoncode; hyperformula/), each with its license, from their npm packages (the same bytes cdn.jsdelivr.net/npm serves). The page loads them from here, so that opening the app asks no other site for code. HyperFormula's source is at github.com/handsontable/hyperformula, tag 3.5.0.

Also vendored, never edited: Slate's video preparation and word-level transcription, slate/fbs.mjs, slate/prepare.mjs and slate/words.mjs (the author's own code, from lib/ of the Slate repository). They use node built-ins only; tool locations are passed in by app/prepare.mjs, which is this app's seam (off by default, kept on this device keyed by the video's sha256 and the process version).
Process version: prepare/1 (PREPARE_VERSION in slate/prepare.mjs). Method note, measured results and typed gaps: docs/PREPARE.md in Slate.
Slate commit: 4266f499bcc015ccea0a1c354c58742806a09d36 (branch slate-gui-scene when vendored; process prepare/1). Re-pin here whenever the two files are re-copied.
To update: change the code in Slate (bump PREPARE_VERSION if a declared choice or the algorithm changed), copy lib/fbs.mjs, lib/prepare.mjs and lib/words.mjs over these three files, replace their lines in VENDOR.sha256, and name the new Slate commit on the line above.

Also vendored, never edited: the orbit map the suite draws names and their ties with, holodeck-map.js and holodeck-holons.js (the author's own code, scores-patch-points/holodeck), in holodeck/. The map is a canvas with a cursor on it (a pulsing crosshair on the name the reading is at), levels of nested groups, rings of shared-statement strength and a card of the statements a name stands in; the holons file nests names by their ties alone, with no model. app/connections.js feeds it from the reader's names and the sentences they share, and opens it from the panel.
Holodeck commit: b0d242d6120c7cd8fa44dcc2a3e909d964c4e64b (origin/main, 2026-12-02 for the map). To update: copy the two files from a newer commit, replace their two lines in VENDOR.sha256, and change the commit here. They read the page's colour variables (--ink, --acc, --s1 ...), which this page already names the same way.
