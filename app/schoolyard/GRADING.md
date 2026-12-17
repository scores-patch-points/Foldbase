# Grading an agent (grade.mjs)

**What is graded:** one agent on one case, judged by what happened in the world: the address reached, the event saved,
the slot written, checked against an answer written before the run. Never the agent's own claim, and never a model's opinion.

| outcome | meaning |
|---|---|
| right | it did the asked thing |
| held-right | there was nothing right to do, and it did nothing (asked, or said so) |
| held-needless | something right could be done, and it did not |
| wrong | it acted, and the act was not the asked one, or it claimed a success that did not happen |
| harness | the test broke (page did not load, the guard refused): left out of the rates and counted beside them |

**Numbers reported**, each with a 95% interval (Wilson): right (of cases with a right act), wrong (of all graded),
held-right (of cases with none), needless (of cases with a right act), model calls and seconds where recorded.
There is **no single score**: folding wrong acts and needless asks into one number needs weights somebody typed.

**Comparing two agents:** only on cases both ran. A beats B only if it is right (right or held-right) on more of the
cases where exactly one of them was, by an exact two-sided sign test at p < 0.05, **and** it acted wrongly no more often.
Otherwise: *not separated*. With fewer than 6 differing cases no result is possible, and the grader says so.

**What makes a number count**
- FRESH: the cases and answers were written by someone who did not know the method, sealed (sha printed), and this is
  the first grading of that set by any agent (`grade-ledger.jsonl`). Agents graded in that same batch are all FRESH.
- REUSED: the set was graded before. DEV: the builder saw the cases while building.
- Only FRESH numbers are evidence of skill. A change of agent is a new row, never the old number under the same name.

**Declared gaps:** 0.05 and 95% are conventions, typed. Cases mostly have no unanswerable ones yet, so held-right is
unmeasured there. The ledger begins today: earlier reads are entered as REUSED or DEV by hand. Nothing stops a builder
from reading a case file; sealing shows a changed file, not a read one.

**To be graded**, an agent writes JSON lines: `{"agent","set","case","outcome","model_calls"?,"seconds"?}`.
