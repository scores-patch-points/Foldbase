# Driving OpenCode from Foldbase

The page drives an OpenCode server over HTTP (`opencode.mjs`). Whether it reaches one directly or through this app's own server
changes only the address; the one server is the same, so the chat in the page and the coding agent share its sessions, its model
and its workspace.

## Where it should run

In this order, always:

1. **A device in the pocket.** It answers end to end (https, or an .onion), it holds the provider key, and the prompts never reach this
   computer or any server of ours. `EODB_OPENCODE_POCKET=https://…` names it to serve.mjs; in the page it arrives as a link
   (`#oc=<url>#<code>`) made by that device, which the space carries.
2. **This computer**, where nothing leaves it at all (loopback needs no encryption; there is nowhere for it to go).
3. **Anything else, only encrypted.** An address on another machine is used only when it is https or an .onion. A plain
   `http://` address off this computer is refused, not warned about: the prompts, the files read and the answers would all be
   readable on the way, which gives up the one thing the pocket is for.

The rule lives in the code, not in a habit: `place()` in `oc-find.mjs` says what an address is, `findOc()` skips and reports the
unencrypted ones, and `resolveOc()` in `oc-local.mjs` throws rather than use one.

## With this app's server (recommended)

`node app/serve.mjs 8852` uses, in this order:

1. the address in `EODB_OPENCODE_URL` (with `EODB_OPENCODE_PASSWORD`, `EODB_OPENCODE_USERNAME`);
2. the server already running on this computer — each writes `service.json` where it was started, and the newest file whose
   `/api/info` answers is used, password included, so nothing is typed;
3. the copy bundled at `app/vendor/opencode/bin/opencode` (or `EODB_OPENCODE_BIN`), started in `~/.foldbase/opencode` on a port
   this server picks and with a password it makes — not left to write a `service.json` of its own, which a copy started with
   `--service` in a fresh folder may never do — and stopped, with the server it starts, when this server stops (`oc-local.mjs`).

Put a copy there once with `node app/vendor/opencode/install.mjs --from <path or https url>`; `--check` says which one is there.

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

## The page somewhere else, OpenCode in the pocket

This is the shape that keeps "we see no data" true without asking anyone to trust a promise:

```
phone or small box (the pocket)          browser anywhere (a static copy of the app, a hosted page)
  node app/serve.mjs 8852                   ──https──▶  https://pocket.example/oc/api/…
    └─ opencode serve on 127.0.0.1:4096                    key in an Authorization header
    └─ the provider key, the workspace                     prompts never reach our servers
```

Two things make it work:

- **The page must be allowed in.** A browser on another origin is refused by default. Name it once on the pocket device:
  `FOLDBASE_ALLOW_ORIGIN=https://app.example node app/serve.mjs 8852` (comma-separated for more). Then that page's preflight is
  answered, and its requests are read. The key is taken from an `Authorization` header and never from a cookie, so no other site
  can borrow the browser's — a cookie would be the one thing an allowed origin could pass on by accident.
- **The app must know it is talking to `/oc`, not to OpenCode.** A URL ending in `/oc` takes the server's key as a Bearer token;
  anything else takes a Basic password (`opencode`:`OPENCODE_SERVER_PASSWORD`). Both `oc-find.mjs` and `opencode.mjs` decide by
  the address alone, so the same page can point at either without a mode switch.

If the page is opened *from* the pocket device (`https://pocket.example/`), none of this is needed: it is same-origin, `/oc` works,
and `/pair/bridge` hands the browser its key. That is the simplest pocket setup and the one to reach for first.

Handing a device its link: with a `/oc` config the OpenCode panel's "Generate pairing link" makes
`#oc=<pocket https address>#<key>`, which the space can carry. Opening it on another device stores that address and key in that
browser only; a plain `http://` address is refused there as everywhere else.
