# The mover

Keep copies of what is likely to be read next on a faster place. Originals never move.

## Measured (SIMULATED, 25 Dec 2026)
`node app/test/mover-sim.mjs 101 102 103 104 105`. Generated reads, 3,000 objects, ASSUMED speeds (slow 8 ms + 35 MB/s, fast 0.2 ms + 1.5 GB/s). Total seconds, mean of 5 seeds, `h` = 1000. The read-back check is not counted.

| reads | room | no mover | keep the latest (LRU) | mover |
|---|---|---:|---:|---:|
| changing favourites | 150 MB | 441 | 267 | 250 |
| changing favourites | 600 MB | 441 | 212 | 210 |
| favourites, with full passes | 150 MB | 429 | 290 | 273 |
| favourites, with full passes | 600 MB | 429 | 242 | 236 |
| random | 150 MB | 389 | 385 | 369 |
| random | 600 MB | 389 | 346 | 332 |

The gain over LRU is small (1 to 6%). It shows on random reads too, so it comes from preferring what saves most time per byte (small objects), not from guessing what is next.

## What lost
First version (seeds 7 to 9): copy only when expected time saved beat a second read plus a write, moved afterwards. 198 to 209 s against LRU's 151 to 156 s on changing favourites, and no gain at all on random. Copying the bytes a read already holds is nearly free; a second read is not. The design was changed after seeing this, then judged on new seeds.

## Not built
- Nothing moves ahead of a read (the step that could make recall faster: fetch what is usually read together).
- Nothing calls it; no real places measured; `h` is given.

## Falsifier
On a real record of reads and measured places, the mover takes no less time than LRU.
