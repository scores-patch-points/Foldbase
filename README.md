# EODB

The interface and meaning layer over a pharos. The prototype is in [`facade/`](facade/README.md); [`INDEX.md`](INDEX.md) lists everything here, and [`pharos-spec-v1.md`](pharos-spec-v1.md) is the spec. Agents: read [`AGENTS.md`](AGENTS.md). To install or run the app in any of its forms (browser, extension, headless node, server, relay, mailbox, Reticulum bridge), and why they all hold the same space, see [`app/INSTALL.md`](app/INSTALL.md).

- the log is the database; everything derived (index, marks, shortcuts, keys) is a deletable cache
- it reads and manages the virtual files [Proteus](https://github.com/clovenbradshaw-ctrl/proteus) makes, through pharos entries only: repos never call each other

Tests run on your own computer: the commands are in [`AGENTS.md`](AGENTS.md#run). GitHub only publishes foldbase.org and runs nothing else; do not add workflows or bots ([why](AGENTS.md#github-serves-the-website-and-runs-nothing-else)).

## No wrong door
Every repo of the Fold is a door into the whole: there is **no wrong door**. Whichever one you land in, these two answers are the same. The map: https://github.com/scores-patch-points/scores-patch-points.
- **To read a text:** there is one reader, Pāṇini: `readDocument` in `reader/reading.js` of [Panini](https://github.com/scores-patch-points/Panini). It turns a text into EOT, with kāraka roles and referents. It refuses to read unless the hyperlexicon answers: get the hyperlexicon running, never switch it off. No other repo owns a reader, and any other way of reading you find is old.
- **To install and start everything:** install Elinor, from [scores-patch-points/elinor](https://github.com/scores-patch-points/elinor) (private: ask for access), and follow its README. Do not put the parts together by hand. The parts stand alone, write to one shared log, Pharos, and do not call each other; an Elinor instance joins them.

**Here** is Foldbase, an app over the log. It owns no reader; `app/panini-bridge.mjs` asks Panini.

## Use Foldbase from an AI assistant

`foldbase-mcp` gives Claude, or any other [MCP](https://modelcontextprotocol.io) client, a Foldbase space: its databases, tables, notes, documents, files and forms. It needs Node 18 or later and git. There is nothing to install.

**1. Get the text from the app.** In Foldbase: Settings, **Connect an assistant**, Show the setup text, Copy. It is view only unless you tick "Let it add and change things". Then paste it as below, where it says.

Without the card: Settings, **Link a view-only device**, Copy link, and put that address in the lines below. It works once, for ten minutes, so start the assistant right away. With no space yet, skip to "From nothing".

**2. Add it to the assistant.** Claude Desktop (Settings, Developer, Edit Config), or any client that takes `mcpServers`:

```json
{
  "mcpServers": {
    "foldbase": {
      "command": "npx",
      "args": ["-y", "-p", "github:scores-patch-points/Foldbase", "foldbase-mcp"],
      "env": { "FOLDBASE_LINK": "PASTE THE LINK HERE" }
    }
  }
}
```

Claude Code (your shell history will keep this line):

```
claude mcp add foldbase -e FOLDBASE_LINK="PASTE THE LINK HERE" -- npx -y -p github:scores-patch-points/Foldbase foldbase-mcp
```

Then ask: "What is in my Foldbase?"

The first start downloads Foldbase and can take a minute. If the assistant gives up waiting, run `npx -y -p github:scores-patch-points/Foldbase foldbase-mcp --help` once in a terminal, then restart the assistant.

**What it can see:** everything in the space. What it reads goes to the assistant's AI service as part of your conversation. A sealed copy of the space is kept on your computer under `~/.foldbase`; the contents of a file are fetched when it is read.
**To stop it:** in the app, Settings, Connect an assistant, **Cut off**. It gets nothing new after that; it keeps what it already had.

**It is read-only.** To let it add and change things (it can change or empty a value in a table; it cannot delete rows, notes or files), tick the box on the card, or use **Link a device that can edit** and add `"FOLDBASE_WRITE": "1"` beside the link. Anyone holding an editing link can change and delete everything, so treat it like a password.

**From nothing, with no browser:**

```json
"env": { "FOLDBASE_WRITE": "1", "FOLDBASE_RELAY": "https://the-address-you-open-Foldbase-at" }
```

Then: "Create a Foldbase space called Garden, add a table of plants, and give me a link to open it on my phone." The computer that makes a space holds its only owner key (in `~/.foldbase/spaces/default`): back that folder up. The relay comes only from this setting; the assistant cannot name one.

**Public forms** need a server that takes answers while your devices sleep: one connected under My cloud in the app, or your own, run from a clone with `INBOX_OPERATOR_TOKEN=<a long secret> node app/inbox/server.mjs --datadir ./inbox` (it listens on `http://127.0.0.1:8793`), then set `FOLDBASE_INBOX_SERVER` to its address and `FOLDBASE_INBOX_TOKEN` to the same secret. People elsewhere can answer only once that server has a public https address.

| Setting (environment) | |
|---|---|
| `FOLDBASE_LINK` | the link to the space |
| `FOLDBASE_WRITE=1` | allow changes |
| `FOLDBASE_DIR` | where this computer keeps its copy |
| `FOLDBASE_PASSPHRASE` | seals that copy (otherwise made from the link, or kept beside the copy) |
| `FOLDBASE_RELAY`, `FOLDBASE_RELAY_KEY` | the relay for a space made here |
| `FOLDBASE_APP_URL` | the web app's address, if not the relay's |
| `FOLDBASE_INBOX_SERVER`, `FOLDBASE_INBOX_TOKEN` | for forms |
| `FOLDBASE_FILES_DIR` | a folder the assistant may add files from (off unless set; Foldbase's own folders are never read) |

**Tools.** Always: `space_overview`, `query`, `search`, `list_documents`, `read_document`, `list_files`, `read_file`, `list_forms`. With changes allowed: `create_table`, `add_fields`, `add_rows`, `update_row`, `write_document` (new, or added to the end), `add_file`, `publish_form`, `collect_form_answers`, `get_link`. With no space yet: `create_space`, `join_space`.

**Still needs a browser:** reading the text out of PDF, Word and picture files (add the file here, then open it in the app and press Read again); formula results; editing spreadsheets; setting up a Cloudflare inbox of your own (once set up, it can be used from here); undo and the recycle bin. Mail, calendar, contacts, chats and automations are not offered to assistants yet.

## Use Foldbase from a program or a shell

`foldbase` does the same from a shell, and `foldbase serve` answers HTTP. Both come with the same command line as above.

```sh
alias foldbase='npx -y -p github:scores-patch-points/Foldbase foldbase'
foldbase serve --write --dir ./garden --relay https://the-address-you-open-Foldbase-at   # says where its token is
```

```sh
TOKEN=$(cat ./garden/api-token); API=http://127.0.0.1:8852; AUTH="Authorization: Bearer $TOKEN"
curl -H "$AUTH" $API/api/space -d '{"name":"Garden"}'
curl -H "$AUTH" $API/api/tables -d '{"name":"Plants","fields":[{"name":"Name"},{"name":"Beds","type":"number"}]}'
curl -H "$AUTH" $API/api/tables/Plants/rows -d '{"rows":[{"Name":"Basil","Beds":2}]}'
curl -H "$AUTH" "$API/api/search?q=basil"
curl -H "$AUTH" "$API/api/files?name=plan.pdf" --data-binary @plan.pdf
curl -H "$AUTH" $API/api/links -d '{"access":"view"}'
```

`$API/openapi.json` describes everything. Without a server: `foldbase create`, `status`, `call <tool> '{...}'`, `add-file`, `link`, and for a space made on this computer `devices` and `cut-off` (`foldbase help`).

**Who it answers.** Only requests with the token; only this computer unless started with `--host`; no web page unless named with `--allow-origin`; no host name but localhost, a bare address or one named with `--allow-host`. Read-only unless `--write`. Relays and inbox servers come only from your settings, never from a request. Webhooks (`/webhook/<path>`) write to the space: `foldbase serve` takes them only with `--write`, `app/server.mjs` takes them with or without it, as before. They need no token: they are taken only for a path an automation listens on, never from a web page, up to 1 MB, and with `--webhook-secret` only when the sender shows it.

**If you ran `app/server.mjs` before:**

- send `Authorization: Bearer` with the token in `<dir>/api-token` (or start it with `--no-auth`)
- it answers only this computer now: `--host 0.0.0.0` (or `EODB_HOST`) for the network, including webhooks sent straight to its port
- a web page that called it needs `--allow-origin`; a host name that is not localhost or a bare address needs `--allow-host`
- webhooks to a path no automation listens on are refused (`--webhook-any-path` for the old way); over 1 MB is refused; `Authorization` and `Cookie` headers are no longer kept
- tables of deleted databases are no longer listed; a bad query answers 400, not 500; `/api/convert` notes nothing in the log without `--write`

**`app/serve.mjs`: mail and OpenCode ask for a key.** They act with this computer's passwords, so a request is answered for the key it shows, wherever it seems to come from (a forwarder on the computer makes a stranger look local). Once in each browser that should use them, open the `/pair/bridge#...` link `serve.mjs` prints when you start it in a terminal; the browser then keeps the key as a cookie. Elsewhere (a phone through a tunnel, a server run as a service), open `/pair/bridge` at the address you use and paste what is in `~/.foldbase/bridge-token` (or set `EODB_BRIDGE_TOKEN`). The page and the relay need no key.

**If you used mail or OpenCode through `app/serve.mjs` before:**

- open `/pair/bridge` once in each browser, as above
- a tunnel's host name needs `FOLDBASE_ALLOW_HOST=<name>`. `EODB_BRIDGE_OPEN=1` now means only "answer under any host name": the key is still asked
- a web page served from somewhere else can no longer use them, with that setting or without
- a program of your own sends `Authorization: Bearer <key>`. An email automation run by `app/server.mjs`, `app/headless.mjs` or `foldbase serve` reads the key by itself when the bridge is on the same computer and run by the same user; one aimed at a bridge on another computer is refused
