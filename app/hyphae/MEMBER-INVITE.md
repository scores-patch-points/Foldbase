# Members who add other people: what the code does today

Found by running it, on aff4ba7. A test of the idea, not a design. It makes no claim about hiding anyone.
Test: `app/test/member-invite-falsify.test.mjs`: 17 tests, 13 ordinary and 4 typed gaps (fail today, marked todo).
The plan asked about: the founder's invite also carries `grant`, and a member invites a friend. It would be wrong if the
founder removes member A and A's friend C still counts, or still reads what the founder writes next.

**Layers.** engine = real devices over a real relay. engine+raw = the same, plus what the engine has no call for (a grant
right on a member, the friend's capability and entries) made with the vendored code and sent in the engine's own format;
counting, `removeDevices` and the key change are the engine's. access = `access.mjs` and `core.mjs` alone. access+copy =
that, with the grant changes of `removeDevices` copied into the test (the engine tests run the real one, so they catch drift).

## The five answers
**Q0. Is a link single use? No.** [engine] Three devices opened one link. The founder lists three devices, holds one
invitation and counts all three. The member's grant and the friend's are signed by the same invite key, so the log says
nothing of who brought whom. Typed gap output: `the second person to open the same link: counted at the founder, as a
device of its own` (`true !== false`). A member who forwards the link needs no one's yes; a founder's "no" has nothing to stand on.

**Q1. Can a member issue a capability that counts? Yes.** [access] With `['read','write','grant']` the member's own grant
carries `grant`. The member's capability to C (writer `guest.<member>.c1`) makes C's entry count under `verifyAccess` and pass
the engine's admission rule (the same entry did not before). A name outside the member's own does not count. The member can also
pass `grant` on, so a friend can invite a friend with no end to the chain. [engine+raw] The real founder counted such a friend.
Today's invite (no `grant` in the link) gives the member a grant without it, so the member's own key hands nothing on.

**Q2. Founder removes A: do C's entries stop? Yes, for a delegated friend.** [engine+raw, access+copy] `removeDevices`
revokes the root's grant for `guest.*` (the invitation), not A's own; A and everything A signed fall with it. C's later entry
did not count and no grant for C stayed in force; what C wrote before still counts (the root vouches for A's lane, and C writes
inside it). Same when C's grant is named `guest.<A>.c1` or `guest.<A>.*`: neither is a name the device finder in `engine.mjs`
reads, so the founder's list never showed C and the founder could not choose to keep or remove C on its own. Revoking only A's
own grant also ends C and leaves another member as they were [access]; `removeDevices` does not work that way. The plan fails elsewhere:
- **A forwards the link instead.** [engine] C is a device of its own. Typed gap output: `after the founder removed the member
  who passed the link on, what the friend has: { friendCountsNow: true, friendReadsWhatTheFounderWroteAfter: true }`.
- **The founder removes someone else.** [engine+raw] A stays but is re-granted read and write only, and C stops counting,
  earlier entries too. Typed gap output: `{ memberMayStillInvite: false, friendCountsNow: false, friendWroteBeforeCounts: false,
  friendGetsTheNewKey: false }`. A copy of the removal that re-grants with `grant` keeps C going [access+copy]: a model, not the engine.

**Q3. After the removal and key change, can C read what the founder writes? No, for a delegated friend.** [engine+raw] The new
key is wrapped for the kept device only: not A, not C, though C had published a valid box key that reached the founder. With the
old key the relay shows `founder before` and not `founder after`; the same read with the new key shows it. It stops here: C is
not an engine device, so its own follow-up of the key change was not run. [access] `canRead` for C is false after; the engine
never calls `canRead` (reading is by key). A friend who opened the forwarded link [engine] reads it (output above).

**Q4. Can a link holder add a write device without the founder? Yes.** [engine+raw] The engine stops a joined device calling
`share()` (`NOT_FOUNDER`), but that is an engine check. With only the key in the link, the member signed a grant for a new key and
name, and the founder counted its entry (a founder-approved device sent the same way counted too). It shows in the founder's list as
one more device. Typed gap output: `a device the member made up from the link, with a key and a name of its own` (`true !== false`).
No vendor code was edited. mirror.test.mjs and removal.test.mjs pin the narrower case: a read-only link cannot mint write.

## Controls and breaks
Every test first asserts that what is about to stop counting did count, and that a device with no grant arrives and is refused.
Ten deliberate breaks turned tests red, or a gap's failure message to its control, and were restored byte for byte: skip the revoke,
skip the removal, skip the first send, wrong writer name (two layers), wrong signing key, wrong read key, stranger never sent, second
joiner never writes, made-up device never sent. An eleventh took a gap's delivery control out as well: the gap then passed for the wrong reason.

## Not verified
- A friend that is itself an engine device holding a member's grant: the engine has no call to make one.
- The Pruner's and the Witness's changes to the engine (the copy is of aff4ba7; the engine tests are the guard).
- Other routes (mail, direct, nearby), offline devices, a friend invited while a removal runs, `until` and `from`, narrower scopes, kinds other than plain entries, any screen.
- Load was heavy (average 140 to 290), so no timing here means anything.

## What this would mean for "members may add others" as a founder's rule (no design)
- **Rights on the invite:** they bound what a member can add (read-only stays read-only), not whether: `createInvite` always gives the key `grant`, and its seed is in the link. A yes or no needs joining to need a signature the link does not carry.
- **Writer naming:** a friend added under a member lives in the member's names, which the device finder does not read: the founder cannot see it, and (read from `removeDevices`, not run) cannot keep it or wrap a key for it.
- **`removeDevices`:** all or nothing: it ends the invitation and re-grants the kept at read and write, so any removal ends every member's friends and the right to invite.
- **Key change:** the new key goes to listed devices only, so a friend is cut off with its member.
- **Who brought whom:** nothing records it for a forwarded link.

## Since 15 Dec 2026: what a removal does
The three bullets above about `removeDevices`, the key change and writer naming describe aff4ba7. Now:
- Whoever stays keeps the grants they had, the right to invite among them (unless the founder's rule says members do not add people), so a kept member's friends go on counting, and the new key is wrapped for them too, at a removal and at `rotateKeys`.
- Whoever is here only through a device that goes, goes with it: a friend under the member's grant, and a device that came in on the link made for the member (`sponsorLink`), with no separate `prune`. The founder can also take out such a friend alone.
- Still open: a friend who opened the founder's OWN link, passed on by a member (a typed gap in the test file). Nothing says who passed it on.

## What the founder's rules list closed, and what it did not (added with `rules.mjs`; run: `app/test/rules.test.mjs`, 9 tests, and the twins below)
The finding above stands for a pocket with NO rule written: a link carries read and write, the key in it signs grants, and the founder's "no" has nothing to stand on. Two of the typed gaps are now closed where the founder has said so:
- **Q0 (a second person on the same link) and Q4 (a device a member makes up from the link): closed when the founder's rule is "only I add people" (or "I approve each new device").** The link then carries read only, so the key in it cannot sign a write; a device that arrives looks and cannot change anything until the founder's own grant (`space.letIn`, signed by the account itself) says it may; that grant carries no right to hand on, so a device let in cannot let in another. The twins are `Q0 ... with the founder's rule on` and `Q4 ... with the founder's rule on` in `member-invite-falsify.test.mjs`; the two original gap tests are left as they were and still fail as todo, because with no rule written the same scene still adds people. `rules.test.mjs` test 2 drives the same attacks with a modified client (the engine's own READ_ONLY check bypassed) and asserts the controls first; test 8 asks the engine, for each of the six pairs of values, whether a person who opens the link writes at once, waits, or only looks, and the screen's sentence is that answer.
- **What a rule change does to a link that already exists.** `setRule` ends the standing link and the links made for members when the change alters what a link gives (`renewLinks`): everyone already in is granted again by the account and stays, who let whom in is written down, and the next link is made as the rules now say. A member who kept the old link can no longer make a device from it (test 3).
- **Not closed, said on the screen:** a device that arrives by a link can LOOK at what is in the space (the link carries the space's key) until the founder takes it out with a new key. The gap about removing a member whose friend came in by the same link (`typed gap: when the founder removes a member...`) is not touched: under the rule the friend never wrote, but it still reads until pruned; `prune` with a link made for the member is how it goes. "Members may add" is true as it always was, and the screen says so. The founder's device is the only one that can say yes; there is no member-to-member grant (the delegated friend of Q1-Q3 has no engine call and is not built).
- **Where "founder only" is real:** a pocket whose rules were written (by `setRule`, or by `copyDefaults` from the person's account when the page makes a pocket). A pocket with nothing written behaves as before and says "not chosen yet" with what really happens. Nothing in the engine turns the rule on by itself: the default for a new pocket is applied by the page calling `copyDefaults` (not wired: `index.html` was not touched).
