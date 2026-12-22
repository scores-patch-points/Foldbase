# The cube as the frame for the 2026-12-22 work

A reading of the whole body of work on the EO cube (nine operators by three grains) that `app/keys/README.md` already draws, so that the pieces can be seen as one thing. **Everything marked "my reading" is a nomination, not a result**, as the key map itself says of its own cells. Counts are from the generated README at this commit: 73 acts, 26 of 27 cells filled, the one gap `SYN·Figure`. Nothing here was run; the structure is read from `app/keys/map-data.mjs`, `app/keys/README.md` and `cube-roles.md`.

## 1. What the grain says

- **Ground** is the whole space and its places: `INS·Ground` make-space, `CON·Ground` add-route, `NUL·Ground` keep-nothing, `SEG·Ground` "clear a field: leave an area (a local forget)" (`cube-roles.md`).
- **Figure** is one thing: **one grant** is a `CON·Figure` act (`add-device`, `share-login`, `wrap-to-device`, `bind-node`), taking it away is `SEG·Figure` (`remove-device`), checking it is `EVA·Figure` (`verify-entry`, `compare-code`), making it is `INS·Figure`.
- **Pattern** is a group or a network, and it is where accounts live: `INS·Pattern` found-account (and the recovery phrase and key sign-in), `CON·Pattern` map-membership, `SEG·Pattern` cut-person. `cube-roles.md` says in its own words that `CON·Pattern` is "the membership and delegation graph as a derived structure ... a view over the grant links, not new data", and that `SEG·Pattern` is "cut a whole subtree at once ... cascade revocation of a delegation tree".

## 2. What that shows about dropping accounts

The cube already puts accounts one grain above grants. An account is a **Pattern-grain composition of Figure-grain grants**, not a thing of a different kind: its three cells are a group made, a graph read, and a subtree cut, each of which is defined over the grants beneath it. So giving up accounts (`SHARING-MODEL-2026-12-22.md`) is not removing a layer the grants stand on. It is removing a composite and keeping its parts, and the cube says what the replacement for each Pattern act is already meant to be: a derived view (`CON·Pattern`, which `grantsOf` is the first reading of), and a cascade over the delegation chain (`SEG·Pattern`, which `hyphae/prune.mjs` already computes). The one Pattern act with no derived replacement yet is `INS·Pattern`: making a group. What it becomes (a set of grantees sharing one scope, or nothing at all) is an open decision.

## 3. Where the day's work sits (my reading for the cells I placed; the README says who placed each)

| Cell | Act | State |
|---|---|---|
| `INS·Pattern` | `private-ratchet` | built, tested, not called by the engine |
| `SYN·Pattern` | `fold-ratchet` | built on real entry ids, tested, not called by the engine |
| `EVA·Pattern` | `pin-history` | built; used in two link kinds, and a device that joined with a pin may not write until it verifies |
| `SEG·Figure` | `split-root` | built, tested, no device keeps a share |
| `CON·Figure` | `share-login` | built, tested, no page uses it |
| `CON·Pattern` | `read-grants` | built, tested, read only (`SHARING-MODEL-2026-12-22.md` S1) |
| every hybrid act | (the key agreement) | one suite since the P-256 path was deleted, one named exception (`form-seal`, `INS·Figure`) |

The rest of the 73 are older. A misplacement showed the frame working: I first put `grants-of.mjs` in the `con-figure` folder while naming its act `CON·Pattern`, and `keys-map.test.mjs` refused it, since a module's folder is its cell. It is now in `keys/con-pattern/`.

## 4. Storage against access, on the cube (my reading)

Access is Figure and Pattern grain (a grant, a view over grants). Places are **Ground** grain, and "keeps or carries" is a difference in the *hold* operator: a place that **keeps** is `NUL` (hold) at its grains, today `NUL·Pattern` `hold-locked` and `relay-store`; a place that **carries** is a hold that ends, which the cube already names as `SEG·Ground` (clear a field) and `NUL·Ground` (`keep-nothing`, partly built). So the keeps/carries labelling of routes is not a new axis: it is choosing which of those Ground-grain cells a route's behaviour belongs to, and building the one that is missing for carrying (a place letting go after delivery).

## 5. A completeness check by operator: what an act of sharing should have (my reading)

For one act of sharing, the nine operators ask nine questions. For **sharing a login**:

| Operator | Question | Answer today |
|---|---|---|
| `INS` make | can it be offered? | yes (`login-grant+`, `login-call+`, `login-done+`) |
| `CON` link | is it bound to a grantee? | yes (a capability sealed to the grantee's device key) |
| `SEG` cut | can it be taken back? | yes for use, **not for a given secret** (said in the revoke answer) |
| `EVA` test | is a call checked? | yes (capability, rights, path, origin) |
| `DEF` say what holds | are the rights stated? | partly (read, or read and write; no per-path rules) |
| `SIG` attend | **is use recorded?** | **no**: nothing records who used a shared login and when |
| `REC` change the frame | **can it be re-keyed or the login rotated?** | **no**: nothing helps change the login at the service after a revoke |
| `SYN` join | n/a | not applicable that I can see |
| `NUL` hold | does the owner hold more than it must? | the owner holds the secret by design in use mode |

The two empty rows are the real findings: **a shared login has no audit trail (`SIG`) and no rotation (`REC`)**. `SIG·Figure` already has `read-audit` (`hyphae/access-journal.mjs`), which records reads of entries; extending it to record calls through a login is the nearest existing home. This is a gap in what was built today, found by asking the cube's questions of it.

## 6. What the cube does not settle

It places things and shows what is missing; it does not say which missing thing is worth building, whether the nominations are right (the map says its own are "a proposal and nothing more"), or anything about speed or correctness. The one gap cell, `SYN·Figure` (merging two concurrent entries, such as two key changes at once), is real and is also the cell concurrent revocation and the fold's late-arriving entries would need.

## Addendum, 2026-12-22 later: the `SIG` row of the shared login is filled

The audit trail the table in section 5 found missing now exists: `app/keys/sig-figure/login-use.mjs` (`SIG·Figure`, mapped as `read-login-use`) reads the `login-done+` entries the owner's device already wrote, and the owner's device now also seals one note of what was asked to its own key. Tests written first and red (`app/test/login-use.test.mjs`, 6, real engines over a relay, exploratory, one machine); five deliberate bugs (an answer by a non-owner read, taken-back offers always shown, the grant filter ignored, `limit` keeping the oldest, method and path written in the clear) were each caught. What it shows: the owner sees who, when, outcome, method, path and the service's status; the recipient and a third device see that a call was answered and nothing of what it was. **Still empty in that table:** `REC`, the rotation of the login at the service after a revoke, which depends on each service and is not built; and the trail is a reading, not an alarm.
