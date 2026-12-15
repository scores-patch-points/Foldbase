# Portals: outside people as nodes, their data in your log, under a key they can take back

Built 2026-12-14 (`app/portal.mjs`, `app/portal-node.mjs`, `app/portal.html`, **Portals** in the app). Three examples with invented people: CRM, patient
portal, customer service. Website builders are not started.

## Who holds what

The outside person is a **node**: their own signing and box keys, and a secret only they can make again (a passkey, or a recovery key). No Foldbase sign-up.

| | Holds | Cannot |
|---|---|---|
| **The person** | Their secret; one data key per business; everything they wrote | See your tables: only their own row, the rows tied to them, and the columns marked shared |
| **Your log (your pharos)** | Your records; their writing exactly as they sealed and signed it | Open their writing without their grant |
| **The server** | Sealed bytes under names made from secrets | Read any of it |

**The grant** is their data key, wrapped to you, kept on the server by them. Your app reads it when it needs it and keeps the key in memory only.

- **Take back my key:** the grant is erased and their data is sealed again under a key you never had. Your screen says **Locked**, though the sealed bytes are still in your log.
- **Share again:** the grant returns and everything opens, including what they wrote meanwhile.
- **Delete everything:** their copy, grant and account leave the server.
- **End access** is your half: what you showed them leaves the server.
- **A lost browser** loses nothing. The passkey or recovery key on any device is the same node: no new invitation.

## Using it

1. **New → Portal**, then an example. **Shown to people as** is the name they see.
2. **Copy invite** beside a person and send it to them. They press **Open my page**.
3. Both screens show six digits. Check they match, then **Send records**. From then on their page follows your edits while your app is open.
4. A row that names someone but was typed by hand is listed under **Not shared** until you press **Share**. Records are tied by row, never by name.
5. Inviting, sending, and saying what is shown or whose a row is are done on the device that made the space, or one marked there as yours, and only that counts: the same entries written by
   anyone else in the space change nothing. Anyone in the space can end a person's access.

## What it does not do

- **It cannot make you forget.** What your app read while it had the key, you may have copied. Someone who kept the old key can still open the old copy.
- **Your own records are yours.** Appointments and quotes live in your tables. Taking back a key locks what *they* wrote, not what you wrote about them.
- **Lose the passkey and the recovery key and the account is gone.** Nobody can reset it.
- A passkey belongs to one web address: a portal that moves to another address needs the recovery key.
- A server set to take new spaces only from its owner will not accept these accounts.
- Your app sends and collects only while it is open.
- A copy of the app running only on your computer makes no invitations; it needs an `https` server.
- People reach it only once this is deployed, since `portal.html` is new.
- Only the examples become portals so far; there is no screen to turn your own tables into one.
- The patient example is a demonstration. It is not fit for real patients: no HIPAA agreement, audit or retention rules exist here.

## Do not use a "chosen databases" link for outside people

It carried the key to the whole space. The app no longer makes such links.

## Website builders (not started)

GrapesJS (BSD-3-Clause, runs from a script tag) is the one to use first. Puck and Craft.js (MIT) need React and a build step. Silex and Webstudio (AGPL-3.0)
are servers of their own. Bringing GrapesJS in is a download, which needs your yes. Its pages are full HTML, so publishing them needs a second gate that
strips scripts and outside requests.

## Checked

`app/test/portal.test.mjs` runs on the local relay and the Cloudflare Worker: nothing your log or invitation keys hold opens their data after it is taken back;
one person's keys open nothing of another's; a browser with only the secret gets everything back. `node app/e2e/portal.mjs` does it in a real browser.
No outside review of the cryptography has been done.
