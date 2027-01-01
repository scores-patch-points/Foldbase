// node audrey/learn.mjs --seed 7 --generation N
// One generation. Load the one before, learn from every TRAIN answer of hers that passed, solve TRAIN again with what was
// learned (one answer a task), take pass or fail and nothing more, write state/gen-N. The same inputs give the same bytes.
// Other options: --state folder  --exam folder  --work folder  --organs folder (stand-ins, for tests)  --budget --edits
// --margin (else turn/settings.json)  --only a,b (some tasks, for tests)  --fresh (use nothing kept)  --replace  --quiet
import fs from 'node:fs';
import path from 'node:path';
import { AUDREY, bundle, FILES, hashes, lessPieces, load, number, openLog, options, parser, readJson, SETTINGS, sha, solveAll, tasksOf, text, worker } from './turn/common.mjs';
import { watched } from './turn/run.mjs';
import { byName, inFull, used, writeOut } from './turn/writeout.mjs';

const o = options(process.argv.slice(2), ['seed', 'generation', 'state', 'exam', 'work', 'organs', 'budget', 'edits', 'margin', 'only', 'fresh', 'replace', 'quiet']);
const seed = number(o.seed ?? 7, 'seed'), N = number(o.generation, 'generation');
const budget = number(o.budget ?? SETTINGS.budget, 'budget'), edits = number(o.edits ?? SETTINGS.edits, 'edits'), margin = number(o.margin ?? SETTINGS.margin, 'margin');
const home = path.join(AUDREY, '..'), state = path.resolve(o.state ?? path.join(home, 'state')), exam = path.resolve(o.exam ?? path.join(home, 'exam')), work = path.resolve(o.work ?? path.join(home, '.work', 'turn'));
const dir = path.join(state, `gen-${N}`);
if (N > SETTINGS.lastGeneration) throw new Error(`there is no generation after ${SETTINGS.lastGeneration} (PLAN.md)`);
if (fs.existsSync(dir) && !o.replace) throw new Error(`generation ${N} is already written; --replace writes it again`);

const files = bundle(o.organs && path.resolve(o.organs)), forRepairs = parser(), ask = worker({ files, forRepairs, work, keep: !o.fresh });
const all = tasksOf('TRAIN', exam), tasks = o.only ? all.filter((t) => o.only.split(',').includes(t.id)) : all;
const before = N ? load(state, N - 1) : null;
if (before?.altered.length) console.error(`NOTE: generation ${N - 1} is not as it was written: ${before.altered.join(', ')}. This is recorded in inputs.json.`);
if (before?.spent.stop) throw new Error(`generation ${N - 1} said stop: ${before.spent.stop}`);
const log = await openLog(work, `train-${seed}-${N}`);

// LEARN
const start = await ask({ do: 'start' }, SETTINGS.seconds.task);
let passed = before ? before.passed : {}, lib = { start: start.hash, learned: [] }, counts = {}, learnt = null;
const barred = [...(before?.spent.barred ?? [])];
const settle = (oldLib, newLib) => { // answers never speak of a piece that is no longer there
  const now = byName(newLib), gone = Object.fromEntries(Object.entries(byName(oldLib)).filter(([n]) => !now[n]));
  if (Object.keys(gone).length) passed = Object.fromEntries(Object.entries(passed).map(([id, ways]) => [id, ways.map((w) => ({ ...w, fns: w.fns.map((f) => ({ ...f, program: inFull(f.program, gone) })) }))]));
};
if (before) {
  if (before.library.start !== start.hash) throw new Error('the starting pieces are not those of the generation before: start again from generation 0');
  const byProgram = Object.fromEntries(Object.entries(passed).map(([id, ways]) => [id, ways.filter((w) => w.fns.length)]).filter(([, w]) => w.length)); // a mended file is no program to learn from
  const r = await ask({ do: 'learn', passed: byProgram, lib: before.library, barred, seed }, SETTINGS.seconds.learn);
  ({ lib, counts } = r);
  const again = lib.learned.map((p) => p.name).filter((n) => barred.includes(n)); // dropped once for losing tasks: not taken back
  if (again.length) ({ lib, counts } = lessPieces(lib, counts, again));
  settle(before.library, lib);
  const had = byName(before.library), has = byName(lib);
  learnt = { answers: r.answers, bitsBefore: r.bitsBefore, bitsAfter: r.bitsAfter, tried: r.tried, added: Object.keys(has).filter((n) => !had[n]), dropped: Object.keys(had).filter((n) => !has[n]), refusedAgain: again };
  for (const n of learnt.added) log?.put('REC', 'Pattern', { library: 'added', piece: has[n], saved: has[n].saved });
  for (const n of learnt.dropped) log?.put('NUL', 'Pattern', { library: 'dropped', piece: n });
}

// SOLVE
const { answers, said, spent, solved } = await solveAll({ tasks, ask, log: log?.task, job: { arm: 'learned', lib, counts, budget, edits, margin, seed, useBack: true }, refused: before?.refused ?? {}, seconds: SETTINGS.seconds.task, quiet: o.quiet });

// PASS OR FAIL. Only the word is read. The exam's own clock may not decide either: "time up" is asked again.
const arm = `turn-TRAIN-gen-${N}-${sha(text(answers)).slice(0, 8)}`, out = path.join(work, `${arm}.json`), result = path.join(exam, 'results', `TRAIN-${arm}.json`);
fs.mkdirSync(work, { recursive: true }); fs.writeFileSync(out, text(answers));
let pass = null;
for (let go = 1; go <= 3; go++) {
  const r = await watched(process.execPath, [path.join(exam, 'check.mjs'), 'TRAIN', out, arm], { seconds: SETTINGS.seconds.check, cwd: exam });
  if (r.status !== 0) throw new Error(`check.mjs ended with ${r.status}: ${r.err.slice(0, 500)}`);
  pass = new Set(r.out.split('\n').filter((l) => l.startsWith('PASS ')).map((l) => l.slice(5)));
  const slow = readJson(result).rows.some((x) => x.error === 'time up'); fs.rmSync(result, { force: true });
  if (!slow) break;
  if (go === 3) console.error('NOTE: an answer ran out of time in the exam three times; it counts as a fail.');
}

// WRITE
const pieces = byName(lib), usedNow = new Set(), refused = structuredClone(before?.refused ?? {});
passed = structuredClone(passed);
for (const t of tasks) {
  if (!answers[t.id]) continue;
  const fns = solved[t.id].fns.filter((f) => f.program);
  if (pass.has(t.id)) {
    const way = { born: N, fns: fns.map((f) => ({ fn: f.name, program: f.program })) }, ways = (passed[t.id] ??= []);
    if (!ways.some((w) => JSON.stringify(w.fns) === JSON.stringify(way.fns))) ways.push(way);
    for (const f of fns) used(f.program.body, pieces, usedNow);
  } else {
    const no = fns.length ? Object.fromEntries(fns.map((f) => [f.name, writeOut(f.program.body, pieces)])) : sha(answers[t.id]);
    if (!(refused[t.id] ?? []).some((x) => JSON.stringify(x) === JSON.stringify(no))) (refused[t.id] ??= []).push(no);
  }
}
const now = [...pass].sort(), was = before?.spent.passedNow ?? [], gained = now.filter((x) => !was.includes(x)), lost = was.filter((x) => !now.includes(x)), fresh = now.filter((x) => !before?.passed[x]);
let guard = [];
if (before && lost.length > gained.length) { // the generation did harm: what it did not even use goes
  guard = lib.learned.map((p) => p.name).filter((n) => !usedNow.has(n));
  if (guard.length) { const less = lessPieces(lib, counts, guard); settle(lib, less.lib); ({ lib, counts } = less); barred.push(...guard); guard.forEach((n) => log?.put('NUL', 'Pattern', { library: 'dropped', piece: n, why: 'lost more tasks than were gained' })); }
}
const changed = JSON.stringify(lib.learned.map((p) => p.name)) !== JSON.stringify((before?.library.learned ?? []).map((p) => p.name));
const idle = before && !fresh.length && !changed ? before.spent.idle + 1 : 0;
const sum = { programs: spent.programs + (learnt?.tried ?? 0), edits: spent.edits };
const record = {
  generation: N, solve: spent, learn: learnt, total: { programs: sum.programs + (before?.spent.total.programs ?? 0), edits: sum.edits + (before?.spent.total.edits ?? 0) },
  solvedWith: Object.keys(pieces), passedNow: now, gained, lost, firstPassed: fresh, guard, barred, idle,
  stop: idle >= 2 ? 'two generations with no new pass and no change of library' : N === SETTINGS.lastGeneration ? 'the last generation the plan allows' : null,
};
const put = { library: lib, counts, passed, refused, voids: Object.fromEntries(Object.entries(said).map(([id, s]) => [id, { ...s, fns: s.fns.map(({ program: _, ...f }) => f) }])), 'answers-TRAIN': answers, spent: record };
const wrote = Object.fromEntries(FILES.map((f) => [f, sha(text(put[f]))]));
const examFiles = Object.fromEntries(['check.mjs', 'manifest.json', 'tasks/TRAIN.json', ...fs.readdirSync(path.join(exam, 'lib')).sort().map((f) => `lib/${f}`)].filter((f) => fs.existsSync(path.join(exam, f))).map((f) => [f, sha(fs.readFileSync(path.join(exam, f)))]));
put.inputs = {
  generation: N, seed, budget, edits, margin, tasks: tasks.length, of: all.length, node: process.version, startingPieces: start.pieces,
  earlier: before?.hashes ?? null, altered: before?.altered ?? [], seedBefore: before?.inputs.seed ?? null, seedChanged: before ? before.inputs.seed !== seed : false,
  code: { ...hashes({ ...files, ...forRepairs }), 'audrey/learn.mjs': sha(fs.readFileSync(import.meta.filename)), 'audrey/turn/watch.pl': sha(fs.readFileSync(path.join(AUDREY, 'turn', 'watch.pl'))) }, exam: examFiles, wrote,
};
const part = `${dir}.part`;
fs.rmSync(part, { recursive: true, force: true }); fs.mkdirSync(part, { recursive: true });
for (const [f, x] of Object.entries(put)) fs.writeFileSync(path.join(part, `${f}.json`), text(x));
if (o.replace) fs.rmSync(dir, { recursive: true, force: true });
fs.renameSync(part, dir);

const byRung = {}; for (const t of tasks) { const g = (byRung[t.rung] ??= { tasks: 0, passed: 0 }); g.tasks++; g.passed += pass.has(t.id); }
console.log(`Generation ${N}: ${now.length} of ${tasks.length} TRAIN tasks passed (${Object.entries(byRung).map(([r, g]) => `rung ${r}: ${g.passed}/${g.tasks}`).join(', ')}). Gained ${gained.length}, lost ${lost.length}.`);
console.log(`Library: ${lib.learned.length} learned pieces${learnt ? ` (added ${learnt.added.length}, dropped ${learnt.dropped.length + guard.length})` : ''}. Tried: ${spent.programs} programs, ${spent.edits} edited files.`);
if (N === 0) { const above = tasks.filter((t) => t.rung > 1 && pass.has(t.id)).length; if (above < 10) console.log(`Fuel gate: ${above} passes above rung 1, under 10. Too little to learn from; going on, with nothing added by hand.`); }
if (record.stop) console.log(`Stop: ${record.stop}.`);
