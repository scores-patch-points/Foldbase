engine-pacing: a pass every 250 ms (2500 ms at 1/10 of real time); 300 s of real time per scenario (30 s on the wall). Numbers are in real time.

| scenario | relay requests / second | each minute | writes that arrived | arrival at the other device, ms |
|---|---|---|---|---|
| silent space, fixed rate | 5.10 | 4.72, 4.80, 4.80, 4.80 | 0 of 0 | - |
| silent space, paced | 2.44 | 4.42, 2.80, 1.90, 1.50 | 0 of 0 | - |
| one write every 120 s, fixed | 5.10 | 4.72, 4.80, 4.83, 4.80 | 2 of 2 | median 2890, max 2890 |
| one write every 120 s, paced | 3.82 | 4.42, 2.80, 3.63, 2.90 | 2 of 2 | median 10190, max 10190 |
| one write every 30 s, fixed | 5.15 | 4.75, 4.87, 4.87, 4.80 | 9 of 9 | median 2950, max 3500 |
| one write every 30 s, paced | 5.14 | 4.75, 4.77, 4.87, 4.87 | 9 of 9 | median 1240, max 3040 |
