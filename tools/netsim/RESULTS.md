# netsim: what the simulation found

**Split for every number here: EXPLORATORY.** A model, 5 or 10 seeds, no held-out set, constants chosen by me (all in `T` in `netsim.mjs`, each a typed gap). Stamp: Foldbase `main` @ `66e59a4` plus the uncommitted work in this tree; the model is `tools/netsim/netsim.mjs`, the scenarios `tools/netsim/run.mjs`, the model's own tests `app/test/netsim.test.mjs` (8 pass). "±" in the tables is the half-range across seeds, not a confidence interval. Arms are paired by seed (same world, same random stream), so the "paired" tables are the ones to read for differences.

A model says what follows from its rules. It does not say what a deployment will do. Nothing here was measured on real devices.

## The short version

The two challenges were: does a **shared trace** (stigmergy) let devices do better than learning alone, or than plain congestion control, at the same cost; and does the system **regulate itself**.

| Claim | Verdict in this model |
|---|---|
| Trace-guided allocation across shelves beats congestion control at equal cost | **Not supported.** Shared, private, "use" and square-root traces are all within about ±2% of plain congestion control, even in a world where every device reaches 4 shelves. |
| Cost follows activity, with the ceiling kept | **Supported**, and it is the one clear win: 28% to 39% fewer requests at the same ceiling, and at equal cost about 15% lower p95 (c = 0.4), better in 9 or 10 of 10 seeds. |
| That regulation needs the shared trace | **Not supported.** A private signal (only what the device found itself) gives the same gain at c = 0.4. The shared trace is ahead only at a low budget (c = 0.2: −23% against −15%) and not consistently. |
| A shared radio is not overrun | **Mostly supported, by congestion control, not by traces.** Failing radio polls fall from 94% to 38% (to 28% with regulation); still not zero. |
| A lying trace does harm unless bounded | **Supported.** Following it costs p95 410 against 30 ticks; stopping after 3 failed hints removes the harm. |
| A commons' own ending loses less and wastes less | **Waste only, and small.** 7,108 wasted requests to 0 (1.5% of requests); delivery gain not detected. |
| Hubs emerge from perspective and activation | **Not tested.** The model gives devices no way to take a hub role. Concentration is the same in every arm, the flat timer included. |

So: the part of the idea that carried weight is **pacing by recent activity** (and bounding what a trail may do). The part that was argued as stigmergic intelligence (the shared trace deciding where to look) did not show an effect here. That is a result, with the falsifier below, and not proof that it cannot work in a different network.

## What was simulated

1,000 devices, 25 shelves (relays, mailboxes; one a shared radio shelf with capacity 2 requests a tick), 60 spaces (10–59 members each, news rates Zipf over spaces), 1,200 ticks. Devices reach 1–4 shelves (45% / 35% / 15% / 5%), some only the radio shelf. Anyone who reaches several shelves carries news between them (a put each; it changes the shelf only if the object was new). Every arm has the same ceiling on polls per device per tick and a request is a poll or a put, so what is compared is **where polls go and how many are spent**.

Arms: F flat timer (today's engine) · U uniform spread · A uniform plus congestion control (per shelf) · P private trails · S shared supply trace · S5 square-root allocation · D S5 with a difference clock (a trace fades by what is deposited, not by seconds) · V shared **use** trace (deposited by whoever reads something new: the A9 kind) · VD · UR / PR regulation of the total rate from the shared trace or only from the device's own finds · SR / DR / VR the same regulation on top of S / D / V. Every adaptive arm obeys the same trail contract (A9): a trail advises, never answers, and three failed hints in a row stop a device following that shelf's trace for 60 ticks.

## Erratum: the model changed after I saw run 1

Run 1 (`results/run1-*`) used per-device back-off and a supply trace. It showed the uniform null beating every adaptive arm on tail latency at equal cost. Reading why, I found two flaws of mine: a failing radio shelf slowed a device's polls to all its shelves (back-off must be per shelf, as a route's is), and the regulated arms could spend up to twice the ceiling, so they were not on the same footing. I fixed both, added the use-trace arms (V, VD, VR; the supply trace is not what A9 describes), added the private-regulation control (PR) and UR after seeing run 2, and replaced straight-line interpolation of p95 against cost with log-log interpolation (latency falls about as 1/rate, and a straight line between two points of a convex curve lies above it and flatters whichever arm is read where its points are far apart: at 0.3 requests it made SR 18.7 against A 22.8; the fair reading is 17.7 against 20.1).

So run 1's "the null wins" was partly my model, and run 2 is not pre-registered either. Both are kept (`results/`), the run-1 model is `results/run1-netsim.mjs.txt`. Rerunning run 1's model would reproduce it.

## Findings

### 1. Trace-guided allocation: nothing (a negative result)

Paired against A at the same cost, per seed (`results/run2-paired-10seeds.md`, 10 seeds), p95 difference in %, and in how many of 10 seeds the arm was better:

| arm | c = 0.2 | c = 0.4 |
|---|---|---|
| P private trails | +1% (3 of 10) | +1% (3 of 10) |
| S shared supply trace | −2% (5 of 10) | +1% (1 of 10) |
| S5 square-root | −1% (4 of 10) | 0% (2 of 10) |
| V shared use trace | −1% (5 of 10) | +4% (3 of 10) |
| VD use trace, difference clock | +2% (5 of 10) | +5% (5 of 10) |
| U no back-off | +6% (3 of 10), +1.06 points undelivered | +8% (1 of 10), +1.17 points |

In the world where every device reaches 4 shelves (`results/run2-paired-rich-10seeds.md`), where trails have the most room, the same arms are within −3% to +3% (VD +2% to +11%, worse). There U equals A exactly, because nothing ever fails, so back-off never acts.

The only thing in this table that differs from A is U, and that is the radio shelf's failures, which A backs off from. The thing under test, a trace deciding where to look, does not.

**Falsifier (what would make me wrong):** a world where S, S5, V or P beat A at equal cost in most seeds by more than the spread across seeds. I looked for one in the standard world and in the richest one I could build and did not find it.

**Why (a hypothesis, not tested):** devices that reach several shelves carry news between them, so news sits on every shelf the members of a space share within a poll or two, and where a device looks matters little. A test would be a world where shelves differ in freshness (no carrying, or slow carriers) and the trace says which is fresh.

### 2. Self-regulation: real, and not stigmergic

`results/run2-final-5seeds.md` (5 seeds) and the paired tables. Regulation sets the rate between a quarter of the ceiling and the ceiling, by recent activity against a long-run level.

| | cost at c = 0.4 | p95 at c = 0.4 | at equal cost against A (10 seeds) |
|---|---|---|---|
| A | 0.396 | 14.6 | (baseline) |
| UR shared signal | 0.264 | 19.8 | c = 0.2: −23% (10 of 10) · 0.4: −15% (10 of 10) · 0.8: −8% (8 of 10) |
| PR private signal | 0.274 | 20.0 | c = 0.2: −15% (10 of 10) · 0.4: −14% (9 of 10) · 0.8: −5% (5 of 10) |
| SR / DR / VR | 0.263 / 0.286 / 0.240 | 20.4 / 18.4 / 21.8 | −15% each at c = 0.4 (9 or 10 of 10) |

Undelivered is a little lower too (−0.07 to −0.10 points, 7 or 8 of 10 seeds). In the rich world the picture is the same (−9% to −20% at c = 0.2 to 0.4, 10 of 10 seeds for every regulated arm).

- **The shared trace is not what does it.** PR, which sees only its own finds, matches UR at c = 0.4. The shared signal leads at a low budget (c = 0.2: −23% against −15%; in the rich world −19% against −12%) and the lead is gone at 0.4 and reversed at 0.8 in the rich world (−3% against −16%). A reading that fits (untested): at a low poll rate a device's private count is sparse, and the shelf's trace has everyone's deposits in it.
- **A burst** (×8 for 20% of the run): cost during / before is 1.70 for SR (UR 1.69, PR 1.72), against 1.35 for A. The cost of regulation: latency during the burst is 16–17 ticks against A's 14, at 10–15% lower cost during the burst (and about 29% lower before it); and after the burst SR / UR / PR under-poll for a while (0.237 against 0.282 before) because the slow average is still high. DR and VR (the difference clock) come back to about the level before.
- **Who pays?** Regulation might win the overall p95 by serving busy spaces and starving quiet ones. At the standard news rate the quiet third's tail is too noisy to say (±45), so I repeated at 4× the rate (`results/run2-who-pays-2.0.md`): the three thirds are at the same latency in A (29 / 28 / 31 at c = 0.2), and UR / PR / SR are not worse than A at the same cost in any third beyond the spread. VR's quiet third is a little slower (22.2 against about 20.4 for A at its cost), inside the spread.

**Falsifier:** a world in which PR beats UR at every budget, or in which regulation costs a third of the spaces their latency. Neither appeared.

### 3. A shared radio

Capacity 2 requests a tick shared by about 60 devices (`results/run2-final-5seeds.md`):

| arm | radio polls that fail | radio devices undelivered | ordinary devices p95 |
|---|---|---|---|
| F flat | 93.8% | 83.0% | 5.8 |
| U | 92.6% | 80.2% | 14.6 |
| A | 37.5% | 21.8% | 14.6 |
| UR / PR / SR | 27.8% / 28.0% / 27.6% | 16.8% / 16.6% / 17.5% | 19.8 / 20.0 / 20.4 |

Per-shelf congestion control does the work. Regulation helps a bit more. About a third of radio polls still fail: nobody knows the shared capacity except by failing against it. (An idea, untested: the shelf writes a load mark that devices read. A shelf's mark would be a trace of the kind this model did not need elsewhere.) Radio devices' p95 is over delivered items only, so it is survivor-biased for F and U.

### 4. A lying trace

A shelf claims the highest activity and serves nothing (`results/run2-final-5seeds.md`):

| arm | trace followed | undelivered | p95 |
|---|---|---|---|
| A (no trace to lie about) | | 23.7% | 26.4 |
| S | keeps following | 30.4% | **410.8** |
| S | stops after 3 failed hints | 23.6% | 30.0 |
| V | keeps following | 29.3% | **388.0** |
| V | stops after 3 failed hints | 23.5% | 29.0 |
| D / VD | keeps following | 23.7% / 23.9% | 62.0 / 68.0 |
| D / VD | stops after 3 failed hints | (VD) 23.6% | 27.8 |

The A9 bound (3 failed hints, then read without the trail) removes the harm in every arm, and a bounded trail returns exactly to A's level. Square-root weighting alone limits the damage (62–68 against 388–411) because a claim of 50 counts as about 7. So the trail contract is worth keeping and costs nothing, and a trail that is bounded and gains nothing (finding 1) is a trail that is safe and useless in the allocation role.

### 5. The ninth principle: an ending

The busiest shelf disappears at tick 600; "graceful" is a closing mark (carrying its end time, 100 ticks ahead), trails cleared, objects handed over once:

| arm | ending | undelivered, all | undelivered, devices with another shelf | p95 | wasted requests |
|---|---|---|---|---|---|
| F | abrupt = graceful | 13.4% | 10.1% | 6.6 | 95,659 |
| A | abrupt | 12.30 ± 2.54 | 8.92 ± 2.28 | 20.0 | 7,108 |
| A | graceful | 12.13 ± 3.98 | 8.72 ± 3.65 | 16.2 | **0** |
| S, V | abrupt / graceful | 12.4 / 12.2, 12.0 / 12.1 | | 21.0 / 16.0, 22.6 / 16.8 | 7,151 / 0, 7,152 / 0 |

An open ending does send nothing to the dead shelf (7,108 to 0), but congestion control had already cut the waste from 95,659 to about 1.5% of all requests. Delivery: 12.3% against 12.1% undelivered, far inside the spread; p95 20.0 against 16.2, overlapping. **The claim "an open ending loses less" is not supported here.** Roughly 12% is lost either way, and the loss is probably mostly publishers stranded with only that shelf (all against devices-with-another-shelf, 12.1% against 8.7%), which no ending can help (unverified). The hand-over moved 22 objects. In this model publishers put every item on every shelf they reach, so copies rarely live only on the dying shelf; where they do (a single-copy shelf), hand-over would matter, and that is where to test it.

### 6. Hubs

Attention over shelves (Gini) is 0.48–0.50 in every arm, the flat timer included; carrier Gini 0.67–0.70; the top 5% of carriers do 35–38% of the carrying. No arm changes it by more than the spread. Who carries is fixed by which devices reach several shelves (the world), and no arm lets a device choose to become a bridge, so this model cannot show emergent hubs, and does not show their absence either. To test "hubs emerge from perspective and activation" a device would need a rule for taking on a bridge role from trace differences, and the carrier concentration would then be compared with the one the topology gives for free.

## What I would do with this

(Not done; the decisions are yours.)

1. **Pace the idle poll by recent activity, from a private signal first. Built since (`app/pacing.mjs`; measured on the real engine below).** It carries the whole measured gain, needs no relay change and no shared trace, matches "the hub is empty", and obeys A9 (it advises, a floor set by the device's own setting, a ceiling). It belongs together with the other session's `route-memory.mjs`, not beside it. Today an idle device sends about 2.4 relay requests a second.
2. Keep the **bound on trails** in whatever is built, and the per-shelf back-off (a failing route slows only itself).
3. Do not build a shared trace on the relay for allocation: this model gives it no job. If it is built for a low-budget route (LoRa), the model says the lead is at a low budget, which is also where the cost matters most. Measure on a real route before building it.
4. The model cannot answer: emergent hubs, for-whom equivalence classes, slack pruning (an idea from the DMD work, not built), a commons' ending where copies are single. Each needs a model rule that does not exist yet.

## A rule with no averages at all does not hold the gain (arm LR, a negative result)

If the sweep says most of the pacer's numbers are idle, can all of them go? Arm LR looks as seldom as the device has been quiet (the time since its own last difference: a find or its own publishing), never oftener than its ceiling and never seldomer than a quarter of it: no windows, no half-life, no level. Paired at equal cost against plain congestion control, 10 seeds (`results/lr-against-pr-10seeds.md`):

| world | PR (the level rule), p95 against A | LR, p95 against A |
|---|---|---|
| standard | −15%, −14%, −5% (10, 9, 5 of 10 seeds better) | +4%, +1%, 0% (1, 2, 5 of 10 better) |
| every device on 4 shelves | −12%, −14%, −16% (10 of 10 each) | +9%, +5%, +1% (0, 0, 2 of 10 better) |

LR spends much less but lies on, or a little behind, the frontier of plain congestion control; PR's gain is real and comes from averaging over the device's history. A single "time since the last find" is one noisy sample of the device's rate. **Falsifier:** a world where LR beats A in most seeds; none found. So the averages stay, as fixed constants (the sweep says their values do not matter), and what is declared or generated is the one dial.

## On the real engine

`app/pacing.mjs` is the rule of arm PR with the sweep's idle settings fixed inside it and one setting left, `maxWait`, generated from what the owner does when not declared. `tools/netsim/engine-pacing.mjs` measures it with real engines and real relays at a tenth of real time (`results/engine-pacing-scale10-collapsed.md`, one run each, exploratory; the first version's run is `results/engine-pacing-scale10.md`):

| two devices sharing a space | relay requests / second, fixed → paced | change reaches the other device |
|---|---|---|
| silent | 5.08 → 2.14 over five minutes; per minute 2.92, 2.80, 2.00, 1.40 | |
| one write every 120 s | 5.04 → 3.16 (−37%) | 7.6 s against 2.8 s |
| one write every 30 s | 5.04 → 3.80 (−25%) | 4.1 s against 3.1 s median |

The model said about 30% fewer requests at the same ceiling and a longer tail; the engine says the same shape: up to 75% fewer in a silent space (heading there: the first finds decay slowly), fewer in a moderately active one, and a quiet device sees a change later (about 5 s in the 120 s case). The fixed-rate arrival times are inflated by the scale (the 120 ms signing delay is not scaled), so the real gap is a little larger. The first version held the full rate for 20 passes after every write; the generated hold is 0 until replies have been seen, which is why this version saves more and waits a little longer.

## Which of the pacer's settings make a difference

Asked in the suite's own way (a difference that makes a difference is one more extreme than every draw of a null, in every replicate, with no significance level): each typed gap of arm PR was halved and doubled, one at a time, over 10 paired seeds, and each move was set against a null made of the same configuration with another random stream (`results/sweep-10seeds.md`, `--only sweep`). Two effects are asked apart: **cost** (does it move how many requests are spent: a DIAL, a preference that slides along the frontier) and the **frontier** (does it change latency at the same cost: the rule gets better or worse, not just dearer or cheaper).

| setting (default) | cost, halved / doubled | beats the null on cost? | on the frontier? | reading |
|---|---|---|---|---|
| fast (20) | −0.3% / −1.9% | no | no | slack |
| slow (200) | −4.7% / +3.5% | halved only | no | dial downward, slack upward |
| gMin (0.25) | −6.5% / +12.7% | yes | no | dial |
| offset (0.2) | +6.2% / −10.8% | yes | no | dial |
| gaps (16) | +0.2% / 0.0% | no | no | slack |
| halfLifeStart (30 s) | −2.1% / +2.3% | no | no | slack |

Cost null: the largest change over 10 re-seeded draws is 4.5%, so the cost reading is quiet and clear. gMin and offset are two dials on the same frontier: a lower gMin or a larger offset spends less and waits more, a higher gMin or a smaller offset the reverse, and at equal cost the latency does not move beyond noise. fast, gaps and halfLifeStart do not move cost either: any value in the range tested gives the same device.

**What this cannot say.** The latency readings are noisy: the null's own spread is ±26% on p95 and ±52% on mean latency (the largest of 10 draws), so a setting would have to change latency at equal cost by more than that, in every seed, to be called a difference. None did, and effects of a few percent, which is where every point estimate sits, are below what this sweep can see. "No setting moves the frontier" therefore means "none by more than the seed noise", not "none at all". `warm` and `hold` are not in the model and were not swept; neither were A9's three failed hints and 60 ticks, nor the AIMD constants.

**Reading it.** Of the six settings the model has, three are idle (fast, gaps, halfLifeStart: there is nothing to set, any value will do, and the list of things anyone sets can drop them) and two are one dial (gMin and offset: how much slower a quiet device may get; `slow` is a weak third). None is shown to be core. `app/pacing.mjs` follows this: the idle ones are fixed inside it, the dial is its one setting, `maxWait`, and `warm` and `hold` (which the model cannot reach: start-up and writes are outside its metrics) became the streaming DMD's own minimum and the owner's own reply lag.

## Reproduce

```bash
node --test app/test/netsim.test.mjs
node tools/netsim/run.mjs --nodes 1000 --ticks 1200 --seeds 5                  # frontier, burst, radio, ending, lying shelf
node tools/netsim/run.mjs --nodes 1000 --ticks 1200 --seeds 10 --only paired
node tools/netsim/run.mjs --nodes 1000 --ticks 1200 --seeds 10 --only paired-rich
node tools/netsim/run.mjs --nodes 1000 --ticks 1200 --seeds 5 --only fair --rate 2
node tools/netsim/run.mjs --nodes 1000 --ticks 1200 --seeds 10 --only sweep               # which typed gaps make a difference
node tools/netsim/run.mjs --nodes 1000 --ticks 1200 --seeds 10 --only paired-lindy         # the parameter-free rule against the level rule
node tools/netsim/engine-pacing.mjs --scale 10 --seconds 300                              # the pacer on the real engine
```

Each of the first four takes a few minutes; the runs are deterministic, so the same command gives the same numbers.
