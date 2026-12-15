# Pre-registration: hiding size and timing with DMD and stigmergy, 2026-12-15 (before any run)

Setting: a population of 40 devices, each writing to two places (A and B), 4000 time units, bursty activity (a quiet rate of 0.02 to 0.1 events per unit, ten times that in bursts). An attacker watches the message times on every A and every B and tries to pair each device's A stream with its own B stream. Chance is 1/40 = 2.5%. All messages are padded to one size in every variant but S0 and S1. 6 repetitions, seeded. EXPLORATORY: simulated traffic, no real provider, the engine is not in this test. DMD is the repo's own `dmdValue` (app/commons-dmd.mjs) with 99 bootstrap draws instead of 499, for speed.

Attacker features: the median gap between messages (a cadence fingerprint) and the correlation of binned message counts (a rate shape). It pairs by greedy best score, and is credited with the better of cadence alone, shape alone, or both.

Variants:
- S0 as built: a message at each event.
- S1 delay: each message delayed by an exponential mean of ten times the device's own mean gap, independent per place.
- S2 global pulse: the same cadence T0 = 5 units for every device, jittered 10%, independent phase per place, a message every tick whether or not there is news (cover when idle).
- S2b pulse only when there is news: the same ticks, silent when the queue is empty.
- S3 per-device DMD cadence: each device's tick comes from the DMD value of the 95th percentile of its own demand per 10 units; the same cadence on both places.
- S4 as S3 with an independent lognormal factor per place.
- S5 adaptive: the tick interval follows the recent event rate over a DMD-chosen window, both places by the same rule.
- S6 coarse and slow: the cadence is a power-of-two class of the DMD demand, set every 500 units, shared by both places, independent phase.
- S7 as S6 with each place drawing its own class from one below, equal, one above, each epoch.

Claims and what would falsify them (each is a claim that the variant hides timing):
- P1 S2 hides: falsified if accuracy is above 3 times chance (7.5%).
- P2 S3 and S4 hide: falsified if accuracy is above 3 times chance.
- P3 S5 hides: falsified if accuracy is above 3 times chance, or if the correlation between the observable rate and the real activity is above 0.3.
- P4 S6 or S7 hides with less traffic than S2: falsified if accuracy is above 3 times chance, or if messages per real event is not lower than S2's.
- P5 S2b hides: falsified if accuracy is above 3 times chance.
- Reported with no threshold: mean added delay and messages per real event for every variant.
