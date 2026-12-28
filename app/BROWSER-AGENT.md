# A coding agent in the page

`agent.mjs` is a coding agent that runs in the browser: no binary, no server, no install. It calls a model over `fetch` and changes
files through a workspace it is handed. Because it is part of the app, it updates when the app does — there is no second thing to
keep in step, and nothing to replace on a phone.

## What it is

```
the page ──fetch──▶ a model (OpenAI-shaped chat completions, with tools)
   │
   └── tools over a workspace: list, read, write, edit, search
```

The loop is `run({provider, fs, task})`: it asks the model, runs the tools it calls, sends the results back, and stops when the model
answers without asking for one (or at a step budget). Every file it changes is reported with what was there before, so the page can
show the change and put it back (`undo`).

## Using it

Press **Agent** in the chat header (it sits beside Plain/Talking). The first time, it asks for the model address, the model name and
the key; both are kept in this browser only. Then ask in the chat: the answer streams in as the agent works, and what it read, wrote
and edited is listed under the answer as activity. The Agent panel has **Look in the workspace** and **Put back the last change**.

The choice of answerer is remembered across reloads (`eodb-backend`), and each change is kept with the text that was there before,
so putting it back is exact.

## Proving it

`node app/e2e/browser-agent.mjs` drives the whole thing in a real browser: it starts `serve.mjs`, starts headless Chrome, and —
with no space made first, the way a new person's first question goes — presses the Agent chip, is refused a plain remote address,
gives it a local one, asks, watches the answer land visibly in the chat, finds the file it wrote in OPFS, keeps it in the space,
and puts the workspace change back — 29 checks, no Playwright, no dependency. The no-space-first shape matters: storing the first
question makes the space mid-send, and the run proves the answer is shown, not just stored (asking re-renders the chat when its
bubble left the page). It also proves what rests in OPFS is ciphertext (the raw bytes hold none of the text), that the adopted
copy in the space survives the workspace undo, that the model saw the tool result, and that the key travelled only as a Bearer
header. It also invokes the password-claim re-key directly (the run's space is made silently, so there is no password form in
it) and proves the raw bytes changed while the workspace still opens. Chrome is looked for at `CHROME`, the usual macOS place, or
on `PATH`; without one it skips. It is not part of `node --test`.

## Sealed at rest, adopted when ready

The workspace is sealed before it touches the disk: `agent-seal.mjs` wraps the workspace so every write is AES-GCM ciphertext
with a fresh IV, and anything never sealed is refused rather than read. File names stay visible; what is in them does not.

The key (`agent-key.mjs`) is one random 256-bit key per workspace. Before any space exists there is no passphrase and no key but
the device's own, so the seal holds against file-level snooping, backups, or another app reading the browser's folders — and not
against anyone holding the unlocked device. Once a space opens, the key is wrapped under the space's own key and the raw copy
deleted: from then on the workspace opens only with the space. A workspace sealed under another space is refused by name.

Adopting (the Agent panel's **Keep in the space**) copies workspace files into the space as versioned files — same bytes a change
to an existing file would make, so history, sync and undo there work as they always have. The workspace stays where it is; undoing
a workspace change afterwards leaves the adopted copy untouched. Adopting is explicit and on demand: nothing moves until asked.

Adding a password re-keys every workspace: a fresh key, every file re-sealed under it, the new key wrapped by the space — so nothing
sealed before the password stays openable without it. The silent space made by a first question does not re-key (no password was
added; wrapping the key is enough). Files never sealed are sealed in at re-key and counted, rather than left behind.

## A model that is not yours: a lease

`run` takes an optional `lease` (`keys/def-pattern/agent-lease.mjs`): made by the owner for one agent and one purpose, with an expiry the owner chooses (there is no default and no lease without one) and `mode`, `sealed` or `gated`. Under a lease the workspace the model is handed is gated (`keys/seg-ground/agent-gate.mjs`): what is already there is named by handles, a file is read only where the owner opened its path, and in `sealed` mode nothing is read at all. What the model writes passes. The answer comes back with the handles put back for the owner, and the loop ends when the lease does (`{stopped: 'lease'}`). The same lease and gate stand at the tool door of the MCP server and the HTTP API (`connect/leased.mjs`; `FOLDBASE_LEASE=<file>`), which then offers only the two read tools (over HTTP: `GET /api/overview` and `GET /api/tables/{handle}`; every other route, webhooks included, is refused).

What it does not do: a pseudonym is not anonymity (a stand-in still says "the same one again"); free text is withheld because no reader is wired to find names in it; the lease is a file, not a signed entry in the log, so the owner's other devices do not see it; and without a lease nothing changes: whether a provider that is not local must have one is the owner's call. `test/agent-lease.test.mjs` holds these.

How the gate is attacked, and what it does not claim. `test/gate-falsify.test.mjs` plants made-up personal data (names, emails, phones, links, addresses, accented and CJK text) in every field type, in every value shape and in every kind of name, searches everything the gate gives back (case, accents, separators, base64, hex, URL-encoding and fragments folded away), and runs four gates that are wrong on purpose through the same fuzz: each must be caught, or the test has no teeth. `test/gate-falsify-wire.test.mjs` does the same over real MCP stdio and in the agent loop, errors included. It found three things in the first run, all fixed: a name in a date or number field went out (the gate trusted the declared type; now a value is plain only if its shape is its type's), an error message carried the owner's folder path (now an outside agent is told words the gate wrote, or one fixed sentence), and undoing a change to a file the agent could not read would have written the placeholder over the owner's text. What it does NOT claim, and shows failing on purpose: a phone number kept in a number field is released (the gate cannot know it is a person's), and nothing here is anonymity. The corpus is a sample, so a shape outside it could still get through.

What an agent actually used can be measured, and the lease narrowed to it: `keys/sig-pattern/lease-ablate.mjs` withholds each opened field and file (together with those already closed) and compares the task's outcome with the baseline's own variation; `narrow` in `agent-lease.mjs` then makes a lease that supersedes the old one and can only be tighter. The outcome is whatever you say the agent is for, passed in as numbers and choices, never prose (a string is language, which the reader reads). No evidence of a difference is not no difference: the answer holds for the tasks that were run. `test/lease-learn.test.mjs` holds these.

## What it cannot do

A page has no process, so there is no shell, no `npm test`, no `git`, and no compiler. It reads, searches, writes and edits text.
That is the whole of it, and it is said plainly rather than worked around. For a task that needs a shell, the OpenCode server path
(`OPENCODE.md`) is still the one to use — a phone or a small box in the pocket, reached over https.

## Where the files are

`agent-fs.mjs` gives it this browser's origin-private file system (OPFS): a real folder, kept by the browser, on this device, with
no permission prompt and no server. The same folder is what another tab of this app sees, so a chat and an editor look at one
workspace. It needs https or localhost (`file:` has no OPFS).

Any other workspace is a four-function object — `list`, `read`, `write`, `remove` — so a Foldbase space, a File System Access
handle, or a test's Map can stand in without touching the loop.

## Rules the loop keeps

- **A path cannot leave the workspace.** Absolute paths and `..` are refused before anything is opened.
- **An edit must match exactly once.** Zero matches, or two, is answered to the model as text — never a guess about which one was meant.
- **Writes are bounded** (200 KB by default, read the same), because a model that has lost the thread should not be able to fill the disk.
- **A refusal is answered, not thrown.** The model is told what was wrong and can try another way; the loop only throws when the
  provider itself refuses.
- **A budget ends it.** Twenty rounds by default, then it stops and says so.

## The provider

Anything that speaks the OpenAI chat-completions shape with tools: OpenAI, Ollama (`http://127.0.0.1:11434/v1`), Groq, OpenRouter,
vLLM. Every step goes through `agent-frontier.mjs`: the transcript is folded (`agent-fold.mjs`; the context does not grow), and the
folded prompt is read by Gary's door for code (`agent-gary.mjs`). A model on this computer gets that real content. A model at an
address on another computer (a frontier model) is sent only sealed content (`agent-egress.mjs`): secrets and addresses are replaced by
stable stand-ins and put back here in the answer; code identifiers, keywords and short numbers stay, so coding ability is not reduced.
The address must be https or .onion, and there is no unsealed fallback. The key is kept in this browser and sent only to that address.
Tool calls are asked for as structured output (`response_format`), and the whole reply arrives at once.

## Updating

The module is served with the app, so a new version of the agent arrives with a new version of the page. `VERSION` in `agent.mjs`
is the loop's own behaviour number, shown in the panel; the app's update path (whatever reloads `index.html`) carries the rest.
There is nothing to download, nothing to keep in step, and no way for the page and its agent to be different versions.
