# eo-git: Git, with what was done written down

Ordinary Git underneath. A commit may carry `EO:` lines saying which of the nine operators it did; `tools/eo-git.mjs merge` uses them. Plain Git, GitHub and a clone keep working and ignore them.

## With plain Git

    node tools/eo-git.mjs install ~/.local/bin      once on a computer (any folder on PATH)
    git config pull.twohead eo                      once in a repository

After that `git merge` and `git pull` use the records; `git merge -s eo branch` does it once without the setting. Records can be written with `git eo commit …` or plain `git commit --trailer 'EO: ["CON","a","b"]'`. When something stops the merge, Git leaves it unfinished as it does for a conflict: `git merge --abort`, or fix and `git commit`. A fast-forward merges nothing and is not looked at. A merge button on a server such as GitHub does not run it.

## The same by hand

    node tools/eo-git.mjs commit -m "split the big file" --eo SEG all.js read.js write.js
    node tools/eo-git.mjs commit -m "rename" --eo REC rename lib.mjs getUser fetchUser
    node tools/eo-git.mjs commit -m "the two copies agree" --eo DEF copies same a.json b.json --eo EVA copies pass a.json
    node tools/eo-git.mjs merge feature --dry
    node tools/eo-git.mjs check
    node tools/eo-git.mjs log

| Operator | Record | What a merge does with it | Plain Git on the same case (`app/test/eo-git.test.mjs`) |
|---|---|---|---|
| NUL | `NUL path why` | stops if the other side changed it or makes it again | merges a file made again quietly |
| SIG | `SIG path note` | says when the other side changed it | says nothing |
| INS | `INS path` | says when the other side made the same thing under another name | says nothing |
| SEG | `SEG whole part part…` | carries the other side's changes into the part with those lines | conflict |
| CON | `CON old new` | changes follow the move | conflict when the file was also much rewritten |
| SYN | `SYN whole part part…` | carries changes to the parts into the whole | conflict |
| DEF | `DEF name same a b` (or `exists`, `gone`, `json`) | stops if it no longer holds | merges cleanly |
| EVA | `EVA name pass\|fail path` | out of date when the file or definition changed; an unchanged fail stops | no such thing |
| REC | `REC rename file old new`, `REC def name …` | renames in the other side's new code too | merges cleanly into code that calls a missing name |

A merge commits only when nothing conflicts and nothing stops; otherwise no file or branch is touched.

**Limits.** The table's cases are made up to show each mechanism: they are not evidence of how often this happens in real work. REC reads JavaScript only, with the parser inside Node. SEG and SYN place a change only when its lines are found exactly once. Notes (`refs/notes/eo`) do not travel with a clone; commit lines do, but a squash leaves them inside the message where they are not read. Nothing recorded is run as a command, so DEF has only the four checks. Guesses shown by `log` are never used by `merge`.

## Measured: REC rename on this repository's own history (negative)

Written down before the engine existed: REC counts as giving something only if some real case that plain Git gets wrong comes out right with the recorded rename. None did.

| Split (2026-12-27) | Cases | Plain Git clean | With the rename replayed, clean |
|---|---|---|---|
| REAL S1: real merges | 7 | 1 | 1 |
| REAL S2: real commits merged as if | 46 | 10 | 10 |
| Constructed, first run (FRESH) | 18 | 6 correct | 16 correct |
| Constructed, after a fix (REUSED) | 18 | 6 correct | 17 correct |

No real commit carried a record, so the rename was the one inferred from the diff; it was not checked by hand as the plan said it would be. 9 of 944 commits had such a rename. "Clean" means no conflict and no dangling name, not that the program was run. Nothing is measured on real history for the other eight operators.
