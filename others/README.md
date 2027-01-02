# Somebody else's page, at hyphae.social/?address

`page.mjs` shows it, `build.mjs` makes one file of it. We hold no page; see the top of `page.mjs`.

`../app/make.html`, `make-page.mjs` and `one-page.mjs` are hyphae.social/make (and Foldbase's Website, One page on IPFS): write a page, and it is kept in the person's own Pinata account, or by their own computer in the desktop app. Nothing comes to us.

`own.mjs` and `own.html` are hyphae.social/own-name: a person's own domain for their page, with links to their provider.

- `names.json`: our short names. `off.json`: addresses and domains not shown here. `OPEN` in `app/one-page.mjs`: false shows only the short names.
- Put up: `node others/build.mjs <folder>`, copy the folder to `/var/www/others` on hyphae-secure. A new build works at once.
- Once, in nginx: `page.nginx.conf` is `/etc/nginx/snippets/others.conf`, included in the server block of hyphae.social. The old settings: `/root/nginx-backup/matrix.before-others`. To undo, put them back and reload nginx.
- Check: `node --test app/test/others-*.test.mjs`, `node app/e2e/others-page.mjs --live`, `node app/e2e/others-own.mjs --live`, `node app/e2e/make-page.mjs --live <folder>`.

Before opening it to everyone: a registered contact for copyright notices, terms, somebody who answers reports within 48 hours, and a lawyer's look.
