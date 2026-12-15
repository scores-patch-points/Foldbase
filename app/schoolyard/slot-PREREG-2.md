# Which date box is meant, round 2: witnessed word relations (2026-12-14, written before the reader)

Cases: `slot-cases-fresh.json` (24, FRESH: written by a separate agent told nothing of the method; not read by the builder
before the one run). Tuning only on the 22 cases already seen (round 1's DEV and HELD-OUT, now both DEV). One scoring of
FRESH; a second is REUSED.

Reader: the Panini role reader (`rowsOfWithPaniniRoles`), not the plain grammar.
A slot word is tied to a request word only by a WITNESS:
  1. the same lemma, or
  2. a hyperlexicon link between them that is not a translation, or
  3. one word's hyperlexicon gloss, read by the same reader, contains the other.
An embedder (local nomic-embed-text) may only NOMINATE which pairs to look for a witness for, and the order. Its closeness
is never a verdict (CLAUDE.md rule 12; archive 31: it keeps a negated sentence as the nearest neighbour of its original).
Web search: only through the repo's one egress door, sending word pairs and never the person's sentence. If that door is not
available the tier is a typed gap, recorded on every row.
A word under a negation the reader marks is never counted as confirming.
Penelope's `judge` gives the verdict; no model judges sameness.
Every reading, nomination, witness and verdict is one pharos entry, `of` what it read.

Arms: STRICT and ONE-CONFIRMED as in slot-PREREG.md, and ROUND-1 (same lemma only) on the same cases.
Counted: RIGHT, WRONG WRITE, NEEDLESS ASK.
Falsifiers: witnesses add no right answers over ROUND-1 on FRESH; or they add more wrong writes than right answers.
