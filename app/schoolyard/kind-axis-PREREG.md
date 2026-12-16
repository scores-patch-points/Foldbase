# The third axis: this one, or its kind (2026-12-16)

The owner's cube: Aristotle's two axes (inside/outside, possible/actual) crossed with Wilber's individual/collective. Claim under test: what is learned from this one breaks when the thing is re-skinned, and what is learned from its kind survives. Tested on the two causes that can be learned from instances here: material (which box takes the place) and efficient (which button saves).

**No language model.** `shapeshift-harness-5c29.html`, dialog layout, no traps. One learner for both arms: naive Bayes over what can be read off a candidate (words of its label, placeholder or text; tag; class names; whether it is filled with a colour, and whether it is the most coloured; first/last; place in the order), picking the highest-scoring candidate on the page. Truth is the page's own field key and its own save word.

**Arms, same learner, same 30 training pages each.**
- THIS ONE: 30 visits to one skin with one set of words (layout re-rolled each visit).
- ITS KIND: 30 pages from the five skins that are not the test skin, words drawn from the pools minus one held-out word each.
Six folds, each skin held out once; THIS ONE's home skin is the next skin in the list.

**Tested on.** home: THIS ONE's skin and words, 30 pages. re-skin: the held-out skin, words seen by ITS KIND, 60 pages. new words: the held-out skin AND words neither arm has seen ("Venue" for the place, "Schedule it" for save), 60 pages. Per fold; reported summed over folds, with chance (1/candidates).

**Predictions, sealed.**
- K1. At home THIS ONE is at least 90% on both targets (else the learner is too weak to say anything).
- K2. On re-skin THIS ONE drops by at least 25 points from home on at least one target.
- K3. On re-skin ITS KIND beats THIS ONE on both targets.
- K4. On new words ITS KIND still beats THIS ONE on both targets. This is the one that matters: with seen words, ITS KIND could win by having memorised the vocabulary, which is not knowing a kind.

**Falsifiers.** K3 false: the axis is decoration here. K3 true and K4 false: what looked like knowledge of the kind was a longer list of this-ones, and the axis is not shown. K1 false: no verdict.

**Limits.** One generated page family, six skins, word pools of 3-5. A learner, not Prentice. Formal and final are not tested by this.
