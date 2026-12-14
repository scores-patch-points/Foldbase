# Quantum: what a recorded copy can and cannot give a future adversary

Stamp: 2026-12-14, Foldbase `9feb9a5` plus the change described here (pushed as `8a97b08` on `claude/wizardly-cori-mj3hq6`; no pull request opened). Measures below are **exploratory**: one run, one machine, not a fresh or held-out split.

Where each act of encryption and provisioning sits on the EO cube, and which cells are gaps: `app/keys/README.md` (generated; `app/test/keys-map.test.mjs` keeps it true, and checks that every `broken` act below is named here).

## The threat that matters: harvest now, decrypt later

A relay, a Drive folder or a mailbox keeps sealed bytes for years. An adversary who records them today and later has a cryptographically relevant quantum computer reads whatever was sealed under a key that was *agreed* with elliptic-curve Diffie-Hellman. What was sealed under a symmetric key alone (AES-256-GCM, HMAC-SHA-256, SHA-256) is not opened by it: Grover's search halves the exponent, and 256 bits stay out of reach. So the question for each place is one: **is a long-term secret established there by an asymmetric key agreement a quantum computer breaks?** A forged signature needs the computer *at attack time*, not a recording, so signatures are a second, later question.

## Inventory (read from the code at the stamp)

| Place | Primitive | Safe against a recorded copy? | State |
|---|---|---|---|
| Space key delivered on a key change (`rekey`), a sealed invitation, a mail key, a lock card (`sealFor` / `openSealed` / `deviceWrap`) | X-Wing (X25519 + ML-KEM-768) for a device made after this change; P-256 ECDH for a device that published a P-256 key before | **Yes** for the first; **no** for the second | **Wired in this change.** Before it, `app/keys/con-figure/pq-wrap.mjs` was built and tested and nothing called it: every wrap was P-256 (`git grep xw1` outside the test found nothing). `pathogens-and-vaccines.md` and the header of `pq-wrap.mjs` described it as in effect. |
| Epoch key, per-object content keys, sealed names, MACs | AES-256-GCM, HMAC-SHA-256 | Yes | Unchanged. |
| Recovery phrase (`FBRK-`) | 32 symbols of 5 bits = 160 bits, then a slow KDF | Symmetric; Grover takes 160 bits to about 80 of work | Not judged here. |
| Entry, grant, account, `head=` signatures | Ed25519 | Not against forgery at attack time | **Typed gap.** ML-DSA is not vendored (`vendor/pharos/vendor/noble-pq` has `ml-kem` and `hybrid` only). The signed `head=` entry (`witness.mjs`) is the cheap place for a post-quantum signature: the log is already hash-chained, so one signature over a head covers the prefix. |
| Live-stream chunk signatures (`live-crypto.mjs`) | ECDSA P-256 | Same class as above | Typed gap. |
| A visitor's form answers (`forms.mjs`: `newInboxKey`, `sealReply`, `openReply`) | ECDH P-256, then HKDF, then AES-256-GCM, to the form's public key | **No.** An answer sealed to a form's P-256 key and kept on a private inbox is readable later by whoever recorded it | **Typed gap, found 2026-12-14 after the first version of this file; the change above does not touch it.** The key agreement is the same class the engine had; moving it to X-Wing means a form's published key changes shape, and a page already published carries the old key. |
| Split key (`hyphae/vault.mjs`) | Shamir shares of a key over GF(2^8) | Not an asymmetric question: information-theoretic below k shares | No module outside `test/` imports it (`grep` of `app/` 2026-12-14); `engine.vaultKey` is a different thing (a stored secret). Built, not wired. Recorded so the map shows it as unwired rather than as a safeguard. |
| Nostr notes | secp256k1 Schnorr, fixed by the protocol | Same class; throwaway keys, authenticity only | Not ours to change. |
| Bearer link `eodb-join:` | Carries the space key in the clear | Not an asymmetric question: as safe as the channel it travelled | **Typed gap.** A link sent over a recorded classical channel hands the key to a future adversary. The beside/QR path touches no network (`PAIRING.md`); the far-apart path is not examined here. |
| WebRTC data channels, Matrix shelf, browser TLS to a relay | The browser's DTLS / TLS; Olm and Megolm | Not examined | Typed gap: whether payloads are sealed again at the application layer was not checked. |

## What changed

- `app/engine.mjs`: a device with no box key makes a hybrid one (`box-xw1`, 32 bytes) and publishes `xw1.` + 1216 bytes; `boxKeyValid`, `sealFor`, `openSealed` and `followRekey` accept both suites; `wrapKey` picks the suite from the recipient's published key; the `rekey` signature covers the suite (`PQ.rekeyFields`), so an older entry keeps the bytes it was signed over and a new one cannot be relabelled; hybrid wraps are bound to what they are for (`rekeyAad`, `sealAad`), so a key-change wrap does not open as a sealed message.
- `app/keys/con-figure/pq-wrap.mjs`: takes a payload of any length (the engine seals links and mail keys, not only a 32-byte key); `boxPublic(secret)`.
- `app/hyphae/reseal.mjs`: frames a hybrid device wrap as `"XW1" | KEM ciphertext | IV | ct` (1215 bytes for a 32-byte lock key; a P-256 wrap is 157). `app/hyphae/splice.mjs`: accepts a hybrid box key.
- Tests: `app/test/pq-wired.test.mjs` (7 pass, 1 `todo` typed gap). **Falsifier:** against the original `engine.mjs` the same file fails 7 of 7 (run 2026-12-14). Two older assertions that hard-coded the P-256 shape (`dm.test.mjs`, `reseal-space.test.mjs`) now say "hybrid".

## What it does not do

- **It does not move the past.** Every wrap already recorded to a P-256 key stays breakable by a future quantum adversary; rewrapping does not take that back. The newest space key stops being at risk only once every device holds a hybrid key and the founder has rotated the key after that.
- **It does not move an existing device.** A device whose store already holds a P-256 key keeps it and keeps being wrapped to the old way. Publishing another key would change what `welcome.mjs` `deviceCode` hashes and `stillVerified` compares, so every code a person compared for that device would stop matching. That is the owner's decision (re-compare, or a continuity record); it is the `todo` in the test file.
- **It does not protect signatures** (above).
- **A suite is read from the recipient's last published box key.** A relay that withholds a newer hybrid entry and shows an older P-256 one makes a founder wrap the old way. A per-pocket "no older suite" floor would close it; not built.

## Rollout order (the cost is one way)

An older build rejects a hybrid box-key entry (`boxKeyValid` required 130 hex digits), so a new device is not "ready" in a pocket whose founder is on an older build. **Update founders before anyone else**, as `ENVELOPE.md` says of the envelope. Pushing to main deploys the relay only; the app's own update is separate.

## Cost, exploratory (one run, this machine)

| | older (P-256) | hybrid |
|---|---|---|
| one `rekey` wrap as stored (JSON) | 276 bytes | 2,396 bytes (about 8.7 times) |
| one `box-key` entry's key | 130 characters | 2,436 characters |
| one `deviceWrap` of a 32-byte lock key | 157 bytes | 1,215 bytes |

A key change to a thousand hybrid devices writes about 2.4 MB of wraps, where `ENVELOPE.md` counted about 100 KB. Nothing in the engine caps an entry's size that I found; a relay may (413).
