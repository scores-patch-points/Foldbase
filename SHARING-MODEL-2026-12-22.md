# Sharing without accounts: grants for access, places for storage (design, 2026-12-22)

**Status: a design and its pass marks. Nothing here is built.** Written before any code, so the code can be judged against it. Everything the note says about the existing code was read from it on 2026-12-22 (Foldbase `main` plus the PR #48 branch), not run, except where a test is named. A later change goes in a new dated section, not into this one.

## 1. The owner's decision, 2026-12-22

Give up the idea that nodes create "accounts". Every node is its own thing. Everything is shared on purpose, for access. Storage can be on purpose too, or can be a place bytes only pass through for convenience. Sharing includes sharing logins. The Fold has not launched, so code built on the old idea is deleted, not migrated.

## 2. One primitive: a grant

A grant says: **who** (a device key), **which things** (a scope), **what they may do** (rights), **until when**, and **from whom** (the grantor, by signature).

It is not new. Pharos already has it: `createInvite` in `vendor/pharos/access.mjs` writes a capability with `{ subject, writer, scope, rights, until }`, and adds the right `grant` so the holder can pass it on (`rules.mjs` `LET_IN` is `['read', 'write']`; the invite adds `grant`). What the engine and the page have today is several *wrappers* around that one thing, each with its own screen and words: a device link, an own link, a scoped share, a mirror link, a member's link, a sponsor link, an assistant link, the password-locked file link, and (new, on the PR #48 branch) a login offer. They differ in the scope, the rights and who is the grantee; they do not differ in kind.

Reading is enforced by keys, writing by the capability at the gate. A grant of reading is therefore two things that must stay together: the capability, and the key to the scope delivered to the grantee, sealed to the grantee's own device key (X-Wing, `keys/con-figure/pq-wrap.mjs`). The pieces exist: the private ratchet's one-way scope keys (`keys/ins-pattern/private-ratchet.mjs`), and `hyphae/reseal.mjs`, which locks one object under a key of its own wrapped to named readers in a card that names no one.

## 3. The five acts, as grants (or not)

| What the person wants | Grantee | Scope | Rights | Today |
|---|---|---|---|---|
| Use this on my other device | my other device | everything | read, write, grant | "Add a device" (`deviceLink`, `ownLink`) |
| Let someone look | a person's device | chosen things | read | view-only link, `mirrorLink`, scoped `share` |
| Let someone work with me | a person's device | chosen things | read, write, maybe grant | scoped `share`, member and sponsor links |
| Share a login | a device | one login | *use* (the owner's device makes the call), or give the secret after a warning | `keys/con-figure/login-grant.mjs` on the PR #48 branch |
| Back it up | **not a grant**: a place | sealed bytes only | none | storage routes (`addRoute`) |

"Mine" stops being a kind of thing. A device of mine is a device I have granted everything including the right to grant. Where the code asks "is this device mine" (`members()` `.mine`, `sealForOwners`, the owner check in `login-grant.mjs`) it asks instead "did I grant this device everything with the right to grant".

## 4. Storage: keep or carry

A place holds sealed bytes and can read nothing. It is either:

- **keeps**: I chose it to hold my things (a backup, a drive, a home server). It holds until I delete.
- **carries**: bytes pass through it for convenience (a relay, a mailbox, a device in between). It should let go once the grantees it is carrying for have fetched, or after a time.

Today the route classes in `hyphae/transport.mjs` (direct, relay, onion, mailbox, store) say how a place is reached, not what it is for, and the signalling drops already expire (ten minutes, `sealedDrop` in `engine.mjs`) while log segments on a relay are not said to. Labelling every route keeps or carries is the change. **Limit, stated now:** carrying protects against a place being compromised *later*; it does nothing against someone recording traffic while it passes. It also does not make the bytes unreadable to a grantee who already fetched them.

## 5. What an account does today, and what replaces it

The hyphae `README.md` defines an Account as a person's signed set of nodes, with the Convener (`hyphae/account.mjs`), five entry kinds (`acct-pair+`, `acct-ask+`, `acct-rec+`, `acct-join+`, `acct-journal+`), the Cartographer's commons (`commons.mjs`), `pair.mjs`, `prune.mjs`, `recovery.mjs`, and on the app side `keys/ins-pattern/account-store.mjs`, `account-recovery.mjs`, `keys/con-figure/account-pockets.mjs` and `recovery-ui.mjs`. It does four jobs:

1. **Knowing which devices are mine.** Replaced by the grant pattern in section 3.
2. **Recovering after losing devices.** `keys/ins-pattern/keylogin.mjs` already does this from one secret and says "no account anywhere"; the root split (`keys/seg-figure/root-split.mjs`, F4) covers the secret itself.
3. **Taking a person's devices out together.** The grantor retracts the grant, and removal follows the chain of who let in whom. `hyphae/prune.mjs` already computes that closure (everything any of a set of nodes let in, to a fixed point).
4. **Showing who shares with whom.** Derived from the grants, as the commons already is ("derived, never stored" in the hyphae README).

**What is lost, said plainly.** "These devices are one person" stops being a class the system enforces and becomes a pattern of grants. One-tap add-a-device and a single recovery for a person then depend on that pattern holding. An attacker who obtains a device with everything and the right to grant has the same power over what that device was granted as an account member has today, so I do not see security getting worse, but the guarantees that came from the class go, and each must be re-shown by a test on the replacement before the old code is deleted.

## 6. Stages, each with its pass mark and what would falsify it (written before any code)

**S1. One reading of every grant.** A read-only function `grantsOf(space)` listing every grant in the log in one shape ({ grantee, scope, rights, until, grantor, kind of wrapper }) from the entries that exist: capabilities, invites, mirror links, sponsor links, login offers. *Pass:* it lists every grant that the existing tests in `test/add-device`, `device-link`, `member-invite-falsify`, `rules`, `login-grant` and `join-pin` create, and no entry that is not a grant. *Falsified* by any wrapper whose grant it misses, or by listing something that grants nothing.

**S2. "Mine" from grants.** Compute the `mine` flag, and the checks that depend on it, from S1 instead of from the account. *Pass:* every existing test that depends on `mine` gives the same result (`members()`, `sealForOwners`, `login-grant`, the deviceCode comparison), and a device is not mine until the grant exists and stops being mine when it is retracted. *Falsified* by any such test changing its result for a reason other than the intended one.

**S3. Recovery without an account.** A new device with the recovery secret regains what its grants allow. *Pass:* a device that lost everything, given only the keylogin secret, ends with the grants and scope keys it should and none it should not. *Falsified* by it regaining a grant that was retracted, or failing to regain one that is live.

**S4. Delete the account.** Only after S1 to S3 pass, remove the five `acct-` kinds, `account.mjs`, `pair.mjs`, the commons' use of accounts, and the app-side account modules; rewrite or delete the tests that described them, and name each one. *Pass:* the full serial suite is no worse than before this stage (the eight failures that are the same on a clean `main` stay the same, none new), and a search for the deleted names finds nothing outside this note. *Falsified* by any new failure.

**S5. Keeps and carries.** Label every route. *Pass:* a carrying place holds none of a space's segments after every grantee has fetched them (how a place learns that is a design question, see section 8), and a keeping place holds them until deleted. *Falsified* by a carrying place that still holds a segment after the grantees have it, or a keeping place that lost one.

**S6. The screens.** Replace "Add a device", "Link a view-only device", the member link, the email link and the share screen by one flow that starts from what the person wants (the table in section 3). *Pass:* a person can do each of the five things from it, and the old entry points are gone. Not testable without running the page, which has not been done in this work.

## 7. What this note does not claim

- That the grant primitive is enough for everything the accounts did: it is the owner's decision to try, and S1 to S4 are the test of it.
- That removing accounts improves privacy by itself. It removes one stored object that names a person's devices together; the grants it replaces name them too, to whoever can read the log. Whether a device's grants should be visible to every member is not decided here.
- Any measure. Nothing was run for this note.

## 8. Open decisions (the owner's)

1. The names of the five acts, as the page says them.
2. Whether a device granted everything also gets the right to grant by default (today an invite adds `grant` to everything it makes).
3. How a carrying place learns that every grantee has fetched. One candidate is the log's own `seen` links (an entry a grantee wrote that cites the segment shows it was fetched), which needs no extra message; it is a candidate, not a design.
4. Whether to keep a derived commons view at all.
5. Sharing a login with a person rather than your own device, and with a view-only device: the login module offers only to the device that made the space today.

---

## Erratum, 2026-12-22 later: S2 as written is withdrawn, found by reading the code before building it

Section 3 says "mine" becomes a grant of everything with the right to grant, and stage S2 says to compute it from grants. **That is wrong.** Read from `app/engine.mjs` (`deviceMarks`, `markMine`, `members()`) and `app/test/device-mine.test.mjs`: a device is "mine" only if it is the maker, or the maker has written a `dev=` mark for it, which `markMine` allows **only after that device's code was compared** (`verifyMember`), and which is voided when its key changes. A capability says only what a device may do; a device that merely joined holds one and is not mine, by test ("a device that joined is not, and no one can name itself"). Deriving "mine" from capabilities would make a device that has only joined count as one of the person's own, which is the thing the mark exists to prevent, and it would let it approve a helper that holds mail and unlock document keys (`pim-trust.mjs`, `sealForOwners`).

Two more facts that change the plan: `mine` does not depend on the account at all (the five `acct-` kinds and `account.mjs`), so dropping accounts does not touch it; and a verification-gated, scoped, time-bounded grant already exists as `leaseTo` in the engine. So the primitive in section 2 has a second, separate half that the note left out: **trust**, the maker's own word that a device is who it says, which gates what access may be given. Access (a capability) and trust (the mark) are two things read side by side.

**S2 as replaced, and done:** `grantsOf` rows now carry `mine`, read from the maker's mark and not from the rights, so one view shows both. Tests written first (`app/test/grants-of.test.mjs`, three new): the maker is mine, a device that joined is not, and a link never is; a device cannot be named before its code was compared and the refusal changes nothing; naming it shows on both devices, and un-naming takes it away; a login offer says whether its grantee is mine. Three deliberate bugs (mine read from write rights; mine true for every device; login rows ignoring the mark) were each caught. S3 (recovery without an account) and S4 (deleting the account) are unchanged by this, except that S4 now needs no replacement for `mine`.

---

## Decision, 2026-12-22 later (owner delegated it): the names of the five acts

*My device* (use this on my other device: everything, as me), *Look only* (a person or device sees named things and changes nothing), *Work together* (named things, read and write, can expire), *Share a login* (one saved login, used by the owner's device on the other's behalf by default, the secret itself only after a warning), *Back up* (a place that holds sealed bytes and can read nothing: not a grant). Names only. No screen uses them, and the stages S3 to S6 are unchanged.

---

## Note, 2026-12-26: "mine" is now sealed, and a code only connects

The owner asked for connect, then merge (CONNECT-MERGE-2026-12-26.md). `members()` still says which devices are mine, but on the person's own devices only: it reads a list sealed to them (`own=`), not a mark every member can read.
Sharing a chosen thing with one person goes over a link of its own, with an identity made for that person, not through a grant in the whole Foldbase.
