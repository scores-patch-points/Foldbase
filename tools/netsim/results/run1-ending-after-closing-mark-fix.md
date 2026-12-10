netsim: 1000 nodes, 25 shelves (one a radio), 60 spaces, 1200 ticks, 5 seeds. Typed gaps: {"c":0.4,"floor":1,"halfLifeStart":30,"gaps":16,"rhoMin":0.05,"alpha":0.002,"badHints":3,"ignoreFor":60,"fast":20,"slow":200,"gMin":0.25,"gMax":2,"traceMax":50}

### The busiest shelf ends (abrupt: it vanishes; graceful: a closing mark, trails cleared, its objects handed over)

| arm | ending | undelivered % (all) | undelivered % (devices with another shelf) | p95 | requests wasted on the dead shelf | objects handed over |
|---|---|---|---|---|---|---|
| F | none | 1.93 ±0.28 | 1.93 ±0.28 | 5.8 ±1.0 | 0 ±0 | 0 ±0 |
| F | abrupt | 13.40 ±2.27 | 10.14 ±1.84 | 6.6 ±0.5 | 95659 ±3966 | 0 ±0 |
| F | graceful | 13.40 ±2.27 | 10.14 ±1.84 | 6.6 ±0.5 | 95659 ±3966 | 0 ±0 |
| A | none | 1.06 ±0.15 | 1.06 ±0.15 | 23.4 ±8.0 | 0 ±0 | 0 ±0 |
| A | abrupt | 13.96 ±3.32 | 10.76 ±2.88 | 144.6 ±23.5 | 6693 ±650 | 0 ±0 |
| A | graceful | 11.99 ±3.16 | 8.48 ±3.03 | 23.8 ±8.5 | 74 ±65 | 30 ±13 |
| S | none | 1.09 ±0.25 | 1.09 ±0.25 | 23.2 ±8.0 | 0 ±0 | 0 ±0 |
| S | abrupt | 14.26 ±3.15 | 11.08 ±2.88 | 145.2 ±28.5 | 6751 ±608 | 0 ±0 |
| S | graceful | 13.59 ±4.67 | 10.10 ±4.30 | 27.4 ±11.5 | 52 ±41 | 25 ±9 |
| D | none | 1.10 ±0.18 | 1.10 ±0.18 | 24.8 ±6.0 | 0 ±0 | 0 ±0 |
| D | abrupt | 14.02 ±3.29 | 10.81 ±2.91 | 150.0 ±19.5 | 6708 ±635 | 0 ±0 |
| D | graceful | 12.97 ±4.99 | 9.46 ±4.43 | 25.6 ±7.0 | 59 ±66 | 27 ±13 |
