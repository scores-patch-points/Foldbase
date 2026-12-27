# Elinor in the browser

Her own chat door, parts and dictionary door, unchanged, run in web workers on the device: no server answers for her, no second reader or door.
AI Chat uses her when no computer's Elinor answers. Her files then fetch themselves from `elinor-files/` beside the app (or `window.ELINOR_PLACE`) the first time AI Chat is open, going on after a closed tab, with a plain line for the progress or for too little room.
**There are no files there yet**: `pages.yml` takes them from a release tagged `elinor-files` (one `elinor-files.tar` of a pack's folder), and none has been published.

- `pack.mjs`: `node app/native/pack.mjs <a copy of an install, started once> <out> <NOTICE.md of the priors-v1 release>` makes the folder: named files only, scanned, in gzip pieces named by what they hold, with `NOTICE-DOWNLOAD.md`. `install.mjs` fetches it.
- `store.mjs`: what is on the device (OPFS `elinor/`): her files, the program files as a browser can run them (`rewrite.mjs`), and her log.
- `sw.js` (scope `native/` only): serves those program files and carries the parts' waiting calls to the kernel, so the app needs no special headers.
- `kernel.mjs`: one worker that holds the disk, writes her log through to the device, inflates, and carries the dictionary door's calls.
- `boot.mjs`, `node/`: one "process" (a worker) on a part's own file, and the few Node things the parts use. `../vendor/brotli`: a page cannot inflate brotli itself.
- `reader-worker.mjs`, `minimum.mjs`: the earlier reader-only slice and the measure of the least she needs.

Test, against a COPY of an installed Elinor that has been started once: `INSTANCE=/path node app/e2e/native-elinor.mjs`.
Eight everyday sayings (no library index) answer as under Node, a question after a reload too, and in AI Chat itself at phone size. Not tried: a real phone, the Android app's WebView.
