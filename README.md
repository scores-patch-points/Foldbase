# EODB

The interface and meaning layer over a pharos. The prototype is in [`facade/`](facade/README.md); [`INDEX.md`](INDEX.md) lists everything here, and [`pharos-spec-v1.md`](pharos-spec-v1.md) is the spec. Agents: read [`AGENTS.md`](AGENTS.md). To install or run the app in any of its forms (browser, extension, headless node, server, relay, mailbox, Reticulum bridge), and why they all hold the same space, see [`app/INSTALL.md`](app/INSTALL.md).

- the log is the database; everything derived (index, marks, shortcuts, keys) is a deletable cache
- it reads and manages the virtual files [Proteus](https://github.com/clovenbradshaw-ctrl/proteus) makes, through pharos entries only: repos never call each other

Tests: `PHAROS_SRC=<a clone of the pharos repo> DB_STORE=plain|lazy node --test facade/test*.mjs`.

## Use Foldbase from an AI assistant

`foldbase-mcp` gives Claude, or any other [MCP](https://modelcontextprotocol.io) client, a Foldbase space: its databases, tables, notes, documents, files and forms. It needs Node 18 or later and git. There is nothing to install.

**1. Get a link.** In Foldbase: Settings, **Link a view-only device**, Copy link. That address works once, for ten minutes, so do step 2 and start the assistant right away. (A share link starting `eodb-join:` also works, and does not expire.) With no space yet, skip to "From nothing".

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

**What it can see:** everything in the space. What it reads goes to the assistant's AI service as part of your conversation. A sealed copy is kept on your computer under `~/.foldbase`.
**To stop it:** in the app, Settings, Your linked devices, Remove. It gets nothing new after that; it keeps what it already had.

**It is read-only.** To let it add and change things (it cannot delete), use **Link a device that can edit** and add `"FOLDBASE_WRITE": "1"` beside the link. Anyone holding an editing link can change and delete everything, so treat it like a password.

**From nothing, with no browser:**

```json
"env": { "FOLDBASE_WRITE": "1", "FOLDBASE_RELAY": "https://the-address-you-open-Foldbase-at" }
```

Then: "Create a Foldbase space called Garden, add a table of plants, and give me a link to open it on my phone." The computer that makes a space holds its only owner key (in `~/.foldbase/spaces/default`): back that folder up.

**Public forms** need a server that takes answers while your devices sleep: one connected under My cloud in the app, or your own `node app/inbox/server.mjs` with `FOLDBASE_INBOX_SERVER` and `FOLDBASE_INBOX_TOKEN`.

| Setting (environment) | |
|---|---|
| `FOLDBASE_LINK` | the link to the space |
| `FOLDBASE_WRITE=1` | allow changes |
| `FOLDBASE_DIR` | where this computer keeps its copy |
| `FOLDBASE_PASSPHRASE` | seals that copy (otherwise made from the link, or kept beside the copy) |
| `FOLDBASE_RELAY`, `FOLDBASE_RELAY_KEY` | for a space made here |
| `FOLDBASE_APP_URL` | the web app's address, if not the relay's |
| `FOLDBASE_INBOX_SERVER`, `FOLDBASE_INBOX_TOKEN` | for forms |
| `FOLDBASE_FILES_DIR` | a folder the assistant may add files from (off unless set) |

**Tools.** Always: `space_overview`, `query`, `search`, `list_documents`, `read_document`, `list_files`, `read_file`, `list_forms`. With changes allowed: `create_table`, `add_fields`, `add_rows`, `update_row`, `write_document` (new, or added to the end), `add_file`, `publish_form`, `collect_form_answers`, `get_link`. With no space yet: `create_space`, `join_space`.

**Still needs a browser:** reading the text out of PDF, Word and picture files (add the file here, then open it in the app and press Read again); formula results; editing spreadsheets; setting up a Cloudflare inbox of your own (once set up, it can be used from here); removing a linked device (on the device that made the space; for a space made here there is no command for it yet); undo and the recycle bin. Mail, calendar, contacts, chats and automations are not offered to assistants yet.
