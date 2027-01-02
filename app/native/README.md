# Elinor in the browser

Her own chat door, parts and dictionary door, unchanged, run in web workers on the device: no server answers for her, no second reader or door.
AI Chat uses her when no computer's Elinor answers. One button there says how much there is to fetch from `elinor-files/` beside the app (or `window.ELINOR_PLACE`); nothing is fetched until it is pressed, and then it goes on after a closed tab, with a plain line for the progress or for too little room.
`pages.yml` takes the files from the release tagged `elinor-files` (one `elinor-files.tar` of a pack's folder). GitHub Pages holds about 1 GB a site, so only Small goes there; `../../tools/elinor-unpack.mjs` lays any size out as a folder Node runs.
Kept at the latest that works: `tools/elinor-follow.mjs` builds from the newest mains and uses the page in a browser; `tools/elinor-publish.mjs` gives that out, uses the published page, and puts the one before back where it does not hold. Both run by a timer on the owner's computer, not on GitHub.

- `pack.mjs`: `node app/native/pack.mjs <a copy of an install, started once> <out> <NOTICE.md of the priors-v1 release>` makes the folder: named files only, scanned, in gzip pieces named by what they hold, with `NOTICE-DOWNLOAD.md`. `install.mjs` fetches it.
- `store.mjs`: what is on the device (OPFS `elinor/`): her files, the program files as a browser can run them (`rewrite.mjs`), and her log.
- `sw.js` (scope `native/` only): serves those program files and carries the parts' waiting calls to the kernel where pages may not share memory. `/elinor/` sets its own headers (`../elinor/sw.js`), and there `node/shared.mjs` carries those calls through shared memory: hundredths of the time.
- `node/seen.mjs`: a look at the disk is remembered in the worker until the kernel says that it changed.
- `kernel.mjs`: one worker that holds the disk, writes her log through to the device, inflates, and carries the dictionary door's calls.
- `boot.mjs`, `node/`: one "process" (a worker) on a part's own file, and the few Node things the parts use. `../vendor/brotli`: a page cannot inflate brotli itself.
- `reader-worker.mjs`, `minimum.mjs`: the earlier reader-only slice and the measure of the least she needs.

Test, against a COPY of an installed Elinor that has been started once: `INSTANCE=/path node app/e2e/native-elinor.mjs`.
Eight everyday sayings (no library index) answer as under Node, a question after a reload too, and in AI Chat itself at phone size. Not tried: a real phone, the Android app's WebView.
