# Changed world, again, with a decision that samples (2026-12-15)

Diagnosis of shape-PREREG.md's changed-world test (see PLAN.md): her beliefs moved (held to contested, 28 logged changes) but the choice never followed, because a contested belief hands the choice to the small model, which picks by the word; and she never tried the buttons she had refused, which were the ones that now saved.

**Test** (seeds 1701-1730 as fresh pages, the same swap of the saver's label with the dismisser's label from page 1716, everything else as in shape-PREREG.md). Arms:
- fixed: beliefs from the past only (control).
- revising: as before (each press weighed by Penelope's test; refused buttons tried again only when nothing else is left).
- sampling: for each button on the page, the saved and failed outcomes she has seen (the past's and this run's) give a Dirichlet over {saved, failed}, one pseudo-count each (the same declaration Penelope makes); one draw is taken from each and the highest is pressed. No button is ruled out, so one she doubts is still tried in proportion to how unsure she is. The draws come from a seeded generator (seed 5). No rate is typed in. If she has seen nothing about any button on the page, the small model chooses as before.

Logged: every try (REC), each press as a figure (SIG) and what it did to her belief about that button, from and to, as a change (REC at Pattern depth) pointing at the figure.
Score: saved, exactly right and form lost, before and after the change; the first press after the change; whether she tried a button that used to dismiss (Cancel, Close, Discard, Never mind).
Falsifier: sampling saves no more events after the change than revising. Also reported: what exploring costs before the change (sampling against fixed).
Limits, stated before: the swap is a crude change of the world (labels only); 15 pages after the change; one run, one seed of draws, one machine; the draws are random, so another seed could differ; the seeds 1701-1730 are fresh, but fixed and revising repeat the earlier design, not the earlier pages.
