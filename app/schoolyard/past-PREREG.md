# A past for Prentice (2026-12-14, written before past.mjs)
Past: the "press" steps of harness-trace.jsonl (her earlier runs): for each button, each page is one source: affirm if an
event was stored after the press, deny if the window closed and nothing was stored. Penelope's `judge` gives the state.
Use: a REFUSED button (never saves, surviving removal of any one page) is not offered; a HELD one is pressed first; the
model chooses among the rest. Nothing else changes.
Test: seeds 1101–1160 (never loaded), flow chosen by the page, trap "none". Arms on the same seeds: OFF, PAST,
SHUFFLED (the same states dealt to other buttons). Counted from the store: events saved, exactly right, and windows
closed with nothing saved. Falsifier: PAST saves no more events than OFF, or no more than SHUFFLED.
