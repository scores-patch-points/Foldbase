# Does a button's identity survive a change of its name? (2026-12-15)

Prior art read first (prior-art skill, 2026-12-15): the suite's holographic identity test, `makeSameBeing` in Zenodotus `native/adapters/text/corpus-identity.js` (read at f8ab7876; only its tests, atom-world.js and an unimported organ call it, so it is not on a live path), says a shared name only nominates a pair and the universe folded on the two decides, against a null the material supplies. The archive's survey (workspace-notes-2026-11-30/PRIOR-ATTEMPTS-shape-identity.md) found no earlier test that identifies a thing from relationships alone on real data, and its nearest case (code functions across versions) failed because the relabelled control said "same" as often. Its rules are kept here: a planted true pair is shown found first; a shuffled control destroys what the method uses and the whole search is re-run on it; undecided is counted.

**Pages.** The test page's dialog, seeds 2001-2100, trap none. Phase pre: as it is. Phase post: the same seeds with the swap installed (on each page the saving button and the dismissing button exchange labels; handlers unchanged). For every button in the window she can press: one occurrence, described only from what is perceivable (below). The harness's roles (saver, dismisser) are read for scoring only and are never in a feature.

**Nodes.** One node per label and phase (`Save@pre`, `Cancel@post`, ...), pooling its occurrences across layouts. A node needs 3 occurrences (the instrument's own declared minimum); fewer is a typed gap.

**Features (declared by me; another set could differ).**
- S, structure: rank from each end of the window's visual order, how many buttons, background colour, font weight, border, tag, rank by width, the neighbours' styles, how many boxes the window holds.
- N, names: the labels of the neighbouring buttons (never its own label).
- O, own name: its own label only (the baseline in which a name is the identity).
- SN: S and N together.

**Instrument.** `makeSameBeing()` with its own declared IDENTITY_PARAMS (draws 199, alpha 0.05, seed 20261014, minOccurrences 3); nothing tuned. No facts are handed to it, so exclusion is reported as "no_functional_relation_declared".

**Pairs and truth (truth from the harness, scoring only).**
- planted: one node split into its even and odd occurrences: the same being (the instrument must find this in S first, or nothing below is read).
- rename: a saver's old label before the swap against a label that now sits on a saver after it (`Save@pre` against `Cancel@post`): the same kind of button under a new name. Scored as "same".
- collision: the same label before and after (`Save@pre` against `Save@post`): the name kept, the button changed. Scored as "not the same".
- decoy: a saver against a dismisser in one phase: not the same.
Each pair gets one of same, not the same, or undecided (needs deeper reading), and undecided is reported beside every rate.

**Control.** Each arm is run again with the features shuffled across occurrences within a phase (nodes unchanged), and every judgement is made again on it.

**Falsifiers (any one stands against identity from relationships here).**
1. S does not find the planted pairs.
2. S calls the rename pairs "same" no more often than its own shuffled control does.
3. S calls the collision pairs "same" as often as it calls the rename pairs.
4. O (the name) does as well as S on rename and collision together.
The pooled labels, the first window only, the features chosen by me, and one page set are all limits: a pass shows this instrument can tell a renamed button from a changed one on this page family, not that it can on websites.

Logged: each occurrence is a figure (SIG), each pair's expectation ("the same name is the same thing") is written as a DEF before its verdict, and the verdict is checked against it (EVA at Pattern depth).

## Erratum 1 (2026-12-15, after a 30-page smoke test, before the real run)
The smoke test (seeds 2001-2030, 148 occurrences a phase, only to check the code ran) returned "idle" for every structure-only judgement: the instrument judges a thing by its effect on the other nodes NAMED around it (its features that name nodes), so attributes alone cannot carry weight. The arms are redefined to what it can read, and the instrument and everything else are unchanged. The smoke results are not scored and are discarded.
- V: the button's own perceivable structure, as predicates (the old S).
- W: the other buttons in the same window, named as the nodes they are (`label@phase`): the relationships.
- VW: both.
- O is no longer run through the instrument: it is the name rule (the same label is the same thing, a different label is not), scored by construction: planted same, rename not-same, collision same, decoy not-same.
Falsifier 1 now reads: VW or W finds the planted pairs; 2: that arm calls the rename pairs "same" more than its own shuffled control; 3: it calls the collision pairs "same" less often than the rename pairs; 4: it beats the name rule on rename and collision together, which the name rule gets wrong by construction.
Naming the other buttons by label means the swap also renames the swapped button's neighbour; the other buttons in the window are not swapped, so they stay stable. That is the relationship this tests.

## Erratum 2 (2026-12-15, after the real run, before reading it)
My first tally counted every verdict that was not "same" as "not the same". The instrument gives three kinds: bound (same), contradicted (not the same), and unbound (idle, no positive evidence, too thin), and the third is undecided, which the registration said would be reported beside every rate. The same saved occurrences (no new collection, instrument unchanged) were judged again by `identity-judge.mjs` with the verdicts read as the instrument gives them. The first table is discarded. Both runs are on the same data, so the second is the one read.
