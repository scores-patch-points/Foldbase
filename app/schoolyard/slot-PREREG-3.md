# Which date box is meant, round 3: witnesses from Zenodotus sentences (2026-12-14, written before the miner)

Cases: `slot-cases-fresh2.json` (24, FRESH: written by a separate agent told nothing of the method; not read by the builder
before the one run). Tuning only on the 46 cases already seen. One scoring of FRESH; a second is REUSED.

Added to round 2: for a slot word and a request word with no witness, every `.txt` under Zenodotus's numbered folders is
searched for sentences holding both. A sentence is a WITNESS only when the Pāṇini rows link the two words:
  appos: one is in apposition to the other (also through the noun "date": "date of birth (DOB)"), or
  copula: one is the subject of a copular clause whose predicate is the other.
Sharing a sentence is never a witness. At most 40 sentences are read per pair (a typed number: a declared gap), the
shortest first (a definition is short). The embedder is not used to choose sentences.

Arms on the same cases: ROUND-2 (no mined witnesses) and ROUND-3, each STRICT and ONE-CONFIRMED.
Falsifiers: ROUND-3 adds no right answer over ROUND-2 on FRESH; or what it adds includes more wrong writes than right
answers. Every mined witness is printed with its sentence so it can be checked by eye.
