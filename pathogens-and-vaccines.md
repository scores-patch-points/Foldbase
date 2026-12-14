# Pathogens and vaccines: what would actually attack this organism, and what the world already makes against it

*An essay on Foldbase/Hyphae as a body. Every claim about our own system points at something measured in this repo; every claim about the world points at a feed that exists today, with a named giver.*

## What a pathogen is here

Elsewhere, a pathogen is a file with a hash or a behavior with a signature, and detection means matching it. Here that definition fails, because there is no center that holds the corpus. A relay holds ciphertext it cannot read. A reader folds only what it was served. No two devices necessarily see the same log.

So a pathogen here is a precise thing: **a fold-invariant violation** — something served to a reader that cannot be folded together with what that reader has already verified, without contradicting a signed head, an authorization, or a claimed frontier. "This entry is new to me" is not a pathogen; it is Tuesday. "These two entries cannot both be true" is. That distinction — danger versus difference — is the whole immune system, and the bench proves the organ draws it: a legitimate fork is silent, a lagging shelf is repaired, never quarantined.

With that definition, the zoo below is not hypothetical. Each entry names the layer, the mechanism, what already catches it, and what does not.

## I. The zoo, by layer

**The wire (relays are untrusted).** A relay serves a chosen subset of bytes plus anything it invents, minus anything it withholds. The bench scores exactly this seat, and it catches seven families: unsigned content, forged signatures, rewritten bodies, resurrected grants, equivocated addresses, withheld tails, damaged records. What it does *not* catch is structural: withholding an *interior* entry splits an address into two heads, and no reader can distinguish that from a fork — measured, kept as a stated limitation. Withholding plus a claimed frontier is detected but never confirmable by one observer, which is correct biology (one inflamed node does not quarantine the commons) and a standing argument for gossip between independent readers. Beyond the bench: **eclipse** (every route you dial answers with the same lie — the organ counts witnesses, but all your witnesses drink from one well), **replay of old epochs** (the log keeps old epoch keys, KEY_RING 32, so yesterday's ciphertext is still well-formed tomorrow), and **traffic analysis** (sizes and timings correlate across the very cover traffic meant to hide them; anonymity decays under a passive observer, and no receptor fixes that — only constant-rate cover does, at bandwidth cost).

**The keys (harvest now, decrypt later).** The threat model that matters is not breaking AES — it is *waiting*. Device wraps are ECDH P-256; a cryptographically relevant quantum computer turns every retained wrap into a space key, and retained epoch keys turn one recovered long-term secret into history back to genesis. The X-Wing hybrid wrap moves the per-device secret forward; it does not move the retained past. **One compromised box key plus the relay's archive is the whole corpus** — that is the disease this layer gets, and its treatment is retention discipline (keep fewer epochs, hold less by construction) more than any cipher. Downgrade is the acute form: a suite that can be relabeled is a suite that will be, which is why the suite id lives in the envelope header and old wraps still open. The residual risks are unglamorous and real: weak entropy on a device, a nonce reused across a rekey, a root key with no expiry because expiry was never designed.

**The log (growth without agreement).** Equivocation is caught and provable by anyone — the NK cell exists. But three findings from the bench are really pathogen descriptions wearing lab coats. **The revocation bomb**: retracting one device grant stops *its entire history* from counting (7 of 7 entries, measured), because verification has no notion of "valid at the time." A compromised root does not need to forge anything; it revokes, and the past unhappens. **Tombstone forgery**: a tombstone anywhere destroys the copy here, so a forged tombstone is deletion at a distance — the most boring pathogen and the most effective. **Clock lies**: entry times are device clocks, so capabilities with `from`/`until` are judged against timestamps the writer chose; only a checkpoint authority fixes that, and none is claimed.

**The membership (sybil is the only thing that breaks all of it).** Ensemble security is linear in independent identities, so free identities convert scale into capture. The bench proves the organ refuses a clone army (eight witnesses, one address, effective-n of one — the headcount gate would have confirmed the lie; ours did not). What it does not cover: **correlated operators** — nine judges with two effective votes, sixteen models with fewer than two voices. Operators running the same relay software, the same model, the same script are one voice wearing nine coats, and `effectiveN` over addresses assumes what it must instead test. Invite links are the vector: each link mints devices, each device inherits trust, and assistant links hand keys to AI programs that can be prompt-injected from the far side of their own context window. **Cancer** — authority that stops obeying the rules and cannot be attacked from inside — has no organ yet beyond revocation, and revocation is retroactive, so chemotherapy kills the patient's memory too.

**The supply chain (the body eats code).** Vendored, never edited, pinned by hash — the repo's practice is already a vaccine of sorts. The holes are the ones every project has: the toolchain that builds it (the bundled OpenCode binary, the wrangler step that publishes the whole app folder as static files — a `master.key` in the wrong place would be exfiltrated by deployment itself, and the assetsignore test exists because that boundary is load-bearing), the upstream tarballs between releases, and the maintainer-trust problem the XZ affair made famous: the most dangerous commit is the helpful one from a new friend. No receptor detects a patient, polity-approved backdoor; only provenance does.

**The learning itself (autoimmunity as a weapon).** This is the novel layer, and it belongs to us because we built an organ that learns. Habituation can be **poisoned**: probe with benign variants until the receptor goes quiet, then strike through the silence it taught. Memory can be **poisoned**: engineer one confirmed "harm" and the sensitized receptor lowers its line for the whole class. A contaminated vaccine that passes custody (stolen maker key, coerced maker) but fails purity is refused — unless the patient's own history has been shaped to make the poison look like self. The withdrawal mechanism is the antibody, but detecting a compromised *maker* is out-of-band by construction: no bundle can vouch for its own signer. Someone has to say the giver went bad, through a channel the giver does not control.

## II. Vaccines the world already makes

A vaccine here is a signed bundle of receptors plus exemplars, with a chain of custody and a purity gate. The world's feeds were not made for us, but several are shaped almost exactly like that — a giver, a record, a time — and each maps onto a receptor kind without violence:

- **OSV.dev** (Google, open, machine-readable API): vulnerability records for exact package versions. *Wired today.* The builder queries the five vendored copies and emits receptors over `dep` observations plus exemplars with fix versions. Giver: the operator's maker key; provenance: feed URL, query time, record ids inside the bundle.
- **CISA's Known Exploited Vulnerabilities catalog** (US government, updated continuously): vulnerabilities *known to be exploited in the wild*, with required-remediation dates. The next bundle: receptors over the runtime and relay software, with urgency carried in the exemplar rather than the receptor. Giver: CISA's publication; custody starts at the fetcher, which is why the fetch time is part of the claim.
- **The GitHub Advisory Database**: npm-specific records with reviewed version ranges — largely the same records OSV aggregates, but worth naming because `npm audit` and Dependabot already speak it. Same receptor shape as OSV.
- **abuse.ch (Feodo Tracker, URLhaus, ThreatFox)**: live C2 servers, malware URLs, and indicators, free for defenders. Maps onto route and blob receptors: do not dial this, do not fetch that, quarantine a blob matching a ThreatFox hash. Giver: abuse.ch; transport: signed-feeling HTTPS plus API keys where required.
- **Spamhaus DROP/EDROP**: hijacked and hostile network space. Maps onto route vetting: a relay route inside DROP space is an observation, and a receptor can say so. Old, boring, effective — the tetanus shot of the internet.
- **Sigstore (Rekor + Fulcio)**: a public-good transparency log for *who signed what code when*. Not a receptor feed but the missing organ for the supply-chain layer: future vendor updates verified against Rekor inclusion proofs, so the XZ-shaped commit has to appear in public to exist at all.
- **Certificate Transparency (crt.sh and friends)**: every public TLS certificate, logged. Maps onto relay-identity receptors: a relay presenting a certificate younger than its claimed history, or from an unexpected issuer, is an observation worth one startle.
- **PhishTank / OpenPhish**: known phishing URLs. Invite links travel over side channels — email, chat, paper — and a shared link matching the feed is a legitimate suspect, held locally, reversibly.
- **The commercial behavioral feeds (Socket, Phylum and kin)**: npm malware caught by *behavior* (install scripts, exfiltration) rather than version. Real and current, but the giver is a vendor and the records are proprietary, so custody has a hole where the evidence should be: you can vouch the verdict but not show the work. Buy them for the SOC; do not confuse them with proof.
- **MITRE ATT&CK**: not a feed but the taxonomy the receptors should be named in — T1557 for relay tamper, T1552 for key theft, T1078 for valid-account abuse via stolen invites. A shared naming scheme is what lets two strangers' receptors compose, which is the whole repertoire idea.
- **Personhood (Clear Human Web, proof-of-social-capital work, all 2026-current)**: the only honest answer to Sybil at the membership layer. Research-grade, not production — listed here so the gap has a name and a direction, not a pretense.

Note what is *not* on this list: anything that promises to detect novel malware by magic, anything whose giver cannot be named, and any feed that requires trusting the courier. The custody rule is load-bearing precisely because most security products are couriers selling themselves as givers.

## III. Administration: how a body with no center gets vaccinated

There is no mandate here and there cannot be — an organism whose members can be compelled from the center is SaaS with extra steps. So coverage, not compliance, is the metric, and the schedule is shaped by consent:

A maker signs. A courier carries (file, DM, relay — the transport is irrelevant because custody is in the bundle, not the channel). The instance checks provenance first and harm second, against *its own* history, and installs only what does not attack the patient. Duplicate ids are ignored, so re-vaccination is harmless. Withdrawal propagates the same way the vaccine did, and uninstalls where it is seen. An unvaccinated instance is not a violator; it is a susceptible member of the herd, and the herd's protection is statistical — which is why the diagnostic reports repertoire alongside posture, and why coverage belongs next to latency in the project's health metrics.

Expiry is the honest part. A clean OSV audit expires the moment OSV changes; the `issued` date is the expiry signal and re-running the fetch is the booster. Negative results are first-class memory — "checked at T, nothing known-bad" — because an immune system that only remembers injuries has half a past. And the standing falsifier from the incentive design applies to every giver, including us: *if the cheapest way to make the product better is to collect more, we built big data with a different logo.* Vaccines are what travel. The corpus stays where it was written. That is the organism, and it is also the whole security model.

## The one-line test

You will know the direction is right when a response appears that no one specified, traceable to a composition of two typed predicates, and stops on its own — and when the operator's best move, at every margin, is to hold less. The bench proves the first half for seven known families with zero autoimmunity. The feeds above are how the second half arrives: not as collections, but as signed shapes, carried by strangers, checked at the door of every cell, and remembered — including the times the answer was nothing, on that date, signed.

---

## Build log (2026-12-11, after the essay)

The essay's "next" items are now wired, in the same shape as the OSV work it describes:

- **KEV** (`kevBundle`/`fetchKEV` in `app/vaccine-makers.mjs`, `--kev --products …` in `app/vaccine-make.mjs`): 78 records for chromium+firefox on the day of wiring, receptors over new `sw` observations, presence-based because KEV ships no version ranges — the bundle says so on itself. Engine declares its fleet via `openSpace({ software })` plus its Node version.
- **Feodo** (`feodoBundle`/`fetchFEODO`, `--feodo`): 5 listed C2s that day, one route receptor (`T1071`), fires on a dial to a listed host.
- **Spamhaus DROP** (`dropBundle`/`fetchDROP`, `--drop`): 1,757 nets that day, one CIDR receptor — ranges stay ranges, matched by a new `cidr` condition in the organ (`inCidr`, fails closed on IPv6 and garbage).
- **Routes and software ride the reader's seat** (`observationsOf` takes `routes` + `sw`; engine supplies share routes and fleet), and `hostOf` extracts reputation-matchable hosts (port/userinfo stripped, brackets handled).
- **The organ learns, but only from the local operator**: `confirm(subject, harm)` sensitizes/habituates; `release` of a held object teaches benign (three reviewed releases silence a receptor); `quarantine` alone teaches nothing. Nothing the network says can teach — that is what keeps habituation and memory from being poisoned from afar.
- **Vaccines expire**: `oversight().vaccines` carries `ageDays` + `boosterDue` past `BOOSTER_DAYS` (30, hand-set). A clean audit is memory with a date, not a permanent clearance.
- **ATT&CK tags** on the innate set (`T1557`, `T1565.001`), dep receptors (`T1195.002`), route receptors (`T1071`); KEV receptors deliberately untagged (technique depends on the CVE).
- **Single-well detection**: `oversight().singleWell` names the host when every route dials one — eclipse made visible, not prevented.

- Write-back on the file gateway (Dec 2026): PUT/DELETE/LOCK/UNLOCK/MOVE/MKCOL over the mounted volume, so macOS mounts it read-write and Premiere imports from it (proven live: mounted mp4 imported, verified, online). Saves weave new `file+` versions; dotfiles refused; guests refused.

- The gateway is now write-back and wired in (Dec 2026): PUT/DELETE/LOCK/UNLOCK/MOVE/MKCOL over the mounted volume, `serveFiles(space)` (file-gateway.mjs, from the Node edge: the engine runs in browsers too) / `space.files()` on every instance, `foldbase serve --webdav` on the command line. Saves weave new file+ versions, deletes tombstone, guests and dotfiles refused. Proven live: mounted read-write, Finder write-through, Premiere import verified and online — and the cross-device proof is a committed test (source device closed, relay pieces only, serving device never holds a copy).

- The auto-booster (Dec 2026): batches carry `supersedes` digests, and the suite runs `checkBoosters` on a timer — custody, trust, withdrawal and purity re-verified on every run, lineage required, install-by-default refused. Withdrawing a batch now truly uninstalls it (receptors retire unless a live batch still needs them). `foldbase serve --webdav` ships the file volume with the API.

- The repack (Dec 2026): one pass that rotates, prunes, defragments and relocates, in `app/repack.mjs` wired as
  `space.repack()`. Rotation without membership change (`space.rotateKeys`), verification under the new epoch
  alone, pruning old epochs (`space.pruneEpochs`, ring back to one), DMD eviction of unpinned older-than-horizon
  bytes (`space.evictLocal`), placement by temperature and independent-host copy factor, and a four-number
  report. Nine tasks, nine falsifiers, all green; the relay admits it cannot prove it forgot, so forgetting the
  key *is* the deletion.

- True deletion (`space.shred` + `space.shredAudit`, Dec 2026): tombstone every live name, destroy local keys and
  copies, purge the blob cache — then inventory exactly what the tombstones leak (names, sizes, writers, times
  stay in the log; only the content dies). Relay copies remain readable to epoch-key holders until a repack
  rotates and prunes; the audit counts those epochs so nobody promises what they cannot prove.

- Reup or get shredded (Dec 2026): `space.pruneEpochs` now presents each old pass to every relay and calls
  `erase` before forgetting the keys — affirmative deletion on honest relays, crypto-erasure everywhere else,
  the miss recorded per relay instead of failing the prune. New boxes are never touched: only old passes are
  presented. Storage is a lease, the epoch is its term, and rotation re-leases.

- Partition behavior (Dec 2026): a lost lease is an explicit `no-copy` gap, never a hang or wrong bytes; the
  holding device is the lease-holder of last resort (its own copies never expire — only relay boxes do); life
  goes on over reachable routes; healing is re-placement, tested end to end.

- Partition readiness as a number (Dec 2026): `space.safety()` reports per-file independent-host copies,
  local holding, pins and coldness, with reasons — so going offline is a readable verdict, not a feeling.

- The repack no longer strands late guests (Dec 2026): falsification showed a repack that rotated, verified
  locally, then pruned immediately erased the old relay boxes before a guest that had not synced yet could
  fetch the rekey — the guest stayed on the old epoch with zero rekey entries forever, while a guest that
  synced before the prune followed fine. The repack's own rule is "verified before forgotten", and a local
  verify is not everywhere. So on a shared space the repack now defers the prune by default (`prune: 'auto'`):
  it rotates and verifies, keeps the old boxes as the bridge, and reports `pruned.deferred`. An explicit
  `space.pruneEpochs()` — or `repack({ prune: true })`, `foldbase repack --prune`, the MCP `repack` prune flag —
  sweeps the old boxes once the operator has seen every device follow. Regression test 15 (a guest that syncs
  only after the repack still follows) fails on the old code and passes on the new; test 9 now asserts the
  deferral and the explicit prune that completes it.

Still sequenced, not built: Sigstore verification of vendor updates, CT monitoring of relay certs, phishing-link feeds, commercial behavioral feeds (custody hole: verdict without evidence), personhood for Sybil (research-grade), and the hard log problems the essay names — revocation that unhappens history, tombstone forgery, device-clock capabilities. Each is now a tracked gap rather than a surprise.
