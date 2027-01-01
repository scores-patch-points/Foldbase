# Sign in with Gmail, in Mail

Mail's inbox has **Sign in with Gmail**. After Google's consent screen, your Gmail inbox is listed there and messages open as their sender laid them out.

- **Read-only, unless you pick Full access.** The plain sign-in asks for `https://www.googleapis.com/auth/gmail.readonly` only. The desktop app's **Full access instead** asks for everything in Gmail, Drive, Calendar and Contacts ([GOOGLE-APP.md](GOOGLE-APP.md)); the app still only reads mail and touches its own Drive folder. Either way, opening a message here does not mark it read in Gmail.
- **On this device only.** Nothing read is written into a space, so it is not synced, shared, searched or summed up.
- **Kept, so that it opens at once.** In a saved Foldbase the inbox, the newest 25 messages and those you opened are kept on this device (`gmail-keep.mjs`, up to 96 MB), each sealed with a key held in this Foldbase's own sealed settings. That is as strong as the Foldbase: with no password, or with one this device remembers (**Ask for it every time** off), a program running as you could open both. Mail shows them, then asks Gmail what is new. A message that leaves the inbox list leaves the device; signing out removes the key and all of it. In a Foldbase that is not saved, nothing is kept. In the Mac's vault it is held in memory only.
- **Nothing in a message runs.** Its page is cleaned (`gmail-page.mjs`) and shown in a frame with no scripts and no way to reach Foldbase. Pictures from the web stay off until you press **Show** or **Always show**, because loading them tells the sender. Pictures the message carries are shown. Tried in a real browser against a stand-in: `e2e/gmail-kept.mjs`; not yet with a real Gmail account.
- **Your password is typed at Google**, never in Foldbase.
- **Tokens.** Web: a token that lasts about an hour, in the page's memory, so a reload asks again. Desktop app: the long-lived token is sealed with the computer's own key (`gmail.json` in the app's data folder) and stays in the app's main process.

## Unread, with no setup (desktop app only)

Mail → **Show unread with no setup**. If the app is not signed in to Google yet: **Sign in to Google**, sign in on Google's page in the dialog, press Done. No Google Cloud project, client ID or review is needed.

- Shows about the 20 newest **unread** messages: sender, subject, preview, time. Opening one shows Gmail's page in a dialog.
- The app asks Gmail's unread feed (`https://mail.google.com/mail/u/0/feed/atom`) with the sign-in Browse keeps. The cookie stays in the Browser's profile; the page is given only the feed.
- That sign-in is your **whole Google account**, not read-only, from the moment you sign in there. This view only reads one address.
- Google [documents the feed](https://developers.google.com/workspace/gmail/gmail_inbox_feed) for Workspace accounts and prefers OAuth. It has **not been tried against Google**, for a personal or a Workspace account, and it may change or close without notice. Google's terms restrict some automated access; whether this is that has not been judged.
- **Signing in inside Browse may be refused.** Google [says](https://support.google.com/accounts/answer/7675428) it might stop sign-ins from browsers that are embedded in another application or controlled by software.
- First signed-in account only. With "keep history and sign-ins" off in Browse, you sign in again after each restart.

The code: `gmail-read.mjs`, `gmail-keep.mjs`, `gmail-page.mjs`, `gmail-ui.js`, `setup/own-app.mjs`, `google-callback.html`, `../desktop/gmail-signin.cjs`. Google is not banned in this repo: the first integration was stripped out on 2026-12-13 because it had become messy, to start fresh. `test/old-google-code.test.mjs` only keeps that old code from drifting back.

## Set up in Google: each person makes their own app

Nothing is built into Foldbase. Each person makes one **Web application** client in their own Google account: [GOOGLE-APP.md](GOOGLE-APP.md) has the steps, the full-access sign-in, and how the key reaches their other devices.

### The same app as a place to keep a space (Google Drive)

**Settings → Copies and files → More places to keep a copy → Keep encrypted copies in your Google Drive.** With no Google app on the device yet, that opens the walkthrough; otherwise Google's sign-in.

- One permission, `https://www.googleapis.com/auth/drive.appdata`: the hidden folder Google keeps for this app, never the rest of the Drive.
- In a browser the sign-in lasts about an hour and is kept in memory only. After that, or after a reload, the place says **Signed out** with **Sign in again**.
- In the desktop app the long-lived token is sealed beside Mail's in `gmail.json`, so it syncs after a restart. The app makes Drive's four file calls itself and the page never holds a token. Removing the place forgets the token and revokes nothing at Google.
- The place is the route `gdrive:<client ID>`, which your other devices learn from the space.
- Drive is a place to keep a space. Which Foldbase is an account's is decided by its mailbox, the same for an app password and for Sign in with Google (`google-one.mjs`).
- Google sees the account, which of your apps, when you sync, and the name and size of each locked file.
- Not checked against Google: any of it.

The code: `gdrive.mjs`, `gdrive-ui.js`, `../desktop/gmail-signin.cjs`. Try it against the stand-in:

    node app/e2e/gdrive-signin.mjs     # the whole web path in headless Chrome
    node app/e2e/gdrive-desktop.mjs    # the real desktop app, quit and started again

## Why Foldbase does not click through Google's console for you

Read 2026-12-14:

- [Google's terms](https://policies.google.com/terms) bar using automated means to access content against a site's machine-readable instructions, and [the Cloud console's robots rules](https://console.cloud.google.com/robots.txt) disallow everything to all robots. So Foldbase opens the pages and keeps your place; it does not click, type or read on them.
- Google's [sign-in help](https://support.google.com/accounts/answer/7675428) says it might stop sign-ins from browsers embedded in another application or controlled by software. If it refuses a sign-in inside the dialog, use your own browser.
- The [OAuth policy](https://developers.google.com/identity/protocols/oauth2/policies) says: "A developer must not direct a Google OAuth 2.0 authorization request to an embedded user-agent under the developer's control." The desktop app shows the Allow page in its own view first, on the owner's say; this policy says not to, so Google may refuse it, and **Open in browser** is beside it.
- No API creates the consent screen or a general OAuth client (the IAP one was [shut down](https://docs.cloud.google.com/iap/docs/programmatic-oauth-clients) on 2026-03-19). Google's own `gcloud` in Cloud Shell can create the project and turn on APIs, which is why that step is one command.

## How soon typed words are kept (measured 25 Dec 2026)

Headless Chrome at phone size, a stand-in IMAP server on this computer (`e2e/typing-kept.mjs`), 5 pauses, one run:

- each key, to this device's sealed slot: median 18 ms (8 to 80). A crash before the pause loses nothing; the words come back as a new version, with Undo.
- key, to the log (after the 600 ms pause): median 637 ms.
- key, to the Gmail folder (an IMAP APPEND): median 1.7 s (1.67 to 3.1 s; the first was slowest). One push per pause, so no new timer.

Rerun 26 Dec 2026 (three runs, under heavy machine load): slot 34 to 51 ms, log 623 to 661 ms, Gmail 1.68 to 1.73 s (medians).

A tidy writes a pack again only when what joins it is at least its size (`mailstore.mjs` plan). Before, every pack under one block (3 MB for Gmail) was written again at each tidy: in one browser test, 11.3 MB in two minutes of word-by-word pausing, heading for Google's 500 MB a day. Now each byte is written about log n times (`test/mailstore.test.mjs`). A tidy the person asks for still joins every small pack.

Not measured: a real Google account, the pipe and in-page TLS, a phone, the Android app's window, bytes written over a whole day after the change.

## Not covered

- The Android app signs in in the phone's own browser, never in its window.
- Sending, replying, archiving, attachments, search and labels: open Gmail for those.
- Never run against a Google account. The tests use a stand-in on this computer (`test/google-standin.mjs`).

The web page uses Google's redirect flow, which Google documents but calls legacy. Its recommended alternative is its own script running inside the page, which was not used because that page holds the keys to every space.

## Test

    node --test app/test/gmail-read.test.mjs app/test/gmail-desktop.test.mjs app/test/old-google-code.test.mjs
    node app/e2e/gmail-signin.mjs      # the whole web path in headless Chrome, against the stand-in
    node app/e2e/gmail-desktop.mjs     # the real desktop app, with its own data folder, against the stand-in
