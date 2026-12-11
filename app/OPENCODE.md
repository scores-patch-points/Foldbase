# Driving OpenCode from Foldbase

The page drives an OpenCode server over HTTP (`opencode.mjs`). Whether it reaches one directly or through this app's own server
changes only the address; the one server is the same, so the chat in the page and the coding agent share its sessions, its model
and its workspace.

## With this app's server (recommended)

`node app/serve.mjs 8852` uses, in this order:

1. the address in `EODB_OPENCODE_URL` (with `EODB_OPENCODE_PASSWORD`, `EODB_OPENCODE_USERNAME`);
2. the server already running on this computer — each writes `service.json` where it was started, and the newest file whose
   `/api/info` answers is used, password included, so nothing is typed;
3. the copy bundled at `app/vendor/opencode/bin/opencode` (or `EODB_OPENCODE_BIN`), started once in `~/.foldbase/opencode` and
   stopped when the server stops (`oc-local.mjs`).

The page then uses `/oc`: same origin, the password kept on the server, no CORS at all. Open `/pair/bridge` once in each browser
to give it the server's key.

## In a browser alone (no server behind the page)

A page opened from a static host, or from `file://`, has no process to start and no `service.json` to read. It asks instead —
`/oc`, `127.0.0.1:4096`, `localhost:4096`, `127.0.0.1:49374`, `127.0.0.1:49385` (`oc-find.mjs`), and tells three answers apart:

- **open** — it answers, and the page keeps the address (and password) in this browser only;
- **locked** — it answers 401: it is there and wants a password or a pairing code;
- **nothing** — no answer the page may read. In a browser that also means "refused", almost always CORS.

Three ways to make one answer:

```
OPENCODE_SERVER_PASSWORD=... opencode serve --cors <this page's host:port>   # direct: address + password in the page
opencode pair                                                               # a one-use code; the page redeems it at /auth/connect
node app/serve.mjs 8852, page opened from it                                 # /oc: no CORS, the server holds the password
```

`--cors` may be repeated, one origin at a time. Without it the browser is refused before any password is checked. If the page is
opened on another machine, the password crosses the network: use a tunnel that encrypts.

What a browser-only copy cannot do: start OpenCode, read a `service.json`, or keep a secret anywhere but this browser's storage.
So `/oc` is the choice whenever a server is available; the direct and pair-code paths are for a page with no server behind it.
