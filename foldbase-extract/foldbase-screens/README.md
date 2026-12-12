# Hyphae and Foldbase screens: direction

Made 10 Dec 2026 as design prototypes. Everything here is a proposal. Nothing is built, nothing is measured, and no screen has been shown to a person.

## What is in the zip
- `screens/` : 15 boards as `.dc.html` files (Claude Design format) plus `canvas.json` with their positions. They need the `support.js` that the Claude Design artifact supplies, so open them in the artifact: https://claude.ai/artifact/XDrEuXChYk4oKLybsMDhzR . The files are the source of truth for markup, copy and the small simulations.
- `prompts/sync-check.md` : a prompt for Claude Code to test whether sync really works.
- This file.

## How to read a board
App boards show the app on the left, in the Foldbase look, and a plain column on the right: "Try it" controls, "What this shows" notes, and yellow "Not solved" strips. The right column is design commentary, not UI. The simulations are toy models with made-up weights. They show behaviour and gaps, not real numbers.

## Look (taken from the Foldbase repo's own styles)
- Light theme, Inter, white surfaces, 1px lines `#e4e4e9`, text `#141416`, muted `#5f5f6b`.
- Primary button: near-black gradient `#2c2c33` to `#141416`, radius 8 to 11. Chips are pills with a 1px `#cfcfd7` border; selected is filled `#17171a`.
- Status pills (radius 6): ready green `#e3f1e8`/`#16793a`, arriving blue `#e3ebf8`/`#1d4ed8`, stuck or held amber `#fbeed8`/`#a04a07`, problem red `#f7e1e1`/`#c62828`.
- Desktop: 200px sidebar (logo, "+ New", search pill, places), 44px breadcrumb bar, underline tabs, list rows about 48 to 52px.
- Phone (from the repo's mobile-ux note): 52px header, bottom bar of three to five places, round + button, 12px gutter, 44px touch targets, text fields at least 16px, bottom sheets for choices.
- Not taken from the repo: the dark theme. Check it before shipping.

## Words
device, node, account, pocket (accounts that share data directly; a chat of two is the smallest), commons (derived view across your pockets), river (any path a cell can take), shelf (a place you hand things over by hand), cell (one sealed unit), round, piece (part of a file), bundle (proposed: a named, fixed snapshot of several items). Avoid "pack" (already used for vocabulary packs in the repo), "packet" and "folder" for a bundle.
Copy rules: plain words, no em dashes, never say "safe" or "private" about Hidden, say what the screen cannot promise.

## Screens

| Board | Purpose | Key states and behaviour | Main open problem |
|---|---|---|---|
| Round simulator (Main) | See rounds, the hold floor, and what an observer sees | Toggle 8 devices, queue a file, inside and outside views | Absence of a device is visible even when contents are hidden |
| Everyday screens (Screens) | Setup budget, names-only log, repeater panel | Light, Balanced, Generous; pause the repeater | The log cannot tell "working" from "held" |
| Trouble states | Six moments: ghost file, held message, too few to hide, missed sync, backup thinning, connection lost | Draft copy for each | Whether to tell the person at all when a river goes away |
| Pairing and recovery | Add a device, lose a device, under pressure | Four steps each | Losing every device at once; duress is only an idea |
| Building a pocket | New pocket page | Hidden or not, forgetting period, add people, mark code checks | Who may add a person; no member list to recover from |
| Profiles | Per-account default with per-pocket overrides, field by field | Default plus three pockets; "Use default" per field | Whether a member of two pockets can link the profiles |
| Messages | Pocket thread | Held, ready, sent, arrived; phone online or offline | Held messages have no honest ETA |
| Files | File list | Ready, Arriving n of 3, Stuck, Listed only; "Get this one first" | Saying why a file will not open, and when it will |
| Sharing a file | Share dialog | Give a copy or Lend access; pocket choice; who is reached now and later | Taking back after Give a copy |
| First run | Four-step setup card | Everyday, Hidden, Offline first; carrying budget | Recovery step is a blank; four steps may be too many |
| Pocket settings | People, forgetting, leave | Remove a member (key changes), leave | Who may remove; what a removed person sees |
| Devices and carrying | Your devices and the carrying budget | Mark lost, turn off, carrying on or off | Law and abuse for holding pieces of strangers' data |
| Rivers and connections | Every path and what it costs | Seven rivers; connect Gmail or a radio | How many to use at once; costs are placeholders |
| Small screens | Notification wording, LoRa pairing, pilot consent, terminal log, empty states, duress sketch | Notification and consent respond | What a notification may say |
| On a phone | Files, a thread, a held-message sheet at phone size | Static | "Arriving 1 of 3" may be too much for one row |

## Decisions recorded in conversation (not yet in the build plan)
1. Sharing something that changes: by default the share follows it. A checkbox "Don't share later changes" pins a copy. Pinning must be enforced by keys (a copy under its own key with a link back), not by hiding things on screen. Updates travel as the new moves, or only the changed chunks, not as a full resend. A pinned share can be switched to live later by sending the moves since the pin. Not tested.
2. Bundle: a named, fixed snapshot of several items. A live shared set is a shared folder. Selecting several files and tapping Share needs no new noun.
3. Share dialog offers two honest options, as in the repo's interaction notes: Give a copy, and Lend access.
4. Profiles are per account with per-pocket overrides.

## Build order suggested
1. Files list states (ready, arriving, stuck) and the message states. They address the two reported sync problems.
2. Share dialog with Live or Pinned and the Updating state.
3. Rivers and Devices pages.
4. Pocket creation and settings.
5. First run, once recovery is decided.
Do not build recovery or duress screens before the design exists.

## Before anyone relies on this
- Run the sync check in `prompts/sync-check.md` first. The screens assume sync behaves as designed, and that has not been shown.
- Every number, limit and distance in the screens is a placeholder such as "[limit]".
- Check text fit on real devices. Only one board was rendered, in a browser without web fonts.
- Legal and abuse questions about carrying strangers' pieces are unresearched.
