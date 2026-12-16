# Which phrase is the place: possibility from below, probability from above, in the sentence (2026-12-16)

Chosen by a count (why-run.mjs, seeds 3001-3080, REUSED, with cells.hold): of 56 asked-for places 15 were right and 34 were misread from the request before the page was touched. The misreadings: "Pier 9" read "9" (the marked word without its phrase), "Public Library" read "Library", "Room 4B" read "Tue" (a date carries the same mark and comes first), "Union Station" read "" (no mark at all).

**What is built.** Low: every phrase that a preposition introduces could be a place, taken whole from the reader's rows (up to the next punctuation, preposition or verb), outside the quoted name. High: the sentence decides: a phrase that is a time or a date (a clock form, a token marked as a time, a head with a date apposed, a weekday or month as the reader tags it where the reader says so) is not the place; among what is left, one that carries the reader's location mark is taken, else the only or last one; with none left, no place. No list of place words.

**Test 1, wordings it was not built from.** `place-wordings.json`, 24 sentences written before the fix was written and before either reading was run on them, 16 with a place and 8 without (sha256 f39d4091be2af7faa18f256e129f76d8b035e49c9cc6e2eff97a7c1400bd2419). Scored: exact match of the place, and places invented where there is none. Both readings, same sentences.
**Test 2, the whole task.** `shapeshift-harness-5c29.html`, seeds 3101-3180 (fresh), 80 pages, each done twice: as she is now (both Ground cells and cells.hold), and the same with the new reading of the place. Paired, exact sign tests.

**Falsifiers.** 1. On the unseen wordings the new reading is right on no more sentences than the old. 2. It invents a place on more placeless sentences than the old. 3. On the fresh pages it gets no more places right. 4. On the fresh pages the name or the guest gets worse by more than chance would explain.

**Limits.** The 24 sentences are mine and English. The fix was chosen looking at four failures from the test page. One run, one machine.
