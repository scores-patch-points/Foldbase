# Elinor in the browser

Her own chat door, parts and dictionary door, unchanged, run in web workers: no server answers for her, no second reader or door. A test proves it; **it is not wired into AI Chat yet** and there is nowhere to download her files from.

- `kernel.mjs`: one worker that holds the disk (files read by ranges from the browser's own storage, OPFS), inflates, and carries the dictionary door's calls.
- `boot.mjs`: starts one "process" (a worker) on a part's own file.
- `node/`: the few Node things the parts use. `../vendor/brotli`: her Wiktionary pack is brotli, which a page cannot inflate.
- `reader-worker.mjs`, `minimum.mjs`: the earlier reader-only slice and the measure of the least she needs.

Test, against a COPY of an installed Elinor that has been started once: `INSTANCE=/path node app/e2e/native-elinor.mjs` (`MEMORY=1` for each worker's share).
Eight everyday sayings, no library index, answer as under Node. Writes (her log) are kept in memory only: **a reload forgets the talk**.
