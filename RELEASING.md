# Releases (staged for launch)

Nothing here is on yet: `TRUST.signers` in `app/release.mjs` is empty, so the app updates as it always has.

## What turning it on does
The app keeps the version it has. A newer one is offered only when enough named people have signed for its exact files, and it is applied only when the person chooses. The held copy includes its own release check and versions page. If nothing approved is held yet and the newest version is not approved, the app is not started: the versions page offers the approved ones. An approved release older than the held one is not offered as new.

## At launch
1. Choose three signers. Each runs `node tools/release.mjs keygen <file>` on their own machine, keeps the file off GitHub and cloud drives, and sends the public key.
2. Put the three names and public keys in `TRUST.signers`; `threshold` stays 2.
3. After merging a release to main, two signers each run `node tools/release.mjs sign <commit> --key <file> --notes "..."`, after reading the change. Commit `releases/<commit>.json` without touching `app/`.
   For the protected Mac copy (`desktop/vault/`), add `--mac` and sign that as well.
4. GitHub: hardware security keys (two each) on every owner account; require two-factor for the organisation; on `main` require signed commits and one review by someone other than the author; keep a mirror elsewhere and publish each release's commit in both places.

## What it does not protect
- **The first visit, and the web page itself.** Whoever controls the server can send a new service worker or a new page that ignores all of this. It protects an installed copy that nobody has tampered with, and it makes a change visible to anyone who checks; a downloadable app that verifies itself is still to be built.
- **A signer who does not read what they sign**, or two keys stolen together.
- **The Android app.** It follows foldbase.org by itself and does not check these signatures yet (android/README.md, "What this trusts").
- **A person who never updates** keeps every old fault.

## Before turning it on
- Try it on a real phone and laptop: first open, going offline, being offered a version, taking it.
- Each device downloads the whole app once to keep it, from GitHub, which limits requests per network. Not measured on a shared network.
- A held copy is kept in browser storage, which a browser may clear.
