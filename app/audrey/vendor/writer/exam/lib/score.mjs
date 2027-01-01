// Scores one answer to one task in the sandbox. An answer is the text of the code: the functions asked for, or, for a
// task from a real file (it has `edit`), the whole new text of that file.
import fs from 'node:fs';
import path from 'node:path';
import { run } from './run.mjs';

const own = (f) => fs.readFileSync(path.join(import.meta.dirname, f), 'utf8');
export const TOOLS = { 'lib/judge.mjs': own('judge.mjs'), 'lib/load.mjs': own('load.mjs'), 'lib/same.mjs': own('same.mjs') };
export const FLAGS = ['--experimental-vm-modules', '--no-warnings'];

/** checks: { function name: [{ args, want }] }, the hidden ones. -> { pass, visible: 'n/m', hidden: 'n/m', error } */
export async function score(task, checks, answer) {
  if (typeof answer !== 'string' || !answer) return { pass: false, visible: null, hidden: null, error: 'no answer' };
  const job = { fns: task.fns.map((f) => ({ name: f.name, cases: [...f.visible, ...checks[f.name]] })), ...(task.edit ? { files: { ...task.files, [task.edit]: answer }, edit: task.edit } : { source: answer }) };
  const r = await run({ ...TOOLS, 'job.json': JSON.stringify(job) }, [...FLAGS, 'lib/judge.mjs'], { seconds: 90 });
  let seen; try { seen = JSON.parse(r.out); } catch { return { pass: false, visible: null, hidden: null, error: r.timedOut ? 'time up' : `ended with ${r.status}` }; }
  let v = 0, vo = 0, h = 0, ho = 0;
  for (const f of task.fns) {
    const got = seen.results[f.name], bad = new Set(got.fails.map((x) => JSON.stringify(x.args))), ran = got.pass + got.fails.length;
    [...f.visible, ...checks[f.name]].forEach((c, i) => { const ok = i < ran && !bad.has(JSON.stringify(c.args)); if (i < f.visible.length) { vo++; v += ok; } else { ho++; h += ok; } });
  }
  return { pass: v === vo && h === ho, visible: `${v}/${vo}`, hidden: `${h}/${ho}`, error: seen.error };
}
