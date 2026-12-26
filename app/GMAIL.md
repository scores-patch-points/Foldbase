# Sign in with Gmail, in Mail

Mail's inbox has **Sign in with Gmail**. After Google's consent screen, your Gmail inbox is listed there and messages open as words.

- **Read-only.** The one permission is `https://www.googleapis.com/auth/gmail.readonly`. It cannot send, change or delete anything, and opening a message here does not mark it read in Gmail.
- **On this device only.** Nothing read is written into a space, so it is not synced, shared, searched or summed up, and it is gone on reload or sign-out.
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

The code: `gmail-read.mjs`, `gmail-ui.js`, `setup/own-app.mjs`, `google-callback.html`, `../desktop/gmail-signin.cjs`. Google is not banned in this repo: the first integration was stripped out on 2026-12-13 because it had become messy, to start fresh. `test/old-google-code.test.mjs` only keeps that old code from drifting back.

## Set up in Google: each person makes their own app

**Sign in with Gmail** → **Walk me through it** runs the whole procedure in one dialog, five steps: turn on 2-Step Verification; one command for Google's Cloud Shell that makes your project and switches on Gmail, Drive, Calendar and Contacts; the two console pages that only a person can fill in; the downloaded client file, which the desktop app takes in and seals by itself; and your Allow, in your own browser. In the desktop app each of Google's pages is shown inside the dialog. On the web they open in a new tab.

You press everything on Google's pages. The procedure is `setup/own-app.mjs`. The same by hand:

Nothing is built into Foldbase: there is no shared client ID. Each person makes an app in their own Google account, used only by them.

1. <https://console.cloud.google.com/> asks for [2-Step Verification](https://docs.cloud.google.com/docs/authentication/mfa-requirement) on personal accounts too, so turn that on first. Make a new project. Call it, and the app and client below, anything that does not say what it is for: the walkthrough makes up two words.
2. APIs & Services → Library → **Gmail API** → Enable.
3. **Google Auth Platform** → Branding: app name, support email, developer contact.
4. User type. For an app only you use, choose **Personal** when you first set up Google Auth Platform, if it is offered. Google [says](https://support.google.com/cloud/answer/15549945) a Personal app needs no verification, shows no unverified-app warning and is not cut off after 7 days. It is a one-time choice: only the account that made the app can ever use it, and an External app cannot be switched.
   Otherwise choose **External** and add your address under Test users. In Testing, Google ends every sign-in after 7 days. Publishing it **In production** unverified would stop that, but Google also says external production apps need home page and privacy policy links, so a personal app may not be able to publish.
5. Data Access → Add or remove scopes → `https://www.googleapis.com/auth/gmail.readonly`.
6. Clients → Create client. For the web app, **Web application**, with these authorized redirect URIs, one for every address you open Foldbase at, exactly: `https://foldbase.org/google-callback.html`, `https://<your worker>.workers.dev/google-callback.html`, or `http://localhost:<port>/google-callback.html`. For the desktop app, **Desktop app** (no redirect URI).
7. Download the client's file, then in Mail → Sign in with Gmail choose it (or paste the ID, and for desktop the secret).

The desktop app seals what it keeps with the computer's own key. The web app keeps only the public client ID. **Never put a client secret in the repo.** If Google answers "client_secret is missing", the desktop setup needs it.

None of this has been tried in the console. `gmail.readonly` is a **restricted** scope, so an app shared widely would need Google's verification.

### The same app as a place to keep a space (Google Drive)

The project step above also switches on Drive, so the same app can keep locked copies of a space in your Drive. **Settings → Backup & Sharing → More places to keep a copy → Keep encrypted copies in your Google Drive.** With no Google app on the device yet, that opens the walkthrough; otherwise Google's window.

- One permission, `https://www.googleapis.com/auth/drive.appdata`: the hidden folder Google keeps for this app, never the rest of the Drive. If you set the app up by hand, add that scope at step 5 and turn on the Google Drive API at step 2.
- In a browser the sign-in lasts about an hour and is kept in memory only. After that, or after a reload, the place says **Signed out** with **Sign in again**.
- In the desktop app the sign-in is the one Mail uses (your own browser answers an address on this computer), asked for separately. Its long-lived token is sealed beside Mail's in `gmail.json`, so it syncs after a restart with no sign-in. The app makes Drive's four file calls itself and the page never holds a token. Removing the place forgets the token and revokes nothing at Google.
- The place is the route `gdrive:<client ID>`, which your other devices learn from the space. A device with its own client of the same Google project signs in with that one.
- Google sees the account, which of your apps, when you sync, and the name and size of each locked file.
- Not checked against Google: any of it, including whether the console needs the scope listed before the sign-in will ask for it, and whether a Web client and a Desktop client of one project see the same folder.

The code: `gdrive.mjs`, `gdrive-ui.js`, `../desktop/gmail-signin.cjs`. Try it against the stand-in:

    node app/e2e/gdrive-signin.mjs     # the whole web path in headless Chrome
    node app/e2e/gdrive-desktop.mjs    # the real desktop app, quit and started again

## Why Foldbase does not click through Google's console for you

Read 2026-12-14:

- [Google's terms](https://policies.google.com/terms) bar using automated means to access content against a site's machine-readable instructions, and [the Cloud console's robots rules](https://console.cloud.google.com/robots.txt) disallow everything to all robots. So Foldbase opens the pages and keeps your place; it does not click, type or read on them.
- Google's [sign-in help](https://support.google.com/accounts/answer/7675428) says it might stop sign-ins from browsers embedded in another application or controlled by software. If it refuses a sign-in inside the dialog, use your own browser.
- The [OAuth policy](https://developers.google.com/identity/protocols/oauth2/policies) says: "A developer must not direct a Google OAuth 2.0 authorization request to an embedded user-agent under the developer's control." So the Allow step happens in your own browser.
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

- The Android app: Google refuses sign-in in its window, so the button is not shown there.
- Sending, replying, archiving, attachments, search and labels: open Gmail for those.
- Never run against a Google account. The tests use a stand-in on this computer (`test/google-standin.mjs`).

The web page uses Google's redirect flow, which Google documents but calls legacy. Its recommended alternative is its own script running inside the page, which was not used because that page holds the keys to every space.

## Test

    node --test app/test/gmail-read.test.mjs app/test/gmail-desktop.test.mjs app/test/old-google-code.test.mjs
    node app/e2e/gmail-signin.mjs      # the whole web path in headless Chrome, against the stand-in
    node app/e2e/gmail-desktop.mjs     # the real desktop app, with its own data folder, against the stand-in
