# Quantum: what a recorded copy can and cannot give a future adversary

Stamp: 2026-12-14, Foldbase `9feb9a5` plus the change described here (pushed as `8a97b08` on `claude/wizardly-cori-mj3hq6`; no pull request opened). The signature, form and outside-agent rows below were updated after that, in later commits of the same branch (`git log`). Measures below are **exploratory**: one run, one machine, not a fresh or held-out split.

Where each act of encryption and provisioning sits on the EO cube, and which cells are gaps: `app/keys/README.md` (generated; `app/test/keys-map.test.mjs` keeps it true, and checks that every `broken` act below is named here).

## The threat that matters: harvest now, decrypt later

A relay, a Drive folder or a mailbox keeps sealed bytes for years. An adversary who records them today and later has a cryptographically relevant quantum computer reads whatever was sealed under a key that was *agreed* with elliptic-curve Diffie-Hellman. What was sealed under a symmetric key alone (AES-256-GCM, HMAC-SHA-256, SHA-256) is not opened by it: Grover's search halves the exponent, and 256 bits stay out of reach. So the question for each place is one: **is a long-term secret established there by an asymmetric key agreement a quantum computer breaks?** A forged signature needs the computer *at attack time*, not a recording, so signatures are a second, later question.

## Inventory (read from the code at the stamp)

| Place | Primitive | Safe against a recorded copy? | State |
|---|---|---|---|
| Space key delivered on a key change (`rekey`), a sealed invitation, a mail key, a lock card (`sealFor` / `openSealed` / `deviceWrap`) | X-Wing (X25519 + ML-KEM-768) for a device made after this change; P-256 ECDH for a device that published a P-256 key before | **Yes** for the first; **no** for the second | **Wired in this change.** Before it, `app/keys/con-figure/pq-wrap.mjs` was built and tested and nothing called it: every wrap was P-256 (`git grep xw1` outside the test found nothing). `pathogens-and-vaccines.md` and the header of `pq-wrap.mjs` described it as in effect. |
| Epoch key, per-object content keys, sealed names, MACs | AES-256-GCM, HMAC-SHA-256 | Yes | Unchanged. |
| Recovery phrase (`FBRK-`) | 32 symbols of 5 bits = 160 bits, then a slow KDF | Symmetric; Grover takes 160 bits to about 80 of work | Not judged here. |
| Entry, grant, account, `head=` signatures | Ed25519 | Not against forgery at attack time | **Typed gap, narrowed 2026-12-14.** ML-DSA-65 is now vendored and pinned (`vendor/pharos/vendor/noble-pq/ml-dsa.js`, `_crystals.js`, from the same 0.8.0 tarball as `ml-kem`). A second signature on a signed batch, the rule that BOTH must check, and the rule that pins the post-quantum key of a device (a later key is taken only if the pinned one signed it; two successors are a fork the owner settles) are built and tested in `app/keys/ins-figure/pq-sign.mjs` (`test/pq-sign.test.mjs`, 9 tests). **Not wired:** the engine neither makes nor asks for it. Missing: the 32-byte seed kept with the device's secrets; a kind for the binding and for the cosignature, and the gate that lets them in; the owner's choice of what a batch with no second signature means (accepted as today, or refused); whether devices on the old build tolerate an entry kind they do not know (not examined). **Its limit:** the first sight of a device's post-quantum key rides in an entry signed with Ed25519, so it is trust on first use; it holds against a forger who gets the machine after the key was pinned, not before. Exploratory sizes (one run, this machine): public key 1,952 bytes, signature 3,309 bytes, sign 0.6 ms, verify 0.3 ms. Not audited by anyone outside this repo. |
| Live-stream chunk signatures (`live-crypto.mjs`) | ECDSA P-256 | Same class as above | Typed gap: the same primitive would serve (`pq-sign.mjs`), and nothing here wires it. |
| A visitor's form answers (`forms.mjs`: `newInboxKey`, `sealReply`, `openReply`) | ECDH P-256, then HKDF, then AES-256-GCM, to the form's public key | **No.** An answer sealed to a form's P-256 key and kept on a private inbox is readable later by whoever recorded it | **Typed gap, found 2026-12-14 after the first version of this file; the change above does not touch it.** The key agreement is the same class the engine had; moving it to X-Wing means a form's published key changes shape, and a page already published carries the old key. **Measured 2026-12-14 (exploratory, one count):** `sealReply` is written into the form page as source (`sealReply.toString()`), so the hybrid KEM would have to be in the page too: the import closure of `noble-pq/hybrid.js` is 620,618 bytes raw in 23 files (about 280,000 with comments and blank lines removed, not minified), and the repo has no bundler. A hand-cut subset would be a second KEM implementation. Not changed. |
| The Mac vault's key (`desktop/vault/lock.mjs`) | P-256 in the Mac's security chip (it has nothing else), around an X-Wing wrap to a key made from the passphrase | **Not by itself.** Breaking P-256 leaves the hybrid wrap, which still needs the passphrase | The recovery lock is X-Wing only. |
| Split key (`hyphae/vault.mjs`) | Shamir shares of a key over GF(2^8) | Not an asymmetric question: information-theoretic below k shares | No module outside `test/` imports it (`grep` of `app/` 2026-12-14); `engine.vaultKey` is a different thing (a stored secret). Built, not wired. Recorded so the map shows it as unwired rather than as a safeguard. |
| Content shown to an outside agent (a model provider, an MCP client, the HTTP API) | Plain text inside TLS | Not a key question: what is never shown cannot be recorded | **Gated 2026-12-14** by a lease and a gate (`app/keys/def-pattern/agent-lease.mjs`, `seg-ground/agent-gate.mjs`, `connect/leased.mjs`; `test/agent-lease.test.mjs`, 8 tests): sealed (counts only) or gated (names replaced by stand-ins, free text withheld unless the owner opens the field). Typed gaps: pseudonymised is not anonymised; free text is withheld because no reader is wired to find names in it; the lease is a file, not a signed entry, so the owner's other devices do not see it; a call with no lease file behaves as before, and making a lease mandatory for a non-local provider is the owner's call. |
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
- **It does not protect signatures:** a second signature is built and tested but not wired (above).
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

## Addendum, 2026-12-22 (the Fold has not launched; claims in `PQ-FOLD-2026-12-22.md`)

- The split-key row above said no module outside `test/` imports `hyphae/vault.mjs`. Since 2026-12-22 `app/keys/seg-figure/root-split.mjs` does (a root split k of n with a check value, F4); no engine or page code calls it, so the row's practical point stands: no device keeps a share yet.
- The `mixed` and `broken` rows describe a migration problem that exists only if devices or forms already published. The owner has said nothing has launched; F3 in that note is the deletion of those paths, not yet done (it edits `engine.mjs`, which carries uncommitted work).
- The `forgery` rows are narrowed, not closed, by F2 (`pin-head.mjs`): a history pinned by tip ids cannot be rewritten by a signature forger, but entries written after a pin still need their own authentication.

## Addendum, 2026-12-22 (F3: the classical box path is deleted)

Because the Fold has not launched, the P-256 box key and the code that read and wrote a wrap to one are gone (`pq-wrap.mjs`, `engine.mjs`, `hyphae/reseal.mjs`, `hyphae/splice.mjs`). The nine rows this document called `mixed` are `hybrid`; the existing-P-256-devices decision no longer exists. One classical key agreement remains: `form-seal` (`forms.mjs`), named as the one exception in `app/test/no-classical-kex.test.mjs`, which fails if the list goes stale. The `broken` and `channel` rows are otherwise as written above, and the `forgery` rows are unchanged. Recorded in `PQ-FOLD-2026-12-22.md`.

## Addendum, 2026-12-22 (later): form answers moved to X-Wing

The one `broken` row in this document (`form-seal`, a visitor's answer sealed with P-256) is closed: `forms.mjs` now seals with X-Wing, and `app/test/no-classical-kex.test.mjs` has no exception left, so no key agreement below X-Wing remains in `app/` or `extension/` outside the vendored libraries and the signature code. The `channel` rows (a key carried in the clear in a bearer link or a pairing code) are unchanged, and so are the `forgery` rows. The standalone form page loads the key-exchange code from a URL; that dependency, and that it was not tested against the real site, are recorded in `PQ-FOLD-2026-12-22.md`.
