// Runs inside the sandbox. Reads job.json, runs the code on each case, prints what came of it as JSON.
// job: { source }                     code that declares the functions, or
//      { files: {path: text}, edit }  modules; the functions are what `edit` exports
//      fns: [{ name, cases: [{ args, want }] }], stopAtFail?
import fs from 'node:fs';
import { loadFiles, loadSource } from './load.mjs';
import { same } from './same.mjs';

const job = JSON.parse(fs.readFileSync('job.json', 'utf8'));
const results = {};
let call = null, error = null;
try { call = job.files ? await loadFiles(job.files, job.edit) : loadSource(job.source, job.fns.map((f) => f.name)); } catch (e) { error = String(e?.message ?? e).slice(0, 200); }
let stop = false; // one call that never ends is enough: the rest of the task is not run
for (const f of job.fns) {
  const r = { pass: 0, of: f.cases.length, fails: [] };
  for (const c of f.cases) {
    if (!call || stop) break;
    let got, threw = null;
    try { got = call(f.name, c.args); } catch (e) { threw = String(e?.message ?? e).slice(0, 120); if (e?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') stop = true; }
    if (threw === null && same(got, c.want)) r.pass++;
    else { r.fails.push({ args: c.args, want: c.want, got: threw === null ? JSON.parse(JSON.stringify(got ?? null)) : `threw: ${threw}` }); if (job.stopAtFail) { stop = true; } }
  }
  results[f.name] = r;
}
console.log(JSON.stringify({ error, results }));
