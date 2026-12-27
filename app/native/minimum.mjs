// minimum.mjs: the least of an installed Elinor that still answers. PRE-REGISTERED (committed before any cut was run, 2026-12-27):
//   SAYINGS below, in this order, one talk, a fresh log each time.
//   A saying is ANSWERED under a cut when her reply is the same text as the full install's reply to it (progress lines left out). A cut is a saving only if every saying of EVERYDAY is answered
//   and the dictionary (hyperlexicon and Wiktionary) is there to answer: a cut that silences it is a FAIL, whatever the replies look like. `library` is allowed 100 s.
//   Recorded for each cut: answered, bytes on disk, peak memory of all her processes (the dictionary door among them), seconds until ready, seconds for the sayings.
// INSTANCE=<a COPY of an install that has started once> WORK=<empty folder on the same volume> node app/native/minimum.mjs [cut ...]     Never point it at the owner's own install.
import fs from 'node:fs'; import path from 'node:path'; import { spawn, execFileSync, execSync } from 'node:child_process'; import { createInterface } from 'node:readline';
export const EVERYDAY = ['Mia is a baker.', 'Is Mia a baker?', 'All bakers wake early.', 'Does Mia wake early?', 'What does harbor mean?', 'What does serendipity mean?', 'What is 7 times 8?', 'Thank you.'];
export const SAYINGS = [...EVERYDAY.map((t) => ['everyday', t]), ['story', 'Tell me a story.'], ['library', 'Who wrote Hamlet?']];
