# Effective retractions only: a patch for upstream, APPLIED in Foldbase as a stopgap

The fourth local exception to "vendored, never edited" (`app/vendor/README.txt`), after the kept view (`../kept-view/`), the buffered streams (`../store-buffer/`) and lazy conflicts (`../lazy-conflicts/`). Written 11 Dec 2026. Not sent upstream: that is the owner's decision.

## The problem

`verifyAccess` (`lib/access.mjs`) decides which entries count (are signed by a key the log lets speak for that writer). After it, it took the target of **every counted retraction** out of the counted set:

```js
const gone = new Set(); for (const r of retracts) if (counted.has(r.id)) for (const t of r.of) gone.add(t);
```

But a retraction can itself be retracted — that is how the page's bin restores a deleted thing (`history.mjs` `restore` writes a retraction of the retraction, and `core.mjs` `viewOf` then lets the original stand again). `gone` did not know that: it took the target out effective or not, so a **withdrawal of a withdrawal still left the entry gone**. The consequence, reproduced on `1b0c110` and on the current main: a deleted branch that was restored was missing on a fresh engine, on every other device and after any recompute, because `branches.mjs` counts a branch only if `e.ok`. The device that restored it showed it only because its kept `okSet` had never been recomputed — true by accident.

## What the patch does (`access.patch`, 11 lines of diff, `lib/access.mjs` only)

The target is taken out only by an **effective** retraction, newest first, exactly as `core.mjs` `viewOf` already does for the fold (lines 502–512): walk the retractions from the newest back, skip one that is itself already gone, and for one that counts add its targets to `gone`. A retraction of a retraction therefore restores the original; an unsigned retraction still takes nothing (it does not count), so it cannot restore anything either.

## Evidence

| Check | Result |
|---|---|
| `app/test/withdrawal-restore.test.mjs` — drives `verifyAccess` directly in one log, with a positive control before each assertion: (1) a signed withdrawal takes the entry out and the withdrawal itself counts; (2) a withdrawal of the withdrawal brings the entry back; (3) an unsigned restore does not; (4) withdraw → restore → withdraw again leaves the entry gone | passes; tests 2 and 4 fail on the code before the patch (the falsifier) |
| `app/test/vendor-patch.test.mjs` | the fixture is pinned, this patch is pinned, and the fixture plus the patch is the vendored file, byte for byte |
| `app/hyphae/test/*`, `app/test/*` that read `verifyAccess` (merge, splice, rules, member-invite-falsify, merge.attack, reseal) | run against the patched access; see the suite |

## To adopt upstream

In `pharos-prepublic`: apply `access.patch` to `lib/access.mjs`, add `app/test/withdrawal-restore.test.mjs` as a test with `fixtures/access-before.mjs` beside it, run `npm run seal` and `npm test`. When upstream has it, re-vendor as `app/vendor/README.txt` says and delete the patch, the fixture, this folder, and its entry in `app/test/vendor-patch.test.mjs`.
