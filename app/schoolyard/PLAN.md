# How Prentice plans: ground, expect, act, compare, learn

The ground is the prediction that makes the figure stand out. Without it every box and button is equally interesting.

| Step | What she does | State |
|---|---|---|
| Ground | stand on what she holds: which buttons save, which boxes take which part | wired (ground.mjs, past.mjs) |
| Gist | guess what the screen is and what it should have (Apple Vision or the page's words, then the small model) | tried by hand on real pages, **not wired** |
| Read the code | learn what a button does before pressing it | **not built** |
| Expect | say what an act should do before doing it | wired for boxes and buttons (doer.mjs, cube DEF) |
| Act | type, press, open | wired |
| Compare | read the box back; see the event | wired (cube EVA) |
| Learn | a mismatch or a success is weighed by Penelope and changes the next act | wired for buttons within a run; boxes learn between runs |
| Keep | every act in the shared pharos log | wired |

Rules she keeps: never ask the model about a screen with nothing on it (it invents one); never read a test's answer key;
a guess is a proposal until something checks it.

Typed gaps: checking the gist's expectations needs the reader (matching them against page words would be a pattern match);
start and end times are not readable by Apple Vision on the saved calendar; no knowledge of websites in general yet.

## Scored once (one machine, one run each)

| Test | Arm | Saved of 60 | Exactly right | Form lost |
|---|---|---|---|---|
| past-PREREG.md, seeds 1101-1160 (exploratory: restarted after an interrupted run) | no past | 35 | 3 | 24 |
| | with past | 41 | 4 | 0 |
| | past, verdicts scrambled | 7 | 0 | 52 |
| ground-PREREG.md, seeds 1201-1260 | past, buttons only | 37 | 3 | 0 (5 broke) |
| | plus box beliefs | 50 | 11 | 0 |

Neither falsifier was met. The box beliefs are about this page's own labels: memory of the page, not of websites.
