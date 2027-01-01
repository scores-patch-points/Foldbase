# EODB

The interface and meaning layer over a pharos. The prototype is in [`facade/`](facade/README.md); [`INDEX.md`](INDEX.md) lists everything here, and [`pharos-spec-v1.md`](pharos-spec-v1.md) is the spec. Agents: read [`AGENTS.md`](AGENTS.md). To install or run the app in any of its forms (browser, extension, headless node, server, relay, mailbox, Reticulum bridge), and why they all hold the same space, see [`app/INSTALL.md`](app/INSTALL.md).

- the log is the database; everything derived (index, marks, shortcuts, keys) is a deletable cache
- it reads and manages the virtual files [Proteus](https://github.com/clovenbradshaw-ctrl/proteus) makes, through pharos entries only: repos never call each other

Tests run on your own computer: the commands are in [`AGENTS.md`](AGENTS.md#run). GitHub only publishes foldbase.org and runs nothing else; do not add workflows or bots ([why](AGENTS.md#github-serves-the-website-and-runs-nothing-else)).

## Use Foldbase from an AI assistant

`foldbase-mcp` lets Claude, or any other [MCP](https://modelcontextprotocol.io) client, look into a Foldbase. It never holds the Foldbase or a key to it: it shows a lease to a program you unlocked, and gets what the gate lets out. It needs Node 18 or later and git. What the gate does and does not stop: [`app/hyphae/BOUNDARY.md`](app/hyphae/BOUNDARY.md).

In the app, **Settings, AI** draws all of this: what stands between an AI and your Foldbase, what it would see of your own rows, what is connected, and the steps below with a Copy button each.

**1. At a terminal, you:**

```sh
alias foldbase='npx -y -p github:scores-patch-points/Foldbase foldbase'
foldbase join                                  # once: paste the link from Devices, "Link a view-only device", and choose words
foldbase unlock                                # leave it open; it locks after 15 minutes unasked, or with Ctrl-C
foldbase lease --agent Claude --for 2h         # in another window: prints the lease, once
```

**2. In the assistant's settings:** Claude Desktop (Settings, Developer, Edit Config), or any client that takes `mcpServers`:

```json
{
  "mcpServers": {
    "foldbase": {
      "command": "npx",
      "args": ["-y", "-p", "github:scores-patch-points/Foldbase", "foldbase-mcp"],
      "env": { "FOLDBASE_LEASE_TOKEN": "LEASE" }
    }
  }
}
```

Claude Code:

```
claude mcp add foldbase -e FOLDBASE_LEASE_TOKEN=LEASE -- npx -y -p github:scores-patch-points/Foldbase foldbase-mcp
```

**What it sees:** how many tables, rows and fields there are; numbers, dates and yes/no from fields of their own; a stand-in for every address, long number, name and word that could name someone. The same thing is always the same stand-in. Passwords and keys are taken out for good. Text is withheld altogether until this computer has a name reader: `foldbase reader install` (about 560 MB; it needs Python 3.12 to 3.14). It cannot search, open notes or files, or change anything.

All of it leaves in one shape, EOT: a line for each thing, named by a referent that says nothing (`INS·Figure row row-1f… in table-9c…`, `DEF·Figure cell field-3a… in row-1f… = 900`). Gary reads every answer before it goes, strikes a key if one is left, and sends nothing he refuses. MCP, the HTTP API and AI Chat's external models use the same way out ([`app/hyphae/ai-eot.mjs`](app/hyphae/ai-eot.mjs)); no field and no lease is an exception.

**What it saw:** `foldbase audit`, by `--assistant` and `--since`; `--check` says whether the record was changed. What you asked a model in the app is there too, once the app has been open while this is unlocked.

**To stop it:** `foldbase end-lease Claude`, or `foldbase lock`.

**On a Mac,** `foldbase ai run -- claude` starts a tool that cannot open Foldbase's folders, and `foldbase ai login` gives AIs a login of their own.

**If you connected an assistant before:** its settings hold `FOLDBASE_LINK`, which opens everything. It is refused now, and says what to do. Take it out, cut the assistant off in the app (Settings, AI), and start from 1. A folder made before (`~/.foldbase/spaces/...`) still opens: `foldbase protect` locks it with words of yours. Assistants can no longer write.

## Use Foldbase from a program or a shell

In a shell, you can do everything: `foldbase create`, `status`, `call <tool> '{...}'`, `add-file`, `link`, `devices`, `cut-off` (`foldbase help`). Each asks for your words at the terminal, so a program cannot do it for you.

`foldbase serve` answers HTTP. Every caller needs a lease and sees what an assistant sees:

```sh
foldbase serve --dir ./garden
curl -H "Authorization: Bearer $LEASE" http://127.0.0.1:8852/api/overview
```

`/openapi.json` describes it. It answers only this computer unless started with `--host`; no web page unless named with `--allow-origin`; no host name but localhost, a bare address or one named with `--allow-host`. Webhooks (`/webhook/<path>`) write to the space: `foldbase serve` takes them only with `--write`, `app/server.mjs` with or without it. They are taken only for a path an automation listens on, never from a web page, up to 1 MB, and with `--webhook-secret` only when the sender shows it.

**If a program of yours read the API with `api-token`:** that token no longer opens anything, and `--no-auth` and `--webdav` are gone. A program that already holds the space can still use `createServer(space, ctx, { raw: true })`.

| Setting (environment) | |
|---|---|
| `FOLDBASE_LEASE_TOKEN` | an assistant's lease |
| `FOLDBASE_DIR` | where this computer keeps its copy |
| `FOLDBASE_JUDGE`, `FOLDBASE_JUDGE_MODEL` | another name reader: a Python with Presidio, and its spaCy model. `off`: none |
| `FOLDBASE_PASSPHRASE` | for a server nobody sits at. Any program that can read it can open the Foldbase |
| `FOLDBASE_RELAY`, `FOLDBASE_RELAY_KEY` | the relay for a space made here |
| `FOLDBASE_APP_URL` | the web app's address, if not the relay's |
| `FOLDBASE_INBOX_SERVER`, `FOLDBASE_INBOX_TOKEN` | for forms |

**Public forms** need a server that takes answers while your devices sleep: one connected under My cloud in the app, or your own, run from a clone with `INBOX_OPERATOR_TOKEN=<a long secret> node app/inbox/server.mjs --datadir ./inbox` (it listens on `http://127.0.0.1:8793`), then set `FOLDBASE_INBOX_SERVER` to its address and `FOLDBASE_INBOX_TOKEN` to the same secret. People elsewhere can answer only once that server has a public https address.

**`app/serve.mjs`: mail and OpenCode ask for a key.** They act with this computer's passwords, so a request is answered for the key it shows, wherever it seems to come from (a forwarder on the computer makes a stranger look local). Once in each browser that should use them, open the `/pair/bridge#...` link `serve.mjs` prints when you start it in a terminal; the browser then keeps the key as a cookie. Elsewhere (a phone through a tunnel, a server run as a service), open `/pair/bridge` at the address you use and paste what is in `~/.foldbase/bridge-token` (or set `EODB_BRIDGE_TOKEN`). The page and the relay need no key. Start it with `EODB_TERMINAL=1` to also let the browser open a terminal on the computer that runs Foldbase (the same key), where running `opencode` makes the chat's Code mode use that server.

**If you used mail or OpenCode through `app/serve.mjs` before:**

- open `/pair/bridge` once in each browser, as above
- a tunnel's host name needs `FOLDBASE_ALLOW_HOST=<name>`. `EODB_BRIDGE_OPEN=1` now means only "answer under any host name": the key is still asked
- a web page served from somewhere else can no longer use them, with that setting or without
- a program of your own sends `Authorization: Bearer <key>`. An email automation run by `app/server.mjs`, `app/headless.mjs` or `foldbase serve` reads the key by itself when the bridge is on the same computer and run by the same user; one aimed at a bridge on another computer is refused

## Licence

[PolyForm Noncommercial 1.0.0](LICENSE): free for personal use, research, teaching, charities and public bodies; not for commercial use. Parts by other people keep their own licences ([NOTICE.md](NOTICE.md)).
