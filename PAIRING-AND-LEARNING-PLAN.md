# Plan: private dead-simple pairing, AP/ATProto roles, learned transport

Goal, in order: (1) two devices connect dead-simply with **no public record**;
(2) ActivityPub and AT Protocol take their honest roles; (3) the transport's
hand-set numbers become **learned from the material** where the material allows;
(4) the remaining addendum gaps (keeper, push, suspect demotion). assay: every
phase ships tests, docs, and stated limits. Nothing here re-decides
`pharos-spec-v1.md`; the transport addendum's built/tested/not-built labels get
updated as items land.

Standing constraints (from the addendum, kept): relays see sealed bytes only;
one live route suffices to read (`minOk: 1`); a key opens everything unsealed
so walls are door + disclosure, never encryption alone; blind boxes stay blind
(no per-account ledgers, no census); Reticulum-carried data never flows into
training sets.

## Phase 1 — Pairing with no public record (first)

Why first: everything else rides on introductions, and the auth pattern built
here (short code authenticates, bulk travels anywhere) is what the AP/ATProto
introducers reuse in Phase 2.

1. **SAS codes both sides** (`welcome.mjs` pattern, extended to sessions).
   New `sessionCode({ ours, theirs })`: 16-char `xxxx-xxxx-xxxx-xxxx` from both
   session keys. Auto-compared over a proximity channel (QR/BLE — the channel
   itself is the authentication); voice/eye-compared when remote. Connect
   completes only on match; mismatch fails closed (`CODE_MISMATCH`, as today).
   Local auto-match is allowed **only** over a proximity channel, never over a
   relay.
2. **QR two-scan flow** (`beside.mjs` framing, already text-complete): laptop
   shows `FBQ1.` (link + one-time secret + signed offer, packed, length-guarded
   at `MOST` 1800 with plain-words refusal); phone scans, shows its sealed
   reply; laptop scans. Paste (`FBH1.`) where there is no camera. UI copy only —
   the bytes already exist.
3. **Nearby first-join** (`nearby.mjs:whenReady` + `live`): document and test
   the founder-present join with no internet; Android shell path primary,
   QR fallback elsewhere. Membership HMAC stays the gate; the ephemeral
   per-space id stays the name (says nothing elsewhere).
4. **Relay-assisted remote fallback**: bulky sealed parts over *any*
   introducer (relay drop, Nostr, later AP/AT — all equivalent here); the
   short codes read aloud. A swapped part fails closed against the code.

Acceptance: stand-in radio tests — MITM swap refused; airplane-mode pairing
works with a fetch spy asserting **zero network calls**; over-long link refused
with plain words. Honest limits (documented, not fixed): a radio-range
listener sees names/sizes/timing; a photographed QR is bearer until used
(one-time secret + short expiry are the mitigation); a compromised device
defeats everything on it.

## Phase 2 — ActivityPub and AT Protocol (approved roles) — introducers BUILT

`ap:` is an **introducer + handle, never a shelf** (no create-only immutable
store, federation trims, the actor id links every pocket that reuses it —
§8's one-global-id problem). `atproto:` is an **introducer + personal shelf +
wake** (repo records are signed and TID-ordered, blobs are addressable, the
firehose is the first real subscribe). Introducers built 2026-12-12
(`app/ap.mjs`, `app/atproto.mjs`, engine fan-out, `ap-intro`/`atproto-intro`
suites); shelf + wake still open.

`ap:` is an **introducer + handle, never a shelf** (no create-only immutable
store, federation trims, the actor id links every pocket that reuses it —
§8's one-global-id problem). `atproto:` is an **introducer + personal shelf +
wake** (repo records are signed and TID-ordered, blobs are addressable, the
firehose is the first real subscribe).

1. `app/ap.mjs`: `apDrop` introducer — sealed offer/answer as a
   followers-only/private note, throwaway key per note, expiry + taken-set
   like `nostrDrop`. Spike first against one server to find the portable
   C2S subset; if none is portable, the introducer is a sealed link + SAS and
   the shelf stays **NOT BUILT**, documented with the reason.
2. `app/atproto.mjs`: `atprotoDrop` (repo record in an obscure collection +
   expiry) + personal shelf (`putRecord/getRecord/listRecords` + blob upload,
   `HOSTS`-gated like `jmap.mjs`, token tab-only) + firehose wake (the
   relay-push gap's first implementation).
3. `route-policy.mjs`: `ap:`/`atproto:` vetting (`https:` only, no creds, no
   internal hosts from the log; `ap:` names an actor/server, `atproto:` a
   PDS host); added to `LOGGABLE`. `network-plan.mjs`: both `same-account`
   personal; `ap` additionally introducer-only (never an everyone dead-drop).
4. `engine.mjs`: `apRelays`/`atRelays` pools beside `nostrRelays`; `intro.put`
   fans out to every kind, `take` checks every kind; `canIntroduce` extended;
   `rawAdapters` gains `ap`/`atproto`.
5. Tests mirror `nostr-intro` (sealed, throwaway-signed, hash-named; control
   with no route; away-relay behavior) plus a mailstore-style conformance
   suite for the atproto shelf against a stand-in.

Open (decisions for the owner, as with Matrix §4): portable AP subset if the
spike fails; PDS quota/token custody; firehose cost. Still out: AP as shelf;
transit on either (both keep account/actor records — §9 forbids it).

## Phase 3 — DMD-learned numbers (parallelizable with Phase 2)

Per `commons-dmd.mjs`: each device keeps **local-only** observation rings
(list ms, miss runs, meeting delays, put failures by size — in device secrets,
capped, never in the log). On a slow cadence, `dmdValue(samples, stat,
{frame, stable:true})` per (route, conclusion); window found → size from the
window's value within its bootstrap tolerance; gap
(`insufficient_history` / `reach_exceeds_candidates`) → keep the hand-set
default and **surface the gap** in `routeList` (`learned.dmd`) — a route in
regime-change is news, shown beside its suspect flag.

In scope: `route-memory` base wait + doublings cap, peer listen/retry legs,
piece ladder, sync pacing. Stays hand-set: `STREAK`, TCP's `ALPHA/BETA/K`,
all `LIMITS`, `DROP_MAX`, QR `MOST`, suspect thresholds, rekey/rotation.
Tests: synthetic stable regime → window adopted; injected regime change →
gap fires + fallback; <8 samples → gap, never a number.

## Phase 4 — Remaining addendum gaps

1. **Keeper** (`app/connection-keeper.mjs`, pure): single visible state
   (connected / degraded / waiting) from `routeHealth` + `network-plan`,
   targeting one working path of each kind (always-on, local, live).
2. **Push/subscribe**: relay SSE/`/o?watch`, Nostr kept subscription, ATProto
   firehose from Phase 2 as the first live one; `watchRoutes` with poll
   fallback. The 50ms `wake` extends to relay-connected devices.
3. **Suspect demotion**: `routeMemory.suspect(uri, why)` fed by quarantine/
   seal-failure hooks; `order()` tries suspect last among answering routes;
   shown in `routeList`.

## Acceptance (whole plan)

- New suites green alongside existing transport suites; no new network calls
  in local-pairing tests; regime-change tests fail closed to defaults.
- Addendum labels updated per landed item; `WEBSITES.md`-style docs for
  pairing (`PAIRING.md`); each phase names its typed gaps and falsifiers.
- Out of scope: AP shelf, identity recovery policy, link-model v4 decision.
