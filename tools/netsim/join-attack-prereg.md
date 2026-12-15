# Pre-registration: the join attacker and its ratchet (plan item D.1), 2026-12-15, written before any run of `tools/netsim/join-attack.mjs`

What this is: an instrument. It asks "can an observer of two places join their records?" and keeps the answer from getting worse. The claims below are about the instrument, so that what is later measured against it can be trusted. They are not claims that the system hides anything.

Everything is EXPLORATORY: stand-in shelves in one process, generated traffic, one machine, no real provider. The engine is the real one (`app/engine.mjs`, base `ca75f6c`). Nothing is held out. A sha256 of this file is stored in `app/test/join-attack.baseline.json`; a change after the first run goes in a separate erratum file, never here.

## What is built

1. A stand-in shelf that logs everything handed to it: name, size, sha256 of the bytes, arrival time, pass number.
2. An event-level attacker over two shelves' logs: greedy minimum time-distance matching, restricted to candidates in the same size bucket (1024, 16384, 262144, 1048576, from `app/commons-cover.mjs`). It reports precision against the random-guess baseline (1 over the candidates in the bucket). It also reports, as separate columns, what an exact-name join, an exact-bytes join and an exact-size join get.
3. A population attacker: M devices each writing to two places. Features are the median gap between messages (cadence), the correlation of binned message counts (shape), exact size match and exact sealed-name match. It pairs each device's two streams by greedy best score, and is credited with the best of the attacks whose feature is present in the material: cadence alone, shape alone, both, size alone (only if sizes vary), name alone (only if names are given). Order is shuffled with a seeded generator before pairing, so a tie cannot be broken by index.

## Claims and what would falsify each

**C1 (reproduction, population).** At seeds 1000 to 1003 (4 repetitions; the seeds of the 2026-12-15 exploratory run, so split REUSED), M = 40, 4000 time units, chance 1/40 = 2.5%, the credited accuracy of each variant matches that run within standard error:

| variant | earlier accuracy | earlier SE |
|---|---|---|
| S0 as built | 1.000 | 0 |
| S1 delay only | 1.000 | 0 |
| S2 one common pulse, padded sizes | 0.037 | 0.007 |
| S2b pulse only when there is news | 1.000 | 0 |
| S3 per-device DMD cadence | 0.250 | 0.042 |
| S4 S3 with an independent lognormal factor per place | 0.063 | 0.022 |
| S5 activity-adaptive cadence | 1.000 | 0 |
| S6 coarse power-of-two class | 0.475 | 0.051 |
| S7 S6 with each place drawing its own class | 0.069 | 0.012 |

Tolerance: |ours - earlier| <= sqrt(se_ours^2 + se_earlier^2) + 0.0005 (the half unit of the earlier run's three-decimal rounding). Falsified (recorded as a negative finding, with both numbers) if any variant is outside it.

**C2 (reproduction, engine).** The real engine (`openSpace`) with two stand-in shelves, a `gdrive:123-abc.apps.googleusercontent.com` route that has no `account()` and a `jmap:api.fastmail.com` route, 40 writes, seed 7 (the earlier run's seed, REUSED), 166 objects on each shelf:
- Neither shelf has `account()`: sealed names identical for every twin (rate 1.0); bytes identical 0.0; twin size equal 0.982 (163 of 166).
- The jmap shelf has `account()`: sealed names identical 0.0; bytes identical 0.0; twin size equal 0.982.
- Median gap between the two shelves receiving one object: under 1000 ms (the earlier run's T1b falsifier). The earlier numbers, 3.05 ms and 5.92 ms, are machine-dependent, so only this bound is claimed.

Tolerance: names and bytes are exact; size-equal within sqrt(se_ours^2 + 0.0103^2) of 0.982 (0.0103 is the binomial SE of 0.982 over 166). Falsified if any is outside. Also reported: how often the event attacker (time, same bucket) is right on these logs, against its random baseline.

**C3 (the attacker must not find what is not there).** If one of these is violated the attacker is leaking ground truth and every number from it is void:
- N1 population, B streams from an independent set of devices (truth by index is arbitrary), 8 repetitions: credited accuracy must be at most chance + 3 SE.
- N2 population, 40 identical streams (a tie everywhere): at most chance + 3 SE. This is the check for a diagonal-by-index artifact.
- N3 event level, B log from an independent run, truth by index: precision at most chance + 3 SE.

And it must find what is there:
- P1 exact sizes, shared by the two places, nothing else varying: size attacker at least 0.9; sizes padded to one value: at most chance + 3 SE.
- P2 sealed names identical on both places: name attacker 1.0; names salted per place: at most chance + 3 SE.
- P3 event level, twins 3 ms apart, other events 100 ms apart, one bucket: precision at least 0.95; the same twins in different buckets from their neighbours cannot be matched across buckets.

**C4 (the ratchet works and can fail).** `ratchetCheck(baseline, measured)` fails when any variant's mean accuracy exceeds its stored mean by more than the standard error (sqrt(se_stored^2 + se_now^2) + 1e-9 for float noise); fails when a current variant has no stored row for the current attacker version (a variant cannot dodge the ratchet by being new: its row must be recorded); passes and says "improved, record a new row" when it is lower; never rewrites a row. Falsified if a synthetic worsening of one stored row by more than its SE does not fail, or a missing row does not fail, or the function modifies the baseline.

**C5 (the stored baseline).** The accepted accuracy per variant is: population, seeds 7000 to 7007 (8 repetitions, FRESH, scored once to record, REUSED each run after); engine, seeds 101 to 105 (5 repetitions, FRESH, same). Each row carries its split, its seeds, its parameters, the sha256 of `app/engine.mjs` it was measured against, and the stamp. A better attacker is a new row with a new attacker version.

Reported with no threshold, as in the exploratory run: mean added delay and messages per real event for each population variant.

## Typed gaps carried, not decided here (rule 13)

- Constants copied from the exploratory run so that its numbers can be reproduced: shape bin 50, weight 0.5 of cadence in "both", DMD bootstrap draws 99 (not the repo's 499, for speed), bin 10, epoch 500, base pulse 5, jitter 10%, lognormal sigma 0.5, 40 devices, 4000 units, quiet rate 0.02 to 0.1 with bursts ten times that. They are properties of the variants and of the attacker's weights; a learned attacker would fit its own.
- Twin truth at the event level is "same ordinal within the same pass". It is exact only when both shelves log the same number of objects in a pass; passes where they differ are counted and left out.
- Message sizes in the population are drawn from a seeded range of the size the engine's sealed objects take (about 1041 to 3300 bytes); it is a stand-in, not the engine's distribution.

## What this attacker does not cover (typed gaps)

- A learned attacker (fitted weights, sequence models, features from the content of gaps) will do better than this hand-built one. These numbers are a floor on what an observer can do, never a ceiling.
- An observer of the network address (who is connecting), as opposed to one of what a place receives.
- More than two places, or places that collude beyond the two logs.
- Real providers, real clocks over the internet, real batching by the provider.
- Presence: that a device exists and talks at all.
