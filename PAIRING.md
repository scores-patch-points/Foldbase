# Pairing: two devices, no public record

Two ways to connect, same rule both ways: **the bulky part travels anywhere;
a short code both people compare is what authenticates it.** Each code shown
(`FBH1.`, `FBQ1.`) carries a 16-letter fingerprint (`xxxx-xxxx-xxxx-xxxx`,
`beside.mjs:sasOf`), a SHA-256 of the exact text. Every seal uses fresh keys,
so another session's code has another fingerprint. A code swapped on the way
fails the spoken check before it is opened — even when it would open.

## Laptop and phone, next to each other

1. Laptop: add a device → shows **one QR code** (the link that lets the phone
   in, a one-time secret, the signed introduction) and **one short code** next
   to it. The QR is length-guarded: too long to scan is refused in plain words.
2. Phone: join → scans, shows **its short code** and a reply QR.
3. Laptop scans the reply. Both screens' short codes match (auto-compared over
   the local channel, or read aloud). Done — WebRTC opens straight between
   them, nothing synced before, no relay in the network.

No camera: the same two texts paste through any messenger. Nothing touches a
server: there is no account, no upload, no event — **no record anywhere that
these two devices met**. A radio-range listener sees object names, sizes and
timing only, as on any relay; each side goes by an ephemeral per-space id.

## Far apart (the fallback)

The same two codes, carried instead of scanned, with the bulky parts going
over any introducer (relay drop, Nostr, ActivityPub, ATProto — all equivalent
here: sealed notes under hash names, taken once, expired in ten minutes). The
short codes are read aloud on a call. A part swapped on the way fails against
the spoken code (`CODE_MISMATCH`: the key or the address was changed on the
way). The public record then holds only sealed bytes whose authenticity the
codes already settled. Note the cost each kind charges: Nostr signs each note
with a throwaway key (unlinkable); ActivityPub/ATProto authenticate the poster
as a long-lived account (linkable — reach, not privacy).

## What each check is for

| Check | Catches |
|---|---|
| seal opens (`handOpen`) | garbage, wrong space, tampering without the key |
| signature + grant (`peers.mjs`) | a device with no grant here; a code for another device |
| one-time secret + MAC (`inviteBeside`) | a reply made without seeing this code |
| short fingerprint (`expect`) | a valid code swapped for another session's |

## Honest limits

- A screen photographed is bearer until used: the one-time secret and the
  short pairing window are the mitigation, not a fix.
- Exchanging the bulky parts over a relay tells that relay sealed sizes and
  timing. The nearby/QR path tells no server anything.
- A compromised device defeats everything on it; a removed device is not let
  back in (its introductions stop verifying).
- A brand-new member cannot pair with *nothing* before it: it needs the link
  (in the QR) to open the space at all.

Tests: `app/test/hand-pair.test.mjs` (3b: compared codes connect, changed
codes fail closed both with and without the spoken check), `app/test/beside.test.mjs`
(6b–6d: fingerprint framing, reply checked against the spoken code, QR fit).
