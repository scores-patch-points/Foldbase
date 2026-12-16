# Do the first two cells make her better at the job? (2026-12-15)

The owner's question, "we getting better?", and the rule agreed with them: after a cell is built, wire it in and run the whole task with and without it on fresh pages.

**What is wired (doer.fillDialog, option `cells`, off by default).**
- NUL at Ground (`untouched.mjs`): before each press she takes the ground. If the window is still open after it, the page has changed, and the boxes on it are a set she has not seen before, the form has moved on: the labels she already tried become available again. (Today a label once pressed is never pressed again, so a second "Next" is impossible.)
- SIG at Ground (`settle.mjs`'s act): the driver recognises folds marked by a triangle or a plus; and if a part she was asked for (name, place, guest) is in no box after she has opened every tab and fold, she asks the small model once, for that set of boxes, which button would show more of the form, with "none" allowed, and presses that before asking which button saves.

**Arms.** without: her as she is now, and tabs and folds recognised only as before the SIG fix. ground: NUL only. both: NUL and SIG. Everything else identical: the small model (memoised, temperature 0), Panini's reading, button beliefs from `harness-trace.jsonl`, box beliefs from `seeing-results*.jsonl`. Attempts are capped at 14 in all three arms (8 until today; a form with steps needs more), a typed number.

**Test.** `shapeshift-harness-5c29.html`, seeds 2901-2960 (fresh), trap none, layout chosen by the page. 60 pages, each run by all three arms.
**Scored by the page's store and the answer it holds.** Saved; exactly right (all of title, date, start, end, place, guest, repeat); form lost (closed with nothing stored); asked parts left out (of the name, place and guest that the task asks for, how many are not in the stored event; a page with nothing stored counts all of them). By layout. Paired: on how many pages one arm is right where the other is not.

**Falsifiers.** 1. both gets no more events exactly right than without. 2. both leaves out as many asked parts as without, or more. 3. both loses more forms than without (the cells cost her something). 4. ground saves no more events on step forms (wizard) than without (the second Next was not the obstacle).

**Limits, stated before.** One page family, one run, one machine, one small model; her date and time reading is untouched and caps "exactly right"; 60 pages can separate only a large effect on that measure.
