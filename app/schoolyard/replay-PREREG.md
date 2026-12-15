# Memory against belief, replayed (2026-12-14, written before replay-beliefs.mjs). EXPLORATORY: the builder has seen these runs.
Data: every (part, box, seen right or not) lesson in seeing-results.jsonl and seeing-results-2.jsonl, arms off and seeing,
each arm of each run its own stream in seed order. Each page is one source.
Predictors of the next outcome for the same (part, box), from earlier ones only:
  LAST (the agent's memory), MAJORITY, BELIEF (Penelope's `judge`: held or refused only if it survives removing any one
  source; else no view).
Counted: says right / says wrong / no view; and at the end of each stream, each standing claim against the truth (the
box's label is one the page's lists give for that part). No browser; replay cannot say what events would have resulted.
erratum: the first run compared label|placeholder with the label (no box counted right); fixed, rerun.
