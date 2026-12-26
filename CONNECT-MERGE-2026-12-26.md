# Connect, then merge (2026-12-26)

Asked for by the owner, 2026-12-26. Follows SHARING-MODEL-2026-12-22.md and PQ-FOLD-2026-12-22.md; changes nothing written there.
Dated notes are added at the end as parts are built. Until a part has its note, this page says what is planned, not what is true.

## The two steps

1. **Connect.** One device shows a code, the other scans it. The two get a small Foldbase of their own (a *link*), made for that code: random name, random keys, nothing in it.
   Neither device's own Foldbase, key, name or devices is in the code or the link. What to share is chosen afterwards.
2. **Merge, "This is mine too".** The new device asks. The first shows the request with a number that must match, and its person says yes. The new device then proves the Foldbase password.
   Only after that does the first send its way in, sealed to a key only those two can have. Five wrong guesses for one link, ten a day in all (both typed gaps).
   With no device left, the recovery key opens the sealed box on the relay, as before (keylogin.mjs).

A code is taken by the first device that scans it; the link then shuts. A second scan is told it was used.

## The password check

- OPAQUE (RFC 9807), from `@serenity-kit/opaque` 1.1.0 (MIT; Facebook's opaque-ke compiled to wasm; reviewed by 7ASecurity). Vendored, not changed. The password is never sent, by either side.
- Beside it an X-Wing exchange (ML-KEM-768 and X25519, already vendored) with a fresh key each time.
- The key that seals the way in is HKDF-SHA256 of both secrets, with a hash of everything the two said, the link's id and both devices' keys. A relay that changes or swaps anything gets a key that opens nothing.
- OPAQUE itself is classical. Someone with a future quantum computer who recorded the traffic still meets X-Wing for the way in, and the link's own post-quantum seal around all of it.
- The record the check is made against is kept in the sealed list, so each of the person's nodes can check. A thief with one *unlocked* node can guess the password against it, slowly (Argon2id, 64 MB a guess); that thief already has the data.

## What only the person's own nodes read

The *sealed list*: which nodes are theirs, the password record, and the keys of their links. One entry kind, `own=`: a box of fixed sizes and a set of unnamed wraps, topped up with dummies to a multiple of eight.
Others see that such entries exist, not who opens them or how many. The device that made the Foldbase writes who is on the list.

## One identity for each person you connect with

A link has its own keys. All of a person's merged nodes open the same link with the same keys, so the other side sees one identity whichever node answers. Two people comparing find no shared key, id or name.

## Who learns or can do what

| Who | Before | After |
|---|---|---|
| Someone with a photo of the code | Everything: reads and writes the whole Foldbase, now and later | If quicker than the real device: an empty link, and the real device is told the code was used. Otherwise nothing |
| The relay | Boxes, sizes, times, network addresses | The same. It may guess from addresses and times that two boxes belong together |
| A person connected to me | Was a member of the whole Foldbase | One identity, what I chose to give, and when it changed |
| A member of a Foldbase shared the old way, whole | Which devices are mine, by `dev=` | Devices still show as separate members, unnamed as mine. **Old `dev=` entries stay in copies already made** |
| Two people I am connected with, comparing | The same keys and names | No shared key, name or id. The same words or file given to both still match, and so may the time |
| Google | The way in, unlocked unless an extra password was set: could open everything | The way in, always locked with the password. Google can guess at it offline; a weak password falls |
| A thief with one node, unlocked | Everything on it | Everything on it, and my links. Removal changes the keys; what was copied is gone |
| A thief with one node, locked | Can guess that device's password offline | The same |

## Not claimed

- Hidden timing or network addresses. A relay, or two people comparing notes, may still guess.
- Erasing. Neither a removed node nor someone I shared with can be made to forget.
- That codes and links handed out before this change are safer than they were: see the notes below as they are added.
