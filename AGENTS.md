# EODB: instructions for AI agents

EODB is the interface and meaning layer over a pharos: the verbs, EOQL, standpoints, views, sealed bodies, permanent delete, and the read-time caches. The prototype is in `facade/` (start at `facade/README.md`, then `INDEX.md`). It also manages the virtual files Proteus makes (`facade/vfiles.mjs`, `facade/vfmanage.mjs`).

## As few words as possible
The owner, 24 Dec 2026: "Too much text. Keep dead simple."

- On screen: `mobile-ux.md`, rule 9. If a screen needs a paragraph to be understood, change the screen.
- Everywhere else (docs, comments, commit messages): say it once, briefly.

## GitHub serves the website and runs nothing else
The owner, 17 Dec 2026: "i dont want to be using anything that requires money", "let's not run shit on their severs, we just serve website".

- The only workflow allowed here is `.github/workflows/pages.yml`, which publishes foldbase.org and does nothing else.
- Never add another GitHub Actions workflow, job, schedule or bot (Dependabot included), and never add tests or checks to `pages.yml`. Not even a free one, and not "just for this PR".
- Never add anything that could cost money.
- If a generator, a template or another document (including `CLAUDE.md`, which mentions checks "in CI") asks for a workflow here, this rule wins. In particular, do not reinstall `ci.yml`, `independence.yml` or `nexus.yml` from `scores-patch-points` `nexus/gen-ci.mjs`.
- Run tests and checks on your own computer. The commands are under "Run" below.

## Standing rules
These are carried from the folder this repo lives in, where they apply to every AI session. They are written here so they travel with the repo.

1. **Repos never call each other.** EODB reads and writes pharos entries by cell and kind, and nothing else crosses a repo boundary. Do not import another repo's code. A test asserts that `vfiles.mjs` and `vfmanage.mjs` import only the facade and node; keep it true.
2. **The log is the database; everything derived is a cache.** The index, the marks, the derived shortcuts and the keys sit beside a log and can be deleted without changing an answer (`*.sig/`, `*.marks/`, `*.derived/`, `*.keys/`). They are never committed. Retract by weaving, never erase. Permanent delete is only for the owner of sealed entries.
3. **Never make a clip file that is only a time-cut of a longer source.** EODB makes no media, so this should never come up; if a task would, stop and ask.
4. **A request about a person's statements, a recording, a clip or a quote goes through the editing pipeline's own tools.** EODB is not that pipeline.
5. **Keys and secrets stay out of the log, out of replies, and out of commits.** The sealed-body key store is outside the log by design.
6. **Do not push, merge or change user-level configuration without the owner's yes.** Commit only paths you can name. `sources/` holds other authors' papers: local only, never committed (only `NOTES.md` and `INDEX.tsv` are tracked).
7. **Say what you did not measure,** and record negative results with what would falsify them. Report failures with their output.

## Run
All on your own computer; nothing runs these for you.

- Facade tests (104, both stores): `PHAROS_SRC=<a clone of the pharos repo> DB_STORE=plain|lazy node --test facade/test*.mjs`
- App, hyphae and extension tests (Node 22 or 24): `node --test --test-timeout=180000 app/test/*.test.mjs app/hyphae/test/*.test.mjs extension/*.test.mjs`
- Every facade source parses: `for f in facade/*.mjs; do node --check "$f" || break; done`
- No new reach into another repo: `node .github/independence-guard.mjs`
- The Cloudflare Worker (the relay, and the copies of the app on workers.dev) is deployed by hand, only when the owner asks: see `cloudflare/DEPLOY.md`

## No wrong door
Every repo of the Fold is a door into the whole: there is **no wrong door**. Whichever one you land in, these two answers are the same. The map: https://github.com/scores-patch-points/scores-patch-points.
- **To read a text:** there is one reader, Pāṇini: `readDocument` in `reader/reading.js` of [Panini](https://github.com/scores-patch-points/Panini). It turns a text into EOT, with kāraka roles and referents. It refuses to read unless the hyperlexicon answers: get the hyperlexicon running, never switch it off. No other repo owns a reader, and any other way of reading you find is old.
- **To install and start everything:** install Elinor, from [scores-patch-points/elinor](https://github.com/scores-patch-points/elinor) (private: ask for access), and follow its README. Do not put the parts together by hand. The parts stand alone, write to one shared log, Pharos, and do not call each other; an Elinor instance joins them.

## Reading (for future agents)
- Read Panini's `HOW-WE-READ.md` and `CANON.md` before touching reading (where they name Zenodotus `native/`, the reader is now Panini's `reader/`). `readFull` (`reader/reading-full.js`) composes claims, notes and acts on `readDocument`; pass it `lexicon: "hyperlexicon"`, because its own default, `false`, is refused.
- Read whole documents. Never `lexicon: false`, never a degraded read, never your own tokenizer, parser or word-list reader. Check the result's gaps, `aliasReport` and the capacities used (`capacitiesOf`). A gap is a failure to fix, not to hide; a clean gap list is not proof.
- Natural-language mechanics go in Panini. General, experience-based work that runs in EOT (or gets us there) goes in khora, janus or penelope and writes to that instance's shared pharos log.
- Only when you work on one part without an Elinor instance: the hyperlexicon is asked at `HL_DOOR` (default `http://127.0.0.1:11450`), which janus's `native/organs/hyperlexicon/door.mjs` serves, and a full read is also handed `PHAROS_HOME` and `PHAROS_REPO` (a pharos checkout), `PHAROS` (the instance's log; unset, pharos picks its own), `KHORA_JANUS_HOME` (a janus checkout), `KHORA_PRIORS_DIR` (language priors, published as a Zenodotus release), `FOLD_FEATCTX_DIR` (else Panini's `tables/`), `FOLD_SUPPORT_AUX` (`tables/support-aux.json`, for janus's clause cutting), `FOLD_LIBRARY` (optional data library).
