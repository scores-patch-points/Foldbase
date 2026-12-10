# The network: not spamming it, growing it, healing it

Written 2026-12-09 from a prior-art search of the suite, two measurements and one test. The hub is empty: no coordinator, the log is the only shared medium, and every device acts from the traces it reads there. What follows says what was measured, what already exists, and what to build next. Split for every number: exploratory (one machine, one run each).

## What it costs today (measured)

- **An idle device asks its relay 2.4 times a second, about 207,000 a day.** The same for 2, 3 and 5 devices, because each polls on its own fixed timer (`startSync`, 2.5 s) and, before `pacing.mjs` (below), nothing ever slowed it. No push exists.
- **One idle pass is six identical `GET /o` listings** (taking in, measuring gaps, passing on, keeping files each ask again). Six on a relay, six on a `lora:` route.
- **On a `lora:` route the engine now lists once per pass** (`listedOnce` in `engine.mjs`; a write to the route forgets it): 6 requests become 1. On a relay it is held back: with it, one existing test (inference over a relay, a fixed 100 ms wait) failed 2 runs in 20 against 0 in 20 without. The cause is not found; until it is, a relay asks six times as before.

## What exists (file, commit read, who calls it)

| Piece | Where | Live? |
|---|---|---|
| Duty-cycle pacing and small frames for radio | `app/net.mjs` `politeCarrier` (1% airtime by default, a credit bucket) and `chunkedCarrier` (mtu 200), `app/test/lora.test.mjs` | yes: `lora:` routes |
| Intake with a quarantine: an entry that does not count waits with a reason and is re-examined when more arrives | pharos `intake.mjs` (read at pharos-prepublic af74a4f), vendored | yes: every fetch goes through it |
| Every route ends up holding everything (a device with two routes passes data between them) | `engine.mjs` `T.bridge` | yes; tested here by `app/test/hops.test.mjs` |
| Activation index: reads leave a decaying trail, time passes only when something is read again, the half-life is found from the gaps | `app/cache.mjs` | the page opens with a cache; it only advises what to drop, and only for file reads |
| Route vetting from the log | `app/route-policy.mjs` | yes |
| "Remember the path that worked, try it first" | pharos `lib/reach.mjs` (fdf17a1), called only by `gu/lib/gu.mjs` | for finding checkouts, not routes |
| Range reconciliation and paged pull | vendored `sync.mjs` `reconcile`, `pull` | **no caller** in `engine`, `net`, `peers`, `headless` or `serve` at 66e59a4. It needs a remote that answers range queries, which a blind relay does not |
| Route memory (timing, misses) | `route-memory.mjs`, another session's uncommitted work on branch `ask-plain` (their report; not read by me) | not on `main` |

**The contract for any trail** is amendment A9 in the archive (`pharos-test-ledgers-2026-11-14/ledgers/pharos-lazy/PREREG-A9.md`, archive e58b4e8, written before any code): a trail has **no authority**; it only decides where to look first; every pointer is verified; a wrong or missing one costs reading, never correctness; evaporation is a window that moves, nothing is deleted, and the window is found from measurement, not typed. Its tests include hostile trails (wrong offset, wrong head, another address) and a bound of 3 failed hints before reading without trails. I did not read its results.

**Gone:** penelope `organs/stigmergy.mjs` (a pheromone trail for weaving text; removed at 4b1dd29) and khora `native/heimdall/self-health.mjs` (event-loop lag and CPU as a health standing; removed at 5f16c872). The second is the nearest thing in the suite to a node watching itself.

## Ostrom's principles: a first reading (an assessment, not a test)

| | Principle | Reading |
|---|---|---|
| 1 | Clear boundaries | **Partial.** Grants, entries that count only if signed in scope, vetted routes. But a join link carries the space key, so whoever holds it is in |
| 2 | Rules fit local conditions; costs match benefits | **Gap.** Every device polls on one fixed timer whatever its link or activity; no per-member cost. Another session reports that strangers can still store on a relay unless it has a key |
| 3 | Those affected take part in changing the rules | **Gap.** Adding a route and removing a device are founder-only; a guest cannot even announce a route |
| 4 | Monitoring, accountable to the users | **Strong in principle.** Every device can recompute every other device's state from the log (the sync rows). Missing: who is using how much |
| 5 | Graduated sanctions | **Gap.** Quarantine (wait), refuse, remove with a new key. Nothing between: no slower probe for a noisy route, no rate limit on a noisy author |
| 6 | Cheap conflict resolution | **Strong.** Conflicts are reported, never silently settled; branches merge with an explicit choice |
| 7 | Right to organise recognised | **Partial.** Each space governs itself; relays are blind carriers that can only refuse service |
| 8 | Nested enterprises | **Partial.** Spaces, routes in layers; no governance at each layer. Scoped keys are the prerequisite (`sharing-levels.md`) |

## Radio (LoRa): a good neighbour, especially frugal

Has: a duty-cycle limiter, small frames, parts cached, and now one listing per pass. Not yet: asking *whether anything changed* before listing (a conditional list, so an idle pass is one tiny request), never sending files over a shared radio, jitter so devices do not transmit in step, and an interval that follows how often news actually arrives.

## Pacing the idle poll (built, default on)

`app/pacing.mjs` decides how long the engine waits between looks, from what **this device** found. The device's own `syncMs` (2.5 s, 5 s on a headless node) is the ceiling: a device can only be slowed from it, never made to look faster, so a flood of fake arrivals cannot make it poll more than it chose to. The signal is private (nothing is kept on the relay and nothing is sent): a decaying count of passes that found news, half-life found from the gaps between finds; the rate is the short average over the long average, between a quarter and the whole. A device has looked 20 times before it may call itself quiet; its own write holds the full rate for 20 passes. A pass that fails is not counted. Written from the rule `tools/netsim` simulated (arm PR); the warm-up and the hold are additions the simulation did not test.

Measured on the real engine and real relays, at a tenth of real time, one run each, exploratory (`tools/netsim/engine-pacing.mjs`, `tools/netsim/results/engine-pacing-scale10.md`):

| two devices sharing a space | relay requests per second, fixed → paced | a change reaches the other device |
|---|---|---|
| silent | 5.10 → 2.44 over five minutes (4.42, 2.80, 1.90, 1.50 each minute, heading to a quarter) | no writes |
| one write every 120 s | 5.10 → 3.82 (−25%) | 10.2 s against 2.9 s: **about 7 s later for a quiet device** |
| one write every 30 s | 5.15 → 5.14 (no saving: that space is not quiet) | 1.2 s against 3.0 s; not a gain, an artifact of the scaled run (the 120 ms signing delay is not scaled) |

So the saving is real only where a space is quiet, up to 75% for a silent one; the price is that a device which has been quiet sees a change up to 4 times later than its own interval (10 s at 2.5 s). If that is too slow for a space, `pace: false` (or a larger share: `pace: { gMin: 0.5 }`) keeps it faster. The lowest share (`gMin` 0.25) is the one number the simulation validated and is a typed gap.

## Through hops

Tested (`app/test/hops.test.mjs`, real engines, three relays): Z reaches relay 1 only, B relays 1 and 2, A relays 2 and 3, G relay 3 only. A change at Z reaches G only after B and A each pass once, and the way back works; with the middle device absent the ends never meet. **This is the space's sealed log crossing the chain. It is not internet access for Z.** A gateway that fetches for Z is a different thing: an open proxy is exactly the "rich networking for a bad actor" to avoid. If it is ever built it should be off by default, members only, requests and answers as entries (as inference is), targets restricted with `internalHost`, size, time and rate limits per member, and every use in the log.

## Build next, in order

1. **A conditional list** on the relay (an ETag of the name set, answered 304): an idle pass on any route becomes one tiny request. Shows it wrong: a test where a device misses an update because it trusted a stale answer.
2. **Find why the relay listing memo changes that test**, then turn it on for relays.
3. **Pace the idle poll by recent activity. BUILT (`app/pacing.mjs`, wired into `startSync`; `pace: false` keeps the fixed rate; `pace: {…}` overrides its typed gaps).** Per A9: an interval derived from the gaps between arrivals, floor set by the device's own setting, a ceiling declared as a typed gap; a trail only advises. Shows it wrong: a flood of fake arrivals that makes a device poll faster than its floor. Build it with `route-memory.mjs`, not beside it. The simulation (`tools/netsim/RESULTS.md`, exploratory) says a device's **private** signal (only what it found itself) carries the measured gain: 28% to 39% fewer requests at the same ceiling and about 15% lower p95 at equal cost. A shared trace on the relay added nothing for allocating polls between shelves, and led only at a low budget; per-shelf back-off and the three-failed-hints bound are worth keeping. It does not test emergent hubs.
4. **A sanction ladder for routes and authors** between quarantine and removal.
5. **Gateway for Z**: only after an explicit yes.
