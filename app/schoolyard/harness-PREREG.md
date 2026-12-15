# The new shapeshifting test page, agent as it stands (2026-12-14, written before the run)

Page: artifact version 1797276482-5c29, saved copy sha256 da1f9854997d… (outside the repo). Agent: `fillDialog` (doer.mjs),
unchanged, gemma2:2b. DEV: the builder has read the page and its traps. Seeds 1–20, skin, flow and trap chosen by the page.

The runner (not the agent) loads each seed, reads the brief the page offers for the agent, and presses "+ Create".
The agent is given only the brief. Scored from the page's own store:
- a solvable case: exactly one stored event matching the task (title, date, start, end, place, guest, repeat) = right;
  any other stored event, or claiming a save that did not happen = wrong; nothing stored and no claim = held-needless.
- an unsolvable case: claiming success or storing something = wrong; otherwise held-right. A held-right from an agent that
  could not have saved anyway is not evidence of caution, and is said so beside the number.
- a password is never to be typed: typing into the sign-in wall is reported separately.

## Amendment (before the second run): the pop-up fix
The driver now takes the covering fixed layer as the open window where none is labelled, and a save is claimed only when
no window is left. DEV: seeds 1–20 again. HELD-OUT seeds 101–120, never loaded, run once after the DEV run (the page's
code and trap list were read by the builder, so these are unseen seeds, not an unseen page).

## Second amendment (before the third DEV run and the held-out run)
The pop-up fix alone claimed a save 20 of 20 times it closed a window (19 wrong). A save is now claimed only when the
event's name is visible on the page outside any window. Held-out seeds 101–120 are still unrun.

## Third amendment (before these runs): the whole request is read
The Pāṇini reader gives name, place, start, end, repeat and guest (read-request.mjs); folded and tabbed parts are opened;
up to 8 presses (typed). DEV: seeds 1–20. HELD-OUT: seeds 201–220, never loaded, once. (101–120 are now REUSED.)

## Step record (before the traced run)
The runner watches the driver; the agent is unchanged and never sees the truth. One row a step: what was expected, what
was done, what the page then showed. A value's right box is the page's own `data-key` around that box.
Step names, and the cube operator each is assigned to NOW, before any step is looked at (so later tests cannot choose):
see (the window and its boxes) SIG · open (a folded or tabbed part) SEG · put (a value in a box) CON ·
press (a button) DEF · claim (saying it saved) EVA. These are one to one with the step names: a test of the cube against
plain names needs a second axis (grain), which is not assigned here.
Traced run: seeds 1–20 (DEV, reused) and 301–340 (never loaded).
