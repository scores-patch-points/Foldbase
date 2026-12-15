# Erratum 1 to join-attack-prereg.md, 2026-12-15

Written after a development run on seed 9001 (outside the reproduction seeds 1000 to 1003, the engine seed 7 and the baseline seeds 7000 to 7007 and 101 to 105, none of which had been run with the new library) and before any run on those seeds. The pre-registration file is unchanged; its sha256 in `app/test/join-attack.baseline.json` still matches it.

## What was found

The prereg's typed gap says twin truth at the event level is "same ordinal within the same pass". On seed 9001 an exact-name join over two places that share their sealed names scored 0.0, though every name was shared. So the ordinal truth is wrong. Reason, seen by opening each sealed name with the space key (the engine hands the key to each adapter factory as its second argument): the engine writes, for each entry, a segment object and a small head object (`<writer>/<seq>-<count>-<hash>.seg` and `<writer>.head/...`), and the two shelves receive a pass's objects in different orders and overlapping in time (for example, segment 000003 first on one shelf, 000001 first on the other). The ordinal rule therefore pairs different objects.

## What changed (all in `join-attack.mjs`; nothing in the prereg's claims)

1. The attacker's ground truth is now exact: each logged object is labelled `id` with the plain name its seal opens to (`nameSealer(key).open(kind, salt, name)`, salt `''` for a place without `account()`, the account for one with), and two objects are twins when their `id` is the same. The attacker never reads `id`; only the scorer does.
2. The earlier definition (same ordinal in the same pass) is kept as `truth: 'ordinal'`, to reproduce the earlier run's two truth-dependent numbers, the share of twins with equal size (earlier 0.982) and the median gap between twins (earlier 3.05 ms and 5.92 ms). C2 is therefore evaluated, as written, by the earlier definition; the same two numbers by exact twins are reported next to them, and they may differ. Where they differ, the exact ones are the ones to believe, and the earlier numbers are recorded as measured under a definition now known to pair unlike objects.
3. The stored baseline rows for the engine variants are measured against exact twins.

## What is not changed

The claims C1 to C5, their tolerances and falsifiers, the seeds and splits, and the list of what the attacker does not cover.
