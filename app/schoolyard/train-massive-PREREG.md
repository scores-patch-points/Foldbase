# Training 1: learning to read requests from its own lessons (MASSIVE 1.1)

Written before the learner was scored. A change after results are seen goes in an erratum at the bottom.

## Question
With no model: can the agent learn, from lessons, which button a request in any of 52 locales asks for, with or without
typos?

## Learner (`traces.mjs`)
Each lesson leaves a trace from every word and every three-character piece of the request to the right button. To read a
request it takes, of all the buttons it has ever been taught, the one the traces make most likely (naive Bayes). If that
button is on the page it presses it; if not, it presses nothing. Smoothing 0.1 is typed in (a typed gap, rule 13).

## Lessons
MASSIVE **train** partition, all 52 locales, shuffled with seed 20261215, first 100,000. **Tutored:** after each guess
it is told the right button. A real web page does not do that. Test stays sealed.

## Probe
Exam 1's **dev** items exactly (1040 clean, 1040 with typos), never taught: MASSIVE keeps each request in one partition
in every locale. Scored at 0, 100, 300, 1000, 3000, 10000, 30000 and 100000 lessons. Label of every number: **DEV**.
Measures as in `exam-massive-PREREG.md`: found (random press 0.125), wrong, held back.
Beside it, on the same lessons: what the agent's present memory (the same words, the same button) would score.

## What would refute what
- "It learns": found at 100,000 lessons not above 0.125 by more than the 95% interval.
- "It reads better than what we have": found not above the hyperlexicon's 0.165, or the small model's once that run ends.
- "Three-character pieces carry it through typos": found with typos below half of found without.
