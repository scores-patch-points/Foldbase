# Safety, in plain words

*For anyone wondering what this thing is and whether they can trust it. No security background needed.*

## What this is

It's a way to keep your own stuff — notes, files, records, whatever matters to you — spread across your own devices, without handing it to a company. Your laptop, your phone, maybe a little box at home: they all hold your things, they all agree with each other, and no office anywhere has a copy.

If you share with people — family, a team, a community — their devices can carry sealed copies of the shared things. Sealed means they hold it but can't read it. Only the people it's for can open it.

That's the whole idea. Your things live where you put them. The system just keeps every copy honest and up to date.

## Who it's for

Someone who wants their own database that follows them across a couple of devices. A household that wants shared records without renting a server. A group that wants to work together without anyone being in charge of the computer in the middle.

You don't need to understand how it works to use it. You only need to understand what it promises — which is what this page is.

## What "safe" means here

Not "hackers can never get you." Nobody honest promises that. Here's what it actually does:

- **No company can read your things.** There is no company. Your devices talk to each other, sometimes through helper computers called relays, and the relays only ever see locked boxes.
- **Losing one device doesn't lose everything.** Every other device still has it all. Get a new phone, introduce it, carry on.
- **Quiet changes get noticed.** Every change is signed by the device that made it, and every device checks the signatures on what it's given. If a relay hands you something forged, altered, or half-missing, your device says so — out loud, in a health check you can read.
- **You can see who changed what.** The record of everything is kept, and it can't be rewritten from underneath you. If two people change the same thing at the same time, both versions are kept and shown, not silently merged.
- **Taking something back works.** If someone's access needs to end — a breakup, a firing, a lost laptop — you cut them off, the keys turn over, and everything from then on is locked without them.

## Who we're up against (and who we're not)

We're not building a fortress against spies. If someone's job is breaking into your life specifically, no software saves you — they'd go around it, through you, through the people you trust.

Here's who the design *does* stand up to, because these are the problems real people actually get:

- **The nosy middleman.** The relay operator who wonders what's passing through: they get locked boxes and nothing else.
- **The stolen laptop.** Your things on it are locked; your other devices still have everything; you cut the stolen one off.
- **The flaky connection.** Half a sync, a dropped relay, a device offline for a month: everything catches up, and "behind" is treated as behind — never as guilty.
- **The bad update.** The parts of the program we didn't write ourselves are pinned down by fingerprint, checked automatically, and watched against public lists of known-bad software. What this does not cover is us: the desktop app fetches our new versions by itself and does not yet check a signature on them, and the website shows the newest version at once. So whoever could publish in our name could put code on your device. Signed updates are built but not switched on yet.
- **The friend who goes rogue.** They can only ever touch what was shared with them, they can't forge anyone else's changes, and cutting them off is one action.

And here's what it does *not* cover, stated plainly:

- If your device itself is already compromised — a virus reading your screen — no lock on the box matters, because you're opening the box inside the compromised room.
- If someone forces you to hand over access, the system obeys you. It can't tell the difference between you and you-under-pressure.
- If you're tricked into inviting the wrong person, that's a human mistake, and the fix is human too: notice, cut off, carry on.
- The far-future computer that breaks today's locks: the locks are being upgraded now, but old copies anyone already saved stay readable by whoever saved them. Keep less, and there's less to keep.

## How we're doing

Honestly, and in one breath:

The core works — your devices sync, everything is signed and checked, and the health check on a healthy setup says "all quiet" and means it. We built a test that throws seven kinds of sabotage at it — forged entries, missing pieces, damaged deliveries, two people editing the same thing at once, a crowd of fakes pretending to be many witnesses — and it catches every one, never blames an innocent device, and stays silent when nothing's wrong. That's measured, not hoped.

The immune system — the part that notices new kinds of trouble on its own — is young. It knows the seven sabotages and the public bad-software lists. It doesn't yet know everything, and it says so: the health check shows what it's watching and how old its knowledge is.

The known gaps are written down, not hidden: cutting someone off erases their history from the record (too strong — we're going to soften it); a missing middle piece looks exactly like a disagreement (can't be told apart from one reader's seat); and if all your routes go through one helper, all your witnesses drink from one well.

## Make it as robust as you want (or don't)

Nothing here is forced. The basic setup already checks signatures, keeps copies, and stays quiet when things are fine. If you want more, you add it — the way you'd add vitamins, not the way you'd take orders:

- Run the health check whenever you like. One screen, the whole story.
- Take the starter protection — it's vouched for by your own setup, no strangers involved.
- If you're the careful type, add the public watch-lists: known-bad software, known crooked servers, known hostile network space. They update themselves, they expire loudly, and they can be removed with one action.
- If something looks wrong, hold it first and ask later. Holding is local and reversible; nothing you do while investigating deletes anything.

And if you never touch any of that, the basics still hold: your things, your devices, no company, signatures checked, copies kept.

## The one-paragraph version

Tell a friend this: it's a way to keep your stuff across your own devices without giving it to a company. Everything is signed, everything is copied, tampering gets noticed, and losing a device costs you nothing. It won't stop spies or fix a hacked phone, and it says so upfront. The safety grows the way a garden does — each person tending their own patch, sharing seeds with neighbors — not the way a bank does, with one big vault and everyone trusting the guards. If you want it more robust, you add more. If you don't, the basics still stand.
