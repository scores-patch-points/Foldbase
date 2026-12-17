# Deploying the Worker by hand

foldbase.org is GitHub Pages and publishes itself. This Worker is separate: it is the relay, and it also serves copies of the app at `foldbase.prometheoid.workers.dev` and at its first address (`eodb`). It used to deploy from GitHub Actions on every push; it no longer does (see `AGENTS.md`), so **a merge to main does not update it**.

These change what is live, including the remote database, so run them only when the owner asks. From a clean checkout of `origin/main`, signed in with `npx wrangler login`:

```sh
printf '{"sha":"%s","at":"%s"}\n' "$(git rev-parse HEAD)" "$(git log -1 --format=%cI)" > app/version.json
node extension/package.mjs --publish app --origin https://foldbase.prometheoid.workers.dev
cd cloudflare
npx wrangler d1 migrations apply eodb --remote
npx wrangler deploy
npx wrangler deploy --name eodb
```
