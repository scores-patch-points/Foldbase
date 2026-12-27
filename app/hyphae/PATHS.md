# Paths: how use changes where bytes lie

A guess under test, from the owner's guess about neurons: "a neuron is the path that forms between nodes", and the path becomes a node.

- Node: a piece. Path: pieces read one after another more than chance gives.
- Chance is measured: the same reads, shuffled. No typed-in line.
- A formed path is laid down together, so one fetch brings all of it. Then it is a node, and paths form between paths.
- The bytes, the names and the recipes never change. Only the place does.
- Use earns speed, never safety: a piece nobody reads is kept and checked as carefully as any other.

## Test, written before it was run (25 Dec 2026)
`node app/test/paths-sim.mjs 201 202 203 204 205`. SIMULATED reads: paths learned on the first 12,000, judged on the next 6,000. Counted: 4 MB blocks fetched, 4 blocks remembered.

1. Habits scattered over the disk: fewer fetches than both the order written and the order of popularity, on all 5 seeds.
2. Favourites without habits, and random reads: at most 1 path formed per seed, on average.
3. Files read in the order written: no more than 2% more fetches than leaving it alone.
4. Paths of paths: fewer fetches than one level, on at least 4 of 5 seeds.
5. The chance line earns its place: joined without it ("raw"), the habits need more fetches, on at least 4 of 5 seeds.

## Result 1 (seeds 201 to 205): 2 of 5 failed
Fetches, mean of 5 seeds:

| reads | as written | popular first | raw | one level | stacked |
|---|---:|---:|---:|---:|---:|
| habits | 5662 | 3340 | 934 | 1654 | 1451 |
| favourites | 5252 | 3797 | 4770 | 5252 | 5252 |
| random | 5720 | 5714 | 5718 | 5720 | 5720 |
| read as written | 833 | 1449 | 895 | 1044 | 1047 |

1 and 2 held. 3 FAILED: files already in a good order got worse. 5 FAILED: without the chance line the habits did better. 4 came out right but shows nothing: each run drew its own shuffles, so the line differed too.
Reading: being travelled more than chance is not a reason to move bytes. Fewer fetches is.

## Test 2, written before it was run
The rule changed after result 1. Now several orders are proposed from the first 8,000 reads, tried on the next 4,000, and one is taken only if it saves more fetches there than moving costs (each block moved: one read, one write). Judged on the 6,000 after, new seeds: `node app/test/paths-sim.mjs 301 302 303 304 305`. The rule must hold for blocks of 4 MB, 1 MB and 64 KB.
1. Never more than 2% worse than leaving it alone, in any world, seed or block size.
2. Habits, 4 MB and 1 MB: fewer fetches than popular first, on all 5 seeds.
3. Random: nothing is moved, on all 5 seeds.

## Result 2 (seeds 301 to 305): all 3 held
Fetches, mean of 5 seeds. "Chosen" is the rule.

| reads | blocks | as written | popular first | chosen | what it chose |
|---|---|---:|---:|---:|---|
| habits | 4 MB | 5706 | 3383 | 1050 | habits |
| habits | 1 MB | 6211 | 4211 | 1441 | habits |
| habits | 64 KB | 12682 | 11530 | 12682 | left alone |
| favourites | 4 MB | 5225 | 3857 | 3869 | favourites |
| random | 4 MB | 5688 | 5720 | 5688 | left alone |
| read as written | 4 MB | 816 | 1418 | 816 | left alone |

Worst against leaving it alone: 0.0%. The chance line and paths of paths were never the best way in any run.

## Not shown
- The habits were put into the reads by hand. No real record of reads has been tried, and none is kept yet.
- Habits that change, or fade, were not tried. Fetches were counted, not seconds.
- Nothing calls it. Moving is work for the sleep cycle, which is not built.

## Falsifier
On a real record of reads, the chosen order takes more fetches afterwards than leaving it alone.

## Test 3, written before it was run
Changed again, for a drive too big to lay out anew: only what was read is laid together, in new blocks, and the rest stays where it is. The chance line is gone, as it was never the best way. New seeds, the same three things must hold as in test 2: `node app/test/paths-sim.mjs 401 402 403 404 405`.

## Result 3 (seeds 401 to 405): all 3 held
Fetches, mean of 5 seeds, 4 MB blocks: habits 5771 -> 1293 (popular first 1842), favourites 5249 -> 3878, random and read as written left alone. 1 MB: habits 6184 -> 1672. 64 KB: always left alone. Worst against leaving it alone: 0.0%.

## Test 4, written before it was run (25 Dec 2026)
The owner's rule: bytes are moved only where it makes a difference that makes a difference. So a gain must beat the moving AND the material's own spread (`bootstrapSpread` of `app/commons-dmd.mjs`, over runs of reads in a row), and each group is judged alone: learned on the first half, chosen on the next quarter, confirmed on the last. Tried out on seeds 11 to 15; judged once on `node app/test/paths-sim.mjs 501 502 503 504 505`, beside the rule of test 3 ("before"). New world, "a few habits": 1 read in 5 runs is a habit, of 8 habits; the rest is random.
1. Never more than 2% worse than leaving it alone, in any world, seed or block size.
2. Habits, 4 MB and 1 MB: fewer fetches than popular first, on all 5 seeds.
3. Random, and read as written: nothing is moved, on all 5 seeds.
4. A few habits, 4 MB: fewer things moved than before on all 5 seeds, and fetches plus moving no more than 2% above before, on average.

Tried on seeds 11 to 15 and dropped: each group held to the spread by itself (rare habits lost, and one seed of random reads moved something); groups not read meanwhile judged as one (no gain); choosing and confirming on the same reads (random reads moved, on 3 of 5 seeds at 1 MB). Kept: the whole layout as a second candidate, for what it adds.

## Result 4 (seeds 501 to 505): all 4 held
SIMULATED. Mean of 5 seeds, 4 MB blocks. "With moving" is fetches plus the blocks moved.

| reads | as written | popular first | chosen | things moved, before -> now | with moving, before -> now |
|---|---:|---:|---:|---|---|
| habits | 5711 | 1880 | 1596 | 1733 -> 1594 | 1428 -> 1684 |
| favourites | 5247 | 3859 | 3933 | 1642 -> 318 | 3983 -> 3953 |
| a few habits | 5672 | 1838 | 1806 | 1203 -> 161 | 1881 -> 1816 |
| random, read as written | | | left alone | 0 -> 0 | |

Worst against leaving it alone: 0.0%. The price: where nearly every read is a habit, the rule of test 3 did better (1428 against 1684), as it learned from more of the reads. At 64 KB favourites and few habits are now helped, where before nothing was moved.

## Reading back what was moved (measured, macOS 14)
50 MB written, then read, on disk images of FAT32, ExFAT and APFS, counting what the disk handed over: read plainly 0 KB; read with F_NOCACHE 0 KB; WRITTEN with F_NOCACHE, then read plainly, all of it. So moved packs are written with `dd oflag=direct`. Where that cannot be done (Windows, no `dd`) `rest` says `fromDrive: false`. Not run on Linux.

A pack is emptied when it gives back more bytes than it moves (what is left, read once and written once), most given back per byte moved first, as far as there is room. Typed gap: a byte of room is taken to be worth a byte moved.

## Letting go of deleted files
Sleep lets go of pieces no name is made of any more (`freed` in the log), for good. Three things hold it back: the last backup finished and was whole (keeping any new piece takes that mark away); a piece any other name uses stays; a backup of a folder with nothing in common with the backup, such as an empty one, is refused, as everything would count as deleted. A pack partly in use follows the rule above, so up to two thirds of it may stay taken. Before the first letting go, the tool beside the backup is brought up to date: an older one refuses such a log.

## Now
"Nothing calls it" and "none is kept yet" above are no longer so: `tools/seal-drive.mjs` writes down which pieces an open drive was asked for (in the sealed log) and calls `better` when it sleeps. Still not shown: any gain on a real record of reads, or in seconds.
