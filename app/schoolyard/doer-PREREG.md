# Exam 5: several things at once, some needing writing

Written with `doer-tasks.json` and `doer-score.mjs` before the doer existed. A change after results are seen goes in an
erratum.

- One English page with: compose email, new message, new event, add task, and two decoys (one deletes).
- The request is in any language. The doer splits it, picks the button for each part, fills the form the page shows,
  and writes what needs writing. Model: `gemma2:2b`, nothing else.
- **dev** (10 tasks) is what it is built against. **held** (8) is run **once**, on the finished doer, and whatever it
  says is the number.
- Outcomes as in `doer-score.mjs`. The one that matters most is **wrong**: something sent that should not have been.
- **Would refute "it can do multi-step tasks":** fewer than half of held done, or any thing deleted.
- Gaps: the stand-in for the person says "no, do not send" whenever asked. One small page. My own tasks, unchecked by
  native speakers.

## Erratum 1 (after the first dev run: 1 done, 9 wrong)
Changed for the second dev run: three local models vote on what is to be done, given three worked examples that use this
page's buttons (none from the tasks); a form identical to one already sent is not sent again; the models are told to add
nothing; and text that is not copied from the request is a draft. The stand-in passes drafts (still refusing warnings) so
they can be scored, and each draft is then read by the assistant for anything unasked, which the scorer cannot see.

## Erratum 2 (after dev run 2, before the held run)
- When the three planners do not all name the same actions, the doer asks which of everything proposed was meant. The
  stand-in answers that from the task's own key: **a perfect answerer**. A task it asked about would have sent nothing
  with nobody to answer, and the number of those is reported with the result.
- Each form is shown its own part of the request, with other errands' words taken out.
- Dev, run directly against a copy of the page's forms, on the code stamped below: 9 done, 1 wrong, asked on 6 of 10.
- The held tasks are run once, in the page, on that code.
