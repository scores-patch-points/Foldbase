# Holding back (2026-12-14, written before holdback.mjs)

Question: does a picker press only when its lead means something?
Pages: saved once as link lists (text, address) and reused, so arms see the same page. No clicks: a press is the link chosen.
Errands: DEV = realweb.mjs's 12 and realweb-errands-fresh.json (both seen). FRESH = realweb-errands-fresh2.json (18, of
which 6 have no right link; written by an agent told nothing of the method; not read by the builder before the one run).
Arms: ANY-words, ANY-reader (as run today), NULL-words, NULL-reader.
NULL rule: the best link's share of the errand's own weight must exceed what errands for OTHER sites get on the same
page: the 0.95 quantile of those (0.95 is typed: a declared gap). Reader arms count only the words the reader marks as
nouns, names, adjectives, numbers and verbs.
Counted: right press, wrong press, right hold (no right link existed), needless hold.
Falsifiers: NULL does not cut wrong presses on FRESH; or it loses more right presses than the wrong presses it removes.
On NULL-reader holds with two or more candidates, the model's nomination is recorded (never pressed) and scored.
