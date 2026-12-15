# Which box takes a value: model against reading (2026-12-14, written before boxes.mjs)

Items: the test page, flow "dialog", trap "none", seeds 501–540 (never loaded): for name, place and guest, the empty text
boxes offered; truth is the box's own data-key. HELD-OUT, one run; the builder has read the page's code and label lists.
Arms:
- MODEL: whichField (gemma2:2b), as the agent does today.
- READING: each box's label and placeholder read by the newest Panini (origin/main copy): its lemmas, the WordNet class
  of its nouns, the question slot of a question word. The value's place in the request says what is sought, by a declared
  table: adhikaraṇa -> class location or slot adhikaraṇa; an address -> class person, or "@" in the placeholder; the
  thing made (karman) -> class communication or the thing's own lemma.
- READING+FOLD: the same, with the box's surroundings (section, window) added through foldAt, read only when the box
  itself does not settle it.
A box is chosen only if it alone scores highest above zero; else none.
Falsifier: READING is not right more often than MODEL.
