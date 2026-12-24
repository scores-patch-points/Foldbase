# Hiding who talks to whom: only when it can work

> **The common carry and the common beat, 23 Dec 2026** (the owner's word: every node, on a common pulse, the same amount of fixed-size sealed content, passing other people's on). **As released it is off unless a person turns it on**, uses at most 50 MB a day (`DAY_MOST` in `app/carry.mjs`), and goes only to carriers, never to the app's relays: a post writes several rows, and the free plan those relays stand on allows 100,000 rows written a day. One carrier answers about 16 devices at that limit; more take more carriers). `app/carry.mjs` (node), `app/carry-store.mjs` (what a relay keeps), `app/carrier/` (an always-on carrier), `app/dream.mjs` (upkeep in spare slots), `app/cover.mjs` (what the page turns on, with the pulse on a space's own places). Nothing here promises anonymity. A relay serves the carry only once it runs this code.

> **PINNED, 10 Dec 2026, on the owner's word: set aside to build the rest of the system, and to be returned to.** Nothing here is wired into the app. What exists is a simulation-only prototype (`app/hiding.mjs`, its tests, the measurements below); no cover traffic is sent, no real data is used, and the results are exploratory.
> **To resume, in this order:** (1) the long-watching leak: how many observed messages until a watcher's conclusion about each member's usual partner stops changing, with a DMD window (`commons-dmd.mjs dmdWindow`), because per-message unlinkability is not the whole question; (2) turn a real pocket's own log (who wrote when) into a trace, which needs a decision on what a message and a recipient are in a shared log; (3) pocket broadcast and the names each device fetches, which cover does not hide; (4) a decision on how large a leak is worth hiding (`leakFraction` is returned, no threshold is set); (5) only then a privacy profile in `network-plan.mjs` and wizard copy (`say()` has drafts), and a preregistered run on real material, since the present numbers are exploratory.
> **Open question left for the owner:** which watcher to assume. The default is one at a single mix who knows the delay; the plan says nothing stops one who sees both ends.


The owner's rule, 10 Dec 2026: "If only a few people are using this network, it's a waste of time to try to obfuscate who is talking to whom. We should only try to obfuscate when the network is rich enough to hide patterns within a DMD." DMD is the suite's "difference that makes a difference": a number is set from the material, never typed in (`app/commons-dmd.mjs`).

## What the build plan says (READ, the section "Hiding who is connected from a network watcher", and "What is not built")
- The known answer is mixing, and it is expensive: cover messages and random delays, where "delay, and the ratio of cover to real traffic, trade against each other".
- What can be done cheaply is padding sealed objects to fixed sizes, batching and delaying uploads, said plainly to blunt size and timing and not to stop a watcher who sees both ends.
- **Not solved:** "Whether any of this holds for a three-person pocket. With few people and little traffic, cover traffic has little to hide in." This rule settles it.
- The wizard never promises anonymity and says what each protection costs. Not built: padding, delay, cover traffic ("Batching exists and is off by default"); nothing in Foldbase hides who is connected from a capable watcher. No privacy profile exists yet in `app/network-plan.mjs` (checked: no profile, hidden, observer or watcher words), so there is nothing for this to gate today.

## The rule, in two parts (my reading: to be confirmed; see "What this changes in the rule" below for what measuring it showed)
Cover for pair-hiding is spent only when both hold, and otherwise it is a typed gap, not a setting:
1. **There is a pattern to hide.** What a watcher learns about who talks to whom is informative over what it already knew. In a three-person pocket the graph is nearly a triangle: that A talks to B tells the watcher almost nothing.
2. **The network can hide it.** Adding cover changes the watcher's best inference by more than the material's own spread (the bootstrap spread, as `derivedEqual` takes its tolerance in `commons-dmd.mjs`). If it does not, cover makes no difference, and the answer is `not_enough_to_hide_in`: no cover is sent, the person's data is not spent, and the wizard says so in plain words and still does not promise anonymity.
So the number is not "N members". It is whether cover makes a difference to the watcher, measured on what that watcher could see of this device's own traffic.

## Not the same as padding
Fixed-size padding and batching hide what is sent (size, timing), cost little at any size, and are not gated by this rule. Only pair-hiding (cover, mixing) is.
A caution against reading the rule as "small means never": a tiny pocket can hide pairs cheaply with constant-rate padding on every link (three links for three people), but it gains little because the pair is almost already known. The gate weighs value against cost, not member count alone.

## Built (10 Dec 2026): `app/hiding.mjs`, `app/test/hiding.test.mjs`
- **The model, a stated default** (not the only one): one mix; sealed equal-size messages; an exponential delay; cover from every member to random others at a multiple of that member's own real rate; a watcher at the mix who sees every message go in and come out and knows the delay. It wants the recipient of each real message. Its prior is what volume alone told it (who receives most).
- **The gate** `coverMakesADifference(trace, { members, meanDelay })`: the watcher's advantage over its prior, with its own noise taken from the material (`bootstrapSpread` of `commons-dmd.mjs`, as `derivedEqual` takes its tolerance), is measured without cover and then at each level of a declared ladder (cheapest first, 0.25 to 8 times the real rate, five independent draws of delay and cover averaged per level). Answers: `worth` at the cheapest level that brings the watcher back to its prior within its own noise; `no_pattern_to_hide` (watching teaches nothing); `not_enough_to_hide_in` (no level on the ladder hides it); `insufficient_traffic`.
- `coverByDelay` gives the verdict at each wait the person might accept, because the plan says delay and cover trade against each other. `say()` is the plain-words answer: it states the cost and the limit, and a test fails if it says secure, safe or anonymous.
- Tests: 8, and six breaks of the gate turn them red (a watcher that ignores timing, a pattern always found, cover never added, the ladder searched dearest first, delays out of order, copy that promises).

## Measured (EXPLORATORY: generated traffic, this model, one run per cell, three seeds)
Same pocket, 20 members, everyone talking to everyone, a two-minute mean delay, cover needed to bring the watcher back to its prior (`N` = more than the ladder's 8 times; 0 = timing teaches the watcher nothing):

| each member sends | seed 7 | seed 8 | seed 9 |
|---|---|---|---|
| once in 50 minutes | N | N | N |
| once in 20 minutes | N | N | 8 |
| once in 10 minutes | N | 8 | 4 |
| once in 5 minutes | 8 | 4 | 2 |
| once in 2 minutes | 2 | 2 | 1 |
| once a minute | 2 | 1 | 0 |
| twice a minute | 1 | 0 | 0 |

A quiet pocket (20 members, one message per 50 minutes each) by how long a message may be held: 2 minutes, not hidden; 20 minutes, 4 to 8 times cover; 100 minutes, 0.5 to 2 times; 500 minutes or more, no cover, because timing says nothing.

## What this changes in the rule
1. **Richness is not head-count.** It is how many messages are in flight together compared with the number of possible recipients. A quiet 20-person pocket cannot be hidden at a short delay; a busy one can, cheaply. The verdict moves with traffic, not with the number of members.
2. **Delay is the cheap lever for a quiet pocket.** A pocket whose messages are hours apart can wait hours: no extra data, only slower messages, which is what the plan already says an asynchronous model helps with.
3. **My earlier falsifier was wrong.** I wrote that a three-person pocket where everyone talks to everyone must get "no difference". It does not reliably: with three members the verdict changed with the traffic realisation (cover 0.25, not enough, and 2 on three seeds), because a heavy favourite makes the prior high (0.73 here) and the watcher's edge small and unstable. The honest reading is "few people means the prior is already high and the verdict is unstable", not "never".

## Not built, and what would show it wrong
- **One recipient per message.** A Foldbase pocket write goes to every member through a shared place, and a watcher there also sees which names each device fetches, a link cover traffic does not remove. This answers the plan's question about cover against timing, and nothing wider.
- **Long watching is not measured.** A watcher who adds up its guesses over thousands of messages learns each member's usual partner whatever cover does to any one message (the statistical disclosure attack). How long that takes is the next thing to measure, and it is the same kind of question as a DMD window: how many observed messages until the watcher's conclusion stops changing.
- **Materiality is not decided.** "Beyond its own noise" is about noise, not size: on a long trace a leak of one point is detectable. `leakFraction` (how far from its prior to certainty the watcher gets) is returned so the size is visible; a threshold on it is a decision about what is at stake, not something the traffic can say.
- **Real material is not wired.** The gate takes a trace of (time, from, to). What a pocket's own log gives (who wrote when) needs a decision about what counts as a message and a recipient in a shared log; nothing derives a trace from it yet. The ladder, the delays tried and the five draws are ours, declared, not measured.
- **Not in the wizard.** No copy is wired into `network-plan.mjs` or the setup wizard, and no privacy profile exists there.
- **Falsifier now:** a pocket made busy enough must need less cover than the same pocket quiet (test 2, on two seeds); a gate that finds a pattern where timing carries nothing is wrong (test 4); and when the same quiet pocket is given a longer wait its cost must not rise (test 3).
