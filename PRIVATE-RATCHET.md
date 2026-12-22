# Private ratchet and scoped merge: design note and pre-registration

Stamp: 2026-12-21, Foldbase `4143ad8` (main), working tree already modified by other work; this file is the only change made here. Nothing is built, wired or run. Everything below is a design with pass marks written BEFORE any code, so the code can be judged against them. Not audited.

Read from `origin/main` at `4143ad8` after `git fetch` on 2026-12-21 (local `main` equals it). The working tree has uncommitted changes from other work; none was read for this note.

**Typed gaps in the numbers below (rule 13).** The skipped-key window of 64 (R5), the 4-sigma bound and 2^16 positions (R3), the 2^20 samples (R2) and the 1,000 messages (R4) are typed in, not measured against a null or derived from the material. Each is a placeholder for the first run to replace with a value measured against a null, and none may be quoted as a result. No number here has a split yet; any later one is exploratory until a held-out run exists.

## The ask, in the owner's words

Each device's perspective must not be reducible to another's. Data passes between devices over ordinary channels but is encrypted at once. Only the original experiencer can read what it experienced, even against a future quantum computer. Devices may merge and then share chosen parts, and those parts must encrypt the same on both.

## What exists and stays (read from the code, not run)

- Seal-at-source tokens, AES-256-GCM, circle id as authenticated data: `hyphae-extension/crypto.js`.
- Hybrid X-Wing wrap for new devices; AES-256-GCM and HMAC-SHA-256 for content: `QUANTUM.md`.
- Beside pairing, QR plus a spoken short code, no public record: `PAIRING.md`.
- A passkey (WebAuthn PRF) that locks a stored password on the device: `app/keys/con-figure/passkey.mjs`.
- The shared log keeps **no deleted keys** on purpose, so people can catch up (`app/ENVELOPE.md`). This note does not change that.

## What is new: two layers

**Shared layer (unchanged).** The log, the epoch key, per-object keys. Catch-up works. Not private to one experiencer by design.

**Private layer (new).** A per-device hash ratchet that erases. It holds what only this device experienced.

```
S_0      = KDF(D, e_0)                     D: device root secret, e_0: local entropy
S_{n+1}  = H("step" || S_n || obs_n)       then S_n is erased
K_msg_n  = KDF(S_n, "msg")                 AEAD key for item n
K_scope  = KDF(S_n, "scope:" || name)      one-way child, shareable
P_n      = PRF(D_perturb, n || position)   perturbation key, never in any scope
```

`D` comes from the passkey PRF output (browser) or a hardware-held key (desktop, Android), never exported. `D_perturb = KDF(D, "perturb")` is separate from every scope key, so sharing a scope never lets another device reproduce this device's perturbation.

## Merge

1. Authenticate beside, as `PAIRING.md` does.
2. Exchange over X-Wing (post-quantum KEM). No P-256 step. No `eodb-join:` bearer link.
3. Both devices contribute entropy: `K_shared = KDF(kem_secret || c_A || c_B || scope)`. Neither device owns it.
4. Run a shared ratchet from `K_shared`. It advances only on events both sides have signed into a hash-chained, parent-referencing log, so concurrent entries have one canonical order. Each state carries an epoch number; a device behind or forked is detected by mismatch and re-syncs, it does not guess.
5. Where this sits on the cube is the owner's reading. `SYN·Figure` and `SYN·Pattern` are gaps in `app/keys/README.md`, but their stated gaps are about merging two key changes and making one group key from several groups; merging two devices' scopes is a neighbour of those, not the same act, so it is not claimed to fill them.

## Claims, pass marks and falsifiers

Each is stated so a test can fail. The tests are written first and must fail against the current tree.

**R1. Forward erasure.** After `step`, the previous `S_n` is not recoverable from device storage, and `K_msg_n` can no longer be derived. Pass: a test that snapshots storage after the step and finds no byte string from which `K_msg_n` can be recomputed. Falsified if any retained state or log line reproduces it.

**R2. One-way scope.** Given `K_scope`, no function of the shared material yields `S_n`, a sibling scope, or `P_n`. Pass: the scope derivation shares no input with the others beyond `S_n` inside the KDF; a test shows two scopes' keys are unrelated under a distinguisher test at 2^20 samples (exploratory, not a proof). Falsified if the scope key is a prefix, XOR or truncation of anything else.

**R3. Perturbation independence.** Two devices that have merged a scope still produce perturbations that agree no more than chance outside the shared scope. Pass: bit-agreement of `P_n` between two devices stays within binomial noise at 2^16 positions (4 sigma). Falsified if it exceeds that, or if `D_perturb` is derivable from `K_shared`.

**R4. Same encryption on both sides.** After merge, a message sealed under the shared ratchet by device A opens on B at the same epoch and message number, and not at a different epoch. Pass: round trip at 1,000 messages with random reordering, drops and one forced fork; all deliverable messages open, the fork is detected, no message opens at the wrong epoch.

**R5. Out-of-order channels.** Messages delivered late, duplicated or skipped still open within a bounded window of skipped keys, and a duplicate is refused. Pass: window 64; a replayed message fails.

**R6. Quantum.** No asymmetric key agreement of any suite below X-Wing is used anywhere in merge or in the ratchet. Pass: a static check over the new modules finds no P-256 or X25519-alone key agreement. This does not cover the one-time identity signature, which is `QUANTUM.md`'s typed gap until ML-DSA cosigning is wired.

**R7. No master.** No code path derives every device's `S_0` or `D` from one value. Pass: a grep-level test that `D` is generated from the device's own entropy and no function takes two devices' roots.

## What this does not do (typed gaps, stated now)

- A copy of a device's current `S_n` reads everything not yet erased and everything after. Hardware binding raises the cost; it does not make it impossible.
- In a browser there is no attestation that the passkey PRF is hardware-held. The ratchet's root is only as good as the platform.
- Sharing a scope cannot be undone. Removing a device means a new epoch without it. It keeps what it already received.
- A merge shows that a merge happened, and the shared scope is as secure as its weakest device.
- Erasure means loss. If `S_n` is lost the private layer before it cannot be recovered. How the recovery phrase relates to `D` but not to erased steps is an owner decision (below).
- Metadata (who, when, size) is not hidden by this; `join-attack.mjs` measures part of that.
- Perturbation as watermark is attribution, not confidentiality. It rides on top of the ciphertext path, not instead of it.

## Owner decisions, not mine

1. Which data is private-layer (erasing) and which stays shared-layer (catch-up). The default proposed here is shared-layer for everything existing, private-layer only for new kinds that opt in.
2. Whether loss of the private layer is acceptable, and what the recovery phrase may cover.
3. Symmetric merge (both devices equal) or one absorbing the other. This note assumes symmetric.
4. Whether old P-256 devices may merge at all, or must first take a hybrid key (which changes `deviceCode`; see `QUANTUM.md`).
5. Whether the perturbation layer belongs in this repo, or stays where the earlier experiments live.

## Status, 2026-12-21

Built: the ratchet and scope derivation (`app/keys/ins-pattern/private-ratchet.mjs`), mapped as the act `private-ratchet` in `app/keys/map-data.mjs` (INS·Pattern, nominated, partly). R1, R2 and R7 pass (`app/test/private-ratchet.test.mjs`, 8 tests, exploratory, one machine) and `keys-map.test.mjs` passes. Not built: R3 to R6, merge, any wiring into the engine.

## DRY: one copy of each primitive (2026-12-21)

Found by grep, exploratory: HKDF is written out by hand in 9 files under `app/` outside `vendor/` and `test/` (`portal-node.mjs`, `doc-link.mjs`, `net.mjs`, `forms.mjs`, `nearby.mjs`, `keys/con-figure/pq-wrap.mjs`, `keys/def-ground/box.mjs`, `keys/con-figure/passkey.mjs`, and `private-ratchet.mjs`, which this work added) and in `vendor/editors/crypto.js`. The standalone `~/hyphae-extension` (not a git repo, not part of this repo) has its own in `invite/spake2.js` and `drive/seal.js`.

Done: `app/keys/kdf.mjs` is the one copy of HKDF-SHA-256, HMAC-SHA-256 and `concat` for `app/keys/`, pinned by RFC 5869 A.1 and RFC 4231 case 1 (`app/test/kdf.test.mjs`). `private-ratchet.mjs` now imports it.

Not done, one commit each, each with a known-answer test taken from the module's CURRENT output before the move (so the move is checked against what it did, not against itself): the other files above. They differ (some derive keys, some bits, some with a salt), so they are not a mechanical swap, and `engine.mjs` and others carry uncommitted work from elsewhere.

Rule 15 limit: the extension cannot import this repo's helper, and its code is not copied in here. It gets its own single copy (`spake2.js` already exports `hkdf`; `drive/seal.js` can use it), and any ratchet there is a separate port the owner decides on. Typed gap.

What "hyphae works this way" means, so nothing is promised that the design cannot do: a hyphae token (`hy1.`) is opened later, from mail or a document, by every member of a circle holding a static key. A forward-erasing ratchet cannot open an old token, so it does not replace `hy1`. It is a second, opt-in kind (private, one device) beside it. Which data takes it is owner decision 1 above.

## Hyphae and outside agents, and scrim (2026-12-21)

**Agent door (built).** `app/hyphae/agent.mjs` is the one door hyphae offers for content shown to an outside agent: the lease (what an agent may see), the gate (stand-ins for names, free text withheld) and the sealed workspace. It only re-exports the three modules, and `app/test/hyphae-agent-door.test.mjs` fails if any name is not the module's own export, so there is one copy of each piece. The production importers (`app/agent.mjs`, `app/connect/lease.mjs`, `tools.mjs`, `leased.mjs`) now import from the door. The tests that exercise these modules pass (exploratory, one machine).

**Why a door and not a move.** The owner chose "move it under hyphae". Physically moving the three files breaks the owner's rule, enforced by `keys-map.test.mjs`, that the folder of a key module is its cell on the cube (lease DEF·Pattern, gate SEG·Ground, seal INS·Figure), and about twenty files name those paths. The door gives hyphae the single entry point without breaking that rule. If the owner would rather give the rule up, the move is mechanical and I would do it in its own commit.

**Scrim.** The term appears nowhere in this repo or the standalone extension (searched; the only hits were "discrimination" and vendored libraries). Another session reported that scrim is a local gateway between a coding agent and a model API that swaps personal values for stable aliases from a local vault and restores them on the way back, that it lives in `~/scrim` and a private repo, and that it is to be added to the standalone hyphae repo by that session. I confirmed `~/scrim` exists with a git history; I did not read it or check its claims, and I built no scrim here. Under rule 15 it is not copied into this repo.

**Networking (examined 2026-12-21, read from the code at `4143ad8`, not run; exploratory).**
- `app/hyphae/transport.mjs` only classifies routes and decides whether this node dials them; it carries and seals nothing.
- **Log segments are sealed before any route.** `engine.mjs` `send()` hands `carrier.putNew(name, bytes)` the plain bytes, and the carrier is `sealedCarrier` (`app/net.mjs`): AES-256-GCM under the space key, bound to the object name. Names are sealed too (`nameSealer`), and routes can be padded (`veil`). `direct.mjs` says outright that sealing is layered on by the caller, so a direct link carries the same ciphertext as a relay. Introducer drops (`engine.mjs` near lines 621 and 646) are AES-GCM too. All symmetric, so a recorded copy is not opened by a quantum computer, provided the space key itself was delivered under the hybrid wrap (`QUANTUM.md`).
- **Live notes are not sealed by hyphae.** `engine.live.send(note)` goes to `hub.live(note)` (`app/peers.mjs`) to `bothWays(channel).live.send` (`app/direct.mjs`), which does `channel.send(JSON.stringify({ ...note, t: 'live' }))` on the WebRTC data channel. Whatever the caller puts in the note is protected only by WebRTC's own DTLS, which is classical key agreement, so a recorded live session is the harvest-now-decrypt-later case. Live notes are "kept nowhere" by the receiver, but a network observer can keep the ciphertext. This is a finding, not yet a fix. The fix that fits this work is to seal each note under a scope key from the private ratchet (or the epoch key) before `channel.send`, and open it on receipt. That edit is in `direct.mjs`/`peers.mjs` and the engine's live path; `engine.mjs` carries uncommitted work from elsewhere, so I have not touched it.
- **Live-note sealing, built but not switched on (2026-12-21).** `app/net.mjs` `liveSealer(key)` seals a note under the space key (AES-256-GCM envelope, fixed name `live`); `app/direct.mjs` `bothWays(channel, { sealer })` seals on send and, when a sealer is set, refuses any plain live note and any frame that does not open (no downgrade); `app/peers.mjs` `peerLinks({ liveSealer })` passes it to each link (a function is asked for at each link, so a key change is followed). `app/test/live-seal.test.mjs` (7 tests, written first and red before the code; exploratory, fake channels) shows a wire frame holds no plain words or field names, a tampered frame, a wrong key and a plain note are all dropped, and a note over the old limit is still refused. With no sealer, behavior is unchanged (a control test says so). **Switched on in the engine (one line near `engine.mjs:555`, committed alone; the file's other uncommitted hunks are not in this commit).** `app/test/presence.test.mjs` has a new test between two real engines on the recording RTC stand-in: the note still arrives, a live frame crosses the wire, no frame holds the document id or the name, and every live frame carries a sealed body. **Falsifier, run:** with that engine line removed the same test fails ("a frame holds the document id"); with it, 11 of 11 pass. Typed gaps: the sealed-frame limit `LIVE_WIRE_MAX` is a typed-in guess for the envelope's size; (replay is now closed, see the falsification run below); the space key stands in for the question of a ratchet scope key, which fits single-device material, not notes every member must read. `liveSealer` also takes a function, so a key change is followed at each note.
- **Examined later the same day (read from the code at `4143ad8`, not run; exploratory):** every route adapter in `engine.mjs` (`relay`, `http`, `mailbox`, `lora`, `outlook`, `jmap`, `gdrive`, `matrix` and the rest of `rawAdapters`) is wrapped by `N.segmentCarrier` (line 864) before the engine writes to it, and direct peers are wrapped the same way (line 872), so what reaches a place is the sealed envelope in every case I read. The Matrix shelf's own header says the server holds only ciphertext, names and bytes sealed above it, and that it was tested against a stand-in for the homeserver and not a live one; I did not run it. The AP, ATProto and Nostr introducer drops share one `sealedDrop` (AES-256-GCM under the space key, an address that is a hash of the key and a label, a ten-minute lifetime, a hand-set bound on size). What none of this covers: the credentials a person sends to a Matrix or mail provider (a token over TLS, classical, and a secret about an account, not about the content), and the metadata a provider sees (who, when, how big). The hand-off files (`rawAdapters.file(BY_HAND)`) use `eodb-hand/1` and were not traced further.
- **Still not examined:** the signalling exchange itself beyond what `PAIRING.md` says, DTLS fingerprint pinning, timing and size patterns on any route.
- **F2 and the existing `head=` (2026-12-22):** I looked at carrying a pin in the live `head=` entry and decided not to, because it would not add a defense for the devices that read it: a device already holds the entries it has read, so a forged place cannot remove them from it. A pin protects a device that does NOT hold the history yet, which is a joining device, so the place a pin belongs is the join link, and that is in `engine.mjs` (`joinLink`, `parseJoin`), which carries uncommitted work from elsewhere. Recorded in `PQ-FOLD-2026-12-22.md` as the wiring F2 needs.

## Falsification run (2026-12-21)

Asked to break what was built, I ran 16 attacks (a throwaway script, not committed; one machine, one run, exploratory) against sealed live notes and the ratchet. **13 held, 3 broke.**

- **BROKE, real bug, fixed:** the live-note size limit counted UTF-16 characters, but sealing works on UTF-8 bytes. A note of 4-byte characters at the limit was accepted by the sender and silently dropped by the receiver (sealed frame 5,583 characters against a 2,987 limit, nothing delivered). The sender now counts bytes and refuses; regression tests in `app/test/live-seal.test.mjs` (three body shapes) were red first and pass after. Measured in the same run: the largest accepted ASCII note seals to 2,879 characters on the wire, under the typed `LIVE_WIRE_MAX` of 2,987, so the guessed 256-byte allowance for the envelope was enough, with about 108 to spare. Still a typed-in line, now with one measurement behind it.
- **BROKE, known and recorded:** a sealed live frame replayed by something on the channel is delivered again (3 deliveries for 1 send plus 2 replays). Notes carry no number. The channel is peer to peer under DTLS, so only an endpoint or someone who has broken DTLS can inject; a fix needs a per-session challenge from the receiver, or a clock window (a hand-set number, rule 13). Not built.
- **BROKE, a limit and not a bug:** restoring an old sealed ratchet state from a backup reproduces the old message key. The stored state is sealed under a key made from the root, so anyone with the root and an old copy of the blob reads the old state. Erasure protects only if no copy of an old blob survives (backups, snapshots, flash). Nothing in a store alone can detect a rollback; that needs an anchor outside it (a hardware monotonic counter, or a witness). This was already named under "What this does not do"; the run confirms it concretely.
- **HELD:** plain, malformed and mistyped live frames are refused without throwing; 5,000 seals of one note were all distinct; a note from another space does not open; a live note does not open as a log segment or under another name; no single-bit flip and no truncation of a sealed note opens (125 bytes tried each way); a failing sealer sends nothing in the clear; the ratchet resumes from its store needing no entropy and persists each step; a different root or a tampered store is refused with `WRONG_ROOT` and never silently reset; 201 stored blobs over 200 steps were all distinct; different observations diverge; zeroing the caller's root afterwards changes nothing.
- **Not attacked:** timing and side channels, a real browser's DTLS, memory remanence of derived keys the caller holds, the merge protocol (not built), and anything about the Matrix and ActivityPub paths.

### Fixes after the run (same day)

- **Replay: fixed in `app/direct.mjs` `bothWays`.** Each sealed end picks a random nonce for the link and tells the other in a sealed `hello`; every note carries the nonce of the end it is FOR and a number that only goes up, and ends process frames one at a time in arrival order. Tests written first and red before the code (`app/test/live-seal.test.mjs`): a recorded frame injected twice in a session is delivered once; a frame recorded in one session is refused in the next session of the same two devices under the same key; a frame reflected back to its sender is refused; twenty notes through a sealer with random delays arrive in order, once each; a forged plain hello changes nothing. The attack script's L1 now shows 1 delivery instead of 3.
- **What the replay fix does not do.** The first hello heard wins and is not changed, so a replayed old hello can make notes stop (they are sealed for a nonce nobody holds); it cannot make an old note count. Up to 8 notes sent before the other end has said hello are held and the rest are lost (`PENDING_MAX`, typed in, rule 13: a hand-set bound); after the hello nothing is held back by it. One more measure (exploratory, one run): the largest accepted ASCII note is 2,919 characters on the wire, so `LIVE_WIRE_MAX` was raised to allow 320 for the envelope and session fields (about 130 spare); the counter adds a digit at a time.
- **Rollback: fixed only where there is something to anchor to.** `makeRatchet({ anchor })` takes an optional `{ read(), write(n) }` counter kept where a copy of the store does not reach; a stored state older than the anchor is refused as `ROLLED_BACK`. The store is saved first and the anchor moved after, so a crash between them leaves the anchor behind and the next start catches it up (tested). With no anchor the old behavior stands and a control test says so. **No anchor is provided or wired:** a hardware monotonic counter or a witness is a platform choice that belongs to the owner. Without one, restoring an old backed-up state still reproduces the old keys.
- **Serial and parallel runs.** Related networking tests (presence, direct, peers, webrtc): 69 of 69 pass serially on this branch and 68 of 68 on a clean `origin/main`. Run in parallel with more files, four schedule-sensitive tests (connect and retry timing in `direct-listen`/`direct-retry`) failed on this branch under load; they pass alone and serially, so I read that as load, not as this change, but I did not trace why they are that sensitive.

## Order of work, each step test-first

1. Tests for R1, R2, R7 against a stub module (`app/private-ratchet.mjs` (to move to `app/keys/ins-pattern/` when mapped), a new file); they must fail first.
2. Implement the ratchet and scope derivation; make R1, R2, R7 pass.
3. Tests, then code, for R3 (needs owner decision 5).
4. Merge in `SYN·Figure`: tests R4, R5, R6, then code. Regenerate `app/keys/README.md` with `node app/keys/map.mjs --write`; `keys-map.test.mjs` will fail until the data names the new acts.
5. Only then any wiring into the engine, which is the owner's call, with the engine's kind-line ratchet (`engine-ratchet.test.mjs`, baseline 20) respected: the new code lives outside `engine.mjs`.

Nothing here is committed or pushed.
