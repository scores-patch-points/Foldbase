# Put it online: a website on the person's own GitHub, for somebody who has never used GitHub

A document's **⋯ → Website**, **Make public**, then **Put it online**. This is the way in. Once it has run, the website is an ordinary connected one: **Publish**,
the domain, the second copy and taking down are [PUBLISHING.md](../PUBLISHING.md)'s. Built 2026-12-15. **It has never run against github.com**: see the end.

## Every single thing the person does

### With no GitHub account

| | Where | What they do |
|---|---|---|
| 1 | Foldbase | Press **Put it online** |
| 2 | Foldbase | Press **Get a free account** |
| 3 | Foldbase | Press **Open GitHub** |
| 4 | GitHub | Type their email, a password and a name (the name is in the address: `name.github.io/website`) |
| 5 | GitHub | Do the "not a robot" check |
| 6 | their mail, then GitHub | Read the code GitHub emailed them and type it in |
| 7 | Foldbase | Press **Open GitHub** (the screen is already waiting) |
| 8 | GitHub | Choose **All** |
| 9 | GitHub | Press the green button at the bottom, and the green one after it |
| 10 | GitHub | Press the copy button next to the long code |
| 11 | Foldbase | Press **Paste** |

That is all. Making the place, signing the pages, putting them in, switching the website on, waiting for it and showing the address are Foldbase's.

### With a GitHub account already

They may have work in it, so the approval is for one empty place and nothing else of theirs. That costs them two more presses.

| | Where | What they do |
|---|---|---|
| 1 | Foldbase | Press **Put it online**, then **I have an account** |
| 2 | Foldbase | Press **Make room** |
| 3 | GitHub | Press the green button (the name is filled in) |
| 4 | Foldbase | Press **Open GitHub** |
| 5 | GitHub | Choose **Only select**, and pick **website** in the list under it |
| 6 | GitHub | Press the green button at the bottom, and the green one after it |
| 7 | GitHub | Press the copy button next to the long code |
| 8 | Foldbase | Press **Paste** |

GitHub may also ask them to sign in, or for their password or second factor, on the way.

### Afterwards

- A change: **Publish changes**, then **Publish**. No GitHub.
- Every 90 days: **Publish** shows **Let Foldbase in again**. Press it, **Open GitHub**, choose **Only select** → their website, green, green, copy, **Paste**.

## Why it is shaped this way

- **They sign up themselves.** GitHub's [terms](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service), B.3, read 2026-12-15: "Accounts registered by
  "bots" or other automated methods are not permitted." Foldbase opens the sign-up page and does nothing on it.
- **The approval is a code they copy back.** What was looked at, 2026-12-15:

  | | From foldbase.org, with no server | |
  |---|---|---|
  | Device sign-in (`github.com/login/device/code`) | No. The endpoint answered with no `Access-Control-Allow-Origin` (asked with no valid client id) | Would work in the desktop app, with an app registered with GitHub under somebody's name |
  | OAuth web sign-in (`github.com/login/oauth/access_token`) | No. Same, and the exchange wants a client secret, PKCE or not | |
  | GitHub App | No. Its sign-in is one of the two above, and it must be installed as well as approved | |
  | GitHub's own page for making a key, filled in by its address | **Yes.** `api.github.com` answers a web page from any origin | No app registered by anyone. Costs the copy and paste |

- **Web and desktop are the same steps.** The one thing a desktop app could save is the copy and paste, and only with a registered app. That was not built.
- **Nothing of the owner's is in the path**, at setup or afterwards. The page talks to `api.github.com` and to the finished website, and to nothing else.
- **Which places a key covers cannot be filled in.** GitHub fills in the name, the time and the permissions. That is why the person has to choose **All** or **Only select**.

## What it may touch

- Only a place it has just made, an empty place the person made for it, or one already holding this website. Never `name.github.io`, which is their whole address.
- A name in use by anything else is passed over: `website`, then `website-2`, up to `website-9`.
- A website made with Foldbase that this device did not sign (another device, or another space) is never written to until the person answers **Is this the same website?** with yes.
- A website they already have at `name.github.io` is left alone, and they are told so.
- There is no call that deletes a repository.

## The key

- Fine-grained, 90 days, Administration + Contents + Pages (read and write). Pages is what switches the website on, so they never open GitHub's settings.
- **With All chosen it can change or delete anything in that GitHub account.** All is only asked of somebody who has just made the account, and the screen says so under
  **What this allows**. With **Only select** it reaches that one website. Every approval after the first is **Only select**.
- Kept where `site-publish-ui.js` keeps a key that was typed in: this device's secrets (`engine.mjs`, `hostingSecret`). Not in the space's log, not synced, not in a published
  file, not in an address. Sent only to `api.github.com`. **More → Disconnect GitHub** forgets it.
- It is not saved as a connection until the website is switched on. If the tab is closed before that, **Put it online** is still there and finishes with the same key, without
  another trip to GitHub. A key that GitHub refuses is dropped.

## Code

- `setup/github-site.mjs`: everything done on GitHub, and every rule above. No DOM. It puts the pages there by calling `publishSite` in `site-publish.mjs`.
- `site-online-ui.js`: the button and the dialog.
- Edits to what was there: one line in `index.html`, one in `site-ui.js`, a few in `site-publish-ui.js` (two hooks, connecting by hand moves under **More**, no
  "Turn on Pages" for a website this switched on, and **Let Foldbase in again**), styles at the end of `styles/40-website.css`. A connection made here has `auto: true`.

## Test

Both run against a GitHub of this computer's own (`test/github-pages-standin.mjs`). Nothing leaves the computer.

```bash
node --test app/test/github-site.test.mjs
```

```bash
node app/e2e/github-site.mjs
```

The second is the real app in headless Chrome, with the person's part played in a second tab. `SHOTS=<folder>` keeps pictures of the screens; on a loaded machine add `PATIENCE=6`.

## Never run against real GitHub

In the order they are most likely to be wrong:

1. **Whether the filled-in key can make a new place.** GitHub's [permissions table](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)
   lists `POST /user/repos` under a permission called "Repository creation", which has no fill-in parameter; Administration has long covered it. If it is refused, the screen
   says so and **Make room myself** finishes it with one more press on GitHub. Which of the two happens is the first thing to find out.
2. Whether Administration and Pages together are enough to switch a website on. The docs say a Pages write needs an additional permission and do not name it.
3. Whether the key page still fills in from the address, and what it looks like. The words the screens point at ("All", "Only select", the green buttons, the copy button)
   are from GitHub's docs and memory, not from looking at the page.
4. That `github.com/new?name=website&visibility=public` fills the name in. Not documented.
5. That an empty repository takes its first file through the contents API (`site-hosts.mjs` begins that way). Long-standing, not documented.
6. How long a new account's first website takes, and what GitHub does with accounts it decides are suspicious (a site can build and still not be served).
7. What an unconfirmed email looks like through the API. GitHub documents that it must be confirmed to make a key; the stand-in answers 403 besides.
8. Safari and iOS: opening GitHub from the dialog, and **Paste**. The Android app was not tried. The desktop app was not run (it shows the same page).

## Trying it once, for real

About ten minutes, with an email address you can read and no card.

1. Serve the app from this branch and open `http://127.0.0.1:8852` in a **private window**, so your own GitHub sign-in is not the one used:

   ```bash
   node app/serve.mjs 8852
   ```

2. Write a note of two lines. **⋯ → Website → Make public → Put it online → Get a free account**, and do what the screens say.
3. Write down three things: whether GitHub's approval page looked like the screen said; whether it went straight through or said **GitHub didn't let Foldbase in**; how long
   until **Your website is online**. If it wasn't let in, open **Details** and keep what GitHub said, then press **Make room myself**.
4. Open the address on your phone, off your wifi. That is the real test.
5. Change the note, **Publish changes**, **Publish**. Then **More → Take down**.
6. Clean up on GitHub: **Settings → Developer settings → Personal access tokens**, delete the key; then **Settings → Account → Delete your account**.
