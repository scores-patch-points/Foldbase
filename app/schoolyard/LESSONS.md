# Schoolyard: lessons that are differences that make a difference (2026-12-14)

Roughly ranked by size of effect; the tasks differ, so the order is a judgement. All numbers are DEV unless marked, on practice data, one machine. "found" = right button pressed; "wrong" = wrong button pressed. Paths are under `failures/2026-12-14/` unless they end in `-PREREG.md`.

**1. Learn from pieces of words, not exact wording.** After 100,000 told-the-answer lessons: learner 72% found (clean) vs exact-wording memory 2% (`massive-train-curve.json`).
Refuted if real users mostly repeat themselves word for word. Do: keep exact memory for repeats; generalise with the learner (`traces.mjs`, not yet in the agent).

**2. Vote, show worked examples, never resend (vs one model planning from fragments).** Multi-step dev tasks 1/10 done → 8/10; on reading the messages, 6 clean. Run once on held: scorer 5 done, 2 wrong, 1 not done of 8; reading them, 4 trusted (`doer-results.jsonl`; the reading is from the session log). Several changes landed together, so none has its own number, and the examples name this page's buttons.
Refuted if one model with the same examples does as well. Do: separate the changes before keeping three slow models.

**3. Ask the model what the request means before asking it to pick.** REUSED held goals: 14 right, 9 wrong of 42 → 35 right, 0 wrong. Non-English pages: 0 right, 8 wrong → 12, 0 (`goals-every-case.jsonl`). Cost: synonyms fell from 3 of 7 to 1 of 7.
Refuted by fresh goals by someone else showing wrong clicks again. Do: keep; write fresh goals.

**4. Let the model suggest, not decide.** Across 2,080 cases: unchecked 81% found, 29% wrong; pressed only if in the learner's top 3: 75%, 6%; learner alone 67%, 4% (`massive-stack-table.json`). With non-English buttons, the model alone was wrong 38–48% (`massive-buttons-table.json`, 200 cases each).
Refuted if a model reliably says "none". Ours pressed something 71% of the time when nothing was right. Do: the checker must be something other than the model itself.

**5. Ask when unsure.** Found 67% → 85%, wrong 3.8% → 1.3%, asking 32%. Asking the same share at random: 76%, 2.8% (`massive-ask-table.json`). The answerer was perfect. Sure-but-wrong reached 13% by 3,000 requests (`massive-ask-curves.json`). In one 18-request round with the assistant as person, 3 of 7 questions did not offer the right button.
Refuted if real people's answers erase the gain over random. Do: test with a person; recheck the unsure cut as it learns.

**6. More lessons per button and per language is the lever.** 1 → 10 examples per button: 24% → 54% (8 buttons, es-ES; session log only, no result file). One language, 200 → 2,000 lessons: about 45% → 74%.
Refuted if a learning-rule change matches this (none tried did). Do: teach users' languages first; do not expect one-shot learning.

**7. A tutor's suggestion replaces a teacher.** Told only right or wrong, 1,000 lessons: es-ES 53% alone, 69% with the model suggesting a try, 69% told the answer; sw-KE 54 / 64 / 68 (`massive-feedback-curves.json`; the README's 65 for sw-KE is off by rounding).
Refuted on real pages with many controls, or if outcomes cannot be judged (these had 8 buttons with the right one present). Do: use this route, since a web page only shows whether it worked.

**8. Reading button labels costs accuracy, more than their language does.** Buttons known by identity: 67% found. Labels read by the learner: English 57%, other languages 54–59%, Arabic 48%; right button in top three 86–92% (`massive-buttons-table.json`; labels unchecked by native speakers).
Refuted if checked or taught labels close the gap. Do: combine label reading with asking (untested).

**9. A lenient scorer and a perfect stand-in flatter.** The scorer passed an email addressed to "Grandma's email address" and messages that leaked another errand. In the held run, a stand-in using the answer key was asked on 6 of 8 tasks; unattended, those send nothing (`doer-PREREG.md`, `doer-results.jsonl`).
Refuted if a stricter new scorer agrees. Do: read every sent item; stamp a stricter scorer as a new measure; report questions asked.

**10. Show each form only its own part of the request; copied words are not safe words.** Tom was sent "...then add lunch with Tom to my calendar". The copy check flagged nothing because the words were the user's (`README.md`). Splitting fixed the Jonas case; Tom's needed the ask-which-action step (dev rerun 9/10, session log only). Held: "email Lee the same" sent "The same".
Refuted if leaks persist with correct splitting. Do: check recipient against content, resolve "the same", and keep a person's confirmation before sending.

**11. Check the plumbing before blaming the model.** A hidden window dropped clicks and correct controls were recorded as wrong; nameless controls left memory empty; failed guesses were saved after a later success; all non-Latin goals shared one memory name. Effect on scores unmeasured; each corrupted what it learned (`bad-rejects.jsonl`, `memory-*.jsonl`).
Refuted per row in `README.md`. Do: log every failure and read the memory file.

**12. A false sentence in a prompt causes wrong clicks.** "Listed best first" when nothing matched: Chinese and Russian "upload" pressed Delete all. Removing it: wrong 9 → 6 of 42.
Refuted if repeat runs vary by 3 anyway (not measured). Do: state only what the code guarantees; gate destructive buttons separately.

**13. A trial harness is not the agent.** Reading with buttons listed: 34 right, 8 wrong in the harness; 22 right, 12 missed, 8 wrong in the agent. The reader echoed a button it was shown.
Refuted if the gap is run-to-run noise. Do: measure in the real path; keep the reader blind to the buttons.

**14. The hyperlexicon could not link requests to buttons.** 16.5% found against 12.5% random. Swahili: 85% of words known, 0 of 15 found; links run outward from English only; no typo handling (`README.md`).
Refuted by adding reverse and inflected links and rerunning. Do: fix upstream there. The model reading step is a declared gap (rule 8).

## Process mistakes

- The "held" goals were scored while deciding, so they are REUSED.
- "Closed 5 tabs" was reported when nothing closed; 92 piled up and those rounds' scores are not trusted.
- A cause was guessed before it was traced, and was wrong.
- The first top-3 figure (4.8% wrong) was estimated from samples with 3 picked after looking; the full run gave 6.0%.
- Two experiment arms were the same arm by design.
- MASSIVE's answer key is disputed on 14% of rated requests: learner 56% there, 74% where raters agreed.

## Tried, made no real difference

- Counting mistakes three times (+1 point), or learning only from mistakes (slightly worse).
- Word pairs: 66% vs 67%. (Three-letter pieces did help: 61% → 67%. Session log only.)
- The model's pick among the offered choices: 85.1% vs 84.7%.
- Same-model yes/no check, "none of these", "same action?", reverse reading: it still would not decline.
- Three shorter picking prompts.

## Not yet measured

Redesigned forms: test written and stamped (`shapeshift-PREREG.md`), no results seen when this was written. Sealed MASSIVE test rows: unread. Ask-when-unsure with a real person: untested.

## Added after the held calendar designs

**15. A stated expectation cannot catch an error that is inside it.** Redesigned calendar, held, once: 6 of 10 done,
4 wrong, every one a weekday read as the wrong date (`shapeshift-results.jsonl`). The page was filled and saved
exactly as intended. The forms' redesigns caused none of the four. Refuted if a wrong date is ever flagged by the
current checks. Do: take the expectation from a second source, or show the person the date before saving.

## Added after the slot and real-website work (2026-12-14)

**16. Any lead is not a lead.** A picker that presses whenever one link scores above the next pressed a benchmark blog
for a bug report, on the words "in, the, and, to" (seen errands, rerun headless). Do: count only words the reader marks
as carrying meaning, and require the lead to beat what unrelated errands get on the same page. Not yet measured.

**17. Practice errands flatter.** Words-only picker: 7 of 12 on errands it was built beside, 3 of 12 on errands written
blind; Panini picker 8 and 1; model version 3 and 2. Loose phrasing that shares no word with the link is the real case.
Do: quote only blind-written sets as evidence, each read once.

**18. Matching words is not matching meaning, and the giver is missing.** The hyperlexicon gave word forms and
translations, no synonyms or definitions; sentence-sharing is not a witness. Do: typed gap upstream, not a word list.

**19. Cap after ranking, not before.** The agent offered the first 40 controls; on a 4062-link page the right one was
never offered. Refuted if raising the cap changes nothing. Not yet fixed in desktop/drive-agent.cjs.

## Process mistakes, same day
- Built a matcher before reading what existed (hyperlexicon, Panini roles, the chat's model door, the archive index);
  the owner had to name each. Do: prior-art search first, reuse, then write.
- Wrote two pickers with the same scoring in both (now link-rank.mjs), and new reaches into sibling repos.
