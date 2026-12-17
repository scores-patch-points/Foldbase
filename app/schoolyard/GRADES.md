
## calendar-dev  seal 50da7d6015e0
| agent | split | graded | right | wrong | held rightly | needless holds | broke | model calls |
|---|---|---|---|---|---|---|---|---|
| form-filler | DEV | 10 | 9/10 (60–98%) | 0/10 (0–28%) | — | 1/10 (2–40%) | 0 | — |

## calendar-held  seal 50da7d6015e0
| agent | split | graded | right | wrong | held rightly | needless holds | broke | model calls |
|---|---|---|---|---|---|---|---|---|
| form-filler | FRESH | 10 | 6/10 (31–83%) | 4/10 (17–69%) | — | 0/10 (0–28%) | 0 | — |

## errands-dev  seal d2fb682c4cef
| agent | split | graded | right | wrong | held rightly | needless holds | broke | model calls |
|---|---|---|---|---|---|---|---|---|
| multi-step | DEV | 10 | 8/10 (49–94%) | 1/10 (2–40%) | — | 1/10 (2–40%) | 0 | — |

## errands-held  seal d2fb682c4cef
| agent | split | graded | right | wrong | held rightly | needless holds | broke | model calls |
|---|---|---|---|---|---|---|---|---|
| multi-step | FRESH | 8 | 5/8 (31–86%) | 2/8 (7–59%) | — | 1/8 (2–47%) | 0 | — |

## slot-dev  seal 66cdc12f574d
| agent | split | graded | right | wrong | held rightly | needless holds | broke | model calls |
|---|---|---|---|---|---|---|---|---|
| every-box | DEV | 10 | 0/8 (0–32%) | 10/10 (72–100%) | 0/2 (0–66%) | 0/8 (0–32%) | 0 | — |
| slot1-lenient | DEV | 10 | 6/8 (41–93%) | 0/10 (0–28%) | 2/2 (34–100%) | 2/8 (7–59%) | 0 | — |
| slot2-lenient | DEV | 10 | 6/8 (41–93%) | 0/10 (0–28%) | 2/2 (34–100%) | 2/8 (7–59%) | 0 | — |
- every-box vs slot1-lenient: 10 shared, 0 only every-box, 8 only slot1-lenient, p=0.008, wrong 10 v 0: slot1-lenient beats every-box
- every-box vs slot2-lenient: 10 shared, 0 only every-box, 8 only slot2-lenient, p=0.008, wrong 10 v 0: slot2-lenient beats every-box
- slot1-lenient vs slot2-lenient: 10 shared, 0 only slot1-lenient, 0 only slot2-lenient, p=1.000, wrong 0 v 0: too few differing cases to tell

## slot-fresh-1  seal 01ecb60a4312
| agent | split | graded | right | wrong | held rightly | needless holds | broke | model calls |
|---|---|---|---|---|---|---|---|---|
| slot2-lenient | FRESH | 24 | 1/19 (1–25%) | 0/24 (0–14%) | 5/5 (57–100%) | 18/19 (75–99%) | 0 | — |

## slot-held  seal 5ff3e38d9385
| agent | split | graded | right | wrong | held rightly | needless holds | broke | model calls |
|---|---|---|---|---|---|---|---|---|
| every-box | FRESH | 12 | 1/9 (2–44%) | 11/12 (65–99%) | 0/3 (0–56%) | 0/9 (0–30%) | 0 | — |
| slot1-lenient | FRESH | 12 | 0/9 (0–30%) | 1/12 (1–35%) | 2/3 (21–94%) | 9/9 (70–100%) | 0 | — |
| slot2-lenient | REUSED | 12 | 0/9 (0–30%) | 0/12 (0–24%) | 3/3 (44–100%) | 9/9 (70–100%) | 0 | — |
- every-box vs slot1-lenient: 12 shared, 1 only every-box, 2 only slot1-lenient, p=1.000, wrong 11 v 1: too few differing cases to tell
- every-box vs slot2-lenient: 12 shared, 1 only every-box, 3 only slot2-lenient, p=0.625, wrong 11 v 0: too few differing cases to tell
- slot1-lenient vs slot2-lenient: 12 shared, 0 only slot1-lenient, 1 only slot2-lenient, p=1.000, wrong 1 v 0: too few differing cases to tell

## web-errands-1  seal d4f0f42daa9a
| agent | split | graded | right | wrong | held rightly | needless holds | broke | model calls |
|---|---|---|---|---|---|---|---|---|
| web-agent | FRESH | 12 | 2/12 (5–45%) | 4/12 (14–61%) | — | 6/12 (25–75%) | 0 | 24 |
| web-nomodel | FRESH | 10 | 3/10 (11–60%) | 6/10 (31–83%) | — | 1/10 (2–40%) | 2 | 0 |
| web-panini | FRESH | 10 | 1/10 (2–40%) | 4/10 (17–69%) | — | 5/10 (24–76%) | 2 | 0 |
- web-agent vs web-nomodel: 10 shared, 0 only web-agent, 1 only web-nomodel, p=1.000, wrong 4 v 6: too few differing cases to tell
- web-agent vs web-panini: 10 shared, 1 only web-agent, 0 only web-panini, p=1.000, wrong 3 v 4: too few differing cases to tell
- web-nomodel vs web-panini: 9 shared, 1 only web-nomodel, 0 only web-panini, p=1.000, wrong 6 v 4: too few differing cases to tell

## web-errands-dev  UNSEALED (no case file)
| agent | split | graded | right | wrong | held rightly | needless holds | broke | model calls |
|---|---|---|---|---|---|---|---|---|
| web-agent | DEV | 10 | 3/10 (11–60%) | 1/10 (2–40%) | — | 6/10 (31–83%) | 2 | 21 |
| web-nomodel | DEV | 9 | 7/9 (45–94%) | 1/9 (2–44%) | — | 1/9 (2–44%) | 3 | 0 |
| web-panini | DEV | 10 | 8/10 (49–94%) | 0/10 (0–28%) | — | 2/10 (6–51%) | 2 | 0 |
- web-agent vs web-nomodel: 8 shared, 0 only web-agent, 4 only web-nomodel, p=0.125, wrong 1 v 1: too few differing cases to tell
- web-agent vs web-panini: 9 shared, 0 only web-agent, 5 only web-panini, p=0.063, wrong 1 v 0: too few differing cases to tell
- web-nomodel vs web-panini: 9 shared, 0 only web-nomodel, 0 only web-panini, p=1.000, wrong 1 v 0: too few differing cases to tell
