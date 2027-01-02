# Where a file lives

Built 2027-01-02, at the owner's asking: every file has an eye that shows exactly where it lives, and what it looks like there.

The eye is on each row in Files (list and table), on audio and video, in a big folder, on a file's own page, and in the menu of a note, document or spreadsheet. It opens a list of places. **See it there** reads the bytes as they are stored, before anything is opened, and shows:

- what it is in and what it is called there (the browser's folder, a server's address, an account);
- how much of the file can be read in those bytes: the file is cut into 16-byte parts, and each is looked for at every position. "0 of 1,568" is a count, not a promise;
- the bytes themselves, beside the same part opened here. They can be saved and looked at with anything.

`app/file-homes.mjs` finds and measures, `app/file-homes-ui.js` shows it. It only reads.

| | what is shown |
|---|---|
| a file on this device | its own sealed record: a file in the browser's private folder, a row in its database, or a file on a computer's disk |
| at a relay, a mailbox, a drive | the object under the name that place uses for it |
| a large file, or one in a big folder | its last piece (the smallest) in the storage it is in |
| a note, a document, a spreadsheet | the piece of the history that holds most of its text |
| a video | the last piece of its locked copy, or the file in your own folder, which is yours and is not locked |

## Typed gaps

- **Another device** cannot be looked into from here. It is named, and the eye there shows it.
- **Nothing readable is not proof of a lock.** A squeezed copy would also show 0. What locks it is AES-256-GCM (`app/keys/seg-figure/sealed.mjs`, `app/net.mjs`).
- **One piece** of a file kept in several is shown, and at most 4 MB of it is measured.
- **In the Mac's locked store** the record is shown as the page hands it over. The store locks it once more, and that outer layer is not shown. A video there cannot be shown at all.
- **A table** has no eye: it is rows from several pieces of the history.
- **A piece of history so long that a place took it in parts** shows the list of its parts.

## Videos

A video added to Foldbase used to be kept in the browser as it was: the eye found 500 of 500 parts readable. It is now sealed in 1 MB pieces under a key of its own (`app/media-lock.mjs`), and the key is kept with the Foldbase's other secrets, so a password on the Foldbase is a password on its videos. It is opened a piece at a time as it plays.

- A video added before this stays as it was, and the eye says "Not locked". Add it again to lock it.
- A file read from your own folder is never changed.
- Somebody with the disk can still tell about how large a video is. Its small picture, title and length are in the history, which is locked.
- VLC, and a page with no service worker, are given the whole video opened, in memory.

## Checks

`node --test app/test/file-homes.test.mjs app/test/media-lock.test.mjs` and `node app/e2e/file-homes.mjs` (two browsers and a relay: the bytes shown are held against the browser's own storage and the relay's own object).
