# Driving OpenCode from Foldbase

The page drives an OpenCode server over HTTP (`opencode.mjs`), always through a Foldbase's own `/oc`.

## Which OpenCode

**Only one that Foldbase starts.** A coding agent gets a project's files and nothing else of yours, and only a program started inside the
system's box can be held to that. So one you started yourself is not looked for and cannot be connected: `opencode.mjs` refuses any
address that is not a `/oc`, before anything is sent. `EODB_OPENCODE_URL` and `EODB_OPENCODE_POCKET` are no longer used.

`node app/serve.mjs 8852` starts it when it is first asked for (`oc-local.mjs`): the one in `EODB_OPENCODE_BIN`, else a copy at
`app/vendor/opencode/bin/opencode`, else the one installed on the computer. It runs in `~/.foldbase/opencode`, on a port and with a
password made there, and stops with the server. The system (`project-box.mjs`, macOS only so far) refuses it your notes, tables, keys and
the rest of your home folder, except OpenCode's own settings. `EODB_OPENCODE_DIRS` names more folders for it. Where the system has no
box it is not started.

It may run on a device in the pocket: that device's `/oc`, reached by https or an .onion, arrives as a link (`#oc=<address>/oc#<key>`). A
plain `http://` address off this computer is refused: the prompts, the files read and the answers would be readable on the way.

Put a copy there once with `node app/vendor/opencode/install.mjs --from <path or https url>`; `--check` says which one is there.

The page then uses `/oc`: same origin, the password kept on the server, no CORS at all. Open `/pair/bridge` once in each browser
to give it the server's key.

## OpenCode on this computer, shared with the space (chat and coding from a phone)

The chat in the page and the space's own connection meet here: a computer with an OpenCode server offers it to the other devices of the space the way it offers a model (`app/remote-chat.mjs`: `opencodeGenerate`, `shareOpencode`; the carrier is `app/infer.mjs`, sealed request and reply, nothing dialed).

1. On the computer: the page is served by `app/serve.mjs` (or the desktop app), which starts OpenCode (`oc-local.mjs`) and proxies it at `/oc`.
2. Settings, Connected apps: tick **Let my other devices chat with OpenCode here**. The page writes an `infer-node=` entry for the model named `opencode` (the OpenCode agent, running whichever model its own server is set to) and answers requests over the log; the tick is remembered and starts again when the page is reopened.
3. On another device of the same Foldbase whose own chat cannot answer there (a phone: no Elinor), the AI Chat asks `opencode` once it has synced: one sealed `infer+` entry, the computer claims it, runs one OpenCode session per ask in the workspace of the server it is connected to (files and shell included) and writes the answer sealed back (`infer-done+`).

Limits: the OpenCode server works on the computer, so what it reads and changes is there; the page must be open; no streaming (the answer arrives whole); one OpenCode session per ask, so the conversation is carried in the request and nothing of it is kept server-side between asks; a long turn can outlast the asker's wait (the page waits about five minutes for `opencode`); only devices this person trusts are asked (`infer.mjs pick`).

## The space's shared models in OpenCode, and in any agent tool

A device that holds a model serves it to the space (`--infer`). On the computer where the agent runs, one headless node is the door:

```
node app/headless.mjs --dir ./node --passphrase "$PW" --join "eodb-join:…" --infer                              # where the models are
node app/headless.mjs --dir ./door --passphrase "$PW" --join "eodb-join:…" --infer-proxy --infer-agents         # where the agent is
```

The door listens on `127.0.0.1:11435` only and has no key. Point OpenCode at it in its `opencode.json`:

```json
{ "providers": { "ollama": { "settings": { "baseURL": "http://127.0.0.1:11435/v1" } } } }
```

OpenCode's Ollama provider then lists every model the space's devices share (`opencode models`). It replaces the list of this computer's own
Ollama. Anything that speaks the OpenAI chat API uses `http://127.0.0.1:11435/v1` (any key); anything that speaks Ollama's uses
`http://127.0.0.1:11435`. `opencode run` sometimes says "Model unavailable" because it starts before it has finished listing; run it again.

### What the model is given

Not the transcript. Each step is folded first (`agent-fold.mjs`), with The Fold's own conversation fold and code scoper (`vendor/fold/`):
the client's instructions and tools, one line for each earlier step, the files as they stand now (those that bear on the task in full, the
rest by name), the last few exchanges as they happened, and the request. A call repeated with the same result is there once.

Where it does not reach: The Fold's reader reads sentences, not code or tool output; its running summary would need a model call each turn,
so only the step records are kept; its prompt door strikes runs of spaces, which would change code, so it is not used; and a file changed
by a shell command is not seen until it is read again. An agent that packs files into its own message instead of using tools has that
message passed on as it is. The Ask chat's plain `/api/chat` is not folded again: The Fold has already built it.

### What is written, and who reads it

Everything sent to a shared model is still an entry of the space: the folded prompt, which holds the files and command output the agent read, and the reply.
Both are **sealed so that only the asking device and the one device running the model can read them** (`infer-seal.mjs`). Other members, and anyone else holding
the space key (a link that leaked, say), see ciphertext. The log keeps the sealed copy (taking it back hides it; it does not erase it).

The device running the model reads all of it, so the door still refuses agent work unless it was started with `--infer-agents`, and the page still asks for a tick.

**The keys.** A serving node publishes, in its `infer-node=` entry, an X-Wing key (X25519 and ML-KEM-768, `pq-wrap.mjs`) that it makes when it starts serving,
holds only in memory, and signs with its device key. It is not the box key the device already publishes: that one also opens changes of the space's key, and is
not post-quantum. Each request gets a fresh AES-256 key, sealed to the node's key; the reply comes back under that same request key. Once the node has stopped,
nobody can open what was sealed to it, not even the node. If it starts again while a request is waiting, the asker seals the request to the new key.

**Which device is asked.** The asker chooses, before it writes anything:

1. only devices that publish such a key;
2. if any of those serving the model is one it trusts (this device, the space maker's own, one the maker has said is theirs, or one whose code was compared on
   this device), only the trusted ones; otherwise any of them;
3. among those, by chance, leaving for last the ones that stayed silent earlier;
4. if nobody has claimed within 15 seconds it also asks the next one of the same standing; the first claim wins and the other copies are withdrawn. A trusted
   device that is off is waited for: the request is never handed to a device that is not trusted.

**Older devices.** There is no unsealed fallback. A node from before this change is not asked: if only such nodes serve a model, the request fails with `NO_SEAL`
and nothing is written. Such a node ignores a sealed request. A request written unsealed by an older device is refused by a new node without being run, and the
older device is told to update. So update the serving nodes and the devices that ask them together.

**What still shows to every member**

- which device asked which, and the model's name;
- when, how long the answer took, whether it was claimed, answered or withdrawn, and so how many steps an agent took (one request each);
- roughly how long each prompt and reply were: nothing is padded;
- which devices serve which models, with their windows and public keys.

**What sealing does not cover**

- **The page's own chat.** It keeps each question and answer in the space as ordinary entries, with a line for each tool the agent used (its name, the path, and
  the first 140 characters of what came back). Members can read those. The door (OpenCode, or any other client) writes no such copy.
- An automation's saved graph and its run log hold its inputs and outputs unsealed.
- Files you adopt into the space ("Keep in the space") are ordinary files of the space.
- The device running the model, and its model runtime, see everything they are sent. A member who offers to serve a model can be chosen and then reads what it is
  sent; only trust (step 2) prevents that. To keep your work on your own devices, compare codes with them, or have the space's maker mark them as yours.

### Cost and limits

- Nothing streams: a reply arrives whole. Each piece would be its own signed entry, kept for good.
- A tool call is asked for as structured output, so no tool fields cross the space. A node's runtime has to support a JSON schema for the
  reply (Ollama does; other runtimes are given it as `response_format`).
- The files are sent again at every step, so a long session grows the log by up to the model's window per step, about a third more once sealed, plus about
  2.5 KB of wrapped key for each request.
- Small local models are weak agents: expect a 1.5B to 2B model to read a file and, as often as not, to fail to edit one.
- Check the page end to end with `node app/e2e/shared-model.mjs` (a stand-in model), or `MODEL=<name> node app/e2e/shared-model.mjs` for this
  computer's Ollama.

### Measured

EXPLORATORY, 2026-12-14, code at `1f8162f`, one run per cell, two files of a few lines, OpenCode 2.5.1, Ollama 0.40.22, two headless nodes on
one computer over a local relay, a heavily loaded machine.

| model | say what a file holds | fix a bug by editing |
| --- | --- | --- |
| `qwen2.5-coder:1.5b` | yes | no (the edit did not match, then it gave up) |
| `gemma2:2b` | yes | no (kept editing a path it made up) |
| `smollm2:1.7b` | yes | no (renamed the function instead) |

An earlier run the same day, before two fold changes, had `smollm2` fix the bug: 1 fix in 6 tries across the two runs. The same tasks with
OpenCode pointed straight at Ollama passed 0 of 6 (two models printed the call as text or could not use tools). That gap is not the fold alone:
the door also asks for tool calls as structured output and gives the model a window its prompt fits.

These were measured before requests were sealed; the log sizes below are smaller than what is written now, and were not measured again.

Over 80 agent steps the median step arrived with 27,000 characters of transcript and tools and sent the model 9,000 (most: 41,000 and
11,000). 86 requests left about 3.6 MB of log on each device.

## A terminal on the computer running Foldbase

The server that holds the key can also give a browser on another device a shell on **its own computer** (`app/term-bridge.mjs`, `app/term-pty.mjs`, `app/term-pty.py`, `app/term-screen.mjs`, `app/term-ui.mjs`; the page's **Terminal** button in the Code panel or chat header). It is a real pseudo-terminal, so full-screen programs work.

- **Off by default.** Start the server with `EODB_TERMINAL=1` to allow it, and open `/pair/bridge` once in each browser that should use it (or reach this device from a pocket page with the same key). `EODB_NO_BRIDGES=1` shuts it with the rest. The key is the permission; the shell's environment has `EODB_BRIDGE_TOKEN`, `EODB_RELAY_KEY` and the other keys removed, so holding the key is the right to open a terminal, not a secret handed to every command.
- **How it runs.** `POST /term/open` starts a shell in `~/.foldbase/opencode` (or a folder the panel names); output travels over a Server-Sent Events stream (`GET /term/<id>/stream`), typing, resizing and closing are POSTs (`/input`, `/resize`, `/close`). `GET /term/status` says whether it is on, where it starts, and which OpenCode the host sees. Sessions end when the shell exits or the server stops; nothing is written to disk.
- **The chat does not use an OpenCode you start there.** The shell is yours and can open anything; the chat keeps to the one in the box. `GET /term/status` says whether there is one.
- **From another device.** Open Foldbase from this server's https address (same origin, cookie from `/pair/bridge`), or from a page that has a pocket `#oc=<this server>/oc#<key>` link: the terminal derives `<this server>/term` and sends the same key as a Bearer token. A plain-`http` address off this computer is refused as everywhere else.

The reply is a terminal screen, not a log: `term-screen.mjs` handles cursor movement, clear, scroll regions, the alternate screen and SGR colour (16, 256 and 24-bit). It does not implement mouse reporting, and a paste is sent as bracketed paste when the program asked for it.

## In a browser alone (no server behind the page)

A page opened from a static host, or from `file://`, cannot start a program, so it has no OpenCode of its own. It can use another device's
`/oc` by that device's link; otherwise Code works in the browser, in its own workspace.

## The page somewhere else, OpenCode in the pocket

This is the shape that keeps "we see no data" true without asking anyone to trust a promise:

```
phone or small box (the pocket)          browser anywhere (a static copy of the app, a hosted page)
  node app/serve.mjs 8852                   ──https──▶  https://pocket.example/oc/api/…
    └─ OpenCode, started in the box                        key in an Authorization header
    └─ the provider key, the workspace                     prompts never reach our servers
```

Two things make it work:

- **The page must be allowed in.** A browser on another origin is refused by default. Name it once on the pocket device:
  `FOLDBASE_ALLOW_ORIGIN=https://app.example node app/serve.mjs 8852` (comma-separated for more). Then that page's preflight is
  answered, and its requests are read. The key is taken from an `Authorization` header and never from a cookie, so no other site
  can borrow the browser's — a cookie would be the one thing an allowed origin could pass on by accident.
- **The address ends in `/oc`**, and takes that Foldbase's key as a Bearer token.

If the page is opened *from* the pocket device (`https://pocket.example/`), none of this is needed: it is same-origin, `/oc` works,
and `/pair/bridge` hands the browser its key. That is the simplest pocket setup and the one to reach for first.

Handing a device its link: with a `/oc` config the OpenCode panel's "Generate pairing link" makes
`#oc=<pocket https address>#<key>`, which the space can carry. Opening it on another device stores that address and key in that
browser only; a plain `http://` address is refused there as everywhere else.
