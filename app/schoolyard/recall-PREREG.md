# Recall (2026-12-14, written before box-choose.mjs and recall-run.mjs)

Task: put name, place and guest in the right box (the items of boxes-PREREG.md). Choosing order: the reading; where it
holds back, the model. (Chosen after seeing boxes-results.jsonl, so it must hold on new pages.)
Recall: each tried box is filed in the pharos log under what was sought, the box's own label and placeholder, and the
site, with right or wrong. Before choosing, standing entries are looked up: same site and label first, then label alone.
A box whose latest entry for this part is wrong is not offered; one whose latest entry is right is nominated first.
Training: seeds 541–580, with the page's truth told after each try (a tutor). Test: seeds 601–640, never loaded, no
feedback, one run. Arms on the same test items: MODEL; COMBINED (no recall); RECALL; SHUFFLED (the same entries with
their right/wrong marks permuted among them, 20 permutations, mean).
Counted: right, wrong, held; and REPEATED = a wrong choice already made in training (same part, same label).
Falsifiers: RECALL is not right more often than COMBINED; or not more often than SHUFFLED.
Limit, stated: the page draws labels from short lists, so test labels have mostly been seen: this measures memory, not
generalisation to unseen wordings.
