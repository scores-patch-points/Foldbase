# Coding from a phone

Claude codes in folders on one computer (the node). The phone shows the chat beside the page.

## Start
    npm install @anthropic-ai/sdk
    ANTHROPIC_API_KEY=… EODB_CODE=1 node app/serve.mjs 8852     # or: ant auth login
Open `/pair/bridge` once, then `/code.html`. From a phone, use https (e.g. `tailscale serve`) and `FOLDBASE_ALLOW_HOST=<name>`.

`gh` must be signed in on the node. `EODB_CODE_DIR` (default `~/.foldbase/code`), `EODB_CODE_MODEL`.

Without a key, `EODB_CODE_ENGINE=cli` asks the `claude` command signed in on the node, as a model only (its tools off).

## Surf and fold
Each step is one fresh message: the code that bears on the ask (large files in pieces) and the marks left on it. No transcript, no earlier asks: "make it bigger" works only through what was last changed. Unchanged code goes first and is cached (API route only).

## Fresh or grown
Within one ask, `codenode/send.mjs` either folds again or adds the new results after the last prompt, whichever is billed less, and stops growing if the connection is seen not to cache. A new ask starts fresh. `EODB_CODE_SEND=fresh` keeps every prompt smallest.

## Predictions
Before Claude is asked, the files the ask will need are predicted and written on the project's log (`codenode/predict.mjs`); afterwards, what Claude read and changed. Nothing of it reaches the prompt. `node app/codenode/score.mjs <project>` scores the predictors and lists what the surf most often failed to give. To try your own: `EODB_CODE_PREDICTOR=<module>`, exporting `predict({ask, files, commits, past}) -> paths`. Files only, not yet pieces or edits.

With `EODB_CODE_CODEC=<Audrey's codecs/index.mjs>` the prediction also runs a stack of surfers (`codenode/surf.mjs`). It does not choose what Claude is given. Name search is the bottom and stands as it is; a level above fires only on its cause and records it: `ambiguous` (a name the ask writes as code is declared in two or more files, and the rest of the ask favours one) or `unspelled` (the ask's words reach nothing). A name is known by the file that declares it.

EXPLORATORY, commit subjects standing in for asks, recall@10, each set of commits of this repo read once: levels that always weigh did worse than names alone (0.268 against 0.284); identity's users alone did far worse than users by spelling (0.067 against 0.103), with too few module links to bind by.

## Plan notes
Claude may leave a plan on the project's log (`note`). It is sealed, appended, never rewritten; the latest is given to later steps and steers what they are shown. It outlives the server. The log is this node's own, not yet the space's.

## Gary
`codenode/gary.mjs` holds the node's own wording to Gary's rules: facts, not bans; the ask last and verbatim; each file once.

## Sealed
| | |
|---|---|
| To Claude | secrets, addresses, long numbers, home paths: stand-ins (`agent-egress.mjs`). **Other code and text are readable.** |
| Sent | what left, as it left; sealed on disk |
| Versions | sealed on disk; the key is on the node too |
| Project files | plain, as any working folder |
| Phone ↔ node | https only as strong as your tunnel; not yet the space's own sealing |

## Asks first
Shell commands, and `gh` beyond reading. A command you approve can do anything you can.

## Not yet
A viewed page cannot fetch data files, so an app that loads them shows only partly. Conversations end when the server stops. Versions are not woven into the space's log. A file changed only by a command has no earlier version here (git has it). The surf reads code, not meaning: a file nothing links to the ask is only listed.
