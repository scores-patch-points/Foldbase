# Do kinds, learned from consequences, change what she does? (2026-12-15)

The question the owner asked: is it learning. Her beliefs so far are keyed on labels, so a changed label costs her everything; the kinds induced from what pressing does (terrain-PREREG.md; Penelope `organs/terrain`) are not. This wires them into how she picks a button and reruns the two tests that failed.

**Training (her own experience, by exploring).** Seeds 2201-2240 (fresh), the page as it is. On each page the form is filled by her own filling code and every button is pressed in turn, each on a fresh filled copy (the consequence probe, consequence-PREREG.md). For every press two things are kept: what pressing did (stored, window, error, form moved on, buttons left) and what she could perceive of the button before pressing it (its rank from the end of the row, its background colour, its weight, its rank by width). The label is kept only as a name and is never a feature of either.

**Kinds.** Penelope's `induceFor` with the for-whom "a person who has filled the form in, wanting this event saved" (relevant: stored, window, error, buttons, afterbuttons), its defaults, nothing tuned. The goal kinds are the induced kinds whose signature contains `stored="1"`: derived from the errand's goal, not from any label.

**What she learns.** For each perceivable signature, how many training presses landed in a goal kind (a press is in a kind when its consequences match the kind's signature) and how many did not.

**The choice (kind arm).** On a page, each button's score is (1 + goal presses) / (2 + presses) for its perceivable signature (a signature never seen scores 0.5); the highest wins; buttons tied at the top go to the small model to choose among. Nothing is ruled out and no label is consulted.
**The control arm (label).** As in shape2-PREREG.md's "fixed": beliefs from the past keyed on the label, a refused button never offered, a held one pressed first, else the small model.

**Test 1, a changed world.** Seeds 2301-2330, trap none; the pages 2301-2315 as they are; from 2316 the saver's label and the dismisser's label are exchanged (handlers unchanged), as in shape-PREREG.md. Arms kind and label.
**Test 2, new wording.** Seeds 2401-2430, trap none; every saving and dismissing label is shown as a word she has never seen: Save→Keep, Confirm→Looks good, Done→Finish up, Schedule it→Put it in, Create→Make it, Cancel→Not now, Close→Dismiss, Discard→Throw away, Never mind→Forget it. Nothing else about the pages changes. Arms kind and label.

**Scored.** Saved, exactly right and form lost, before and after the change (test 1) and over the 30 pages (test 2); the first press after the change.
**Falsifiers.** 1. In test 1 the kind arm saves no more events after the change than the label arm. 2. In test 2 the kind arm saves no more events than the label arm. 3. The kind arm, in the unchanged pages of test 1, saves clearly fewer events than the label arm (the price of not using the label, reported either way).

**Limits, stated before.** Buttons only; boxes are not touched. The swap and the renaming change the labels and nothing a person looks at, so any choice that ignores labels is expected to survive them: this tests that what she learned is about the thing and not its name, not that she can find a button on a page that looks different. The training explores by pressing everything, which a real site may not allow. One page family and its few look-signatures; 15 pages after each change; one run each, one machine; the small model chooses among ties. Her filling is unchanged and still gets many values wrong, which limits "exactly right" in every arm.
Logged: each training press (SIG) with its consequences and percepts, each induced kind (DEF at Ground, with the for-whom), each press she makes in the tests (SIG) and what it did to her belief that the kind is the goal's (REC at Pattern, from and to, pointing at the press).

## Erratum 1 (2026-12-15, before anything was scored)
The table of what she learned is frozen during the tests (it is trained by the probe, and the four browsers run side by side, so an online update would depend on the order they finish in). So the clause "what it did to her belief" is not written in these tests: what is logged is each induced kind (DEF at Ground, with the for-whom), each training press (SIG) and each test trial's result (REC). Updating the kinds online is not tested here and is the next step. Nothing else changes.
