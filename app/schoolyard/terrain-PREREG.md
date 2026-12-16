# Kinds of button induced from what pressing them does, for a stated errand (2026-12-15)

Prior art (prior-art skill): `terrainInduction` (Kanada), Zenodotus `native/kernel/terrain-induction.js` at f8ab7876, "a category is induced from what its members share, against a null, with nothing declared in advance", for the units of any terrain. Read: terrainEvidence, createTerrainInductionIndex, terrainInductionCandidates. Typed gap found while reading: the module has no for-whom, perspective or giver parameter; a kind is for someone only through which evidence is handed in. Features without a `sequencePosition` are silently dropped (found by running it).

**Data.** The consequence probe (consequence-PREREG.md, erratum 1: seeds 2101-2124, two phases, swap in the second), as it stands when the probe ends. One entity per press, `label@phase#seed`; the label is only part of its name and is never a feature. Each consequence is one feature (`stored`, `window`, `error`, `buttons`, `afterbuttons`) with the press's order as its sequencePosition and the probe's phase and seed as its witness.

**Two for-whoms, declared, written into every log entry, and each a different set of consequences handed in.**
- A, the errand "get this event saved": stored, window, error, buttons, afterbuttons.
- B, the errand "see more of the form": window, buttons, afterbuttons (what happens to the form; nothing about what is stored).
Same presses, different evidence, so different kinds are expected if a kind is for someone.

**Instrument.** terrainInduction with its own defaults, nothing tuned (including its default neighbour count of 16, which caps a kind at 17 members; reported). Its kinds have the standing the module gives them: `structural_kind_hypothesis`, not admitted; I report that standing and do not promote it.

**Control.** For each for-whom the consequence vectors are dealt across the presses at random (seed 5), so each press keeps its name and role and loses its consequences, and the whole induction is run again.

**Measured, for each for-whom and for the control** (roles from the harness's marker of which button was swapped, scoring only):
1. How many kinds, their sizes, and each one's observed cohesion against its own null threshold.
2. Role purity: of the presses in a kind, how many have that kind's majority role; and how many presses are in no kind.
3. Rename: let K* be the kind holding most pre-swap savers; the share of post-swap savers (they carry a dismissing label) that are in K*.
4. Collision: the share of post-swap presses carrying a saving label (now dismissers) that are in K*.
5. Relativity: of the (saver, dismisser) pairs in the same phase that are in one kind, the share under A and under B.
6. Transfer: every second label in sorted order is held out; kinds are induced on the other presses only; each held-out press is placed in the kind whose signatures it matches best (ties undecided); the share placed in a kind whose majority role is its own, against the share a guess of the commonest role gets.
The name rule scores by construction: a label is the same kind as itself, so rename 0, collision 100%, and an unseen label cannot be placed.

**Falsifiers.** 1. Under A the control forms kinds that are as pure as the real ones. 2. Under A, rename is no higher than collision. 3. Relativity: the share of (saver, dismisser) pairs together is the same under A and B. 4. Transfer is no better than the commonest-role guess, or no better than the control's.

**Limits, stated before.** One page family and its few labels, 24 pages a phase; a kind here is a piece of a class because of the neighbour cap; the kinds are hypotheses, not admitted; the held-out split is by every second label, a declared rule; the placement rule is mine; one run, one machine. A pass shows consequence-defined kinds pool across names for this errand on this family, not on websites.

Logged: each kind (DEF at Ground, with the for-whom, its members and cohesion), and each test's result as a check (EVA at Pattern depth) against the expectation "the same label is the same kind".

## Erratum 1 (2026-12-15, after reading the first run, which is kept in the scratchpad and discarded)
The first run's control was not a control. (a) My rename and collision measures counted presses that were in no kind as if they were in the saver kind whenever no saver kind had formed (the shuffled run read 100% rename); fixed: no saver kind means nothing is in it. (b) The module reads not only a press's consequences but its place in the sequence and its witness, so dealing only the consequences left the method's other input intact and role purity survived the shuffle (88%); the control now also deals the sequence positions and the witnesses (seeds 6 and 7), and both controls are reported, the old one labelled "consequences only". The measures, kinds and falsifiers are unchanged. The first run's real-arm numbers are unaffected by (a) and (b) and are repeated in the second.
