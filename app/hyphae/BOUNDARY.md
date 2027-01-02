# Hyphae and Foldbase

**A proposal, waiting for the owner.** Nothing is renamed. What the owner has decided is under [Decided](#decided).

**The test:** would it still be needed if the data were not tables, notes and mail? Yes: Hyphae. No: Foldbase.

Hyphae decides who can read bytes and how they get there. Foldbase decides what the bytes mean and what a person sees.

**Heimdall** (decided by the owner, 2027-01-01) is sharing and delivery: who gets what, when and by which way. Hyphae stays the protocols. Its home is the `heimdall` repo, `share/`; `load.mjs`, `worth.mjs`, `left.mjs`, `line-share.mjs` and `mover.mjs` here are copies that follow it (`copies.json`). Change them there.

| Hyphae | Foldbase |
|---|---|
| the sealed log, keys, devices, leaving and joining | tables, notes, documents, mail, calendar, chat |
| routes: relays, radio, Tor, direct | screens and words |
| the store on disk and its lock | import and export formats |
| spaces, accounts, recovery, sharing | automations |
| **the AI gate**: `ai-wall.mjs`, `ai-shapes.mjs`, `ai-cleared.mjs`, `ai-judge.mjs`, the lease and the keeper | what each field is: `PLAIN` and `PII` in `agent-gate.mjs`, given to the gate |
| **the AI record**: `ai-journal.mjs` | `foldbase audit`, which shows it |

Not where this puts them yet: the gate and lease are in `keys/`, the keeper is in `connect/`.

## AIs

An AI gets nothing without a lease. With one: counts, and tables through the gate. Each look is written down before it is answered.

| Door | |
|---|---|
| MCP, HTTP | lease, gate, record. The program holds no key |
| Command line | your words at the terminal, each time |
| An assistant connected before leases | refused, with one sentence saying what to do. The app says so above your name until you cut it off |
| A model on this computer, asked in the app | gets the words as they are; recorded, not sealed |
| A model elsewhere, a cloud voice, someone else's device | refused |
| A model on another device of yours | gets the words as they are, sealed on the way; recorded |
| An automation, a mail summary, a node (`headless.mjs`) | a model on your own devices only; recorded first, or not asked |
| OpenCode in the app | only what you type to it; recorded |
| WebDAV from the command line | gone |
| The older server (`facade/`) | its AI door is closed; it keeps no key in a file. An API key you make for a program still opens everything unsealed |
| Browser extension | no door for an AI. Its background answers only its own pages; it reads a web page when you press it |
| Android app | no door for an AI. No backup, no plain HTTP; a link from outside asks before it joins |

## What this does not stop

- **An AI running as you, outside `foldbase ai run`.** It can read anything you can: an open project disk, a file you exported, the app's own browser storage, this program's memory with a debugger. A lease does not bind it.
- **An AI that sees your screen or drives an app** sees what that app shows. Premiere with an open clip is a reader like any other.
- **A program that passes things on.** A model server on this computer could send what it gets elsewhere. Models Ollama lists as remote are refused; others cannot be told apart.
- **Numbers and dates in fields of their own.** They go out plain. Someone who knows a person can recognise them. This is not anonymous. In free text every number is sealed, and so are number words, months and weekdays.
- **The record.** What you ask in the app is in your account's log. `foldbase audit` shows it once the app has been open on this computer while the Foldbase was unlocked, in the desktop app or a browser paired with it. A node keeps its own: `foldbase audit --dir`. A program running as you could add false rows. A changed, missing or moved row shows. A program with the key could write a whole new record, or put back an old copy of everything.
- **Words that name someone and are also small words.** They can get through inside a sentence (`ai-cleared.mjs`). The name reader catches most: of 32 such names in 23 made-up sentences, the rules alone let 7 through, the large reader 2, a small one 1. It reads English; the rules carry the other languages.
- **An AI or an accessibility tool that reads a phone's screen or drives a browser** sees what is on it, the extension's pages included. A Foldbase joined in the extension lies in the browser's storage with its key beside it.

`foldbase ai run` uses Apple's `sandbox-exec`, which Apple calls deprecated. It is tried before each start; if it does not hold, nothing starts. It goes by names: a second name for a file (a hard link) made beforehand outside a shut folder is open to it. Tried on macOS 14.5, each with a control outside the sandbox: reading, links, moving, copying, other programs' ports and sockets, `launchctl`, `open` (`app/test/ai-login.test.mjs`; the last two by hand). Not tried: Apple events, a tool built to ask launchd or a window service itself.

The login for AIs has been tried only on a made-up Mac, never made on a real one. Any program running as you can act as that login, and so read what AIs keep there, their sign-ins included.

## Decided

By the owner, 2026-12-26:

- Assistants cannot write, search or open whole documents, for now.
- Models on your own devices get the words as they are. Each question is recorded.
- The large name reader is downloaded when Foldbase is set up on a Mac (`--no-reader` leaves it out), or by `foldbase reader install`.

The safer choice, until the owner says otherwise:

- Dates and numbers in free text are sealed, in figures or in words.
- The older server's key file opens nothing. The key is new at each start and shown only at its terminal.
- Automations and nodes record each question. If it cannot be written down, it is not asked.

Open: a first real run of the login for AIs, and whether Apple's deprecated sandbox is good enough.

## The name reader

[Presidio](https://github.com/microsoft/presidio) (MIT) with [spaCy](https://spacy.io) and its `en_core_web_lg` 3.8.0 (MIT, trained on OntoNotes 5). About 560 MB from pypi.org and spaCy's GitHub releases, each file by its sha256 (`app/local/ai-reader.lock`), in a folder of its own. Not in this repository. It needs Python 3.12 to 3.14. It opens no connection while it reads.

## Each kind of computer

| | |
|---|---|
| Mac | gate, record, name reader, `foldbase ai run`, a login for AIs; the vault, where this copy has it (`foldbase ai login --vault`) |
| Linux | gate, record, name reader. Run the AI as another user; Foldbase does not set that up |
| Windows | gate and record. Free text is withheld: the reader's installer does not know Windows |
| Phones | the system keeps apps apart; Foldbase adds nothing. AIs on the phone are not offered |
