netsim: 1000 nodes, 25 shelves (one a radio), 60 spaces, 1200 ticks, 10 seeds. Typed gaps: {"c":0.4,"floor":1,"halfLifeStart":30,"gaps":16,"rhoMin":0.05,"alphaM":0.005,"badHints":3,"ignoreFor":60,"fast":20,"slow":200,"gMin":0.25,"offset":0.2,"traceMax":50}

### Paired at equal cost against A: the standard world (10 seeds)

| arm | budget c | requests / device / tick | p95 difference, ticks (and %) | p95 better in | undelivered difference, points | undelivered better in |
|---|---|---|---|---|---|---|
| PR | 0.2 | 0.150 | -6.3 (-15%) | 10 of 10 | -0.06 | 8 of 10 |
| PR | 0.4 | 0.274 | -2.9 (-14%) | 9 of 10 | -0.07 | 8 of 10 |
| PR | 0.8 | 0.497 | -0.5 (-5%) | 5 of 10 | -0.19 | 10 of 10 |
| LR | 0.4 | 0.130 | 1.9 (4%) | 1 of 10 | -0.02 | 5 of 10 |
| LR | 0.8 | 0.225 | 0.2 (1%) | 2 of 10 | 0.02 | 5 of 10 |
| LR | 1.6 | 0.408 | -0.1 (-0%) | 5 of 10 | -0.01 | 5 of 10 |

### Paired at equal cost against A: a world where every device reaches 4 shelves (10 seeds)

| arm | budget c | requests / device / tick | p95 difference, ticks (and %) | p95 better in | undelivered difference, points | undelivered better in |
|---|---|---|---|---|---|---|
| PR | 0.2 | 0.171 | -3.5 (-12%) | 10 of 10 | 0.00 | 0 of 10 |
| PR | 0.4 | 0.293 | -1.8 (-14%) | 10 of 10 | 0.00 | 0 of 10 |
| PR | 0.8 | 0.517 | -1.1 (-16%) | 10 of 10 | 0.00 | 0 of 10 |
| LR | 0.4 | 0.170 | 2.7 (9%) | 0 of 10 | 0.00 | 0 of 10 |
| LR | 0.8 | 0.271 | 0.7 (5%) | 0 of 10 | 0.00 | 0 of 10 |
| LR | 1.6 | 0.467 | 0.1 (1%) | 2 of 10 | 0.00 | 0 of 10 |
