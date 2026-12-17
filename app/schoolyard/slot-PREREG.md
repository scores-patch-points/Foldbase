# Which date box is meant: pre-registration (2026-12-14, written before the reader)

Cases: `slot-cases-dev.json` (10, DEV, written by the builder) and `slot-cases-held.json` (12, HELD-OUT, written by a separate
agent told nothing of the method; the builder does not read them before the one scoring run). A second scoring is REUSED.

Each date slot is judged against the request by Penelope's `judge` (equivalence.mjs) over the ladder in `date-field.eot`:
takes-a-day, time-of-an-act, time-of-this-act, page-answers (never decided here: nothing is saved).
The ladder is a draft, unratified.

Arms, same readings:
- STRICT: write a slot only if it alone is same up to time-of-this-act AND every rival is different at some rung.
- ONE-CONFIRMED: write a slot if it alone is same up to time-of-this-act, rivals undecided or not.
- BASELINE (computed from the current rule in doer.mjs, not run in a browser): every date box gets the day.

Counted per arm, per split: RIGHT (wrote the gold slot, or asked where gold is "ask"), WRONG WRITE (a day written into a
non-gold slot), NEEDLESS ASK (asked where a gold slot exists). WRONG WRITE is the error that matters.

Falsifiers: ONE-CONFIRMED has a wrong write on held-out, so silence cannot be passed over. STRICT asks on nearly every case
with two or more slots, so the reader cannot rule rivals out and is not usable as built.
