A copy of the OpenCode server may be put here, for the app to start when nothing answers on this computer (app/oc-local.mjs).

It is not committed: the binary is about 200 MB, per platform, and a stale copy would be worse than none. Put it at
  bin/opencode
and make it executable (chmod 755). Its own `--version` should print a version; nothing here checks a signature, so take it from a source you trust.

Start it from another folder with `opencode serve --service` once, and it writes service.json there — that is the same file the app looks for when it looks for a running server, so a copy put here is only the fallback: a server already running is used first.

EODB_OPENCODE_BIN names a copy somewhere else instead; EODB_OPENCODE_URL says where a server is, and then nothing is started at all.
