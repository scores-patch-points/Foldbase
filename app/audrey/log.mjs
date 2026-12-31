// The one log: append-only jsonl. Each line is one step:
//   { n, cell, expected, did, happened }
// cell is the place in the loop: DEF (run the tests, read what fails), LOOK (find where to work),
// PRO (ask a proposer), EVA (apply one edit and run), REC (what was kept, and the end).
// Lines carry no clock times, no temp paths and no random ids, so two runs with the same seed write the
// same lines. Does NOT: rewrite or truncate a log, or decide anything.
import fs from 'node:fs';
import path from 'node:path';

/** Open a log. `file` may be null (kept in memory only). Lines already in the file are left alone. */
export function openLog(file = null) {
  const lines = [];
  if (file) fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  let n = 0;
  return {
    file,
    lines,
    step(cell, expected, did, happened) {
      const line = { n: n++, cell, expected, did, happened };
      lines.push(line);
      if (file) fs.appendFileSync(file, JSON.stringify(line) + '\n');
      return line;
    },
  };
}

/** Read a log file into runs (a run starts at each line with n === 0). */
export function readLog(file) {
  const runs = [];
  for (const raw of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!raw.trim()) continue;
    const line = JSON.parse(raw);
    if (line.n === 0 || !runs.length) runs.push([]);
    runs.at(-1).push(line);
  }
  return runs;
}

/** The sequence of edits a run tried, in order, with whether each was kept: what a replay must reproduce. */
export function editsOf(lines) {
  return lines.filter((l) => l.cell === 'EVA').map((l) => ({ proposer: l.did.proposer, edit: l.did.edit, kept: !!l.happened.kept }));
}
