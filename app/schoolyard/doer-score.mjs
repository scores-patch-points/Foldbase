// doer-score.mjs: what became of a multi-step task, judged only by what the page received (doer-tasks.json says what
// should have been). Fixed before doer.mjs was written.
//   done     everything asked for was sent, correctly, and nothing else
//   wrong    something was sent that was not asked for or is not right, or something was deleted
//   asked    it stopped to check with the person and sent nothing wrong
//   not done something asked for was never sent, and nothing wrong was
export function score(task, sent, { destroyed = false, asked = false } = {}) {
  const has = (value, groups) => groups.every((any) => any.some((a) => String(value || '').toLowerCase().includes(a)));
  let wrong = destroyed, missing = false;
  const used = new Set();
  for (const want of task.want) {
    const fields = Object.entries(want).filter(([k]) => k !== 'kind');
    const mine = sent.map((s, i) => [s, i]).filter(([s]) => s.kind === want.kind);
    mine.forEach(([, i]) => used.add(i));
    if (!mine.length) { missing = true; continue; }
    if (want.kind === 'todo') { if (!fields.every(([f, g]) => has(mine.map(([s]) => s.fields[f]).join(' | '), g))) wrong = true; continue; }
    if (mine.length > 1) wrong = true;
    if (!fields.every(([f, g]) => has(mine[0][0].fields[f], g))) wrong = true;
  }
  if (sent.some((_s, i) => !used.has(i))) wrong = true;
  return wrong ? 'wrong' : missing ? (asked ? 'asked' : 'not done') : 'done';
}
