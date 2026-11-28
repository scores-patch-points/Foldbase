# Owner authority: a record where the owner outranks every holder

Status: prototype, 2026-11-28. Code: `facade/sovereign.mjs`, `facade/table.mjs`, tests `facade/test-sovereign.mjs` (17) and `facade/test-table.mjs` (5), hardening of `facade/grant.mjs` (test 8 in `test-grant.mjs`). Nothing here names an industry: an **owner** (the sovereign of a space) and **holders** (any other writer: a vendor, an agency, a team, a service) fit a customer and a company, a member and an organisation, a person and any party that keeps records about them.

## The inversion
The usual system makes the holder's database the record and the owner a row in it. Here the **owner's space is the record**; a holder has a revocable, expiring, purpose-bound lease on parts of it, and keeps its own namespace for what is genuinely its own (schedules, billing, internal notes). A holder's entry that cites the owner's record is a reference, never a copy.

## What can be done (all in `sovereign.mjs`)
| Form | Call | Rule |
|---|---|---|
| Sovereign | `createSpace`, `sovereign` | the first writer of `sov.space` is the owner; a later claimant is ignored |
| Sealed records | `putRecord` | always sealed under a per-object key kept outside the log |
| Lease | `consent` | needs a **purpose** and an **expiry**; scope = address, kind or whole record; optional field list; strength `cooperative` (key copy) or `custodian` (each read asks the owner; no key leaves); audit on by default; **retention: none unless the lease says so** |
| Delegation | `delegate` | narrower scope, actions and time only; cannot add retention or switch off audit; the delegator must hold the parent with `delegate`; revoking the parent kills the child |
| Authority | `authority`, `readRecord` | allowed only on a chain of live, unexpired grants whose **root was issued by the data's owner**, whose purpose matches the purpose the reader states |
| Audit | `auditReport` | every non-owner read and every denied read is an entry; a custodian read is also logged by the owner's side |
| Withdraw | `withdraw`, `enforceLeases` | revoke; the lessee's compliant client destroys leased keys when the lease no longer admits it |
| Break-glass | `declareEmergency`, `breakGlass`, `pendingGlass`, `reviewGlass` | the owner pre-declares who may open a time-boxed urgent read and over what; the invoker must give a reason; capped at the policy maximum; the owner reviews afterwards and `contest` ends it |
| Right of access | `readRecord` as owner, `declareHolder` | the owner reads everything held about them except kinds the holder declared withheld; withheld entries are **counted**, not hidden |
| Gift | `gift` | a copy the recipient authors and owns; survives the owner's delete |
| Adopt / dispute | `adopt`, `dispute`, `disputesOn` | the owner copies a holder's entry into their own record, or disputes it; the original and the dispute both stay |
| Retention | `declareRetention`, `retainSnapshot`, `placeHold`, `releaseHold`, `sweep` | a holder may keep a snapshot only if a live lease allows it; it lives under the holder's own key; kept until the longer of the owner's term and the holder's own minimum (marked `statutory` when it is the latter), never past the holder's maximum; a legal hold blocks destruction |
| Erase | `erasePlan`, `erase` | destroys the live record now, leaves an erasure request, and says exactly what is still held, by whom, until when and why |
| Expiry | `setExpiry`, `sweep` | the owner's own policy: records of a kind older than N are erased |
| One card | `overview` | leases, emergency policies, pending reviews, reads by party, retained copies, gifts, withheld counts |

## Tables for holders (`facade/table.mjs`)
A holder gets a table of everything it may read with one call, and cannot get one that bypasses the lease: every cell goes through `readRecord`, so fields, purpose, expiry, custodian approval and audit all still apply.
```js
const t = await table(h, { kind: 'metric', purpose: 'service', keysDir });                 // one owner's space
const t = await aggregate([{ h: h1, keysDir: k1 }, { h: h2, keysDir: k2 }], { kind: 'metric', purpose: 'service' });   // many owners
summarize(t, { by: 'region', sum: ['value'], avg: ['value'], minGroup: 5 });               // group, count, sum, avg, min, max
toCsv(t); toMarkdown(t);
```
- A table is `{ columns, rows }` (the shape `app/tabular.mjs` produces) plus `answer`: records readable, records not and why (`no-lease`, `purpose-not-allowed`, `custodian-required`, ...), sealed-unreadable, and the columns some leases do not give. `answer.text` says it in one line, so a short table is never mistaken for a complete one.
- `purpose` is required and is written to the audit trail with each record read.
- `minGroup` suppresses a group with fewer distinct owners than the number given, and counts what it suppressed, so an aggregate cannot single out one owner. The default is 1 (no suppression).
- CSV cells that start with `=`, `+`, `-` or `@` are prefixed so a spreadsheet does not run them.
- Limits: one audit entry per record read (chatty on big tables); a table holds plaintext once built, so it is the holder's copy and falls under whatever retention the lease allowed; `minGroup` counts owners, not people behind them, and is no guarantee against inference from several overlapping tables.

## Hardening of the grant layer
`grant.mjs` now rejects a delegation whose author did not hold the parent grant or was not allowed to `delegate`, and a delegation whose basis grant is missing or revoked. Before, a forged `basis` or an orphaned child still counted. `grants` also carry an optional `meta` (purpose, strength, retention), and `liveKind` and `putKind` are exported.

## The tension this makes visible: erasure against a holder's duty to keep
An owner's erase is real for the live record, for every lease and for every leased key. It cannot reach a copy the holder was **allowed** to retain (a lease with `retention`, or the holder's own statutory minimum). The design does not hide that: `erasePlan` lists each retained copy with its holder, its until-date, its basis and any legal hold, and the holder's `sweep` destroys it when the minimum elapses and no hold remains. Whether a given minimum is legitimate is a legal question this code cannot answer; it only makes the claim visible and time-bounded.

## Limits, stated plainly
- Enforcement is by compliant software. A lessee that decrypted keeps what it saw; a cooperative lease cannot recall plaintext.
- A client that skips its own audit write leaves no entry. A **custodian** lease cannot be skipped (the owner's side writes it) but costs availability.
- **Unsealed** bodies sit in the log and are readable by anyone holding it. Sensitive records must go through `putRecord`.
- Key delivery is modelled as copying a key file between two directories; the real out-of-band channel, real signatures (stand-ins only), carriers and networking are not built. Key loss loses the record: recovery (a designated group) is not built.
- Clear headers (`cell`, `kind`, `by`, `of`) leak who has a lease on what kind of record even when content is sealed (spec section 7, open).
- Not measured: how much of a real log is body versus header, which decides how much a delete frees.
- Tests: 17 in `test-sovereign.mjs`; a mutation check on the root-must-be-owner, purpose, legal-hold and minimum-before-destroy guards killed every mutant. The chain-expiry check in `authority` is redundant with `grant.mjs`'s `untilWithin` (a mutant survived), kept as defence in depth. Full facade suite: 126 of 131 pass with PHAROS_SRC at the current pharos checkout on the lazy store; two failures ("a binary pharos is detected as plain", "a stored view defined on a plain log lands in the binary core") are the same with my changes stashed, so they are pre-existing.
