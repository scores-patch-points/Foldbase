# Identity of a button for the doer who wants the event saved (2026-12-15)

Follows identity-PREREG.md (its erratum 2 and the results in PLAN.md). Two things were wrong there: the for-whom was the library's default ("who is this?", a reader of text), and the features described the button (colour, rank, neighbours' names) and not what pressing it does. The owner's definition is "the same thing, for someone": here the someone is a person who has filled in the event and wants it saved, and what matters to them is the consequence of pressing a button.

**For-whom (declared).** The doer with the errand "get this event saved", who has filled the form in. It is written into every log entry of this test (`forWhom`) because the library's own forWhom field is a constant it does not let a caller change.

**Probe.** Seeds 2101-2136 (fresh), two phases as before (pre: the page as it is; post: the same seeds with the swap of the saver's and the dismisser's labels, handlers unchanged). For each page and each button in its window: a fresh copy of the page, the form filled by her own filling code (doer.fillDialog, with its model answers memoised and with the pressing of a button turned into a no-op, so the form is filled and still open), then that one button pressed. One occurrence per press.

**Features (consequences only; `relevant` accepts only these).** `v:stored:<n>` (events stored by the press), `v:window:<open|gone>`, `v:error:<yes|no>`, `v:buttons:<same|changed>` (the form moved on to something else), `v:afterbuttons:<0|1-3|4+>`. No colour, rank, tag, neighbour or label is a feature. The label is only the node's name.

**Nodes, pairs, truth, instrument, control.** As in identity-PREREG.md: one node per label and phase (3 occurrences minimum), `makeSameBeing` with its declared IDENTITY_PARAMS plus `relevant`; pairs planted / rename / collision / decoy; truth from the harness's marker of which button was swapped (scoring only); a shuffled control (features dealt across the occurrences of a phase) with the whole search re-run; the instrument's verdicts read as it gives them: bound = same, contradicted = not the same, unbound (idle, no positive evidence, too thin) = undecided, always reported beside the rates.
Planted pairs are reported twice: for nodes whose presses all had the same consequence (the savers and the dismissers) and for nodes whose consequences vary (the ones that open more of the form). A saver's twin cannot be told from the other savers by a for-whom to whom they are all the same, so a failure there is expected and is itself reported; the planted test the instrument must pass first is the varied one.

**Falsifiers.** 1. The planted pairs of varied nodes are not found: the instrument is not shown to work on this kind of data and nothing below is read as identity. 2. Rename pairs are called same no more often than the shuffled control. 3. Collision pairs are called same as often as rename pairs. 4. The name rule (the same label is the same thing) does as well on rename and collision together.
Also reported: whether the saving labels are called the same as each other (Save, Done, Confirm, Schedule it, Create): for this for-whom they are.

**Limits, stated before.** One page family; the form is filled by her pipeline, so some fills are wrong and some savers then show an error (a real consequence, and noise); 36 pages a phase; the first window and the fill's opened parts only; roles from the harness for scoring only; one run of the instrument's draws (seed 20261014). A pass would show the instrument can tell a renamed button from a changed one for this for-whom on this page family, not on websites.

Logged: each press is a figure (SIG) with its consequences and the for-whom; each pair's expectation ("the same name is the same thing") is written as a DEF before its verdict and checked against it (EVA at Pattern depth).

## Erratum 1 (2026-12-15, before any of the data was read)
The probe was slower than estimated (the local model is shared with another session's run), so the owner cut it to 24 pages a phase: seeds 2101-2124, not 2101-2136. Nothing else changes. The 67 presses collected before the cut (pre phase, seeds 2101-2111) are kept and the probe resumed at the page it was on; none of them had been read.
