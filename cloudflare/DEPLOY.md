# Deploying the Worker by hand

foldbase.org is GitHub Pages and publishes itself. This Worker is separate: it is the relay, and it also serves copies of the app at `foldbase.prometheoid.workers.dev` and at its first address (`eodb`). It used to deploy from GitHub Actions on every push; it no longer does (see `AGENTS.md`), so **a merge to main does not update it**.

These change what is live, including the remote database, so run them only when the owner asks. From a clean checkout of `origin/main`, signed in with `npx wrangler login`:

What the relay takes from strangers is set in `wrangler.toml` under `[vars]`. A deploy replaces variables set in the dashboard. Before the first deploy with `RELAY_MB`, look at what the relay holds now; if it is near 400 MB, raise the number, or nobody can save there:

```sh
npx wrangler d1 execute eodb --remote --command "SELECT COUNT(*) AS boxes, SUM(bytes)/1048576 AS mb, MAX(bytes)/1048576 AS largest FROM box_use"
```

```sh
printf '{"sha":"%s","at":"%s"}\n' "$(git rev-parse HEAD)" "$(git log -1 --format=%cI)" > app/version.json
node extension/package.mjs --publish app --origin https://foldbase.prometheoid.workers.dev
cd cloudflare
npx wrangler d1 migrations apply eodb --remote
npx wrangler deploy
npx wrangler deploy --name eodb
```
