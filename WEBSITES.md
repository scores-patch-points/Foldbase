# Websites on Foldbase: public pages + login walls you make yourself

The log is the database; the site is a disclosed view of it (`facade/site.mjs`).
Three tiers, no new infrastructure:

## 1. Public (no login, no key)

A page with `access: "public"` (the default) is served with no key at:

- `GET /site` — the whole public site, read as `*`
- `GET /site/<path>` — one public page, read as `*`

Static hosting works too: `db site export <out>` writes public pages full and
gated pages as login shells, so no rows leave the log for gated pages. A published
copy cannot be taken back, so the export writes a page only if its `access` says
`"public"` (unset stays public on the live server, not in an export), lists only rows
shared with `*`, and never opens a sealed body. To publish pages made in the app
to GitHub Pages, see [PUBLISHING.md](PUBLISHING.md).

```
db site define --dir D --writer W --title T --pages '[{"path":"/","title":"News","kind":"post","access":"public"}]'
db site export ./out
```

Public means disclosed to `*` through grants (`facade/grant.mjs:disclose`). A grant
narrowed to a view discloses nothing yet (views are not evaluated there).
Sealed bodies stay sealed for everyone without the key.

## 2. Login wall (you make it, one command each)

Gate a page, then give the reader a named key:

```
db site wall /members --dir D --writer W            # access "login": any named key-holder
db site wall /friends --dir D --writer W --group friends
db group ...                                        # membership lives in the log (kind "group")
db share / grant ...                                # disclose the page's rows to login / group:friends
```

A visitor opens the gated URL and is answered 401 + a login shell naming who
it is for — never the rows. They come back with one of:

- API key: `POST /apikeys` issues `eok_…` acting AS a writer (`facade/apikeys.mjs`);
  send `Authorization: Bearer eok_…`.
- Challenge signature: `GET /challenge`, sign the nonce with the device key,
  send `x-writer / x-nonce / x-signature` (`facade/api.mjs`).
- The paired browser cookie (`/pair`) acts as the server key: it reads public
  pages only. It is not a login.

The server maps a named key to its reader and ignores `?as=` on gated pages:
`?as=` switches the standpoint shown to someone who already holds a key —
a view, not a lock. A key still opens everything unsealed; the wall is the
door (named key required) plus disclosure (grants decide fields). Truly private
data must be sealed (`facade/vault.mjs`) or out of the reader's grant scope.

## 3. Public-write, private-read (forms)

Tables with a public form (`app/forms.mjs`, `facade/mcp.mjs:publish_form`):
visitors answer in their browser, answers are sealed to the form's key before
they leave, the server holds ciphertext only; collecting opens with the private
key kept in the space. Same shape as the site wall: open to write, gated to read.

## What is NOT a wall

- `?as=<writer>`: a view switch for key-holders. Never a login.
- Unsealed rows + the server key: readable. If it must not leak, seal it or
  narrow the grant scope/fields (`grant … fields [...]`), and mind `group:*`.
- Static export of a gated page: a login shell by design. Do not paste rows in.

## Minimal checklist for a new site

1. `define` pages with `access` set: public pages carry the public story,
   members pages carry `login` or `group:<name>`.
2. Grant the rows each page reads to `*` (public) or the group (gated).
3. `serve --site`, open `/site` with no key (public works), open a gated page
   with no key (401 shell), then with the reader's key (rows disclosed).
4. For static hosting: `export`, host `out/`, serve gated shells that link back
   to the live `/site/<path>` for login.
