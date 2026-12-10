netsim: 1000 nodes, 25 shelves (one a radio), 60 spaces, 1200 ticks, 10 seeds. Typed gaps: {"c":0.4,"floor":1,"halfLifeStart":30,"gaps":16,"rhoMin":0.05,"alphaM":0.005,"badHints":3,"ignoreFor":60,"fast":20,"slow":200,"gMin":0.25,"offset":0.2,"traceMax":50}

null: the default again with another random stream. Over 10 draws the largest cost change is 4.5% and the largest equal-cost p95 change is 26.2%.

### Which settings make a difference (arm PR at c = 0.4, 10 seeds, one setting moved at a time)

| setting | value | cost change | beats the null on cost | equal-cost p95 change | p95 better in | beats the null on the frontier | reading |
|---|---|---|---|---|---|---|---|
| fast | 10 (default 20) | -0.3% | no | 5.2% | 2 of 10 | no | SLACK |
| fast | 40 (default 20) | -1.9% | no | -0.3% | 6 of 10 | no | SLACK |
| slow | 100 (default 200) | -4.7% | yes | 0.6% | 6 of 10 | no | DIAL |
| slow | 400 (default 200) | 3.5% | no | -2.5% | 8 of 10 | no | SLACK |
| gMin | 0.125 (default 0.25) | -6.5% | yes | 3.3% | 3 of 10 | no | DIAL |
| gMin | 0.5 (default 0.25) | 12.7% | yes | 1.8% | 4 of 10 | no | DIAL |
| gaps | 8 (default 16) | 0.2% | no | 0.3% | 1 of 10 | no | SLACK |
| gaps | 32 (default 16) | -0.0% | no | -0.0% | 7 of 10 | no | SLACK |
| halfLifeStart | 15 (default 30) | -2.1% | no | 0.0% | 7 of 10 | no | SLACK |
| halfLifeStart | 60 (default 30) | 2.3% | no | -1.4% | 7 of 10 | no | SLACK |
| offset | 0.1 (default 0.2) | 6.2% | yes | -1.8% | 7 of 10 | no | DIAL |
| offset | 0.4 (default 0.2) | -10.8% | yes | 1.8% | 4 of 10 | no | DIAL |
