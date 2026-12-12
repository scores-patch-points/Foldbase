# Prompt: check that sync actually works

Paste into Claude Code in the Foldbase repo.

Goal: find out whether Foldbase sync actually works, and prove it with evidence. Do not fix anything until you have reproduced the problems below. Read-only first. Do not push, merge or change user-level config.

Two problems seen on real devices, in the owner's words:
1. "Phone was not getting a sync."
2. "Sometimes I could see a file but not view it on the other device."

Read first: the repo's transport and sync notes (foldbase-transport-addendum.md, sharing-levels.md, interaction-design.md), the sync code (nearby, direct, relay, pull, merge, history, stay) and tools/netsim. Intended sync order: direct nearby, then direct internet, then rounds, then stores. State which of these paths exist in code and which are only design.

Step 1. Reproduce, with two or more clients (headless node plus browser where you can).
- A: client B is offline when a file is shared, then comes online. Does it ever get the listing without new activity from A? How long does it take?
- B: the listing arrives but the file's pieces or body have not. What does the UI show, and can it say "open" for something that cannot open?
- C: a change arrives before the change it depends on. Is it held, dropped or applied wrongly?
- D: a holder goes offline mid-fetch and a piece is lost for good. Does anything notice?

Step 2. Check these properties and report pass, fail or untestable for each, with the command and output as evidence:
- A listed item is never shown as openable until all of it is present locally.
- Every listed item eventually becomes either complete or visibly stuck, with a reason.
- A device that was offline catches up on its own, with no new activity needed.
- Changes that arrive out of order are applied in order, or held, never lost.
- The sync state the user sees matches what the device actually has.

Step 3. Updates. Test that sharing something that later changes sends only the new moves (or only changed chunks), not the whole thing. Measure bytes on the wire for a one-line edit versus a full resend, for a document and for a binary file. Test that "don't share later changes" is enforced by keys: a recipient of a pinned copy must be unable to read later moves, not merely not shown them.

Rules: only report numbers you measured, with the setup. Mark anything you could not run as untested. Do not infer from reading code that something works. Add a test for every failure you find.

Output: a table of the properties above with result and evidence, then a separate list of proposed fixes ordered by how much they affect the two problems reported. Ask before changing code.
