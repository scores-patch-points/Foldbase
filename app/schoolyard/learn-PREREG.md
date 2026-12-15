# The learning loop (2026-12-14, written before learn.mjs)

Loop: attempt → grade → induce KINDS OF MISTAKE from the attempts' own traces → next time, hold back on an attempt of
such a kind → test on errands it has not learned from.

- An attempt: a picker (words, or Pāṇini reader) on a saved page; its trace is a set of observed marks of the press.
- Kinds: `characteristicSetKinds` (Zenodotus kernel, its own shuffled null). A kind is a KIND OF MISTAKE only if its
  members are wrong more often than shuffling the outcomes over attempts gives, correcting for the number of kinds
  (the largest group statistic of each shuffle). draws 999, alpha 0.05, seed fixed: typed, declared.
- No kind is written by hand. If none is licensed, the agent has learned nothing, and the report says so.

Train: the errands already seen (realweb.mjs's 12, realweb-errands-fresh.json). Test: realweb-errands-fresh2.json (18,
6 with no right link), unread by the builder, scored once. Arms: each picker BEFORE and AFTER learning; grade.mjs grades.
Falsifiers: AFTER does not cut wrong presses on the test; or it loses more right presses than the wrong ones it removes.
