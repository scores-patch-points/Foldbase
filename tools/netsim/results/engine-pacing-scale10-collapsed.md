engine-pacing: a pass every 250 ms (2500 ms at 1/10 of real time); 300 s of real time per scenario (30 s on the wall). Numbers are in real time.

| scenario | relay requests / second | each minute | writes that arrived | arrival at the other device, ms |
|---|---|---|---|---|
| silent space, fixed rate | 5.08 | 4.72, 4.80, 4.70, 4.80 | 0 of 0 | - |
| silent space, paced | 2.14 | 2.92, 2.80, 2.00, 1.40 | 0 of 0 | - |
| one write every 120 s, fixed | 5.04 | 4.72, 4.60, 4.73, 4.70 | 2 of 2 | median 2790, max 2790 |
| one write every 120 s, paced | 3.16 | 3.12, 2.80, 2.83, 3.10 | 2 of 2 | median 7630, max 7630 |
| one write every 30 s, fixed | 5.04 | 4.78, 4.87, 4.40, 4.67 | 9 of 9 | median 3080, max 9340 |
| one write every 30 s, paced | 3.80 | 3.25, 4.57, 3.77, 3.37 | 9 of 9 | median 4090, max 7590 |
