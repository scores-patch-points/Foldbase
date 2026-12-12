# The Declaration as reading capacity, and provenance you can replay

Three modules, one idea: **good code shows how it was made**, and the making is checkable because every link is
recomputable and the trace is replayable.

## 1. The capacity (`udhr.mjs`)

The Universal Declaration is not used as a banner. It is parsed into **karaka frames**: Panini's roles (agent,
object, instrument, recipient, source, locus) plus the roles a bill of rights forces and classical grammar cannot
express: right-holder, duty-bearer, forbidden act, permitted act, condition, purpose, remedy, and the scope of a
derogation. Those eight are the plus.

Every frame quotes its article **verbatim**, and `ungrounded()` fails if a quote has drifted. The **closed inventory**
of roles the text actually uses is the capacity: a role the Declaration never uses cannot be assigned, so a text that
needs one fails loudly (`unreadable`) instead of being misfiled. The corpus digest fixes which rendering was read.

## 2. The receptors (`udhr-receptors.mjs`)

Each deontic frame compiles to the immune organ's own predicate shape, so a Declaration obligation installs, composes
and fires beside every other receptor. Ten requirements, each traceable to the frame that justifies it.

**Article 29(2) is the tolerance gate.** A learning organ that fires on speech commits autoimmunity. A limitation
receptor fires only when all three conditions hold — determined by law, a purpose 29(2) names, and necessary in a
democratic society. Otherwise it is **suppressed and counted**, never silently dropped: autoimmune pressure stays
visible.

## 3. The creation chain (`udhr-attest.mjs`)

Eight required links, each committing to the one before it:

| link | what it is | how it is checked |
|---|---|---|
| source | which rendering of the Declaration | recomputed from `udhr.mjs` |
| capacity | the karaka inventory | recomputed |
| requirements | the compiled receptors | recomputed |
| task | what was asked | recorded (digest) |
| generator | what made it, and its config | recorded (digest) |
| edits | the ordered changes, with their values | recorded; replayed |
| gates | the checks that ran, with verdicts | recorded (re-running needs the harness) |
| artifact | the result | recomputed from the bytes |

A missing link is a **named** gap. A link edited after chaining breaks the chain at that link. A chain rebuilt under
another corpus is refused even with every link intact.

## Reproducible, not just attested

`manifestOf` records the **base** and the **values** of every edit; the chain commits to the manifest's digest;
`reproduce(s)` rebuilds the artifact from the base and returns it. So a third party does not have to trust the
statement: they replay the trace and must land on the attested artifact. Same inputs give the same head, so a claim
is reproducible rather than anecdotal.

**Work** (`bits`) is ground over the head, so re-labelling an old artifact under a new corpus costs the work again.
That is what it buys: a ratchet against re-labelling and bulk minting. It is not Sybil resistance, and it says
nothing about whether the code is good.

**The mark is not the proof.** A provenance line can be embedded and can be stripped; stripping it changes the
artifact digest, so the stripped copy fails the claim while the original still passes. The chain head is the mark.

## Frontier work: exempt from replay, from nothing else

Work whose value is novelty cannot always be reproduced — the first of its kind has no prior art to replay against. So
the chain allows a **declared** `frontier` link: `{ why, bounds, successor }`. It sits inside the chain, so it cannot be
added after the fact without breaking every later link, and `why` is required (a claim without a reason is refused at
construction).

What it changes is exactly one thing: **replay is no longer required**. What it does not change:

- grounding is still recomputed (a forged corpus still fails);
- every required link is still required;
- the artifact in hand is still compared;
- a manifest that *is* offered and does not replay is a **broken trace**, never an exemption — frontier waives the
  requirement to have a manifest, not the correctness of one you give.

The result carries a `standing`: `verified` (complete and replayable), `frontier` (complete, replay waived and declared),
or `unprovenanced`. A frontier artifact is never labelled reproducible; the label is the evidence.
## The honest decomposition

"Ethically generated" is four separate claims, and the modules keep them separate:

- **grounded** — the corpus digest is the rendering it says (recomputed).
- **compliant** — the receptors, recomputed, are the ones claimed; whether the artifact satisfies them is a
  separate predicate run, never a signature's opinion.
- **attributed** — signed, naming the signer (and, later, logged so it cannot be backdated).
- **reproducible** — the trace replays to the attested bytes.

## Typed gaps

- The frames are an editor's parse, not an automatic derivation; each is held to a verbatim quote.
- One rendering is the corpus. Another rendering is another capacity, with another digest.
- Article 22's progressive realization is refused as a predicate rather than faked.
- No transparency log yet: a signer is named but not witnessed.
- Work proves cost, never ethics.

