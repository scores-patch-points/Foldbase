# Styles

All of the app's styling lives in this folder. `../index.html` links the files in number order, and **the order is the cascade**: when two rules have the
same weight, the one in the later file wins.

| file | what goes in it |
|---|---|
| `00-tokens.css` | colours, sizes and fonts as custom properties, for both themes |
| `01-base.css` | bare elements: page, text, headings, fields, animations |
| `10-shell.css` | the frame round every screen: sidebar, top bar, bottom tabs, banners, the + button |
| `11-overlays.css` | things over the page: pop-ups, sheets, menus, the undo bar |
| `20-controls.css` | buttons, chips, switches, tabs, form controls |
| `21-lists.css` | rows, cards, group headings, empty states, and small pieces shared by many screens |
| `30-home.css` … `39-settings.css` | one file for each part of the app, named for it |
| `40-website.css` | the Website page and a document's link button |
| `41-portals.css` | the business's portal pages |
| `42-maker.css` | the App builder: its list and answers, and the editor; and Foldbase CRM |
| `90-utilities.css` | one-property spacing and sizing classes (`u-mt8`, `u-push`), in place of `style="…"`. Last, and they win |

## Changing something

1. **Find the file by the part of the app**, then the section: each is headed `/* ---- name ---- */` after the first word of its class (`.au-node` is under `au`).
2. **Use a token** for any colour that should follow the theme: `var(--ink)`, `var(--mut)`, `var(--line)`, `var(--s1)`. A new colour is a new token in `00-tokens.css`.
3. **Phone rules sit next to the rule they change**, in an `@media (max-width:800px),(max-height:500px) and (pointer:coarse)` block just after it (a phone on its side is a phone; the computer's opposite is `(min-width:801px) and (min-height:501px),(min-width:801px) and (pointer:fine),(min-width:801px) and (pointer:none)`).
4. **New part of the app?** Add a section to the closest file. Add a new file only for a new area: give it a number, link it in `index.html`, and add it to
   `SHELL` in `../sw.js` and to the web app's file list in `../installs.mjs`.
5. A rule that must beat one in a later file needs more weight (name its container), not `!important`.

Some rules sit beside an earlier neighbour instead of in the file their name suggests, because moving them would have changed which of two rules wins.
