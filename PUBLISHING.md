# Your own website, on your own domain, from Foldbase

A plan, 2026-12-14, with publishing from the app added 2026-12-15. "Built" means it is in the app on this branch. "Not built" means it is not.

**The one rule.** Only what a person made public is ever exported. "Make public" saves a copy of the page as it reads at that moment, and the
website is built from those copies and nothing else (`app/publish-site.mjs`). Publishing cannot be taken back: once a page has been online,
assume somebody kept it.

## The path

| Step | What Foldbase does | What only you can do |
|---|---|---|
| 1. Make a page | A document: headings, lists, checklists, quotes, bold, links. **Built.** No pictures, tables or files yet | Write it |
| 2. Preview, make public | Document **⋯ → Website**. The preview shows the page that will go out. **Make public** saves the copy. **Built** | Decide |
| 3. Connect, once | **Connect** beside GitHub and beside Codeberg. Foldbase checks the repository and the token, and keeps the token on this device. **Built** | On each: an account, a new public repository, and a token for that one repository (the **New** links open the right pages) |
| 4. Publish | **Publish** signs the website and puts the same files in both, straight from your browser. Each line says **Live** once Foldbase has read the website back from that address and checked it. **Built** | Press it. The first time, on GitHub: **Turn on Pages** for the `gh-pages` branch |
| 5. Your domain | Type it under **Domain**, press **Publish**, open **DNS records**. **Built** | Buy the domain; add the records it shows |
| 6. Update | **Publish changes**, then **Publish**. A page you made private leaves both hosts on the same press. **Built** | Press it |
| 7. Take down | **More → Take down** replaces the website on both with a signed note that it was taken down. **Built** | Remove the DNS records at once. Delete the repositories if you want their history gone |

**Never used GitHub?** **Put it online**, at the top of the Website page, does step 3 and the by-hand part of step 4 for them: [app/GITHUB-SITE.md](app/GITHUB-SITE.md).

With nothing connected, **Download** still gives the pages as a zip to upload anywhere by hand, and so does `foldbase site <folder>`. A zip is not signed and has no failover.

## Where it goes, and with what permission

Nothing of yours goes to, or through, a server of Foldbase's: not when you publish and not when somebody reads. The browser talks to the two hosts itself.

| | GitHub Pages | Codeberg Pages |
|---|---|---|
| Repository | New and public. Not `you.github.io` | New and public. Not `pages` |
| Token | Fine-grained. **Only select repositories** → this one. **Contents: Read and write**, nothing else. Classic tokens are refused | **Specific repositories** → this one. **repository: Read and write** |
| Goes to | The `gh-pages` branch, as one commit with no parent: the branch holds no earlier version | The `pages` branch, as an ordinary commit: **earlier versions stay in the history** |
| Served at | `you.github.io/website/`, or your domain once one points here (GitHub then redirects the first to the second) | `you.codeberg.page/website/`, always, and your domain as well when it points here |
| By hand, once | Turn on Pages (that needs a bigger permission than the token has) | Nothing, if the token may add the webhook that makes Codeberg serve the branch. If it may not, the page shows the webhook to add |
| Their rules | GitHub's terms | Codeberg is a non-profit for free software. It asks that what you put there is freely licensed, and its FAQ says it is not the place for people who contribute to no free software at all. **Read its terms before you choose it** |

The website gets a folder of its own on both, never your whole `github.io` or `codeberg.page` address, so its service worker controls nothing else of yours.

The token and the website's signing key are kept with this device's secrets, sealed like its other keys (`engine.mjs`, `hostingSecret`). They are never an entry in the space, never synced, never in a link or a published file, and go when the device destroys its keys.

## What is published

Your pages, and two files beside them:

- `signed-site.json`: each page's SHA-256, the addresses of the copies, and a number that only grows, signed with a key made for this website. Both hosts get the same bytes, so a copy from either can be checked (`app/site-bundle.mjs`, `checkCopy`).
- `sw.js`: a service worker. A page may run one line of script, the one that registers it, and no other.

While the host answers, the worker stays out of the way and keeps a copy of the website. When the host does not answer, or answers with an error, it asks the other copies for the signed list, takes the newest one this website's key has signed, and shows a page only if its bytes match. A copy that was altered, a list signed by somebody else and an older list played back are all refused. It answers page loads in its own folder and touches nothing else on the origin, which on `github.io` is shared with all your other sites.

The signature protects you from the **other** hosts. It does not protect a visitor from the host whose address they typed, which serves `sw.js` too.

## When a host is down

| Who | Types | Gets |
|---|---|---|
| Has been here before | Any of the website's addresses, the one that is down included | **The website**, from the other host, checked. Including pages published while that host was down |
| Has never been here | The other host's address | **The website** |
| Has never been here | Your domain, while the host it points at is down | **An error.** |

### Why the last row is an error, and what covers it

That visitor has downloaded nothing of yours yet: no page, no service worker, no list of copies. Their browser asks DNS for your domain, is given the address of the host that is down, and that is the end of it. **Nothing inside a website can fix this.** Whatever fixes it has to be in DNS or in front of it. There are three setups, and they are different amounts of work:

1. **Move the domain when it happens. Free, by hand. Built.** **DNS records → If GitHub is down** shows the records that point the domain at Codeberg. Change them, press **Point at Codeberg** (which publishes, so that Codeberg starts serving the name). The outage for a new visitor lasts for: the time until you notice, plus your records' TTL (set it to 300 seconds now, not on the day), plus the time the new host takes to get a certificate for the name. Codeberg asks for one when the name first reaches it; GitHub says up to an hour. You can add Codeberg's `TXT` record today, so that there is one fewer record to add then. If it was not yet serving the name when you pressed, because DNS had not moved yet, press **Publish** again.
2. **A second name that is up all the time. Free. Not built into the app.** Point something like `also.example.com` at Codeberg permanently (its CNAME, its TXT record, and a git-pages webhook for that address). It has its own certificate and does not care about GitHub. It helps only people you have given it to.
3. **Automatic. An account somewhere else, usually paid. Not built.** Something has to notice the failure and already hold a certificate for your name: a CDN with origin failover in front of the two hosts, or health-checked DNS in front of two hosts that both already have a certificate for the name. GitHub Pages and Codeberg Pages cannot be that second pair, because each gets and renews its certificate by answering at the name, so only the one DNS points at can. The CDN or DNS service then becomes the thing that must not be down.

**Do not** put both hosts' `A` records on the name at once. It looks like failover and is not: a browser tries another address only when the first does not connect, not when it answers with an error, and each host's certificate renewal is checked against whichever address the certificate authority happens to reach, so in time visitors get certificate warnings.

Under all three is the name itself. If your DNS provider is down nobody finds either host (a second DNS provider covers that). If the domain expires nothing covers it, and whoever buys it controls what returning visitors' browsers run next.

## What becomes public

- The pages you made public, the site's name, and your domain.
- Both repositories, and that they are the same website: the signed list names both addresses, so **your GitHub name and your Codeberg name are publicly linked**.
- On Codeberg, **every version you ever published**: git keeps history. On GitHub the branch holds only the current one, though GitHub can keep replaced commits reachable by their id for a while.
- Commits are written as `website`, not as you. The host still shows which account pushed.
- Your domain name in public certificate logs once HTTPS is on, and your contact details in domain records unless your registrar hides them.

## What cannot be undone

- Anything that was online: search engines, archives and readers may keep copies. A visitor's browser keeps the pages for when your host is down, and drops them only once it has come back and seen that you took the website down.
- A public repository that was forked or cloned: deleting yours does not delete theirs.
- A domain purchase (the registrar's rules apply).

## What has been checked, and what has not

- **Checked against stand-ins**, in `app/test/publish-anywhere.test.mjs`: publishing to both, either host down, both down, a tampered copy, a list signed by another key, a replayed older list, a private page leaving both hosts, take-down, the domain moving between hosts, where each token is sent, and that no request goes to and no published file names a server of ours.
- **Checked once in a real Chrome** (headless, 2026-12-15) against the same stand-ins behind the real host names: the Website page's buttons, the browser's own CORS preflights, the one-script policy, the service worker registering, and a returning visitor reading the other copy with the first host switched off.
- **Never run against github.com or codeberg.org, or with a real domain.** So these are read, not seen working: that a Contents-only fine-grained token is enough for every call here; that Codeberg lets a one-repository token add a webhook; that Codeberg Pages serves a commit made through the API; that `github.io` answers other origins (it is widely observed to send `Access-Control-Allow-Origin: *`; GitHub does not document it, and failover *from* Codeberg *to* GitHub's copy depends on it). Safari and Firefox have not been tried.
- **Not yet:** pictures and files on a page; moving the website's key to another device (another device can take over with **Replace it**, which signs with its own key); a second name; anything automatic for the domain.

## Where an agent could help, and where not yet

Steps 3 to 5 have clicks on GitHub, Codeberg and a registrar that an agent could later do while you watch and confirm each one.

It cannot today: there is no way to ask one from inside Foldbase. It should never do these, then or now: create an account, type a password or code, solve a CAPTCHA, pay for a domain, accept terms.

## What holds private things back (built, tested in `app/test/publish-site.test.mjs`)

- Nothing is public by default. No page, no export: not even the domain file.
- The builder reads only the approved copies. It has no way to reach a document's words, a table, a file, a comment or a voice note.
- Editing a public page changes nothing online until **Publish changes**. This also means a line you *delete* stays in the public copy until then.
- Doubt means private: an undone approval, an undone "make private", two devices that disagree, a deleted document.
- A page holding a link that opens your space, an API key or a private key is refused. This catches those formats only; it cannot tell that a sentence is private.
- Pages load nothing from elsewhere, and run no script but the one line that registers `sw.js` when the website is published from the app.
- In a space shared with other people, a page goes out only if it was made public on the device that made the space, or on a device marked there as yours; the site's name and domain likewise.
  Anyone in the space can take a page down. Each app checks who signed the entry, so this does not depend on the other person's app (`app/test/publish-author.test.mjs`).

**Not covered.** The export follows the branch of history open on the device that makes it. No AI or API tool in Foldbase writes the mark that makes a page public.

## A link to one document, like Google Drive's "anyone with the link" (built)

- Open a document and press the link button: the link is made and copied. The button stays tinted while the document is shared.
- Anyone with the link reads that document on a plain page, with no account. The relay holds only sealed, signed bytes.
- **Turn off** is on the message that appears, and later in the document's **⋯** menu. The copy is removed, on the relay your space uses and on the Cloudflare one, both unchanged. Deleting the document does the same.
- Later writing is not sent until you press the button again. The link stays the same.
- **Limit:** whoever opened it may have kept a copy, and someone who sets out to can put that same old copy back under the link. They cannot change it.
- Anyone who can read your space can turn its links off or change what they show.
- A copy of the app running only on this computer makes no links, because no other device could open them; it needs an `https` relay in `config.js`.
- It works for people once this branch is deployed, since the page they open (`app/view.html`) is new.
- Documents only so far: not notes, tables or spreadsheets. Uploaded files have their own older link, which cannot be turned off.

## Large files and live data (not built)

- Today your own storage (S3-style buckets, WebDAV, Dropbox, Filen, or Google Drive through `rclone`, which signs in to Drive with OAuth) holds **sealed** bytes only. A website cannot read them, which is the point.
- Public data needs a separate, deliberate copy: a public bucket, or a Drive file shared with anyone. That is its own publish step with the same rule.
- Pages built today refuse to load anything from elsewhere, so that would be opened up one address at a time.
- A Drive link is fine for a visitor to click. I would not count on embedding pictures from Drive, and have not tested it.

Portals with accounts for outside people are built: [PORTALS.md](PORTALS.md), which also covers website builders (not started).

## Apps (not built)

Two things exist to build on: a table's public form is already one self-contained page (`app/forms.mjs`), answering to your own inbox server; and the app's coding
agent writes HTML. Putting either in the folder needs its own rule, because a page that runs script and sends data is a bigger thing to approve than words.

## The older exporter

`db site export` (`facade/`) published private things: with no site defined it listed every row's address and field names; a grant narrowed to a view opened
every field to everyone; and it decrypted sealed rows whose kind had been shared. The live server's `/site`, which asks for no key, did the same, so if you have
run `db site serve` where others could reach it, assume those things were visible. Fixed on this branch, with tests. It remains a separate tool, over a separate log, from the app.

## Sources

GitHub's Pages documentation, read 2026-12-14: managing, verifying and troubleshooting custom domains; creating a site; HTTPS; unpublishing.
Uploading through the browser, commit emails, certificate logs and domain records are general knowledge, not from those pages.

For publishing from a web page, read 2026-12-15:

- GitHub's REST API answers any origin: [docs.github.com, Using CORS and JSONP](https://docs.github.com/en/rest/using-the-rest-api/using-cors-and-jsonp-to-make-cross-origin-requests). The token form that fills itself in: [Managing your personal access tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens).
- Codeberg's API has CORS on: [the merged change](https://codeberg.org/Codeberg-Infrastructure/build-deploy-forgejo/pulls/127); Forgejo always allows `Authorization` when it is on: [middleware.go](https://codeberg.org/forgejo/forgejo/src/branch/forgejo/routers/api/shared/middleware.go). One-repository tokens: [Access token scope](https://forgejo.org/docs/latest/user/token-scope/).
- Codeberg Pages: [how it serves a branch](https://docs.codeberg.org/codeberg-pages/), [custom domains and their records](https://docs.codeberg.org/codeberg-pages/using-custom-domain/); that it answers other origins with `Access-Control-Allow-Origin: *` is from git-pages' source, [pages.go](https://codeberg.org/git-pages/git-pages/src/branch/main/src/pages.go). Its terms: [FAQ](https://docs.codeberg.org/getting-started/faq/).
- Looked at and not used as the second host: Netlify (its API docs say nothing of CORS, and [its forum's answer](https://answers.netlify.com/t/the-access-control-allow-origin-header-contains-multiple-values-but-only-one-is-allowed-when-trying-to-deploy-zip-file-through-netlify-api-endpoint/78674) is that API deploys are not meant to be made from a browser), Neocities (its [API source](https://github.com/neocities/neocities/blob/master/app/api.rb) sets no CORS headers), Vercel and Firebase Hosting (no documentation found that their deploy endpoints answer a web page).
