# Viewers and editors

Third-party open source libraries, built into `app/vendor/editors/`. The built files are committed, so the app needs no build step to run and
an earlier version can still be served for rollback.

| For | Library | License |
|---|---|---|
| Documents (the app's own) | BlockNote | MPL-2.0 |
| Spreadsheets, `.xlsx` `.csv` `.ods` editing | Univer | Apache-2.0 |
| Reading and writing `.xlsx` | ExcelJS | MIT |
| Word `.docx` editing | @eigenpal/docx-editor | Apache-2.0 |
| Word reading | mammoth | BSD-2-Clause |
| PDF viewing, writing on, forms | pdf.js | Apache-2.0 |
| PDF pages (turn, delete, join) | @cantoo/pdf-lib | MIT |
| PowerPoint drawing | @aiden0z/pptx-renderer | Apache-2.0 |
| Text and code | CodeMirror | MIT |
| Pictures | Cropper.js (1.x line) | MIT |
| Cutting sound and video | Mediabunny | MPL-2.0 |
| Encrypted email (keys, encrypting, reading) | openpgp.js | LGPL-3.0 |
| Zip packages; words in `.pptx` `.odt` `.odp` | fflate | MIT |

## Updating

    npm install           # exactly what package-lock.json records
    npm run outdated      # what has a newer release
    npm run update        # newest releases within each major version, rebuild, run the app's tests
    npm install name@latest && npm run build    # a new major version, one at a time

Commit `package.json`, `package-lock.json` and `app/vendor/editors/` together. The app's tests do not open the editors in a browser: after an
update, open one file of each kind, change it, save it and open it again.

Nothing proposes updates automatically (no Dependabot: see `AGENTS.md`); run `npm outdated` here when you want to know. An update changes only the package files: run `npm run build` on the
branch before merging.

Not editable (no suitable library): old `.doc` and `.ppt`, `.xls`, Apple Pages, Numbers and Keynote.
