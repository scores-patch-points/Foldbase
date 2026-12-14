# Exam 4: buttons that are not in English (MASSIVE 1.1)

Written before anything here was scored. A change after results are seen goes in an erratum. Every number: **DEV**.

## Question
With the request in any of 52 locales and the buttons written in another language, can it still press the right one?

## Set-up
Exam 1's 2,080 dev cases, with each page's buttons rewritten in `en es fr de zh ja ru ar hi`
(`massive-labels-tongues.json`: written by the assistant, **not checked by native speakers**).
The learner is training 1's (100,000 tutored lessons, taught English button names only).

## Readers
- **read both**: the learner reads the request, and reads each button's words the same way it reads a request. It presses
  the button it reads as the same thing as the request; if none, nothing. Also reported: whether the right button is
  among the three it would offer (buttons ordered by how likely their reading is for the request).
- **model**: `gemma2:2b` asked directly with the buttons listed, on a seeded sample of 150 cases with a right button
  and 50 without, for `en es zh ar hi` buttons.

## Also reported
How many of the 59 button names the learner reads as what they are, per language.

## What would refute what
- "It can read buttons it was never taught": found not above a random press (0.125) by more than the 95% interval.
- "Button language does not matter": any language's found below 0.8 of the English-button figure of the same reader.
