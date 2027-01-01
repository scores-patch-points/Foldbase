// The DEV measurement of compose and its control, one worker, using the scorer's own scoreTask (tasks/score.mjs),
// which cannot name a new proposer from its command line. The two arms go task by task, so a partial result
// compares like with like. DEV only: this file has no way to open HELD.
//   nice -n 15 node propose/compose-score.mjs [--seed 1] [--only id-part] [--limit n] [--resume]
// Writes results/compose-dev.json and results/composerandom-dev.json.
import fs from 'node:fs';
import path from 'node:path';
import { scoreTask, totals } from '../tasks/score.mjs';
import { loadCodec } from '../tasks/lib.mjs';

const ROOT = path.dirname(import.meta.dirname);
const argv = process.argv.slice(2);
const arg = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i < 0 ? fallback : argv[i + 1]; };
await loadCodec();
const { ORDER, named, carefulSearch } = await import('../session.mjs');
const { runAgent } = await import('../agent.mjs');
const P = await import('./compose.mjs');
const ARMS = [['compose', P.compose], ['composerandom', P.composeRandom]];
const make = (label, proposer) => { const list = named(ORDER, { search: carefulSearch() }); list.splice(list.findIndex((p) => p.name === 'weave') + 1, 0, Object.assign((ctx) => proposer(ctx), { proposerName: label })); return list; };

let tasks = JSON.parse(fs.readFileSync(path.join(ROOT, 'tasks', 'dev.json'), 'utf8')).tasks;
if (arg('only')) tasks = tasks.filter((t) => arg('only').split(',').some((o) => t.id.includes(o)));
if (arg('limit')) tasks = tasks.slice(0, Number(arg('limit')));
const seed = Number(arg('seed', 1)), fileOf = (label) => path.join(ROOT, 'results', `${label}-dev.json`);
const out = Object.fromEntries(ARMS.map(([label]) => {
  const old = argv.includes('--resume') && fs.existsSync(fileOf(label)) ? JSON.parse(fs.readFileSync(fileOf(label), 'utf8')) : null;
  return [label, old?.seed === seed ? old : { label, split: 'dev', seed, budget: {}, started: new Date().toISOString(), arms: { [label]: { rows: [] } } }];
}));
for (const [i, task] of tasks.entries()) for (const [label, proposer] of ARMS) {
  const arm = out[label].arms[label];
  if (arm.rows.some((r) => r.id === task.id)) continue;
  const log = path.join(ROOT, 'results', 'logs', `${label}-dev-${String(i + 1).padStart(2, '0')}.jsonl`);
  fs.mkdirSync(path.dirname(log), { recursive: true }); fs.rmSync(log, { force: true });
  const row = await scoreTask(task, runAgent, { seed, proposers: make(label, proposer), budget: {}, log });
  arm.rows.push({ arm: label, ...row, log: path.relative(ROOT, log) });
  arm.totals = totals(arm.rows);
  fs.writeFileSync(fileOf(label), JSON.stringify(out[label], null, 1));
  console.log(`${label} ${i + 1}/${tasks.length} ${task.id} built=${row.built} pass ${row.passedBefore}->${row.passedAfter} by=${row.agent?.by} ${Math.round(row.ms / 1000)}s ${row.notMeasured ? 'NOT MEASURED ' : ''}${row.crash ? 'CRASH ' + row.crash.split('\n')[0] : ''}`);
}
for (const [label] of ARMS) console.log(label, JSON.stringify(out[label].arms[label].totals));
