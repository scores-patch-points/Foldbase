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
gives it a local one, asks, watches the answer land visibly in the chat, finds the file it wrote in OPFS, and puts the change back —
23 checks, no Playwright, no dependency. The no-space-first shape matters: storing the first question makes the space mid-send, and
the run proves the answer is shown, not just stored (asking re-renders the chat when its bubble left the page). It also proves the
model saw the tool result and that the key travelled only as a Bearer header. Chrome is looked for at `CHROME`, the usual macOS
place, or on `PATH`; without one it skips. It is not part of `node --test`.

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
vLLM. The key is kept in this browser, sent only to that address, and the agent refuses a plain `http://` address on another
machine for the same reason OpenCode does: the prompts are the whole point. Streaming is used when asked; tool calls are assembled
from the deltas either way.

## Updating

The module is served with the app, so a new version of the agent arrives with a new version of the page. `VERSION` in `agent.mjs`
is the loop's own behaviour number, shown in the panel; the app's update path (whatever reloads `index.html`) carries the rest.
There is nothing to download, nothing to keep in step, and no way for the page and its agent to be different versions.
