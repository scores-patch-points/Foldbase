# A key for each shared folder, and for each file (design, 2026-12-30)

**Status: a design and its pass marks. Nothing here is built.** Code was read at `dd6f70b`, not run. Changes go in a dated note at the end.

Asked for by the owner, 2026-12-30: keys per shared folder and per file. Follows SHARING-MODEL-2026-12-22.md and CONNECT-MERGE-2026-12-26.md.

## In short

- **A shared folder is a small Foldbase of its own**: its own log, key, relay box and list of people. It is shown as a folder.
- **A file already has a key of its own.** That stays.
- **One thing for one person** already goes over that person's link. That stays.
- A folder nobody shares stays where it is and costs nothing.

## The keys

```
my device ─┬─ my Foldbase's key ─── file key ─── file
           ├─ folder A's key ────── file key ─── file
           └─ folder B's key ────── file key ─── file
Ana's device ─ folder A's key
```

No key opens another. Ana holds folder A's key and nothing that leads to mine or to B's.

## Why not folder keys inside the one log

That was the first idea: seal a folder's entries under a folder key, in the log everyone already has.

| | Folder keys in one log | A log for each shared folder |
|---|---|---|
| To take part, Ana needs | The Foldbase's own key, because it opens the relay's box | The folder's key only |
| If one entry is left unsealed by mistake | Ana reads it | Ana never receives it |
| Ana sees of the rest | Ids, times, sizes and kinds of everything | Nothing |
| What was written before | Under a key she would hold, unless every old piece is sealed again | Out of reach |
| Taking Ana out | New code | `removeDevices`, built and tested |
| New cryptography | Yes | None |
| Price | Every entry kind has to be sealed right | One more log to keep in step for each folder |

The engine already refuses a narrow link into the one log (`refuseNarrow`: it "would carry the key to the whole space") and says to use a space of its own. This does that, without the person having to know.

## What exists

| Piece | Where | State |
|---|---|---|
| A small Foldbase between two people, with an identity made for it | `app/connect.mjs` | On screen |
| Copying chosen notes, documents, tables and files into it, with new ids | `app/connect-copy.mjs` | On screen |
| All of one person's devices opening it as one identity | `app/connect.mjs`, sealed list | On screen |
| New key for those who stay | `engine.mjs` `removeDevices` | In use |
| A key for each file, in a small record that can be removed | `keys/seg-figure/file-record.mjs` | In use |
| Two logs shown as one | `app/splice-pockets.mjs` | A view of members and history only. Showing two logs' things in one list is a typed gap in `hyphae/SPLICE.md` |
| Locking one object for named readers | `hyphae/reseal.mjs` | Built, no screen. Not needed here |

## What is new

1. **More than two people** in one of these.
2. **Things live in the folder.** A person's link holds a copy, kept in step. With several people editing, copies would fight, so a shared folder holds the only one.
3. **One list** drawn from several logs.

## What happens

**Share a folder**
1. Make a small Foldbase for it.
2. Copy in what the folder holds, as it is now. Earlier versions do not go: they may hold what the person took out.
3. Check that all of it arrived.
4. Only then take the originals out of my Foldbase, leaving a pointer to the new place.
5. Give each person a way in, sealed to them, over the link or chat we already have.

If it stops part way, the originals are still there and the next run carries on.

**Add something.** It is written in the folder's log from the start. Moving something in is steps 2 to 4 for that one thing.

**Take someone out.** The folder gets a new key, sealed to those who stay. My Foldbase and every other folder are untouched.
What they had, they keep. An edited file is a new file with a new key, which they never get.

**"Start this folder over"**, for a stolen device or key. Make a fresh folder, copy everything in (every file gets a new key), let in those who stay, and erase the old box.
It is sharing a folder again, so it needs no code of its own. It sends every byte again, so it is offered and never automatic.

**A folder inside a shared folder** is part of it. If it is shared with *other* people, it becomes a folder of its own, and the outer one holds a pointer. The pointer shows that something is there. It does not open it.
Taking someone out of the outer folder asks whether to take them out of the inner one too.

**The same file in two shared folders** is stored twice, once under each key. One stored copy would let each folder's place tell that both hold it.

**Stop sharing.** Everything comes back into my Foldbase, by the same copy, check, then remove. The folder's box is erased.

## Who can see what

| Who | Learns |
|---|---|
| Someone in the folder | Everything in it, and who else is in it. Not that my Foldbase or other folders exist |
| Someone in my Foldbase but not in the folder | That a pointer exists. Its name and way in are sealed to my own devices |
| The relay or storage | Boxes, sizes, times, addresses. It may guess from addresses and times that two boxes are one person's |
| Someone taken out | What they already had. Nothing written after |
| Two people in different folders, comparing | The same words or file match. No key, name or id does |

## Not claimed

- **Nothing is taken back.** Whoever opened a thing may have kept it. The screen says so when someone is taken out.
- **What was in my Foldbase before** stays in the copies its members already have. Sharing a folder does not hide its past from them.
- **Only the folder's maker can take people out**, from a device that is open.
- **A folder's key does not change on a schedule.** A person's devices act as one here, and two could change it at once (`connect.mjs`, `NEVER`). It changes when someone is taken out. *Typed gap:* one device has to be named to do it.

## Stages, each with its pass mark (written before any code)

Tests use real engines and a real relay, as `test/connect.test.mjs` does.

**F1. Three people, one folder.** *Pass:* three people each write, and all three read all of it. One is taken out: they read nothing written after, and the other two lose nothing.
*Falsified* if the one taken out, holding every key they were ever given and everything the relay holds, opens one later entry or file.

**F2. Move in, move out.** *Pass:* a folder of notes, a document with pictures, a table and files goes in and comes back the same, by content. Stopped after each step in turn, nothing is lost and a second run finishes.
*Falsified* by one missing block, cell or file, or by an original removed before its copy was checked.

**F3. Nothing leaks.** *Pass:* everything Ana's device holds or can fetch is searched for the names, ids and text of what was not shared, and none is found.
*Falsified* by one hit. The same search on a Foldbase shared whole must find them, or the search proves nothing.

**F4. One list.** *Pass:* Home, search, moving and undo act on shared and unshared things alike, and a link from a note to a thing that moved still opens it.
*Falsified* by a thing shown twice, or in no list.

**F5. Start over.** *Pass:* someone holding every old folder and file key opens nothing in the new folder. The old box answers empty.
*Falsified* by one object that opens.

**F6. What it costs.** Measure 1, 5, 20 and 50 shared folders on a phone: memory, time to open, requests an hour while idle. No limit is set yet; the owner sets it from the numbers.
If 20 is too heavy, folders nobody is looking at are opened only when the relay says they changed. F6 comes **before** F4, because it can end this design.

**F7. The screen.** Share, people, take out, start over, stop sharing. *Pass:* someone who has never seen it shares a folder and takes a person out without help. It ships only when F1 to F6 have passed.

## Order

F1, F2, F3, F6, then F4, F5, F7.

## For the owner to decide

1. **Can people in a folder add others?** Suggested: no, only its maker.
2. **Does a new person see what was there before they came?** Suggested: yes, as in Drive. With no, each arrival needs a new key and a second copy.
3. **Taking someone out: offer "Start over" each time?** Suggested: offer it, off, with its size said.
4. **View only.** Suggested: yes, from the start. The engine has it.

## Beside this

Splitting one thing's key among several people (k of n must agree to open it) is a different promise: here, anyone in the folder opens it alone. It would act on a file's key or on a folder's way in, and `hyphae/vault.mjs` already splits keys. It is planned elsewhere and not decided here.

---

## Note, 2026-12-30, later: attacked before building

Eleven small attacks on real engines in Node over a local relay, most run once, on a busy machine. Scripts were throwaway. **The keys held. Moving things in did not.** Where this note and the text above differ, this note counts.

### What held

- Three people wrote and all read it all. The one taken out got nothing written after.
- Someone offline during a removal came back, kept what they had written, and read on.
- Not tried: a removed person with a changed app that ignores its removal. F1 still has to.

### What broke

| Attack | What happened | Change |
|---|---|---|
| Run the move again after the originals are taken out | **The folder's copy was withdrawn.** `copyInto` keeps a copy in step, so an original that is gone means "take it back". "The next run carries on", above, is wrong | A move is a job of its own with a written record of its steps. It never withdraws |
| My phone edits the original offline while my laptop moves it | The edit sat on the withdrawn original and never reached the folder | Late edits to a moved thing are carried over by my own devices, or shown as a second version |
| Two of my devices move the same thing at once | It is in the folder twice | One device does a move. A thing already there by its source is not added again |
| Move a note with a comment and a voice note, and a table with a view and a form | All four were left behind without a word (`copyInto` leaves them out on purpose, for a person's link) | A move carries them, or stops and says what it cannot carry |
| Move a file whose bytes are not on this device | The entry was written with no bytes | No original goes until its bytes are read back from the folder |
| A person in the folder writes at an id of one of my own notes | A plain join of the two logs puts their text in my note | In the one list, everything is known by folder *and* id, never by id alone |
| A person hands their own folder identity to someone else | The stranger reads everything, and my list still shows the same people. Taking the person out does stop the stranger | Cannot be prevented. "Only its maker adds people" means only that nobody else can make an invite |
| The maker's devices are lost | Nobody can invite, take out, or change the key | Anyone who can read the folder may "Start over" and become the new one's maker |
| A person deletes something the maker made | It goes on their screen and stays on everyone else's | Decide who may delete, and show the same to all |

### Said too softly above

- Where my Foldbase is itself shared whole, sharing a folder out of it leaves the old text in every member's copy. The screen has to say so *before*, not in a list of limits.
- Read, not tried: the page allows inline script, and every folder would be opened by the page that holds all my keys. One hole in how a shared thing is drawn would reach all of them. True of links today; more people make it matter more.
- 20 empty folders took 575 ms each to open and 0.54 MB each, in Node. Not a phone, and not with anything in them.

### Changed marks

- **F1** also: a removed person with a changed app gets nothing in, and reads nothing.
- **F2** also: every row above about moving, stopped after each step and run twice. *Falsified* by anything missing that was not named to the person first.
- **F4** also: a folder holding every id of my own Foldbase changes nothing of mine.
- **F2 is the risky one, not F1.** Until it passes, a shared folder starts empty, things are copied in, and no original is taken out.

## Note, 2026-12-30, third: what was built

The simpler version. A shared folder starts empty and things are **copied** in. The originals are never moved, changed or removed. Moving is not built.

**How it works.** Each folder is a small Foldbase of its own: its own log, key, relay box and people. It opens by itself inside the app (`app/folders.mjs`, `app/folders-ui.js`), so nothing in it is ever listed among what is yours. Adding a person sends the way in over Messages. Once as many have come in as were asked, that way in closes and the key changes. Taking someone out changes the key.

**What differs from the design above.**
- One's own other devices join a folder as one ordinary member and are shown as its maker. A second copy of the maker does not follow a key change, so they cannot be second makers.
- Only the device that made a folder adds or takes out people. If it is lost, nobody can. "Start over" is not built.
- There is no list of everything across folders.

**Found by the browser test: a leak, also in ordinary Foldbases.** One device had a folder open twice (the page and the folder's frame). Someone was taken out in one; the other went on writing under the old key, and the person taken out read it. Two tabs of an ordinary Foldbase did the same. The engine now looks for a key changed in another window before a pass and before each send, and a window left behind cannot save the old key over the new one (`app/test/two-windows-key.test.mjs`; two of its three tests fail on the engine as it was). What is left: a send already under way at the moment of the change still goes under the old key.

**Limits.**
- When the maker deletes a folder, the relay keeps a short sealed notice that it ended, so the people in it are told; nothing written in the folder is left there. What people already hold on their devices stays with them.
- Whoever is in a folder can copy what they read, or hand their access to someone else. A key change does not take back what was read.
- Comments, voice notes, saved views and forms are not copied, and the app says so. A file over 25 MB is refused (typed gap: set by hand).

**Not measured.** The cost of many folders on a real phone; real relays with real distance (every test used a relay on the same computer); more than three people.

## Note, 2026-12-30, fourth: who the people in a folder are

People in a folder are shown as one's contacts, and no list anywhere says which node a person is.

**How.** A key in a folder is made for that folder. After coming in, a person's app says in their own talk with the maker "in this folder, this key is me", signed by that key for that folder and that talk (`folders.mjs claim`). It is kept with the talk's keys, sealed to one's own devices (`pairs.mjs vouched`). A contact is joined to the talk, by its id, and to no key. Nothing of this is written in the folder.

**What is shown.** The contact's name, or else the talk's. Someone in the folder whose key no talk has proved: "Not confirmed as someone you added", with the name they chose. That is also what an invite passed on looks like, and what a person looks like for the moment before their word arrives. People one did not add oneself are shown by the name they chose.

**Also sealed now.** The name, the contact and what a person calls themselves in a talk (`who`). What was written before this stays as it was in the log. A device on an older copy shows "Someone" until it is updated.

**Attacked** (`app/test/folder-people.test.mjs`): an invite passed on to somebody using the same name; another's key; another's word said again; a word for another folder or another talk; a search of the folder for names, contacts, talks and home keys; one person's keys in two folders compared.

**What this does not hide.**
- A relay sees internet addresses and times, and can guess who goes with whom.
- Whoever has this device open sees who one's people are.
- The name a person chooses is the same in every folder unless they change it, so two folders can be compared by that.
- A person can give their key to somebody else, who is then shown as them.
