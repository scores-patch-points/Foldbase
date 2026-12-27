# Flux Capacitor

The past of a sealed drive, in a window. `node tools/seal-drive.mjs app <out>` opens it locked and asks for the passphrase there. In Foldbase's desktop app: File, Open Hyphae Drive.

On the drive itself: **Foldbase**. `node desktop/pack-drive.mjs <folder> --electron <Electron.app>` puts a whole app there (about 250 MB, for one kind of chip) that needs nothing on the computer. Without it a small one lies there that needs Node. If macOS is told not to let it use the disk, the files still open from the window.

## What it does

- Every file as it was at a moment. Open one, or open the whole moment as a read-only disk.
- Put back a file, a folder, or everything (hold to 88). Before anything is changed, every piece of what comes back is read from the drive and held against its hash (`app/flux-proof.mjs`); the needle is the share proven by bytes, and 88 is all of it. If one piece is wrong nothing goes, and the files are named. Typed gaps: 88 itself, and the one second the button is held at least, so that a touch by accident does nothing. Putting back is a change like any other, so it can be undone while the past is kept.
- How much of the past is kept: `all`, `thin`, `now` (`KEEPING` in `pieces.mjs`). It starts at `all`. A lower one lets go for good, the next time the drive rests.

## Three theories of time, three screens

The choice at the top changes what going back means. It is remembered.

| | Screen | What you can do |
|---|---|---|
| **Fixed** | A record, by day | Look, and open a moment as a read-only disk. Nothing on this screen changes a file. |
| **Dynamic** | The time circuits and the capacitor | Put things back. The present follows. |
| **Multiverse** | Lines that grow out of lines | Split a line off any moment, whole or one folder. Each is a disk of its own. A line can be split again. |

## Lines

- A split writes one entry. It takes no room until something in it is changed: both lines are names over the same pieces (`lines.mjs`, and `line+`, `on`, `line-`, `merged` in `pieces.mjs`).
- **Thousands of lines.** A picture has at most twelve rows under the line it is of (`app/flux-nest.mjs`). Lines nest by where they split off ("7 inside") and, side by side, by when ("282 lines, Jan 2024 to Jan 2025"); either opens to a picture of its own. The chosen line and the latest not merged keep rows of their own. What is put together is counted, never left out. Lines share what they have in common (`names.mjs`): 1,000 lines over 2,000 files took 413 MB and take 2 MB (this Mac, made-up log, 2026-12-26). Typed gaps: the twelve rows and the five kept for single lines are typed in; a line of one folder shares nothing with the whole and costs that folder's names.
- **Bring together** works between a line and the one it was split from, either way round. What one side changed is taken. What both changed is asked: one, the other, or both. It never guesses.
- **Start over beside it** splits again from the same moment: the time loop.
- **Let go** hides a line. It can be taken up again while the past is kept.
- A folder taken in (`keep`), `restore` and `open` in the terminal use the first line only.

## Nine, not eight

A list of eight kinds of time travel (almostanauthor.com, 2021) set against the nine operators. A **nomination**, one reading, like the table below; the empty place is what suggested the ninth.

| | Operator | Kind | Here |
|---|---|---|---|
| ∅ | NUL | This always happened | Fixed |
| ○ | SIG | Unstuck mind: only attention moves | open an old version |
| ● | INS | Unstuck body: one thing out of its time | put one file back |
| ｜ | SEG | Branch reality | split |
| ⋈ | CON | Time dilation: two clocks, still tied | a line behind another, brought up to date |
| △ | SYN | **not in the list: lines that join again** | bring together |
| ⊢ | DEF | Anything goes: the past is rewritten | Dynamic |
| ⊨ | EVA | Seeing the future, then choosing | what a merge would do, before it is done |
| ↬ | REC | Time loop: again, knowing more | start over |

## The three arms

The arms are the triads of EO, three operators on each, in the order of the helix. An arm runs only when something of its kind lies between the destination time and now. Each reading comes from the log:

| | Operator | Reads |
|---|---|---|
| ∅ | NUL | things gone |
| ○ | SIG | pieces read |
| ● | INS | things new |
| ｜ | SEG | bytes cut into new pieces |
| ⋈ | CON | things renamed or moved |
| △ | SYN | new versions made of pieces that were here already |
| ⊢ | DEF | things that hold something else |
| ⊨ | EVA | packs read back and right |
| ↬ | REC | changes to how the past is kept |

NUL, INS, DEF and CON compare then with now: a file renamed and named back counts as no change. The others count events. This mapping is a **nomination**, one reading, and has not been through the blind-agreement test (`cube-roles.md`).

## Gaps

- The ages and slots of `thin`, and the times and sizes in `live.mjs`, are typed in.
- Reads and checks from before times were kept have no time and are not counted.
- A drive made before times were kept dates its files to when that run finished.
- Two edits of one film cannot be blended: one is chosen, or both are kept.
- A file renamed on one line and changed on the other is asked about under its old name.
- The latest 200 moments are drawn on each line, and 1,000 things are listed in a merge. Both are typed in.
- Two people cannot change one drive at once. Extended attributes become `._` files.
- A program that saves a few bytes at a time (a database) keeps about one piece, 1 MB, each time.
- Not tried: Windows, Premiere, the menu item in the installed Foldbase, the drive's Foldbase on another Mac.
