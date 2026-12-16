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

## Identity of a button across a change of name (identity-PREREG.md; one machine, one run; 100 pages a phase, exploratory)

Read with Zenodotus's holographic identity test (`makeSameBeing`, its declared parameters). The instrument never answered "not the same" on this data (0 contradicted in every arm); the rest were same or undecided.

| Arm | Planted pairs found (must be, first) | Rename called same | Collision called same | Decoy called same | Undecided of rename |
|---|---|---|---|---|---|
| V, her own structure (my hand-made predicates) | 1 of 9 | 9 of 15 (shuffled control 0) | 0 of 8 | 0 of 20 | 6 |
| W, the other buttons named | 0 of 9 | 0 of 15 | 0 of 8 | 2 of 20 | 15 |
| VW, both | 1 of 9 | 0 of 15 | 0 of 8 | 2 of 20 | 15 |
| Name rule (by construction) | 9 of 9 | 0 of 15 | 8 of 8 (wrongly) | 0 of 20 | - |

Falsifiers 1 and 2 are met for W and VW: the planted pairs were not found, and the real arm called rename "same" no more often than its shuffled control. V shows a lead (rename same 9 of 15 against 0 shuffled) but the instrument does not find its own planted twins (1 of 9), so by the registered order nothing in V is read as identity yet.
The for-whom used was the library's default ("who is this?", a reader of text). A button is used by someone with an errand, so the for-whom should be the doer trying to get the event saved, and what counts is the consequence of pressing it, not its colour, rank or neighbours' names. Not yet built.
Also read: the hyperlexicon (v2) links forms and translations and does not link Save, Done, Confirm or Cancel, Close, Discard. In the pulled traces (mind2web, exploratory) "ends the task" is above chance for done (29% against 14.7%), apply (30%), submit (38%) and continue (50%), but also for close (35%), so it does not separate saving from closing; save, confirm, schedule and create have 10 clicks or fewer.

## Kinds induced from consequences, for a stated errand (terrain-PREREG.md and its erratum; Zenodotus terrainInduction; 252 presses, 24 pages a phase, exploratory, one run)

The module has no for-whom parameter: a kind is for someone only through the evidence handed in, so the for-whom is declared and logged by us (a typed gap in the module, reported). Its kinds keep the standing it gives them: `structural_kind_hypothesis`, not admitted.

| | A: "get this event saved" | B: "see more of the form" | A, control (consequences, order and witness dealt) |
|---|---|---|---|
| Kinds, each 17 members (the module's default neighbour cap), in a kind | 4 kinds, 68 of 252 | 3 kinds, 51 of 252 | 4 kinds, 68 of 252 |
| Is there a saver kind | yes: 17 of 17 are savers (cohesion 0.64 against a null threshold of 0.06) | no | no |
| Renamed savers (carry a dismissing label) in the saver kind | 11 of 17 | 3 of 17 (no saver kind) | none formed |
| Saving-labelled dismissers in it | 0 of 18 | 0 of 18 | none formed |
| Held-out labels placed in a kind of their own role | 79 of 146 (52 undecided; a commonest-role guess gets 80) | 100 of 146 | 80 of 146 |

The name rule scores rename 0%, collision 100% by construction. Read: kinds made from what pressing does pool a button with its renamed self (65% against 0% for the same-label-after-the-swap), they depend on the for-whom (the saver kind exists only for the errand that hands in what was stored), and a shuffled control forms no saver kind. Not shown: transfer to unseen labels under A is no better than a guess; the kinds are fragments (27% coverage) because of the neighbour cap; role purity is inflated by class imbalance (a shuffled control reads 88%), so the saver kind's 17 of 17 is the figure to read, not the overall purity. The first run's control dealt only the consequences and its rename measure counted presses in no kind; both are corrected in the erratum.

## Kinds wired into her choice of button (kind-wire-PREREG.md and its erratum; Penelope organs/terrain; 30 pages per test, exploratory, one run; 10 of the 120 trials broke on a click that found no button, the same fault in both arms)

Trained on 207 presses of her own exploring (40 pages): 5 kinds induced for "get this event saved", 1 of them a goal kind (stored, window gone, no error); 153 distinct looks for 207 presses. Kind arm: she picks the button whose perceivable look (rank from the end, background colour, weight, width rank; never the label) most often landed in the goal kind; ties go to the small model. Label arm: beliefs by label, as before.

| | Kind arm | Label arm |
|---|---|---|
| Test 1, before the swap (15 pages): saved / lost | 5 / 8 | 8 / 0 |
| Test 1, after the swap (15 pages): saved / lost | **5** / 10 | **1** / 13 |
| Test 2, new wording (30 pages): saved / lost | 13 / 15 | 18 / 8 |
| Exactly right | 1 of 30 in test 1, 0 in test 2 | 0 and 2 |

Falsifier 1 (kind saves no more than label after the change): not met, 5 against 1. Falsifier 2 (kind saves no more than label on new wording): **met**, 13 against 18. Falsifier 3 (kind clearly worse before the change): met, 5 against 8.
Read: the kind choice does not care what the buttons are called (5 saved before the swap and 5 after, while the label arm fell from 8 to 1), but it is worse overall, and on unseen wording the small model reading the words did better than the look table. Her first presses show it: the kind arm often chose a non-saver (Modify, Next, Online meeting). Likely cause, not yet tested: a look made of absolute colours and weights is too specific (153 looks for 207 presses), so most pages show a look she has never seen, scores 0.5 for every button, ties, and the model chooses. The look should be made of relations among the buttons on the page (is it the one that differs from the others, where is it in the row) and not of absolute values.

## The same two tests with the look made of relations (kind-look-PREREG.md and its erratum; fresh seeds 2501-2530 and 2601-2630; 15 pages before and after the swap, 30 pages of new wording per arm; exploratory, one run; Wilson 95% intervals)

| Arm | Test 1 before the swap: saved | after the swap: saved | Test 2 new wording: saved |
|---|---|---|---|
| kind (relational look, as registered) | 9/15 (35-80%) | **1/15** (1-29%) | 12/30 (24-57%) |
| kind-word (relations + colour category, the erratum arm) | 10/15 (41-84%) | **8/15** (30-75%) | 13/30 (27-60%) |
| kind-abs (the first run's absolute look) | 9/15 (35-80%) | 3/15 (7-45%) | 14/30 (30-63%) |
| label (beliefs by label) | 13/15 (62-96%) | **0/15** (0-20%) | 19/30 (45-78%) |

My diagnosis was wrong: the relational look alone did not fix the swap (1 of 15). The look I built included "is it the widest", and a button's width depends on its label text, so the swap changed it: a label leaked into the look. What held up was the colour category of the button (kind-word 8 of 15 after the swap, label 0), by the colour-names work in `app/color-word.mjs`. On unseen wording the label arm is still the best (19 of 30 against 12-14), because the small model reads the new words. Registered falsifiers: 1 (kind no more than label after the swap) technically not met, 1 against 0, which is no evidence; 2 (kind no more than label on new wording) met; 3 (kind no more than kind-abs) met; 5 (kind-word no more than kind) not met after the swap (8 against 1) and marginal on new wording. Not yet done: remove the width from the look (a label-dependent feature) and rerun on fresh seeds, as a new row.

## Filling the cube in order, cell 0: NUL at Ground, what an untouched page looks like (untouched-PREREG.md and its erratum; `untouched.mjs`; 40 fresh pages, seeds 2701-2740, 400 episodes, 6 skipped, none broke; one run, no model)

She looks at the page five times at uneven intervals before touching it. Whatever differed is what it does on its own and is left out.

| | with a ground | naive before-and-after |
|---|---|---|
| Page as it is: false alarms (waited, clicked nothing, opened and dismissed) | 0 of 120 (0-3%) | 0 of 120 |
| Page as it is: real changes caught (form opened, text typed) | 77 of 77 (95-100%) | 77 of 77 |
| Page that moves on its own: false alarms | **0 of 120 (0-3%)** | **120 of 120 (97-100%)** |
| Page that moves on its own: real changes caught | 77 of 77 (95-100%) | 77 of 77 (naive says changed to everything) |

None of the three falsifiers is met. Found on the smoke run and kept: looks at a fixed 300 ms could not see a line that cycles every 300 ms, so the gaps between looks are uneven. Not shown: that it helps her finish a task; anything that moves more slowly than the second she watches. Not yet wired into how she acts.

## Cube order, rank 3: SIG at Ground, naming what is absent (settle-PREREG.md and its erratum; `settle.mjs`; 40 fresh pages, seeds 2801-2840, 320 episodes, none broke; one run, no model; box recognition given to both arms)

One capacity at this cell, not the cell: before saying a form has no place for something, she opens each tab and folded part, and signs a void with what she opened and the buttons she did not press.

| | settle | glance (without it) |
|---|---|---|
| Said "not there" of a box that exists | **61 of 160** | 103 of 160 |
| Said "not there" of a box that was taken out | 160 of 160 | 160 of 160 |
| Stored an event or closed the form while looking | 0 of 320 | |

By layout, false "not there": plain window 0 of 44 (was 4), tabs 2 of 28 (was 25), folds 8 of 28 (was 23), steps 31 of 40 (was 31), quick-add 20 of 20 (was 20). Behind Next or Edit details she cannot look without pressing them, as registered.
Falsifiers 1, 2, 3 not met. **Falsifier 4 met in 10 of the 61**: she was wrong and her open question did not name the way either, on folded and tabbed forms (a guest box that sat behind nothing she recognised, and one fold style she does not see as a fold). That is the next thing to fix at this cell.
Found on the smoke run: the driver did not recognise a fold marked only by a triangle; fixed in `desktop/drive-agent.cjs` (`openers`), upstream of the cell. Not wired into how she fills a form.

## The first two cells wired in, whole task (whole-PREREG.md, stamp 4c70594f; 60 fresh pages, seeds 2901-2960, each done three ways; 180 trials, none broke; one run)

| | without | with NUL at Ground | with NUL and SIG at Ground |
|---|---|---|---|
| Event saved | 48 of 60 | 53 | 52 |
| Exactly right | 5 | 7 | 7 |
| Form lost | 0 | 0 | 0 |
| Asked parts (name, place, guest) left out | 91 of 136 | 86 | 86 |

Paired, both against without: saved on 5 pages the other missed and missed 1 it saved (exact sign test p = 0.22); exactly right on 2 and 0 (p = 0.50). Falsifiers 1, 2 and 3 are not met in direction, and **none of the differences is separable from chance at this size**. Falsifier 4 (step forms) **cannot be read**: the layout was recorded at the end of each trial and she changes it mid-task by pressing the page's own Modify and Shuffle buttons, so the arms have different wizard pages (0 of 3, 6 of 7, 3 of 5). Seen directly on a development page: Next, Next, Next, Save, impossible before. SIG's wiring added nothing over NUL's on this run. What dominates the errors is untouched by either: 86 of 136 asked parts are still not in the saved event.

## A fault in our own test, found 2026-12-15: she was often handed the previous page's request

The harness sets its task at once but redraws the request only after its CSS theme has loaded. Run scripts that slept a fixed time and then read the request (150 ms in the newest ones, 500 ms in older ones) could give her an earlier page's request and grade her on this one: asked "Book club", graded on "Dentist". `fresh-request.mjs` waits for the page's own request and refuses otherwise. **Every earlier "exactly right" and "parts left out" figure from these scripts is contaminated to an unknown degree and is too low; comparisons between arms carry extra noise.** Saving and losing a form depend much less on the request. Earlier figures are kept as recorded and are not to be quoted as her accuracy.

## Where the asked-for parts go, with the right request (`why-run.mjs`; 60 pages, seeds 2901-2960, REUSED, both cells wired, the page's redesign buttons hidden; 136 asked parts)

right 46 (34%) · typed before its box had appeared 27 (20%, 21 of them guests) · no event saved 26 (19%) · misread the request 18 (13%, all of them places) · its box was in view and she chose another 13 (10%) · read right, never typed 6 (4%).

## Read through the 27, at the levels that feed each other (low = possibility, high = probability)

| Position | What it should do | Feeds | Today |
|---|---|---|---|
| SIG Figure @ field (low) | witness that a box COULD hold a part: its label, its shape, what she has seen it take. No choosing | the record above | missing: a box's being free is enough |
| SIG Ground @ episode | hold "no box for the guest yet" as an open question | keeps the part open; asks for more of the form | built (settle) |
| NUL Ground @ episode | notice the form moved on | brings new boxes to the field level | built (untouched) |
| SYN Figure @ record (high) | weigh the possibilities: among the boxes that could, which does; decide without a witness only when the form has shown all it will | the check | missing: decided per box, on first sight |
| EVA Figure @ exchange | compare the saved event with what was asked | what is learned | partial |
| REC Pattern @ narrative | which witnesses turned out right becomes the field level's ground next time | SIG Figure, next run | partial (box beliefs) |

The 30% that goes to a wrong box is the two missing rows.

## Possibility from below, probability from above, on the whole task (hold-PREREG.md, stamp 4c94e91c; `could-hold.mjs`, `cells.hold`; FRESH seeds 3001-3080, 80 pages each done both ways, 160 trials, none broke; one run)

| | now | with it | paired, exact sign test |
|---|---|---|---|
| Asked-for name, place and guest right | 72 of 175 (41%) | **122 of 175 (70%)** | better on 36 pages, worse on 1, p < 0.0001 |
| Name | 51 of 80 | **77 of 80** | |
| Guest | 10 of 39 | **30 of 39** | |
| Place | 11 of 56 | 15 of 56 | |
| Event saved | 62 of 80 | **77 of 80** | better on 15, worse on 0, p = 0.0001 |
| Whole event exactly right | 13 of 80 (16%) | **24 of 80 (30%)** | better on 11, worse on 0, p = 0.001 |
| Form lost | 0 | 0 | |

No falsifier is met, and the gain is where the count predicted (the guest). Limits as registered: one page family, box beliefs are memory of it (in both arms), one run, one small model. The place barely moves: that is the reading of the request, a different position.

## SYN at Ground, at the utterance: which phrase is the place (place-PREREG.md, stamp 45f204f8; `placeOf` in read-request.mjs; 2026-12-16)

Low: every phrase a preposition introduces could be the place, whole. High: the sentence decides. No list of place words.

Test 1, 24 sentences written and sealed before the fix existed: right on **17 against 13**, a place invented on 1 of 8 placeless sentences against 2. The seven misses are kept untouched.
Test 2, whole task, FRESH seeds 3101-3180, 80 pages each done both ways, 160 trials, none broke:

| | without | with it | paired, exact sign test |
|---|---|---|---|
| Place right | 17 of 54 (31%) | **38 of 54 (70%)** | better on 21 pages, worse on 0 |
| Name / guest | 77 of 80 / 32 of 39 | 77 of 80 / 32 of 39 | unchanged |
| All asked parts right | 126 of 173 (73%) | **147 of 173 (85%)** | better on 21, worse on 0 |
| Event saved | 77 of 80 | 77 of 80 | |
| Whole event exactly right | 29 of 80 (36%) | **49 of 80 (61%)** | better on 20, worse on 0 |

No falsifier is met. Limits as registered: the sentences are mine and English; one page family; one run.

## The third axis, this one or its kind (kind-axis-PREREG.md, stamp 58f47322; 2026-12-16)

The owner's cube: Aristotle x Wilber. Same learner (naive Bayes, no model), same 30 training pages per arm, six skins each held out once, FRESH.

| | this one | its kind | chance |
|---|---|---|---|
| Place box, home | 100% | 100% | 21% |
| Place box, new skin, words seen | 74% | **100%** | 21% |
| Place box, new skin, words never seen | 87% | 84% | 21% |
| Save button, home | 100% | 100% | 22% |
| Save button, new skin, words seen | 80% | **98%** | 21% |
| Save button, new skin, words never seen | 73% | 71% | 21% |

K1, K2, K3 hold. **K4 fails on both targets.** As registered: what looked like knowledge of the kind was a longer list of this-ones, and the axis is NOT shown here. Seeing five other skins taught the vocabulary ("Where", "Create") and nothing that reached "Venue" or "Schedule it". Not tested: a learner that has the tie between the words (hyperlexicon), which is the obvious next hypothesis and is only a hypothesis.

## The four causes: take each away (causes-PREREG.md, stamp 44b9f8b2; 2026-12-16)

FRESH seeds 3301-3360, 60 pages x 4 arms paired, plus 80 fake saves whose toast quotes the name (seeds 3201-3240, REUSED). 320 episodes, none broke. Failures read from the page's store.

| Taken away | misplaced a value | stalled | wrong event |
|---|---|---|---|
| nothing | 3 of 60 | 2 of 60 | 0 |
| material | **25 of 60** | 11 of 60 | 20 |
| efficient | 0 of 60 (17 stored) | **43 of 60** | 0 |
| final (wrong one) | 3 of 60 | 2 of 60 | **58 of 58 stored** |

Formal, on 80 fake saves with the toast up and saying the name: without it she says done **80 of 80**, with it **0 of 80**; with it she still says done on 58 of 58 real saves. (This also meets the chatbot agent's echo falsifier: clear.mjs's count judge alone does not fill NUL at Figure; the form judge does.)

P1, P2, P3, P4 all hold. **Not yet called shown:** the chatbot agent's P5, a random removal matched in size, has not run; the removals differ in size.

## Look it up (lookup-PREREG.md, stamp d3f5bbf4; 2026-12-16)

Same re-skin test, fresh seeds from 9000, every label word expanded with its Wiktionary definitions. New words: place box 83% -> **35%** (wrong dictionary 43%), save button 73% -> **13%** (wrong dictionary 99%, so that number is noise). **L1 is false: looking it up this way is much worse than not.** Every sense of every word went in unselected ("save" brings baseball and wrestling). Untested hypothesis: the lookup needs a question to choose the sense ("can Union Station be a venue?"), not a bag of definitions.

## Look it up with a stance: only the DMDs for this purpose (dmd-PREREG.md, stamp fa8f2dc3; addendum 4cea22bc; 2026-12-16)

A definition word is taken only if it is in the definitions of at least two different words that have served this purpose AND falls on right answers more than a permutation null. Only never-seen words are looked up. For the place box the DMDs came out as `place` in all six folds (with `the`, `that`, usually `act`, which the null did not stop).

| Place box, never-seen words | no lookup | whole dictionary | with a stance | wrong dictionary, same stance |
|---|---|---|---|---|
| only the place box is unfamiliar (8 words, seeds 13000, FRESH) | 84% | 33% | **93%** | 91% |
| every box is unfamiliar (seeds 17000, FRESH) | 55% | 41% | **42%** | 55% |

D1, D2, D4, D5 hold. **D3 and D6 fail**: the first gain was mostly elimination (the only stranger on the page), and with that removed the stance does not beat no lookup.

EXPLORATORY, read after: the second row splits by whether the word's definition says "place". Says it early: Venue 56 -> 75, Locale 60 -> 90, Destination 65 -> 88. Never says it: Address 50 -> 25, Spot 46 -> 10, Whereabouts 45 -> 12. (Place itself 58 -> 13 and Site 64 -> 26 say it in a later or self-referring sense.) Hypothesis: a definition that is silent is being counted as a no. To test: silence = still unknown, look once more. Not run.
