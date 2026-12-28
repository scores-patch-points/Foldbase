# Your own Google app

Foldbase has no Google client of its own. Each person makes one in their own Google account, used only by them. The everyday sign-in (a Google app password) needs none of this.

**One client of type "Web application"** serves the desktop app, a browser and the Android app.

| Where | How it signs in |
|---|---|
| Desktop app | your browser or the app's view, back to `http://localhost:8893/google-callback.html` |
| Browser | a Google window, back to `https://foldbase.org/google-callback.html` |
| Android app | the phone's browser, back through `https://foldbase.org/google-callback.html` and `foldbase://link` |

## The steps

The app walks you through them (Mail → Connect Gmail → **Full access instead** on the desktop; the setup dialog elsewhere). You sign in and press every button. By hand:

1. `gcloud projects create <project>` and `gcloud services enable gmail.googleapis.com drive.googleapis.com calendar-json.googleapis.com people.googleapis.com forms.googleapis.com --project=<project>` (Cloud Shell will do).
2. console.cloud.google.com, **Google Auth Platform** → Get started: app name, support email, **External**, contact email, agree, Create.
3. **Branding:** home page `https://foldbase.org/`, privacy `https://foldbase.org/privacy.html`, terms `https://foldbase.org/terms.html`, authorised domain `foldbase.org`, Save.
4. **Audience:** Publish app, Confirm. In Testing, Google ends each sign-in after 7 days.
5. **Clients** → Create → **Web application**. JavaScript origin `https://foldbase.org`. Redirect URIs: both addresses above.
6. **Download JSON**. The secret is shown once. If nothing downloads (a browser may silently block a second download): the client → Information and summary → Add secret.

Google then warns that the app is unverified: Advanced → Go to it.

## Full access (desktop)

Asks for all of Gmail, Drive, Calendar and Contacts. The token is sealed with the computer's key and stays in the app's main process. The app itself does no more with it than before: it reads mail and uses its own hidden Drive folder. Contacts are read when asked (below). Calendar is granted and not yet used.

**Contacts.** People → Contacts → Import → From Google brings them in, read only (`contacts-google.mjs`). The desktop app then looks again every six hours while it is open. A browser's sign-in lasts an hour, so there they are refreshed while it lasts, or when asked again. Contacts from Google are changed in Google. Tried against a stand-in for Google, not a real account.

## Your other devices

The **key** (client ID and secret) can travel; a sign-in token never does. Each device signs in itself. Code: `google-key.mjs`.

- **A code.** Settings → Sign in with → Google app → **Other device** shows a QR and a code. On the other device: **Get key**, scan or paste. The key waits on the relay sealed under a key only the code holds, once, for ten minutes. The device shows which Google app it is and keeps it only on a yes.
- **Your Gmail.** A device signed in with the app password files the key in the `Foldbase (locked)` label, and another one signed in the same way is offered it, and keeps it only on a yes. A key that itself came by a link or a code is never filed there. A message that was sent to you is never believed. The lock is the public word the ways in use: whoever can open your mailbox, and Google, can read the key.

A key is never put in place of a different one without asking. Nothing looks a key up by email address. **Remove** takes it off this device and out of your Gmail; other devices keep theirs.

At rest: the desktop app seals it with the computer's key; a browser and the Android app seal it under a key the browser holds and will not give out, which a copy of the browser's files still opens.

## Foldbase.html in your Drive

Settings → Sign in with → **Keep it there** (after Sign in with Google). One file, the app and your data, sealed under a code that is in neither the file nor Drive. About 28 MB, of which the data may be 30 MB at most; sent again after a change, at most every ten minutes, while Foldbase is open and signed in. Download it and open it: it asks for the code. Google sign-in does not work in a saved file.

**Open with Foldbase** opens only a file you own. A browser that already has a Google app refuses a link naming another; one that has none shows the app's number and asks first. It needs one console page: APIs & Services → Google Drive API → **Drive UI integration**:

| Field | Value |
|---|---|
| Application name | `Foldbase` |
| Short description | `Open Foldbase.html` |
| Application icons | PNGs made from `app/icon-512.png` |
| Open URL | `https://foldbase.org/?gapp=YOUR_CLIENT_ID` |
| Default MIME types | `text/html` |
| Default file extensions | `html` |
| Creating files, Importing | off |

Add the scopes `drive.file` and `drive.install` under Data access, then sign in once in a browser: that is what puts Foldbase in your **Open with** menu.

## Links and codes

**Enter a code** takes any link or code, the same as scanning. There is no short code to type by hand: the relay holds what a code opens, so a short one could be guessed by it. The desktop app opens `foldbase://link#…` when built with `desktop/pack-mac.mjs`.

## Not tried

Nothing here has run against Google from this code.
