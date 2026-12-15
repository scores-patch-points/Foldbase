# Your own Cloudflare server: what the agent does and what you do

Findings read 2026-12-14 at `9162eb7`; the desktop wiring is on `4209b3f`. Nothing here has touched a real Cloudflare account or a real mailbox.

## What was true before this work

- **No Cloudflare account or token is asked for.** `app/setup/flow.mjs` makes one of Cloudflare's temporary accounts, installs
  `app/inbox-worker.mjs` in it with a new D1 database, and hands back a claim link. The person has 60 minutes to claim it by signing up or
  signing in. `app/cloud-ui.js` ("My cloud") keeps the link and connects Foldbase.
- **The one-button web route is down.** `app/cloud-setup.mjs` reaches Cloudflare through a helper at `pipe.hyphae.social`
  (`app/pipe-address.js`, `app/deploy/pipe/`). That name does not resolve. The live app therefore offers only the command
  (`app/setup/wizard.mjs`).
- **It has only been run against a stand-in** as far as the repository shows (`app/test/setup.test.mjs`).
- **Temporary account limits** ([docs](https://developers.cloudflare.com/workers/platform/claim-deployments/)): one D1 database of 100 MB
  until claimed. Cron triggers and Worker secrets are not on the supported list; the setup sends its operator token as a secret with the
  upload, which nobody has tried against Cloudflare.
- **Two things the same docs ask for that the app does not do:** keep the temporary token out of browser code (the web page holds it), and
  delete the claim link by its expiry (`app/cloud-ui.js` keeps it in `localStorage` until "I have claimed it" is pressed).
- Not part of a person's setup: `cloudflare/wrangler.toml` deploys Foldbase's own site; `app/worker.mjs` runs automations on devices.

## Cloudflare's terms

[Self-Serve Subscription Agreement](https://www.cloudflare.com/terms/) 2.2.1: without written permission you may not (a) "sign up for the
Services on behalf of a third party", or (e) use automated agents or scripts to produce multiple accounts or generate automated requests.
(f) rules out covering a page with scripting. Cloudflare also said in 2023 that it runs a bot check on its sign-up page (not checked since).

So the agent never signs anyone up. The official route for agents is the temporary account the app already uses, with the person claiming it.

## Who does what

| step | who |
|---|---|
| accept Cloudflare's terms, make the temporary account | you press once; the app does the rest |
| install the inbox, connect Foldbase | app |
| sign into your email, once | you |
| open the claim link | agent |
| Cloudflare's form: address, password, "I am human", the button | you (the agent types the address only if you switch that on) |
| find Cloudflare's message; check sender, signature and link | agent, for a mail page it knows; it opens no one else's message. **It knows none yet**, so today you open the message and press its link |
| "Open it?" | you say yes, the agent opens it |
| take the account ("Claim") | you |

## The agent today

This flow is a fixed script using the app's own browser driver (`cdpDriver`), not a model's judgement. It does not sign in, it reads no mail, and it checks nothing about an address it is given.

## In the desktop app

"My cloud" has one button. The app's own process makes the account and installs the inbox (no helper, and the account's key never reaches a
page), then the claim runs on the same page: a box holding Cloudflare's page or your mail, a line saying whose turn it is, and "I have claimed
it". The two pages are views of the app's own with a session kept in memory, not Browse tabs: Browse writes open tabs into the space and its
history, which would have put the claim link in the log. The web app is unchanged.

## What is built

- `app/setup/claim.mjs`: whose move each step is; which message and link may be acted on.
- `desktop/claim-hands.cjs`: the agent's hands on real pages. No way to press anything or reach a password box.
- `desktop/claim-run.cjs`, `app/cloud-claim-ui.mjs`: the desktop app's setup and its screen. Two lines in `app/cloud-ui.js`, one in
  `desktop/main.cjs`, and a `cloud` door in `desktop/preload.cjs` (one channel, added to the desktop test's allowlist). No debugger is attached.
- Shared, not repeated: `desktop/page-rules.cjs` (with the Browser), `app/e2e/chrome.mjs` (with the other browser e2e scripts),
  `app/test/cloudflare-standin.mjs` (with `setup.test.mjs`).
- Tests: `app/test/claim.test.mjs` and `app/test/desktop-host.test.mjs` (`node --test`); `app/e2e/cloud-claim.mjs` (needs Chrome);
  `app/e2e/cloud-claim-desktop.mjs` (needs Electron: the real app, hidden, on stand-ins).

```bash
node app/e2e/cloud-claim.mjs
```

```bash
node app/e2e/cloud-claim-desktop.mjs
```

```bash
node app/e2e/cloud-claim.mjs --show
```

The last lets you play the person in a browser window (not yet tried by hand). The stand-ins show the pieces fit, nothing about real pages.

## Next

1. **One real run, you watching** (needs your yes): see the real pages, the message and the link; try the secret and timer on a temporary
   account.
2. **Your mail provider's page** described as data for `webmailBox` (`providers` in `desktop/claim-run.cjs`), checked against your mailbox. A
   server search (IMAP or JMAP, already in the app) is stricter, since nothing else is ever fetched, but needs a password or token made for it.
   The repository bans one large provider on purpose, and its tests enforce it: with that provider you would open the message yourself unless
   you lift the rule.
3. **Later updates to the server:** a token you create from a pre-filled page (Workers Scripts Write, D1 Write), or a Cloudflare OAuth client
   registered once for Foldbase.

## Typed gaps

The real pages; the confirmation message's sender and link path; what the page shows once claimed (until seen, you say so); every real
webmail's layout and message times; whether Cloudflare's bot check accepts the app's views; signing in there through another company's pop-up window (it would open in your own
browser); a "check your email" page that still shows a
password box would keep the mail from being searched; waits and clock allowance are typed, not
measured.
