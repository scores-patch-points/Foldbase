# Possibility from below, probability from above: which box takes what (2026-12-15)

Chosen by the count in PLAN.md: of 136 asked-for parts, 40 (30%) were typed into the wrong box, 27 of them before the right box had appeared. The owner's law: low is possibility, high is probability.

**What is wired (doer.fillDialog, `cells.hold`, off by default).** Two capacities, one at each level.
- Low, SIG Figure at the field: a box could hold a part (`yes`) if she has seen that box take it, or its label or shape reads as it (Panini's marks, as in box-choose.mjs); it cannot (`no`) if she has seen it refuse the part, or it is held or reads as a box for another part; else `unknown`.
- High, SYN Figure at the record: a part is typed only into a box that could hold it, chosen among those as before. With none, the part stays open (so SIG Ground keeps asking where it goes and NUL Ground brings the next step). Only when she is about to press a button she holds to be the one that saves, so the form has shown what it will, does she place what is still open, among the boxes that have not said no.

**Arms.** now: both Ground cells wired, as in whole-PREREG.md. hold: the same plus `cells.hold`. Nothing else differs. In both, the request is read with `fresh-request.mjs` and the page's own redesign buttons are hidden.
**Test.** `shapeshift-harness-5c29.html`, seeds 3001-3080 (fresh), trap none, 80 pages, each done by both arms.
**Scored.** Primary: asked-for name, place and guest that are right in the stored event, of all asked (nothing stored counts as none right). Also: saved, exactly right, form lost, by part. Paired by page: pages where an arm gets more parts right, exact two-sided sign test.

**Falsifiers.** 1. hold gets no more asked parts right than now. 2. The gain is not in the guest, where the count predicts most of it. 3. hold saves fewer events than now by more than the pages it gains on (holding back costs her the save). 4. hold loses more forms than now.

**Limits, stated before.** The count that chose this used pages 2901-2960; the test pages are fresh, the page family is the same. Box beliefs are memory of this family. Misread places and unsaved events are untouched, which caps the gain. One run, one machine, one small model.
