# The access journal

The pocket records *that a key may read*. The account records *that the key was Dana, and when*.

They meet only by capability id, on the owner's own devices. A member reading the pocket sees a key and a
scope and cannot name it; a stranger with the whole pocket log learns the shape of access, never its people.

## Where it lives, and why not in the pocket

`access-journal.mjs` (this folder) is pure: rows in, rows out. The rows are woven into the **account space**
(`app/keys/ins-pattern/account-store.mjs`) — the space only the person's own devices are in — under the kind `acct-journal`,
declared in `kinds.mjs`. The pocket never holds a name, so a member who can read the pocket still learns
nothing about who was let in.

A space that holds a journal can never be opened to other people: `acct-journal` is in `PERSONAL_KINDS`
(`engine.mjs`), the same guard that keeps mail private.

## What is recorded

| field | is |
|---|---|
| `capId` | the capability entry's id — the only thing that crosses between the two logs |
| `space` | the space's display name, so the owner can tell two grants apart |
| `name` | who it was given to (or what the link was called: "Share link", "View-only link") |
| `scope` | `ws:<id>` for a narrowed link, `*` for the whole space |
| `purpose`, `via` | why, and how it left (link, pair, device) |
| `at` | the day, not the second |
| `revokes` | on a revocation row only: the `capId` it ends |

Nothing else — `FIELDS` in the module lists them, and a test holds a row to that list.

## How it is updated

Not by hooks. The pocket says what it currently admits (`space.grants()`, by id); the page's account pass
(`journalTick`, every 8 s with `accountTick`) writes a grant row for any capability not yet recorded, and a
revocation row for any recorded capability the pocket no longer admits. Idempotent: one row per capability,
one revocation, both at addresses that say which is which.

## What it deliberately does not contain

The negotiation that produced the grant, the content, or a precise time. Access is accountability; the
argument about access is not.

## Falsifiers

- A member reading the pocket log finds no name: `acct-journal` rows are absent from it by construction, and
  the only names in the system are in the account space.
- Revoking appends; the grant row is never rewritten.
- A capability that disappears from `grants()` gains exactly one revocation row.
- A row holds only the fields in `FIELDS`.
