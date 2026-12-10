# Hiding who talks to whom: only when it can work

The owner's rule, 10 Dec 2026: "If only a few people are using this network, it's a waste of time to try to obfuscate who is talking to whom. We should only try to obfuscate when the network is rich enough to hide patterns within a DMD." DMD is the suite's "difference that makes a difference": a number is set from the material, never typed in (`app/commons-dmd.mjs`).

## What the build plan says (READ, the section "Hiding who is connected from a network watcher", and "What is not built")
- The known answer is mixing, and it is expensive: cover messages and random delays, where "delay, and the ratio of cover to real traffic, trade against each other".
- What can be done cheaply is padding sealed objects to fixed sizes, batching and delaying uploads, said plainly to blunt size and timing and not to stop a watcher who sees both ends.
- **Not solved:** "Whether any of this holds for a three-person pocket. With few people and little traffic, cover traffic has little to hide in." This rule settles it.
- The wizard never promises anonymity and says what each protection costs. Not built: padding, delay, cover traffic ("Batching exists and is off by default"); nothing in Foldbase hides who is connected from a capable watcher. No privacy profile exists yet in `app/network-plan.mjs` (checked: no profile, hidden, observer or watcher words), so there is nothing for this to gate today.

## The rule, in two parts (my reading: to be confirmed)
Cover for pair-hiding is spent only when both hold, and otherwise it is a typed gap, not a setting:
1. **There is a pattern to hide.** What a watcher learns about who talks to whom is informative over what it already knew. In a three-person pocket the graph is nearly a triangle: that A talks to B tells the watcher almost nothing.
2. **The network can hide it.** Adding cover changes the watcher's best inference by more than the material's own spread (the bootstrap spread, as `derivedEqual` takes its tolerance in `commons-dmd.mjs`). If it does not, cover makes no difference, and the answer is `not_enough_to_hide_in`: no cover is sent, the person's data is not spent, and the wizard says so in plain words and still does not promise anonymity.
So the number is not "N members". It is whether cover makes a difference to the watcher, measured on what that watcher could see of this device's own traffic.

## Not the same as padding
Fixed-size padding and batching hide what is sent (size, timing), cost little at any size, and are not gated by this rule. Only pair-hiding (cover, mixing) is.
A caution against reading the rule as "small means never": a tiny pocket can hide pairs cheaply with constant-rate padding on every link (three links for three people), but it gains little because the pair is almost already known. The gate weighs value against cost, not member count alone.

## Not built, and what would show it wrong
- No adversary model is chosen. A watcher at one relay and a watcher who sees both ends need different tests; the plan says nothing stops the second.
- No measurement has been run. The first step is an exploratory simulation on generated traffic (labelled so) of the cover benefit against pocket size and how sparse the conversations are, and then the same gate on a real device's trace once one exists.
- **Falsifier:** for a three-member pocket where everyone talks to everyone, the gate must answer "no difference"; for a large sparse network it must answer "difference" at a bandwidth cost the wizard can state. If the gate says "difference" for the three-person pocket, the rule or the adversary model is wrong.
