# Elinor's parts, run in the browser (first slice)

The real Panini reader, unchanged, in a web worker: no server reads for it, no second reader. It is **not Elinor** yet and is not wired into AI Chat:
no hyperlexicon, no khora, janus, penelope or log.

- `node/`: the few Node things the parts use (fs, path, url, crypto, zlib, os, Buffer, process), for a worker.
- `reader-worker.mjs`: loads the files a read opens, keeps the Wiktionary pack in the browser's own storage (OPFS) and reads it by ranges.
- Test, against an install on this computer: `INSTANCE=/path/to/a/copy node app/e2e/native-reader.mjs`
