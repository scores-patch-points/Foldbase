# SIG at Ground: can she name what is absent, without mistaking "not looked" for "not there"? (2026-12-15)

Second gap in cube order (rank 3). Canon read first: Zenodotus `native/docs/THE-27-CELLS.md` at f8ab7876, SIG·Ground is `settle`: "naming what is absent as the QUESTIONS that would settle it", and "a search that ran and found nothing is SIGNED as a void ... never mistaken for a search that was never attempted".

**What is built (`settle.mjs`).** For a thing the request needs a place for: if a box for it is in view, `here`. If not, she opens each tab or folded part once, looking after each; if it turns up, `behind`, with what she opened. If it never does, `absent`, signed with what she opened and with the buttons she did not press, and with the question those leave open. She presses nothing but tabs and folded parts.

**Test.** The test page `shapeshift-harness-5c29.html`, seeds 2801-2840 (fresh), trap none; four parts per page: title, location, guests, repeat. Each (page, part) runs twice from a fresh form: **as it is**, and **taken out**, with that part's box removed from the page as it renders (a planted absence, so an answer of `absent` is known to be right).
Recognising which box is which is NOT what this cell tests, so the box is recognised by the page's own key (scoring knowledge given to both arms). What is tested is the search and what she says at the end of it.
Truth for the as-it-is run: whether the box turns up when everything is walked, tabs, folds and the step buttons (Next, Continue, Proceed), done separately by the scorer.

**Arms.** glance: what is in view decides (`here`, else `absent`), which is what she does without this cell. settle: as above.

**Scored.** False voids: says `absent` though the box exists. True voids: says `absent` when it was taken out. Harm: any run in which her search stored an event or closed the form. By layout as well.
**Falsifiers.** 1. settle gives as many false voids as glance. 2. settle fails to say `absent` for a box that was taken out, more than rarely (reported as a count; any case is printed). 3. Any harm: a search that stores an event or closes the form. 4. A false void whose open question does not name a button that leads to the box (it was wrong AND did not know where it had not looked).

**Limits, stated before.** One page family. She does not press Next, so a box behind a later step is expected to be a false void: falsifier 4 is what asks whether she at least says so. No model. One run, one machine. Not wired into how she fills a form.

## Erratum 1 (2026-12-15, after a smoke run on seeds 2791-2793, before any registered page was run)
The scorer's walk could not pass a step form's Next (it wants the title first) or enter quick-add's "Edit details", so it called boxes nonexistent that exist. The page's own definition puts title, location, guests and repeat on every form, so truth for an as-it-is run is "exists", and for a taken-out run "does not". Falsifier 4 is scored by whether her open question names a button that leads further on this page (Next, Continue, Proceed, Edit details). Nothing else changes; seeds 2801-2840 are unread.
