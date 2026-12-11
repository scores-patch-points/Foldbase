# Reading a scanned page

A scan is a picture of words. The page cannot read a picture, so a local service does: it renders one page, looks at it four ways, has an outside OCR engine read each look, and sends back the words with their boxes, how many of the four looks agreed on each word, the text laid out by the page's own paragraphs, and the page as a picture to draw names on. Where the looks disagree, the word is shown as disputed, never as settled.

For a person: open a scanned PDF or a photo of a page, press "Read this scan", and see the original page with the names the reader found drawn over the words they cover. A switch shows where the four looks could not agree on a word.

## What is here

| File | What it is |
|---|---|
| `app/scan-eyes.mjs` | Pure. Parsing the engine's answer, agreement across the four looks, the vote, the text laid out by the engine's own blocks and lines, the dissent, and where a stretch of text stands on the page. No files, no processes, no page. |
| `app/scan-bridge.mjs` | The service: `makeScan()` and `scanRoute()`. Runs `pdftoppm` and `tesseract` with `execFile` (no shell) on files it names itself, in a folder it makes for one read and removes. |
| `app/scanview.mjs` | The view: `mountScan(host, { result, marks, picked, dissent, onPick, onDissent })`. The picture with a button over each name, and over each disputed word when asked. |
| `app/vendor/alhazen/alhazen.js` | Already vendored, unchanged: `binarizeData` makes two of the four looks. |
| `app/serve.mjs` | One lazy route, `/scan/*`, behind the bridge key like `/panini/*` and `/vlc/*`. |
| `app/test/scan-eyes.test.mjs`, `scan-bridge.test.mjs`, `scanview.test.mjs` | 26 tests. The bridge test runs the real tools on a tiny page where they are installed and skips, saying so, where they are not. |

## The four looks

`raw` (the page as it is), `otsu` (Alhazen's binarize), `up3` (enlarged three times), `up3otsu` (enlarged, then binarized). The words are the `up3` look's words (the look that found the most in Alhazen's first run); for each, the other looks are asked what they read in the same place. `agree` is how many read the same word (case and edge punctuation set aside); the text is the reading most looks gave. Two looks can share a misreading, so `agree: 4` can still be wrong: agreement is counted, truth is not.

## The service

Needs `pdftoppm` (poppler) and `tesseract` on the PATH of the computer that runs `node app/serve.mjs`. A missing one is named, never skipped.

- `GET /scan/status` gives `{ schema, ready, needs, missing: [{ name, why }], eyes, limits }`.
- `POST /scan/read?page=N&lang=eng` with the file's bytes as the body (a PDF, a PNG or a JPEG, at most 40,000,000 bytes). `page` is a whole number (PDF only; default 1); `lang` is a tesseract code such as `eng` or `eng+deu` (default `eng`).
- The answer (`ScanEyes@1`): `{ key, kind, page, lang, aspect, eyes, eyeWords, agreeDist, text, words, dissent, gaps, image, ms }`.
  - `text`: the words laid out by the page's own paragraphs, lines joined by single spaces, paragraphs by a blank line. This is the text to hand to the reader.
  - `words[]`: `{ t, o, e, x, y, w, h, agree, blk, par, line }`. `o` and `e` are where the word stands in `text`; `x, y, w, h` are its box as fractions of the page.
  - `dissent[]`: `{ i, t, agree, reads, box }`, the words two looks or fewer agree on, with what each look read (`reads`: reading to number of looks).
  - `image`: `{ mime, b64 }`, the page as a picture (a JPEG for a PDF, the file itself for a picture).
- Refusals are `{ error, detail }` with a status: `not_a_page` 400, `bad_page` 400, `bad_language` 400, `too_large` 413, `not_readable` 422, `tool_failed` 502, `missing_tools` 503, `timeout` 504. No tool is started for a refusal made before reading.
- One read at a time; an answer is kept in memory by the hash of the file, the page and the language (not on disk, so a restart loses them). A picture (PNG, JPEG) is read by one look only and says so (`one_eye`), because nothing here decodes a picture to make the other three.

## Typed gaps

- The language is given, not found (`language_not_detected`).
- A word hyphenated at the end of a line is not joined to the next line (`line_end_hyphen` counts them).
- Two looks can share a misreading (`eyes_can_share_a_misreading`).
- A picture is looked at once (`one_eye`).
- Hand-set numbers, each marked in the code: the size limits, the time a tool may take, the render resolutions, the overlap two looks' boxes need to be one word (0.25), and the bar for a disputed word (two looks or fewer).
- Answers are kept in memory only.
- Not built: names marked on a scan inside Explore, and the page's "Read this scan" entry point (below).

## What the page needs to add (not done: `app/index.html` and `explore.js` belong to the session that holds them)

1. **An entry point.** For a file whose kind is a PDF or an image and which has no text (the app's own text step found none), show "Read this scan". Ask `GET /scan/status` first and, if `ready` is false, say which tool is missing instead of offering it.
2. **The call.** `fetch('/scan/read?page=' + n, { method: 'POST', body: bytes })` with the file's bytes (the space already holds them). The bridge key is the cookie the existing pairing sends; `/scan` is added to the cookie paths in `serve.mjs`.
3. **What to keep.** The answer's `text` as a file (it is the text the reader reads and the text every mention's `start` and `end` are in). The word map (`words`, `dissent`, `aspect`, `eyes`, `agreeDist`, `gaps`, `key`, without `image` and `text`) as a sidecar file beside it. The page picture as its own file, or asked for again. The existing `read` entry then ties the source file to the text, with a `frame` that says the text came from `alhazen+tesseract` (`ScanEyes@1`, the language, the render resolution) so a text read this way is never compared as if it were a text layer, and the typed gaps in its flags.
4. **The reading.** Hand `text` to the normal reader, exactly as a document. Each mention already carries `{ source id, sentence, start, end }` in the text it was read from: that is the same text, so a mention is a mark `{ name, start, end }` with no remapping.
5. **The view.** `const { mountScan } = await import('./scanview.mjs')` (a dynamic import, so a failed load cannot stop the reader), then `mountScan(host, { result: { text, words, dissent, image, aspect }, marks, picked, dissent: false, onPick, onDissent })`. `onPick(mark)` gets the mark back; `onDissent(word)` gets the disputed word with what each look read.
6. **Install.** `scan-eyes.mjs`, `scan-bridge.mjs`, `scanview.mjs` and `vendor/alhazen/alhazen.js` ship with the install entries that ship `serve.mjs`; nothing is added to `installs.mjs` here.

## Run the tests

```
node --test app/test/scan-eyes.test.mjs app/test/scan-bridge.test.mjs app/test/scanview.test.mjs
```

Where the boxes really fall on a real picture was checked in headless Chrome on a real scan (page 5 of US Senate Report 806, 1912): 13 names and 66 disputed words, every box inside the page, aspect ratio matched, a click handed back its mark. That check is not in the suite.
