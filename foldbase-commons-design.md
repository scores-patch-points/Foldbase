# Foldbase as a commons: a network that keeps working offline, heals itself, and tunes itself

Written 2026-12-09. Plain words first; the suite's own terms are explained where they first appear.

**Which Foldbase.** "Foldbase" is five things on this machine. This document is about the one with a network: the sealed, browser-first app in `eodb-clone/app` (log, sealed segments, "shelves", signed grants, many carriers). It is not `foldbase-upstream` (the Go event-store service), `foldbase-app` (the desktop shell), `foldbase-grants-edition` (the Airtable replacement) or `foldbase-chat` (the grounded chat).

**Status words.** **read** = I opened the file. **ran** = I executed it. **modelled** = my simulation (`commons-sim.mjs`), not a measurement of Foldbase. **reported** = another Claude session told me and I did not check it. **not verified** = said plainly. Every number carries its split; all of them here are *exploratory* (no held-out set, no real traffic).

---

## 0. The short version

1. **Your rule, made precise.** The system must be stigmergic and no part may know the whole. The suite already holds this as kernel law ("no view from nowhere": `kernel/theory-of-mind.js`, `kernel/retrieval-frame.js`). The usable form: **the constitution is known; the condition is never aggregated.** Who may join, who may write, and what the rules are is known to every member (it has to be, to verify anything). Who is up, who reaches whom, who is behind, and who is trusted stays inside each device, is never summed into a picture, and is never exported.
2. **The fold suite is not a chatbot toolkit.** The *spines* of khora, janus and penelope are language-reading instances of a nine-operator algebra. The algebra and the kernel beneath them are medium-blind: stigmergy, evaporation, null-controlled promotion, revision statistics, lock-in detection, a measured stop for repair loops, and a sealed identity no input can change. Several are exactly what a self-tuning network needs.
3. **Most of what the network needs is already written, tested and not wired to the network.** `trail-rules.js`, `revision-volatility.js`, `pharos/lib/region.mjs`, `heimdall/route-stats.js`, the ants' claim-and-mark protocol, `measured-loop` (in Foldbase it is called only by the LLM-reasoner demo). The work is composing, not inventing.
4. **The model (24 seeds, exploratory) says:** pacing each route by its own news cuts idle requests 17 to 27 times against the simplest fix (one listing per pass) and 100 to 165 times against the engine as measured (B64, two scenarios), with no visible freshness cost in the model. A shelf that silently drops entries costs about 8,000 re-sends per entry today; a repair ladder cuts that to about 170 and a one-canary probe to about 19. **Negative:** a shuffled-trail null ties the real thing on cost and latency, and no hub emerged. The doubling backoff is doing the work, not the per-route memory.
5. **DMD is "the difference that makes a difference"** (your meaning, section 7): a number is right at the shallowest depth of the material beyond which nothing the conclusion depends on changes. The suite has six instruments for it (window, difference clock, deposit rule, held-out promotion, regional null, loop test). Run on seven network-shaped series, the loop test is right on five and wrong on two (a slow honest shelf read as stuck; noise read as a trend); both have known fixes.
6. **It can be autonomous for tuning, not for constitution.** Three things cannot be derived by the system: who the members are and who may change the rules, the floors and ceilings that bound every adaptive number (cold start), and what counts as "better" (needs a null and ground truth). Section 9 lists them as decisions for you.

---

## 1. The rule: stigmergic, and nothing knows the whole

**Stigmergy** (Grassé, via E.O. Wilson in `kernel/stigmergy.js`): nobody directs the colony; each agent leaves marks in the shared environment, marks fade, and later agents follow the strongest. Order appears without anyone holding a plan.

What this forbids, concretely:

| Forbidden | Why | Where today's code already does it |
|---|---|---|
| A network map, member census, reachability view | It is a rich target for a bad actor, and it is a view from nowhere. You and the network-map session already said so. | `network-plan.mjs` headline "**Everyone can stay in sync**" asserts a fact about the whole. A device can only truthfully say what *it* last heard. |
| A global blacklist or reputation score | Blame by testimony can be framed (a shelf can be accused of serving junk it did not serve). | none yet; do not build it |
| A leader, a coordinator, an elected hub | Single point of failure and capture | `FOUNDER_ONLY` rules are constitutional, see section 9 |
| Quotas computed from totals across devices | Needs the whole | `limits.mjs` is per-relay and per-box (local to one resource): fine |
| Sharing an *answer* across devices | The archive measured it wrong: "sharing an ANSWER across grounds is wrong 206 times of 400" | keep trails private, share nothing derived |

What it permits and requires: private trails per device (tiny, fading, re-verified on use); shared *facts about the data* in the log (signed entries, citations); each device judging every route by its own experience; consensus that appears because honest devices learn the same thing independently. In the model, all 18 devices outside the censored household flagged the bad relay on their own, with no message passing.

The suite's own words for the discipline: **nomination is not admission** (`kernel/witness.js`; and `kernel/perception.js`: "orientation and priors may nominate candidates; they never admit observations") and **a trail has no authority** (archive amendment A9: it only decides where to look first; every pointer is verified; a wrong one costs reading, never correctness).

---

## 2. What the fold suite actually is (read, not guessed)

**The algebra.** Nine operators in three triads (the "helix"): Existence NUL, SIG, INS; Structure SEG, CON, SYN; Significance DEF, EVA, REC. Each acts at three grains (Ground, Figure, Pattern), giving 27 cells. The three repos carry one triad each: khora's spine is NUL/INS/SIG, janus's is SEG/CON/SYN, penelope's is DEF/EVA/REC. Those spines read language. But `writing-code-in-eo` says the algebra is domain-invariant (a hospital, a supply chain, a kitchen), and Foldbase's own `NODE-ROLES.md` already reads the 27 cells as jobs a device can do in a network.

**The kernel** (`Zenodotus/native/kernel`, about 110 files, many marked "medium-blind"). The parts that matter here are in section 3.

**The discipline.** Declare a contract, assemble, set down with a checkpoint (EVA), compose; widen only by a logged REC; "no silent width". A contract is `{ops, terrains, stances}`, a region of the cube; contracts narrow downward and envelope upward. That is Ostrom's nested rules in code.

**The loop that is already a control loop.** The helix read as feedback:

| Step | In the network | Plane |
|---|---|---|
| NUL hold | keep the raw outcome of each call, unchanged | trace |
| SIG | register a difference (a miss, a late reply, a missing name) | trace |
| INS | write it as a private, fading trail record | trace |
| SEG / CON | which route, which household, which failure kind; which traces belong together | trace |
| SYN | a standing: lagging / refusing / flapping / healthy | advice |
| DEF | what healthy means **for this route**, derived from its own history (regional null) | advice |
| EVA | is it healthy now? measured (DMD, null), never a typed line | advice |
| REC | when EVA breaks the frame, re-derive the frame, logged and bounded | advice |

This is Ashby's ultrastability: a regulator that restructures itself when its essential variables leave bounds. In the suite's words, REC is "restructure the frame itself when evaluation breaks it".

**One theory-derived argument for your "no node map" instinct** (from `writing-code-in-eo` layer 4, not measured here): ambient, ground-level phenomena ("Emanons") "get bigger when you try to measure them", and "interventions aimed at Emanons through Figure-terrain surfaces usually fail". Network health is ambient; a node map is a Figure-terrain surface (the catalog's `graph` is Link/Network). Rows of your own devices, as the network-map session built, are the right grain.

---

## 3. What the suite already has, mapped to network jobs

"Wired" means a non-test importer in the clones I searched (heads dated 2026-12-08). The clones are not the working copies, which are moving.

| Capability | What it does | Network job | State | Caution |
|---|---|---|---|---|
| `kernel/stigmergy.js` + `organs/trail-store.mjs`, `formicary.mjs` | deposit only on verified use; fade; veto (alarm) forgets earlier deposits; learned order is always a **permutation**; scouts; a head is marks, never text; user can forget all | route order and pacing memory | wired for *reading* routes (escalation, hyperlexicon-routes, hard-read, structure-swarm...) | the measured fade (power law, slope 1.2) was measured on **answer reuse**, not on route availability: re-measure before importing. `EXPLORE_EPSILON = 0.1` and the 7-day half-life are typed |
| `kernel/trail-rules.js` | a route is **promoted** only if it beats the max of 2,000 shuffles on the earlier two thirds **and** the held-out last third; no threshold typed; seeded from the log so verdicts re-derive | "this relay/neighbour has earned a standing preference" = how a hub *emerges* | built and tested; **no importer** | read order only, never a filter |
| `kernel/ground-closure.js` + `the-fold/openness.mjs` | notice when "deposits exceed passage": the field is closing on itself; answer is re-ground, never accumulate | lock-in / ossification guard | wired in the-fold | heimdall measured the same failure for routes (next row) |
| `heimdall/src/route-stats.js`, `route-sim.js`, `escalation.js` | Beta-posterior accept rate per route × task class, uniform prior (no route preferred on a rumour), **acceptance by local checks, never the route's confidence**; decay by observation; a seeded virtual-time sim that **found lock-in**: a route no longer chosen never produces evidence, so a recovered route is never found again | route choice with exploration that cannot starve a recovered route | used by heimdall's router per its own header (importers not grepped) | built for inference routes; same shape |
| `heimdall/src/peers.js`, `liveness.js`, `swarm.js` | peers *add* options and "degrade to nothing"; a bad peer costs one bounded timeout, then a breaker; ping / stale / dead tiers ("never convicted on the first missed ping, never left forever"); duty only after a **lease** the node itself renews; pairwise credit ledgers; `MAX_HOPS = 1`; no leader | floor-works-alone; reciprocity (Ostrom 2); lease = self-evaporating role declaration | heimdall (importers not grepped) | `PING_EVERY_MS`, `STALE_AFTER_MS`, `DEAD_AFTER_MS` are typed |
| `kernel/revision-volatility.js` | per node: marks (later falsified or superseded) against what its **exposure** alone would give, by a null that deals the store's total marks uniformly without replacement | a **local** "this shelf is revised more than chance" test, no testimony | built; imported only by `docs/surprise-organs.js`; standing "nomination" | needs a "later contradicted by verification" event to count |
| `kernel/cascade.js`, `consequential-surprise.js` | what rests on a thing, transitively; surprise weighted by how much rests on what moved | repair priority: a missing piece many later entries cite matters first | cascade wired in three kernel modules | consequential-surprise body not read |
| `kernel/orientation.js` | a raised stance conditions attention and is "never itself evidence" | an alarm that speeds polling but is never counted as proof | wired in `reading.js` | |
| `kernel/measured-loop.js`, `koopman-stream.js`, `rewrite-gate.js` | stop a repair loop when it is measurably not mending (converged / diverging / cycling), ceiling only as safety floor | stop and ladder rules for repair | alive in Zenodotus (podcast, code-loop); **in Foldbase only `swarm.mjs` and `agents.mjs` call it** | see section 6 |
| `kernel/activation.js` `dmdWindow` | the shallowest depth of material that already gives the whole's conclusion | window sizes, sample counts | wired in the-fold, Zenodotus, holodeck | see section 6 |
| `pharos/lib/region.mjs` | the **regional null**: "normal" is measured by expanding region by region (this thing, things of its kind, the workspace, a prior) until the next ring out is indistinguishable; every answer names the hop that defined normal | **cold start**: a new route borrows "normal" from its siblings instead of a typed default | built; I found **no non-test importer** (the only hits were a different `region.mjs` under `eoql/vendor/placed`) | |
| `pharos/lib/sig.mjs` | a derived shortcut is trusted only after it equals the reference on held-in probes and is cheaper; **one mismatch demotes**; `PHAROS_NO_SIG=1` removes every shortcut and "this changes no answer" | the test for the two-plane rule: adaptation off must give the same final state | built; `Tail` reported used by the-fold's record reader (uncommitted), `Fold` has no importer (both reported, not verified) | `PROBE_FIRST 6`, `PROBE_SHARE 0.05`, `MARGIN 0.7` typed |
| `kernel/self.js` | what the reader is, "held where no prompt reaches and no surface can turn it", sealed like the operator chain, "not a setting" | the correctness plane: what no adaptive number may touch | wired | |
| `kernel/theory-of-mind.js`, `retrieval-frame.js` | no view from nowhere; **a measured reach belongs to (material, conclusion, for-whom), never to the thing alone** (a real mis-report is recorded there) | every DMD-set number must carry its frame: route, conclusion asked, device | wired | |
| `the-fold/eval/ants` protocol | stigmergic *developers*: read the marks first, **claim before touching**, marks decay (half-life 45 min, typed), a veto does not, pre-register, mutation-check | the **claim trace** for repair (first repairer leaves a mark; others skip; it fades if the claimer dies) | used by your agents | the 45 min is typed |
| `kernel/earning.js` (branch `image-same`, **unmerged**) | `nullOf` (a null names what it destroys and keeps, or is refused), `startle` (what neither a DMD forecast nor persistence predicted), `agree` (two mechanisms) | anomaly detection on noisy series (latency, news rate) | unmerged; typed Tukey fences | a candidate fix for measured-loop's noise failure |
| `heimdall` / Zenodotus `self-health.mjs` | event-loop lag and self-CPU as a health standing, with the falsifying control "busy is not wedged" | a device throttling itself (battery, CPU) | live in Zenodotus | `LAG_WORST_MS 250`, `WEDGE_SAMPLES 5` typed |
| `kernel/discovery.js` | "the LLM's proper place: proposing, never measuring" | the suite's own rule; with no LLM in the backend this slot stays empty | | |
| `kernel/network-standing.js` | which co-arriving pairs are edges, decided by each pair's own null | **a privacy hazard here**: it builds who-goes-with-whom. Use only inside one device, never aggregated | | |
| Foldbase `swarm.mjs` | no orchestrator; claims are `act` entries; quiescence = no input and no act in flight; an orphaned act is the anomaly | hub-and-spoke with a full audit trail | in Foldbase, LLM demo only | |

Not read beyond the header: `arrow.js` ("the arrow of time, learned, never given", no importer; relevant to offline clocks), `level-profile.js` ("a thing's level read as a fold over its own acts, never a label looked up", no importer; relevant to roles learned from behaviour, your stigmergic-classification rule), `return-curve.js`, `settling.js`, `consequential-surprise.js`.

**Tried and did not work (do not rely on):** trails as a cache (archive `pharos-scale/LESSONS.md`: reading fell to 59 percent but a trail that omits a still-live head cannot be detected; a deposit rule did not stop growth); a "curious loop" (C4, not supported); synapse promotion (not supported); switching on per-user adaptation when the prior is overconfident (a negative result, kept: it never switched on); a custom lazy JSONL reader (lost to tuned SQLite 83 of 119 cells). The lesson that applies: **a trail may reorder and delay reads; it must never answer one.**

---

## 4. What happens today when the internet goes out

Read from `foldbase-transport-addendum.md`, `NODE-ROLES.md`, `INSTALL.md`, `android/README.md`, `reticulum/README.md`, `route-policy.mjs`, `net.mjs`.

**Carriers that work with no internet:** a blind relay on a laptop on the same Wi-Fi (the page must come from somewhere: service worker); direct WebRTC between members, introduced by hand with two sealed codes and no server (tested, real Chrome); Bluetooth between phones (kit: **never run on a phone or emulator**); Reticulum/LXMF (a Python bridge; first dial to a new address waits 17 to 129 s once, then about 0.5 s; **keep the identity**); LoRa gateway (paced to a duty cycle); a sealed file carried by hand; hop devices carrying between routes (tested, `hops.test.mjs`, reported).

**What breaks or is missing:**

| Gap | Evidence | Why it matters offline |
|---|---|---|
| A brand-new member cannot join with no route | addendum section 3 | the first join needs a live path |
| A relay on the LAN cannot be announced through the log | `route-policy.mjs`: a log-learned route to a private address is refused unless the share link named that host | the natural offline shelf (a laptop on the Wi-Fi) is blocked from discovery, by design, for SSRF safety. Needs a membership proof before it is dialled (decision D3) |
| Two libraries (CSV, formulas) load from a CDN | `INSTALL.md` | parts of the page fail offline |
| Adding a route and removing a device are founder-only; a guest cannot announce a route | `NODE-ROLES.md` (`FOUNDER_ONLY`), NETWORK.md (reported) | if the founder's device is lost, the space can neither add a path nor remove a compromised device (decision D2) |
| Nothing compares what places hold: a deleted **newest** piece is invisible | `NODE-ROLES.md` witness gap | see section 5: each device can witness its *own* routes |
| A shelf that accepts a write and never lists it is re-fed forever, **by two mechanisms** | (1) `bridge()` (read): lists the destination and re-copies every segment name the union has and the destination does not list, every pass, every device, reading it from another route first; and because the engine re-seals the bytes with a fresh nonce, the re-put of a name the shelf already holds comes back **409** every time. (2) `deliver()` (read, found 2026-12-10): finds none of this device's own entries held there and **publishes them again as a brand-new segment under a new name**, every pass, so the shelf's storage grows with copies | modelled: about 8,000 re-sends per entry; measured with the real engine: 784 re-sends in 48 quiet passes on two devices (section 8c) |
| Idle cost: 2.4 requests/s per device, about 207,000/day, six identical listings per pass | distributed-inference session (reported; one machine, one run) | impossible on LoRa or Bluetooth; rude on a public relay |
| No signal when a *relay* (not the device) is down | `online` event covers only the device's own link | heal detection is by backoff expiry, up to 64 passes |
| Capabilities are judged at the entry's own device clock | network-map session (reported) | clock skew offline; the suite has `arrow.js` (unread) |
| Removed device keeps the old box's pass; strangers can still open boxes unless `RELAY_KEY` is set; mirrors can write junk | network-map session (reported) | abuse paths that no local rule closes yet |

---

## 5. The design: a commons whose rules run on traces

### 5.1 Two planes (the safety rule)

- **Correctness plane. Never adapts.** Signatures, hash-named create-only objects, admission/quarantine, key epochs, the founder's constitutional powers, membership. This is `self.js`: "not a setting".
- **Advice plane. Adapts, bounded.** Which route first, when to look again, how long to wait, how much to repair, which shelf to doubt. It may change **cost and delay**, never an **answer**. Every adaptive number lives between a declared floor and a declared ceiling (a typed gap, stated as one). The attacker's best move, flooding fake news to make a device poll faster, can only drive it to its floor, which is today's rate.

**Gate for any adaptive feature (falsifier):** run the full test suite with adaptation switched off and on; the final state of every device must be identical (the `PHAROS_NO_SIG` law). A single difference is a correctness-plane breach and the feature is demoted.

### 5.2 Ostrom's eight principles, as mechanisms that need no whole

(The distributed-inference session wrote a first reading in its `NETWORK.md`; I read it in that session's clone, where it is uncommitted. This adds the stigmergic mechanism and the prior art.)

| # | Ostrom | Today | Stigmergic mechanism | Prior art |
|---|---|---|---|---|
| 1 | Clear boundaries | partial: grants, signed-in-scope entries; the join link is a bearer secret | membership stays constitutional; **a trace only counts if its author is a verified member**, and no single member's trace changes behaviour alone (a verdict must survive removing any one source: penelope's ATMS rule, reported) | `access.mjs`; Holograph session: no Sybil resistance beyond membership |
| 2 | Costs match benefits | gap: one fixed timer for everyone; quotas typed | pacing earned from news; pairwise credit ledgers (serve neighbours in proportion to what they served you), kept privately | heimdall `swarm.js` |
| 3 | Those affected help change the rules | gap: founder-only | **stewards**: a rule change valid if signed by the founder or k of n named stewards, each change a logged REC | decision D2 |
| 4 | Monitoring by the users | strong in principle: every device can recompute the others' state from the log | each device audits its **own** pieces (built, `VERIFY_MS`) and its **own** routes against each other (new: self-witness, 5.3) | engine `deliver` |
| 5 | Graduated sanctions | gap: only quarantine, refuse, remove | a ladder per route, local: note, slow, probe one canary, stop dialling, (founder only) remove and rekey; **forgiveness by fade** | modelled below |
| 6 | Cheap conflict resolution | strong: conflicts reported, branches merge by explicit choice | keep; claim traces stop repair stampedes | `branches.mjs` (reported), ants protocol |
| 7 | Right to organise | partial | each space and each relay governs itself; a relay can only refuse service | keep |
| 8 | Nested enterprises | partial | contract regions narrow downward and envelope upward (the EO discipline); scoped keys are the prerequisite | `sharing-levels.md` (reported) |

### 5.3 Healing loops (what is built and what is new)

| Loop | State |
|---|---|
| H1 a writer re-reads its own pieces and re-sends a changed or deleted one under a new name | built (`VERIFY_MS = 60 s`, typed) |
| H2 every route ends up holding everything (`bridge`) | built |
| H3 backoff on a route that does not answer; "answered no" is not "down" | built (`route-memory.mjs`; uncommitted on branch `ask-plain`, reported) |
| H4 **repair as a probe**: a lagging shelf *stays* repaired; a refusing shelf does not. So whether a repair sticks tells the two apart **without any signed head** (the addendum says a signed head is needed; it is needed only for the newest-piece-deleted-everywhere case) | new, modelled |
| H5 **self-witness**: a device already lists all its routes; entries the siblings show and one route never shows, past the route's own measured put-to-list lag, make that route suspect for *this device*. This is the missing EVA·Pattern role done locally by every device, at no extra cost | new, not modelled |
| H6 **canary**: a suspect shelf gets one repair per visit, not every entry; forgiven when the canary sticks | new, modelled |
| H7 **claim trace** for repair: the first device to repair leaves a mark; others skip; the mark fades if the claimer vanishes | new (ants protocol) |
| H8 **cross-citing heads**: a device's ordinary entries already cite what it has seen (`seen`); a tiny heartbeat cite when idle lets a missing newest piece be noticed by anyone who sees any later cite | later; the honest limit stands: data that no device holds anymore is gone |

### 5.4 Self-tuning without a language model

The estimator kit, all small, deterministic, runnable on a phone, and mostly already in the suite: RFC 6298 smoothing (in `route-memory.mjs`), doubling backoff, Beta-posterior accept rates (heimdall), decay by observation (heimdall) or power law (formicary), null-promotion (`trail-rules`), regional null (`region.mjs`), revision statistic (`revision-volatility`), measured stop (`measured-loop`), window by difference (`dmdWindow`), startle (`earning`, unmerged).

**The ratchet** (the fold's own method applied to a device's own parameters): a parameter change is tried on a fraction of passes against a control on the same device; it is adopted only if it beats a shuffled null; otherwise it reverts and the negative result is recorded. Only improvements merge.

**Every adaptive number carries its frame** (route, conclusion asked, device), because a reach that belongs to a conclusion must never be stored as a property of the thing (`retrieval-frame.js`).

The LLM slot the suite reserves for itself ("proposing, never measuring") stays empty. You do not need it.

---

## 6. What the model showed (`commons-sim.mjs`, modelled, 24 seeds, medians)

The world is hand-built: 24 devices in 4 households, 3 always-on laptops, phones awake about a third of the time, 2 couriers who walk between households, 3 internet relays, a 6-hour horizon, internet out for hours 2 to 4. One tick is one 2.5 s pass. Writes always go to every route that answers (no policy touches that). Same worlds for every policy, so comparisons are paired. All code and the full table are in `commons-sim-results.txt`.

**Policies:** **A** the engine as measured (every route, every pass, 6 listings); **A1** one listing per pass (the simplest fix, no stigmergy); **B8/B16/B64** each route is revisited at an interval that doubles on every empty visit and drops to one pass on news, with ceiling 8, 16 or 64 passes; new neighbours and wake-ups trigger an immediate visit; **B64c** adds a repair ladder with a one-entry canary; **P64** B64 without the ladder; **N64** the **null**: same code, but each route is given the interval of a random *other* route.

| Scenario | A | A1 | B16 | B64 | N64 (null) |
|---|---|---|---|---|---|
| Quiet night: requests per awake device-hour | 41,522 | 6,920 | 555 | 252 | 263 |
| Outage day: requests per awake device-hour | 32,813 | 5,502 | 535 | 319 | 318 |
| Outage day: household latency median, s | 770 | 770 | 780 | 780 | 780 |
| Outage day: global latency median / p95, min | 13.0 / 67.7 | same | same | same | same |

Every B policy used fewer requests than A1 in 24 of 24 seeds. No policy was faster than A1 in any seed; they tie within seconds.

**Silent-drop shelf** (relay 0 accepts writes from one household and never lists them):

| | A / A1 | P64 (pace only) | B64 (ladder) | **B64c (ladder + canary)** | N64 |
|---|---|---|---|---|---|
| re-sends per entry | **7,952** | 322 | 172 | **19** | 171 |
| transfers per entry | 7,982 | 353 | 203 | **46** | 201 |

All 18 devices outside that household flagged the relay as suspect on their own; the first did so after about 17 minutes.

**Findings that go against the design (negative results, kept):**

1. **The null ties.** N64 matches B64 on requests, latency and waste. In this world the doubling-on-empty rule does the work; *which route* is lively adds nothing. The per-route trail is not yet earning its keep here, and I should not claim it is.
2. **No hub emerged.** The share of local contacts going to the always-on laptops stayed 18 to 26 percent against 24 percent for A. Pacing is symmetric, so it cannot concentrate anything. Emergent hubs need a contact budget and `trail-rules` promotion; this model has neither. **Not demonstrated.**
3. **Freshness has a price I did not see.** The ceiling is a floor on how stale a device that is already awake can get for anything arriving only via a relay (B64: up to 160 s). In this world sleep and event-driven visits (wake, new neighbour, own write) dominate, so the median did not move. A world of long-lived devices relying on relay polling alone would show it. The ceiling is therefore an owner-visible setting, not a hidden one.

**Limits of the model:** hand-built world; entries stand in for the engine's whole segments (real waste is larger in bytes); relays are symmetric and honest except one; no encryption or verification cost; only one adversary shape; the quiet scenario writes about 3 entries per run, so its latency tells nothing.

I verified the premise behind the silent-drop number by reading `vendor/pharos/transport.mjs` `bridge()` (above).

---

## 7. DMD: "the difference that makes a difference", and how it sets a number

**Your meaning, confirmed 2026-12-10.** It is also the suite's: khora commit `ede6dac1` says "DMD means only the difference that makes a difference" (the Koopman decomposition is a different file, `kernel/koopman.js`), and `kernel/for-whom.js` names its third gate leg "a difference that makes a difference (Bateson)". An earlier version of this section treated Dynamic Mode Decomposition as a second DMD. That was wrong; it is one *estimator* inside the one idea (instrument 6).

**The rule, in one line.** A number is right when it is the shallowest amount of the material at which dropping everything beyond it changes no conclusion. So every number must name: **the conclusion** it makes a difference *to*; **the nested family** that "depth" narrows (the last n calls, the nearest region, the first k batches); **the null** the difference is measured against; and **the frame**: for whom, and the declared budget (a window belongs to material + conclusion + for-whom, never to the thing alone: `kernel/retrieval-frame.js` records a real mis-report).

**Six instruments, all already in the suite**

| # | Instrument | What it sets | Where | State |
|---|---|---|---|---|
| 1 | **Window** `dmdWindow` | how much history, how many samples | `Zenodotus kernel/activation.js`; callers in the-fold, Zenodotus, holodeck | wired there; **now ported to `app/commons-dmd.mjs`** |
| 2 | **Difference clock** | how fast trails fade: time passes only when something makes a difference | `facade/marks.mjs` `clock()`, `facade/SIG.md` 3d, `cache.mjs` (read-clock) | built in Foldbase's facade; **now ported to `app/commons-clock.mjs`** (an outage forgets nothing) |
| 3 | **Deposit rule** (your words, 2026-11-14) | when to leave a mark: only if it moves the outcome against a declared budget, "not just raw less" | archive `pharos-lazy/PREREG-A12.md` | a pre-registered rule; my pacing rule (an empty visit makes no difference, so it slows; news resets it) is an instance |
| 4 | **Held-out promotion** | when a route has earned a standing preference: strictly more than the max of N shuffles on the earlier two thirds **and** the held-out last third | `facade/marks.mjs` `decide()` (typed `MIN_PROBES 6`, `MARGIN 0.7`, 80 percent); `kernel/trail-rules.js` (no typed threshold) | built; `trail-rules` has no importer |
| 5 | **Regional null** | what is normal *here*: expand region by region until the next ring out is indistinguishable; cold start for a route with no history | `pharos/lib/region.mjs` | built; no non-test importer found |
| 6 | **Loop test** | "is this repair round making a difference to what is still unresolved?" Koopman growth is its estimator: converged, diverging, cycling | `kernel/measured-loop.js` | alive in Zenodotus; in Foldbase only the LLM demo calls it |

**What running the real modules showed (exploratory, invented network-shaped series).** `dmd-sites-check.mjs`:

- Instrument 6 is right for **exact integer repair rounds** (a shelf that lacks the same 10 entries every round: converged at round 2; flapping 3,1,3,1: cycling at round 4; doubling flood: diverging at round 2). It is **wrong** on a slow honest shelf (10,10,6,2,0: "converged" at round 2) and on noise (a flat noisy series read as diverging, because its stillness tolerance is 1e-9). Use it only on exact counts, with lag-normalised rounds.
- Instrument 1 on a discrete conclusion works; on a route that went dark after 96 good calls it correctly returns **no window** (a change of regime, which is information); on a continuous quantile, **exact equality never agrees**, so the tolerance must be derived (bootstrap spread of the whole's own statistic: window 16 against the typed 32).
- Wiring it showed three more things (`commons-dmd.mjs`): the first agreeing depth can be luck, so require agreement at every deeper depth (`stable`); a window deeper than half the material says almost nothing and hides a regime change, so the ladder stops at n/2 (found when 96 good calls then 32 dark read as "answers"); and one candidate depth is a coin, so a verdict needs at least two.

**The template for every number below:**

> *conclusion* it must make a difference to; *family* depth narrows; *null*; *frame / budget*; and the case that must not be flagged.

### The site map

Read from `typed gap` comments and constants in `eodb-clone/app` on 2026-12-09; line numbers drift (three sessions are editing). Instrument numbers are the table above.

**Timers: how long, how often**

| Site | Now | The conclusion it must make a difference to | Instrument | Must not be flagged |
|---|---|---|---|---|
| `engine.mjs` `syncMs` | 2,500 ms | "does looking again now change what this device holds?" per route; family: the route's own recent visits | 3 (empty visit = no difference) + 1; floor stays 2.5 s | a flood of fake news must not push a device below the floor |
| `engine.mjs` `VERIFY_MS` (own-piece audit) | 60,000 ms | "has the audit found damage?"; family: recent audits | 3 + 6 on exact damage counts | a deleted piece found no later than today |
| `engine.mjs` `RETRY_MS` | 0, 30 s, 120 s, 600 s | "does another retry change the outcome?" | 3 + 6 | a file that mends on the 2nd try must not wait ten minutes |
| `route-memory.mjs` `STREAK` | 2 misses | "is this route down, or noisy?"; family: its last k calls | 1 (discrete) | one noisy miss on a good route |
| `route-memory.mjs` `MAX_DOUBLINGS` | 6 | "does waiting longer change when it comes back?" | 6 on probes | a route that returns inside the wait is found within one cap |
| `net.mjs` `TIMEOUT_MS`, `SAMPLES`, `GIVE_UP_MS` | 5 s, 32, 15 s | "what wait gives the p95 of answers?"; family: latest k listings | 1 continuous with derived tolerance | a slow but answering route must not be called dead |
| `nearby.mjs` `helloMs`, `stallMs`, `quietMs` | 20 s, 30 s, 3 s | "has the first load finished?" (`quietMs`); family: arrivals | 1 + 6 | a merely slow phone must not be refused |
| `peers.mjs` waits, `staleMs`, `capMs`; `nostr.mjs` waits; heimdall `liveness.js` | 700 ms to 600 s | "does the other side answer within w?" | 1 | a pairing that needs 20 s must not give up at 10 |

**Room: quotas (per relay, so local)**

| Site | Now | Conclusion | Instrument | Must not be flagged |
|---|---|---|---|---|
| `limits.mjs` `boxBytes`, `boxObjects` | 512 MB, 50,000 | "is this box's growth ordinary for boxes here?" family: this box, boxes of this relay | 5 (regional null) + 6 on growth; hard ceiling from the relay's own disk, declared | an honest box that grows then plateaus |
| `limits.mjs` `boxes`, `pairs`, `PAIR_MAX` | 1,000; 10,000; 4,096 | "is the rate of new boxes beyond what this relay normally sees?" | 5 | a legitimate burst of new members |
| `relay.mjs` idle expiry | 90 days | "does keeping this box longer change anything a member would notice?" family: gaps between touches | 1 + 2 (difference clock) | a box opened once a year |
| `cache.mjs` `budget`, `SAVE_MS` | 256 MB, 2 s | the owner's declared budget (the A12 "declared ground") | declared, not derived | |

**Sizes**

| Site | Now | Conclusion | Instrument | Must not be flagged |
|---|---|---|---|---|
| `net.mjs` `WHOLE_MAX`, `PIECE_SIZES`; `engine.mjs` `SEGMENT_BYTES`, `PAGED_PIECE` | 1.5 MB; 900/256/64/16 KB; 256 KB; 64 KB | "does a larger piece change whether this route accepts?" per route | 1 on refusal history; external limits are a declared ceiling | a 413 shrinks, a 507 never shrinks (existing rule) |
| `direct.mjs` `FRAME`, `WAITING_MAX`, `MESSAGE_MAX` | 60 KB, 1 MB, 32 MB | none: external facts | declared | |

**Windows and memory**

| Site | Now | Conclusion | Instrument | Must not be flagged |
|---|---|---|---|---|
| `cache.mjs` `GAPS`, quantile 0.99, "5 gaps", "every 16 reads", 256 floor | typed | "does a longer record of gaps change the half-life?" | 1 + 2; "5" becomes `insufficient_history` | the half-life must match the one from the full record |
| `net.mjs` `held` | 16 | "does keeping more pieces change what is re-read?" | 1 | |
| `engine.mjs` `KEY_RING`; `nearby.mjs` `MOST_KEYS` | 32; 16 | "how many rotations has a returning device been away?"; keep as a declared ceiling (security-adjacent) | 1 on observed lag | a device away for N rotations rejoins |
| `stigmergy.js` `EXPLORE_EPSILON`, 7-day half-life | 0.1; 7 d | "does exploring a route change which is best?" | Thompson sampling replaces the epsilon; half-life re-measured **for routes** (1.2 was measured on answer reuse) | a recovered route is found again (heimdall's lock-in) |
| `facade/marks.mjs` `MIN_REUSE`, `PROBE_EVERY`, `MIN_PROBES`, `MARGIN` | 5, 5, 6, 0.7 | these are the suite's own typed gaps | 1 / 4 | |

**Do not tune (constitution and security):** `NAME_TAG`, nonce and key sizes, `KEEP_MIN` (replace by the generated recovery key, already built), membership, founder powers.

## 8. Build order (smallest first, each with the case that would show it wrong)

All new code goes in **new files in a separate worktree**; `engine.mjs` is being edited by three sessions right now (see section 10).

0. **Trace ring** (built, see 8a; no behaviour change): a tiny private per-route record `{t, ok, ms, news, backlog, lagPutToList}`, local only, never in the log, deletable. *Wrong if* it can be read by another device or grows without bound.
1. **Shadow mode** (built, see 8a): compute the K/W/N verdicts from the ring and only *log* them next to what the typed rule did. *Wrong if* the slow-honest-shelf case is flagged (lag-normalisation not working) or a hole shelf is not.
2. **Pacing per route** (built, see 8b) (the B rule) behind a switch, with the adaptation-off equals adaptation-on gate (5.1). *Wrong if* any final state differs, or a flood drives a device below the floor.
3. **Repair ladder + canary + self-witness** (H4, H5, H6) in front of `bridge`. *Wrong if* an honest, slow shelf is demoted, or a refusing shelf costs more than the canary.
4. **Promotion** (`trail-rules`) for hubs and **lock-in guard** (`ground-closure`, heimdall's decay). *Wrong if* a recovered route is never found again, or chance labels promote.
5. Constitution changes (D2, D3, D4 below), each its own piece, each needing your yes.

I recommend 0 and 1 first: they change nothing, and they produce the one thing every other step lacks, real traces.

---

## 8a. Wired so far (2026-12-10), in a separate clone

**Where.** `~/Downloads/workspace/foldbase-commons`, a local clone detached at `origin/main` `66e59a4`. The shared `eodb-clone` is untouched (it is on another session's branch with uncommitted work). You chose "the checked-out branch", which in a fresh clone is a detached head, so **nothing is committed and nothing is pushed**; commit onto a branch of your choosing when you want it kept.

**What was built (slices 0 and 1; all new files except two edits).**

| File | What it is |
|---|---|
| `app/commons-clock.mjs` | the difference clock, ported from `facade/marks.mjs` (time passes only when something makes a difference) |
| `app/commons-dmd.mjs` | `dmdWindow` ported from Zenodotus (cross-checked against the original on 20 series), plus `stable`, a bootstrap-derived tolerance, a shuffle null, and a ladder that stops at half the material |
| `app/commons-trace.mjs` | the private per-route trace: answered or not, listing times, push batches and their put-to-list lag in answered listings; capped, in memory, never in the log |
| `app/commons-standing.mjs` | the verdicts, each with its frame: answers, sticks, timeout, flapping; and where they differ from the typed rule |
| `app/commons-shadow.mjs` | the engine-facing side, with a guard so nothing inside it can reach the engine |
| `app/engine.mjs` | **+8 / -2 lines**: one import, an option `commons` (off by default), the guarded shadow, the existing `track()` wrapper told what happened, and a `commons()` accessor |
| `package.json` | **+5 lines**: the new modules in `files` (the packaging test caught this: the engine now loads them) |

**Evidence (ran, exploratory).**
- 32 new tests: clock 5, DMD 9, standing 13, gate 5 (the gate ones use the real engine over real relays).
- **The gate:** with the trace on, every sync pass reports the same counts, both devices end with the same entries, the relay holds the same objects, as with it off. With the shadow sabotaged to throw on every call, still identical.
- **Hole relay, real engine:** a relay that takes every write and lists none is flagged `refuses` by the device using it; its honest sibling `sticks`; both devices still converge.
- **Mutation check:** 11 distinct mutants (7 on the pure modules, 4 on the engine seam), all killed. Two were not at first: one survived because my tests never exercised the overdue rule (I added the case where in-flight batches outnumber settled ones; it is now killed), and one of my engine mutants was unfair (it broke the engine with the trace on *and* off, so the comparison saw nothing; I redid it so it breaks the engine only when the trace is on).
- **The existing suite on the patched clone:** 608 tests, 599 pass, 8 skipped, **1 failed, and the failure was mine**: the packaging test found `commons-shadow.mjs` missing from `package.json` `files`. Fixed; the tests that read `package.json` (47 with mine) pass. I did not re-run the whole suite after that fix.

**What was found by building it.** An outage must not erase history *by volume* either (a run of one outcome is stored at most 64 long); a window deeper than half the material hides a regime change; a first big sync must be one observation, not twenty; and the lag must be counted in answered listings, not milliseconds, or a device that slept looks like a slow route.

**What it does not do.** It acts on nothing: no verdict changes any behaviour. It shows nothing on screen. It sees only routes that pass through `track()` (relay, http, mailbox, mail, Drive and similar); the direct WebRTC, nearby and file links bypass that wrapper and are **not covered**. The `engine.mjs` hunks will textually conflict with the other sessions' edits when merged (four small hunks).

## 8b. Slice 2 wired (2026-12-10): per-route pacing, behind a switch

**What it is.** `openSpace({ pace: true })` (or `{ ceiling }`), **off by default**. A timer-driven pass (`syncOnce({ paced: true })`, which the engine's own timer sends when pacing is on) may skip a route that is not due. A route's wait doubles on every visit that made no difference (nothing new listed, no new name put) and drops to one pass when one did, never past a ceiling; the wait is counted in passes, not minutes, so a device that slept has not aged its routes. New file `app/commons-pace.mjs`; `engine.mjs` is now **+43 / −14** lines against `origin/main` (shadow seam and pacing together); `package.json` +6.

**What is never paced (the correctness plane).** A write: while this device has entries no route holds (`undelivered() > 0`), every pass is full. A pass someone asked for (`syncOnce()` with no options) is always full, including one queued behind a paced pass. A first look at a route. Any pass while a live link (nearby, direct) is up. And a quiet route is still visited at least every `ceiling` passes, so a route that went dark and returns is found again (heimdall's "lock-in").

**Measured, with the real engine over real relays (exploratory, one machine, small invented scenarios, not real traffic):**

| | full passes | paced (ceiling 16) |
|---|---|---|
| a quiet device, 64 passes: route calls | 896 | 56 |
| a relay that takes every write and lists none, 48 quiet passes on two devices: re-sends | 784 | 139 |

The second number is far smaller than the model predicted, because pacing alone does not stop a device re-sending to such a relay at each visit. That is slice 3 (repair ladder, one-entry canary, self-witness).

**Tests: 26 new** (pacer alone 9; real-engine gate 11; reporting 6), **16 mutants all caught**. The gate tests show: both devices end holding exactly what they hold with full passes; a write reaches every relay in the pass it is made; a new entry reaches a quiet paced device within `ceiling + 1` passes; calls are at most a quarter; under a flood of news a paced device makes no more calls than a full one; an explicit sync is full; a dead route is backed off, does not starve the live one, and is found again within the ceiling.

**Two bugs found by reading my own diff, written as failing tests first, then fixed.** A pass that visits only some routes was judging the whole on what it saw: (1) it reported "every route failed", then "could not send", when a dead route happened to be due alone while a healthy one waited; (2) a guest was told it was "alone" when a partial pass visited only a route the founder was not visible on. Both now judge on every route; a pass that looked everywhere is the only one that may say nobody is there. Real errors are still reported (every route down; a guest that truly sees nothing of the founder).

**The existing suite, after this slice:** 634 tests, 624 pass, 8 skipped, **2 failed**:
- the packaging test, **mine again**: `app/commons-pace.mjs` was missing from `package.json` `files`. Fixed. I re-ran the 78 tests that read `package.json` or are mine; I did **not** re-run the whole suite after that last fix.
- `large-entries` test 5, **not mine**: it fails **7 of 25 runs on pristine `origin/main` (`66e59a4`) and 7 of 25 on my clone**, alternating (exploratory, n = 25 each, one machine). It is an existing flake. I left it alone.

**Typed gaps this slice adds (declared, not derived).** The ceiling, 16 passes: the knee of the simulated B8/B16/B64 policies, to be replaced by the DMD window over a device's own news gaps once there are traces. The cap on remembered names, 256. The doubling is the engine's own backoff shape.

**Not done.** No repair ladder, canary or self-witness yet (slice 3). `networkBack()` (uncommitted on branch `ask-plain`) must call `pacer.force()` when it lands. The direct, nearby and file links are neither traced nor paced. A guest's "alone" flag is only updated by a pass that looked everywhere, so on a paced device it can lag by up to a ceiling.

**Beside the code.** The app copied five of my files into this clone's root (the design doc, the model and its results, the DMD check and its results). They are untracked; a `git add -A` would sweep them in.

## 8c. Slice 3 wired and merged locally (2026-12-10): the repair ladder

**What it is.** `openSpace({ repair: true })`, off by default (`app/commons-repair.mjs`). A name, or an entry, sent to a route and not shown by it waits 2, 4, 8, then 16 passes before it is sent again; the **first** send is never held back, and a name that shows is forgiven at once. A route with a send outstanding three times is noted as suspect for this device (`space.repair()`); nothing is withheld by the note. It applies only to the engine's timer passes: never to a sync someone asked for, never to a nearby or direct link.

**What building it taught (it corrects my own model).** A silent relay costs two things, and the model saw only one: `bridge()` re-puts the same name every pass, and those re-puts come back **409** because the engine re-seals the bytes with a fresh nonce; and `deliver()` finds none of this device's own entries held there and **republishes them as a brand-new segment under a new name, every pass**, so the relay's storage grows with copies. A per-name ladder did nothing until I counted the 409s and tracked entries as well as names.

**Measured, real engine and real relays (exploratory, one machine, small invented scenarios):** a relay that takes every write and lists none, 48 quiet passes on two devices: 776 to 784 re-sends with full passes, **57** with the ladder. 64 passes: pacing alone 187, ladder alone 76, both together **38**.

**Tests and mutation checks.** 14 unit and 11 engine-level ladder tests; every breakage tried is caught by a named test. Two things I got wrong on the way and fixed: two of my mutants were syntax errors and "failed" for the wrong reason (discarded, redone validly), and a live-link guard survived until its test measured bytes per pass (a threshold of 50 percent was too loose; the real code gives 100 percent, the mutant about 67).

**The merge.** `origin/main` moved three times while I worked (the network-setup, envelope and key-ring work; route-memory; then pull requests 33 to 35). `engine.mjs` had 7 conflicts, resolved by keeping main's changes and layering mine on top. Three integration points: `networkBack()` now resets the pacer; a route that route-memory is holding (it fails at once with `backoff`) is **not recorded** by the trace, or a dead route would look alive; and the trace uses route-memory's own classifier instead of a copy. One test needed `retryMs: 1`, because route-memory holds a dead route for wall-clock time.

**A gate that asserted the wrong thing.** My "trace on equals trace off" test compared the count each sync pass reports. Those vary with engine timers even with everything off (2 of 8 trials under CPU load, exploratory). The guarantee is about the **state each device ends in**, and that was identical in every trial, quiet (12 of 12) and loaded (8 of 8). The gates now assert that, and I re-checked they still catch a trace that changes the end state.

**Status.** One commit on a local `main` in this clone, rebased onto `origin/main` `74186ee`: 18 files, 1,374 insertions, 21 deletions. The repo's whole suite on that exact tree: 1,059 tests, 1,037 pass, 0 fail, 20 skipped, 2 todo. **Not pushed.** The five scratch files at the repo root are untracked and not in the commit. An older pre-merge copy of my files is in `git stash` here.

**Still not done.** No limit of one send per visit on a suspect route (it would slow legitimate repair); direct and nearby links are neither traced nor paced; the ceiling of 16 passes and the suspect threshold of 3 are typed gaps, to be replaced by DMD windows over a device's own traces.

## 9. Decisions that are yours (the system cannot make them)

- **D1 Two planes.** Adopt the rule and the adaptation-off gate as a standing test.
- **D2 Founder-only powers.** Lose the founder's device and the space cannot add a path or remove a compromised device. Options: stewards (k of n), or accept the risk. It changes the trust model.
- **D3 Private-address routes from the log.** Allow a log-announced LAN relay only after it proves it holds the space key (the `nearby.mjs` HMAC challenge pattern), so the natural offline shelf can be found. It relaxes an SSRF defence.
- **D4 A cipher-suite field in segments.** Today there is none, so the network cannot migrate its own crypto. A self-improving security posture needs it. Breaking change (precedent: the envelope change).
- **D5 Words.** Replace "Everyone can stay in sync" with what this device last heard. A UI change.
- **D6 Ceiling.** The freshness ceiling C, as a visible setting.

---

## 10. What the other live sessions said (reported, not verified)

Seven local sessions were live; I messaged all. Six answered, one message was **not delivered** ("Jesus sickness music video": held for permission, expired; unrelated to Foldbase, nothing lost).

- **Foldbase distributed LLM inference:** `hops.test.mjs` (sync across relays through hop devices); idle cost 2.4 req/s; `branches.mjs`; A9 trail contract and an Ostrom reading in its `NETWORK.md`; a relay listing memo that makes a test fail 2 of 20 times (cause unknown; held back). Editing `engine.mjs`, `history.mjs`, `automation.mjs`, `headless.mjs`, `index.html`, `installs.mjs`.
- **Foldbase network map UX:** you said no node map; rows of your own mirrors and always-on devices. `syncBlobs` hid failures behind a route that read OK (fixed). Relay open to strangers unless `RELAY_KEY`; mirrors can write junk; removed device keeps the old pass. Reachability views must stay local to the viewer. Editing nothing.
- **Airtable ... (and its fork):** the fork owns `peers.mjs`, `direct-retry`, Nostr, and the uncommitted `route-memory.mjs`, `limits.mjs`, `relay.mjs`, `net.mjs`, `engine.mjs` on branch `ask-plain`; the parent owns envelope, mail, DM, node-roles, `engine.mjs`. Two timing tests currently fail in the full suite (reported, the fork's work in progress).
- **Latest fold chat:** the archive negatives in section 3; derive network timeouts from the measured round-trip distribution, not declared budgets; `pharos/lib/sig.mjs` `Tail`/`Fold` as a shape for route memory (reported).
- **Holograph and holographical identity:** a verdict should survive removing any one source; `holdsFor(entries, key, sources)`; **no Sybil resistance** (a source counts once by name); the log's order is not the clock, which matters offline; similarity must never stand in for identity.

**Collision map:** do not touch `engine.mjs`, `index.html`, `installs.mjs`, `peers.mjs`, `route-memory.mjs`, `limits.mjs`, `relay.mjs`, `net.mjs` until the sessions that own them land their work. New modules plus tests only.

---

## 11. What I did not verify

- Nothing here was measured on real traffic. The model is mine; its world is invented.
- The Bluetooth carrier has never run on a phone; I cannot say how it behaves offline.
- I did not read the bodies of `consequential-surprise.js`, `arrow.js`, `level-profile.js`, `return-curve.js`, `settling.js`, `witness.js`, or archive amendment A9's results.
- I opened only the head of `pharos/lib/reach.mjs`: it is the sibling-checkout resolver; another session described it as "remember the path that worked", which may be a later part of the file.
- Clone heads are dated 2026-12-07/08; the working copies have moved. Line numbers will drift.
- "No importer" means none found by a text search of seven clones. A caller under another name would be missed.
- DMD: you settled the meaning on 2026-12-10 ("the difference that makes a difference"). The first version of section 7 treated Dynamic Mode Decomposition as a second DMD; it is now instrument 6, one estimator for the same question over rounds.

Files beside this one: `commons-sim.mjs`, `commons-sim-results.txt`, `dmd-sites-check.mjs`, `dmd-sites-results.txt`.
