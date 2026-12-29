# Automations: the pharos as the empty hub

An automation is a graph of nodes. Each node is **one operation on one tool**, wrapped by a small adapter.
The graph is DATA (kind `auto`), so it is saved as entries and replayed. No one orchestrates anything: the
log is the hub, every peer reads it and writes to it, and every activity — the trigger, the claim, the run,
each node result, the ingested rows — is itself an entry. The full audit trail is in the pharos, so the
interweaving is never blind.

## The uniform model

- **Tool = `{ id, adapter, credentials? }`** reached by a locator — `https://…`, `mcp:…`, `relay:…`,
  `mailbox:…`, `model:`, `reader:` — the same idea as the pharos routes. No tool is special.
- **Adapter = `{ id, async call(operation, inputs, ctx) → outputs }`.** One call shape for every connector.
- **Credentials are sealed** (out of the log, like the device and share keys), referenced by locator, never
  written into a body.

## Nodes (`app/automation.mjs` → `NODE_TYPES`)

| node | drives | out |
|---|---|---|
| `http` | any REST API (`fetch`, method + headers + auth) | status, json, body |
| `rss` | any RSS/Atom feed | items, title |
| `file` | a URL or a local path (headless) | bytes, name, type |
| `json` | parse a string to JSON | data |
| `transform` | flatten / pick / filter / rename rows | rows, columns |
| `store` | the log itself — lands rows as a real table (`landTable`) | tableId, count |
| `webhook` | inbound payload (server intake) | data |
| `job` | a named job of one device (`ctx.jobs[name]`; headless `--jobs file.mjs`) | text |
| `model` | a model, only where a node names it: the one on this device when the caller has one, otherwise a device of the space that serves models (see below) | answer, model, node |

The ingest primitive is `toRows`: any JSON value → `{ columns, rows }`. A wrapper object like
`{ rows: […] }` / `{ data: […] }` unwraps; nested objects flatten with dot keys. The canonical chain is
`http`/`rss`/`file` → `transform` → `store`, and everything in between is data.

## The runner is a topo-sort; the audit is the log

`runAutomation(graph, ctx)` resolves each node once its inputs arrive. `space.runAutomation` then writes the
whole run as entries: one `auto-run` (start), one `auto-node` per node (ok, error, output), and a `$done`
marker. A run is never an overwrite — re-running under a better reader or model is new entries.

## A model on another device (`app/infer.mjs`)

A device with a model runs `node app/headless.mjs ... --infer`; the model stays on that computer. Any other device of the space that has a `model` node,
or calls `ask(space, { prompt })`, writes the question as an entry (`infer+`); the serving device claims it (`infer-claim+`, one address per request,
so two devices that take it at once show up as a conflict and the lower entry id goes on), runs its own model, and writes the answer (`infer-done+`).
Which devices serve which models is an entry too (`infer-node=`), read from the device's own runtime, never from the log. A request carries a prompt
and a model *name*: it can never name an address, and a model that is not on that device's list is left for another.

- **Who may use it:** an entry counts only if a grant reaches the account and its scope covers the `infer:` addresses; a device whose link was turned off, or removed, is held back and spends nothing. An answer counts only from a device that says it serves models.
- **What it costs in privacy:** the prompt and the answer are entries of the space. Every member can read them, and the log keeps them (a withdrawal takes them out of the views, it does not erase them). Do not send a node what a member of the space must not read.
- **If a node dies:** its claim stands and the request goes unanswered. The asker, not a timer on the nodes, decides: it waits `waitMs` (a typed gap, 120 s), withdraws the request and may ask again, so another node takes the new one.
- **Not offered:** streaming (the answer arrives whole), and a space with no device that serves a model (the request is refused at once, with the command to start one).

### The Ask chat

The chat's model is not called by this page: the page hands the question to The Fold's chat, which reaches its model at an Ollama address (`FOLD_MOUTH_URL`). `app/infer-proxy.mjs` answers that address on this computer with the space's models (`/api/tags`, `/api/show`, `/api/chat`), so the chat uses another device's model and neither The Fold nor `vendor/chat` changes:

```
node app/headless.mjs --dir ./me --passphrase "$PW" --join "eodb-join:1:..." --infer-proxy          # answers as an Ollama on 127.0.0.1:11435
ASK_MOUTH=gemma2:2b FOLD_MOUTH_URL=http://127.0.0.1:11435 APP=app node app/serve-reader.mjs
```

- **It has no key, so it is shut:** loopback addresses only (any other is refused at start), only that address's own host names, and nothing a browser sent. A web page cannot spend the space's devices through it.
- **It is the one place the chat's passages leave the computer:** the reader runs "local only", but what the model is asked to word goes to the device that runs the model, written into the space sealed to it (`app/OPENCODE.md`: what still shows to members). Run it only where the devices serving models may read what you ask about.
- **Streaming:** a client that asks for it gets the whole answer as one line, then the end. A client that goes away takes its request back.

## Triggers are entries, workers are peers (stigmergy)

A trigger is an entry (`kind auto-trigger`): `manual`, `webhook` (`path`), `poll` (`intervalMs`), or
`schedule` (`cron`). Whether a trigger is *due* is derived from the run history, never stored. A worker
(`app/worker.mjs` `tick`) folds the log, finds due + unclaimed triggers, writes a claim entry, runs the
graph, and writes results back. Any number of workers can run; the claims coordinate them. The headless node
runs this loop with `node app/headless.mjs --worker`.

**Coordination is causal, not a clock.** Every entry the pharos weaves carries `seen` — the frontier of what
its writer had observed, its lightcone. A claim for a trigger is written at a stable address
(`auto-claim:<trigger>[:<event>]`), `of`-references the trigger it acts on, and is *satisfied* once a run
entry causally references the claim (`of`). So we know not just *when* a device wanted to act, but *what
world it believed it was acting in*: a device that had not yet seen another's claim claims concurrently, and
the two claims surface as a conflict on the shared address (deterministically ordered by id), fully audited.

## Once only (`app/once.mjs`)

A trigger with `once: true` runs on one device per turn. The claim is a write-once name on the relay the devices share, so it
holds before they have synced. It lapses after `leaseMs` (30 min), then another device may try, three in all. Without a shared
relay it does not run. Clocks far apart, or devices on different relays, can still run it twice.

## The relational projection and the server

`app/relational.mjs` folds the log into named tables (`materialize`) and answers a SQL subset
(`SELECT/WHERE/JOIN/GROUP BY/ORDER/LIMIT`), and exports SQLite (`toSQLite`) or JSON (`toJSON`). It is a
deletable cache — everything derives from the EOT. `app/server.mjs` is a peer with a mouth and an eye: it
serves `/api/tables`, `/api/query`, `/api/export`, and `/api/automations`, and its one write path is
`POST /webhook/:path`, which writes the event as an `auto-event` entry and runs any automation whose webhook
trigger matches. It never orchestrates; it reads the log and answers it.
