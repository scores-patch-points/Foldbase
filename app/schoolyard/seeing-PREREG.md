# Learning from what a person would see (2026-12-14, written before seeing-run.mjs)

Page: the local copy with event details and invitations (saving with a guest sends it). Flow "dialog", trap "none".
Choosing a box: the reading, then the model, with recall (box-choose.mjs). No corrections while filling.
Feedback: after the agent is done, it opens whatever newly appeared on the calendar and reads it. For each of name, place
and guest that it filled: seen in its field -> that box was right for that part; not seen there -> wrong. Nothing appeared:
no lesson. The page's store is read only to score, never to teach.
Arms, each a fresh memory: OFF (no recall), SEEING (recall learned from what was seen), SHUFFLED (the seen marks permuted
before use). Each arm runs the SAME seeds 801–860 in order, learning as it goes; scored over all 60 and the last 30.
Counted (from the store): events exactly right; events saved wrong; INVITES SENT on a wrong event (the worst outcome);
nothing saved. Falsifier: SEEING is not right more often than OFF on the last 30, or not than SHUFFLED.

## Amendment (before the second run)
The guest is now typed once and the lesson blames the first box chosen. Seeds 901–960 (never loaded); 801–860 are spent.
