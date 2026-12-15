# Your own website, on your own domain, from Foldbase

A plan, 2026-12-14. "Built" means it is in the app on this branch. "Not built" means it is not.

**The one rule.** Only what a person made public is ever exported. "Make public" saves a copy of the page as it reads at that moment, and the
website is built from those copies and nothing else (`app/publish-site.mjs`). Publishing cannot be taken back: once a page has been online,
assume somebody kept it.

## The path

| Step | What Foldbase does | What only you can do |
|---|---|---|
| 1. Make a page | A document: headings, lists, checklists, quotes, bold, links. **Built.** No pictures, tables or files yet | Write it |
| 2. Preview, make public | Document **⋯ → Website**. The preview is the very file that will be written. **Make public** saves the copy. **Built** | Decide |
| 3. Name it, type your domain, download | Same page. **Download** gives a zip: your pages, `CNAME` with your domain, `.nojekyll`. Or `foldbase site <folder>`. **Built** | Unzip it |
| 4. Look before it goes out | Any local web server shows it: `python3 -m http.server --directory <folder>` | Look |
| 5. Put it on GitHub | Nothing. **Not built** | Account; a new **public** repository; upload the files; **Settings → Pages**, publish from a branch |
| 6. Point your domain | Nothing. **Not built** | Buy the domain; type it under **Settings → Pages** first, then set DNS at your registrar |
| 7. Turn on HTTPS | Nothing | **Settings → Pages → Enforce HTTPS** |
| 8. Update | The page shows **Changed**. **Publish changes**, then **Download**. **Built** | Upload again, and delete any file listed under **Delete on GitHub** |
| 9. Take down | **Make private** leaves the next download without it. **Built** | **Unpublish site** on GitHub, then remove the DNS records at once |

### DNS records (step 6)

| For | Type | Value |
|---|---|---|
| `example.com` | A | `185.199.108.153` · `185.199.109.153` · `185.199.110.153` · `185.199.111.153` |
| `example.com` (IPv6) | AAAA | `2606:50c0:8000::153` · `2606:50c0:8001::153` · `2606:50c0:8002::153` · `2606:50c0:8003::153` |
| `www.example.com` | CNAME | `yourname.github.io` (no repository name) |
| Proof the domain is yours | TXT | name `_github-pages-challenge-yourname`, value GitHub gives you |

- Add the domain on GitHub **before** the DNS records, keep the TXT record, and never use a `*.` record. Otherwise someone else can serve a site on your name.
- DNS can take up to 24 hours. HTTPS can take up to 24 hours to become available.
- On a free GitHub account the repository must be public. The site is public either way.

## What becomes public

- The pages you made public, the site's name, and your domain.
- Every file in the repository, including **every earlier version**: git keeps history. A page you remove is still in it.
- Your GitHub user name (it is in the `www` record and the repository address), and possibly the email on your commits. GitHub has a setting to keep the email private.
- Your domain name in public certificate logs once HTTPS is on, and your contact details in domain records unless your registrar hides them.

## What cannot be undone

- Anything that was online: search engines, archives and readers may keep copies.
- A public repository that was forked or cloned: deleting yours does not delete theirs.
- A domain purchase (the registrar's rules apply).

## Where an agent could help, and where not yet

You sign in on GitHub and at your registrar as you normally would, in the desktop app's Browser or any other. No OAuth app, no token in Foldbase.
Steps 5 to 7 and 9 are clicks an agent could later do while you watch and confirm each one.

It cannot today: there is no way to ask one from inside Foldbase, and nothing in this app presses buttons that change a site. It should never do these, then or now: create an account, type a password or code, solve a CAPTCHA, pay for a domain, accept terms.

## What holds private things back (built, tested in `app/test/publish-site.test.mjs`)

- Nothing is public by default. No page, no export: not even the domain file.
- The builder reads only the approved copies. It has no way to reach a document's words, a table, a file, a comment or a voice note.
- Editing a public page changes nothing online until **Publish changes**. This also means a line you *delete* stays in the public copy until then.
- Doubt means private: an undone approval, an undone "make private", two devices that disagree, a deleted document.
- A page holding a link that opens your space, an API key or a private key is refused. This catches those formats only; it cannot tell that a sentence is private.
- Pages can run no script and load nothing from elsewhere.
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
