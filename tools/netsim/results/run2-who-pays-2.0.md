netsim: 1000 nodes, 25 shelves (one a radio), 60 spaces, 1200 ticks, 5 seeds. Typed gaps: {"c":0.4,"floor":1,"halfLifeStart":30,"gaps":16,"rhoMin":0.05,"alphaM":0.005,"badHints":3,"ignoreFor":60,"fast":20,"slow":200,"gMin":0.25,"traceMax":50}

### Who pays: p95 latency by how busy the space is (2 items a tick)

| arm | budget c | requests / device / tick | busiest third of spaces | middle third | quietest third | all |
|---|---|---|---|---|---|---|
| A | 0.2 | 0.269 ±0.013 | 29.4 ±6.5 | 28.4 ±8.5 | 30.6 ±5.0 | 29.0 ±4.0 |
| A | 0.3 | 0.363 ±0.013 | 19.8 ±4.5 | 17.4 ±2.5 | 19.4 ±5.5 | 19.4 ±3.0 |
| A | 0.4 | 0.457 ±0.013 | 15.2 ±4.0 | 12.6 ±3.5 | 14.6 ±5.5 | 14.4 ±2.0 |
| UR | 0.4 | 0.386 ±0.015 | 15.2 ±4.0 | 14.4 ±4.0 | 18.0 ±7.0 | 15.2 ±2.5 |
| PR | 0.4 | 0.381 ±0.016 | 15.2 ±4.0 | 14.6 ±4.5 | 19.4 ±10.0 | 15.2 ±2.5 |
| SR | 0.4 | 0.386 ±0.015 | 15.2 ±4.0 | 13.2 ±3.0 | 17.0 ±3.5 | 14.8 ±2.5 |
| VR | 0.4 | 0.351 ±0.017 | 15.2 ±3.5 | 18.6 ±7.5 | 22.2 ±4.0 | 16.4 ±2.5 |
| U | 0.4 | 0.481 ±0.014 | 14.6 ±4.5 | 12.4 ±3.0 | 15.0 ±3.5 | 14.2 ±2.0 |
