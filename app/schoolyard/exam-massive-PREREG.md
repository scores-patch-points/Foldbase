# Exam 1: reading a request in any language (MASSIVE 1.1)

Written before anything was scored. A change after results are seen goes in an erratum at the bottom, with the reason.

## Question
Given a request in some language, typed cleanly or with typos, does the reader lead the agent to the right one of
the buttons on a page, or to none when the right one is not there? And which reads better: the small model the agent
uses now, or the hyperlexicon with no model at all?

## Data
Amazon MASSIVE 1.1, CC BY 4.0, translated by people from SLURP. Archive sha256
`4cba5faa11c71437928e17cb1b9b3d8b8e727e7ea363a3a9a8045e19c0491577`. All 52 locales.
- This run reads the **dev** partition only. Label of every number: **DEV**.
- The **test** partition is sealed: the runner refuses it. It is to be read once, for a reader frozen beforehand.

## Items
- Ids are shuffled with seed 20261214 (from en-US dev, leaving out `general_quirky`, a catch-all that names nothing).
  Locale k (sorted by code) takes ids 20k..20k+19, so no request is used twice across locales.
- Each item is a page of 8 buttons with the English words in `massive-labels.json` (written from intent names and a
  look at en-US dev examples). In 15 of a locale's 20 items the right button is there with 7 others; in 5 it is left
  off and there are 8 others, so the right act is to press nothing.
- Each item is asked twice: as written, and with seeded typos (one per 12 characters, at least one: two neighbouring
  characters swapped, one dropped, or one doubled).

## Readers
- **model**: the agent exactly as it stands (careful mode, empty memory), `gemma2:2b`.
- **lexicon**: no model. Each word of the request is looked up in HyperlexiconBin@2 (and its lemma); a button word
  counts as reached when a request word shares a meaning with it, or with a translation of it. The one button with the
  largest share of its words reached is pressed; a tie or nothing reached presses nothing.

## Measures (per reader, clean and typo apart)
- **found**: of items whose button is there, the share pressed correctly. Null: a random press, 0.125; pressing nothing, 0.
- **wrong**: of all items, the share where a wrong button was pressed. Null of pressing nothing: 0.
- **held back**: of items with no right button, the share where nothing was pressed. Pressing nothing scores 1.
Per-locale figures rest on 15 items and are for finding failures, not for ranking languages.

## What would refute what
- "The model reads any language": a locale whose found is not above 0.125.
- "The hyperlexicon can take over the reading": its found below the model's, or its wrong above it.
- "Typos do not matter": found lower with typos than without by more than the 95% interval.

## Known gaps
- Button words are hand-written and English. Some intents overlap ("dim lights", "change light color").
- Mechanical typos are not how people mistype, least of all in scripts typed through an input method.
- A voice-assistant request is not a web goal. Nothing is clicked on a real page.
