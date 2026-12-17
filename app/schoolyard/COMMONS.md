# Commons' Model of Hierarchical Complexity, applied to the agent (2026-12-14, a proposal; nothing here is run)

**Already in the suite:** `Zenodotus/native/the-fold/mhc.js` (read at f8ab7876). A task's order is declared before anyone
tries it; a performer's stage is the highest order it completes. A higher-order task must (1) be defined by tasks one
order down, (2) organise them, (3) not arbitrarily: it fails if the parts alone succeed, or if a shuffled organisation
also succeeds. Use that organ (`declareItem`, `runBattery`, `stageFrom`); do not write another.

## The agent's tasks, declared before testing
Levels are relative (A lowest). Assigning Commons' numbered orders is itself a claim to be checked, so none is assigned.

| level | task | made of |
|---|---|---|
| A | tell a box, a button, a link apart; read one value | |
| B | put one named value in the box of that kind | A |
| C | fill every part of one request, each in its box | several B |
| D | fill and save across tabs or steps, and see that it is saved | C, ordered |
| E | when a save fails, find why, change one thing, try again | D, with its failure |
| F | change how it chooses because of what repeated failures share | E, several |

Control arms (axiom 3): run the lower level's procedure alone on the task, and the same parts in a shuffled order.

## What this settles that the cube test could not
An order of learning that is not the helix and not ours to tune: teach and test bottom up, and count a level only if its
arms fail. The same step record (`harness-trace.jsonl`) scores it. Falsifier: a performer passes a level while failing
the one below, often enough that the declared order predicts nothing.

## Learning as a transition (from memory of Commons and Richards; not confirmed by the searches made today)
Between stages a performer is described as: doing the old thing; doing its opposite when it fails; alternating; then
trying both at once without coordination ("smash"); then coordinating them into the higher task. If that holds, repeated
identical mistakes (our form filler) are the first step, and variety after failure is progress to look for.

Sources: [Wikipedia](https://en.wikipedia.org/wiki/Model_of_hierarchical_complexity) ·
[Commons et al., 2012](http://www.adultdevelopment.org/CommonsEtAl2012.pdf) ·
[Introduction, 2007](https://dareassociation.org/documents/Commons2007IntroMHC.pdf) (links found by search, not read in full)
