# Whose is what

Foldbase's own code is under the [PolyForm Noncommercial License 1.0.0](LICENSE).

Code by other people keeps its own licence, which travels with it. Nothing in Foldbase's licence takes away what theirs gives you:

| Part | Licence | Where |
|---|---|---|
| libcurl.js | LGPL-3.0-or-later | `app/vendor/pipe/`, files of its own that you may replace |
| openpgp.js | LGPL-3.0 | in `app/vendor/editors/`, built by `tools/editors/` so you can rebuild it with your own version |
| BlockNote, Mediabunny, mtx-decompressor | MPL-2.0 | in `app/vendor/editors/`, unchanged; their source is on npm at the versions in `tools/editors/package-lock.json` |
| Inter, Poppins, Montserrat, Oswald, Anton, Bebas Neue, Playfair Display, Lora, Caveat, Space Mono | OFL-1.1 | `app/vendor/fonts/`, latin letters only, with `LICENSE.txt` |
| everything else | MIT, Apache-2.0, BSD, ISC and the like | `app/vendor/README.txt`, `tools/editors/README.md` |

No part is under the GPL or AGPL alone. Do not add one: those licences forbid the noncommercial term.
