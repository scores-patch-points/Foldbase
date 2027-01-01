// node audrey/solve.mjs --split DEV --generation N --arm learned|random|cut|noback|without:<piece> --seed S --budget B
// Runs one arm on a split. Writes state/runs/<split>-g<N>-<arm>-s<seed>.answers.json (for exam/check.mjs) and .said.json: offer, guess
// or none for each task, what is lacking, and everything spent. Nothing is learned here. HELD is refused until it is opened.
//   learned  generation N as it is (N = 0 is G0, the solver before learning)      random   programs drawn from the same pieces
//   cut      as many pieces of the same sizes, cut at random from the same answers  noback  her pieces, not used backward
//   without:<piece>  her library less one piece (written out inside pieces made from it)
// --budget as-spent-by:N  what generation N spent on learning (all TRAIN) and on this split, shared equally over this split's
//                         functions (and edited files over its repairs). Needs arm learned of N on this split first, same seed.
// Other options: --edits --margin --margins (also say each status at 0, 4, 8, 16)  --state --exam --work --organs --only --fresh --quiet
import fs from 'node:fs';
import path from 'node:path';
import { AUDREY, bundle, lessPieces, load, number, openLog, options, parser, readJson, SETTINGS, sha, solveAll, tasksOf, text, worker, hashes } from './turn/common.mjs';

const o = options(process.argv.slice(2), ['split', 'generation', 'arm', 'seed', 'budget', 'edits', 'margin', 'margins', 'state', 'exam', 'work', 'organs', 'only', 'fresh', 'quiet']);
const seed = number(o.seed ?? 7, 'seed'), N = number(o.generation, 'generation'), arm = o.arm ?? 'learned', margin = number(o.margin ?? SETTINGS.margin, 'margin');
const home = path.join(AUDREY, '..'), state = path.resolve(o.state ?? path.join(home, 'state')), exam = path.resolve(o.exam ?? path.join(home, 'exam')), work = path.resolve(o.work ?? path.join(home, '.work', 'turn'));
const all = tasksOf(o.split, exam), tasks = o.only ? all.filter((t) => o.only.split(',').includes(t.id)) : all;
const runs = path.join(state, 'runs'), nameOf = (n, a, s, b) => `${o.split}-g${n}-${a.replace(':', '-')}-s${s}${b ?? ''}`;

const gen = load(state, N), files = bundle(o.organs && path.resolve(o.organs)), forRepairs = parser(), ask = worker({ files, forRepairs, work, keep: !o.fresh });
if (gen.altered.length) console.error(`NOTE: generation ${N} is not as it was written: ${gen.altered.join(', ')}.`);
const code = hashes({ ...files, ...forRepairs }), start = await ask({ do: 'start' }, SETTINGS.seconds.task);
if (gen.library.start !== start.hash) throw new Error(`the starting pieces are not those of generation ${N}`);

// THE BUDGET
let budget, edits = number(o.edits ?? SETTINGS.edits, 'edits'), shared = null;
const as = /^as-spent-by:(\d+)$/.exec(o.budget ?? '');
if (as) {
  const n = Number(as[1]), file = path.join(runs, `${nameOf(n, 'learned', seed)}.said.json`);
  if (!fs.existsSync(file)) throw new Error(`run generation ${n}, arm learned, seed ${seed} on ${o.split} first: what it spent is not known`);
  const there = readJson(file), learning = load(state, n).spent.total, fns = tasks.filter((t) => t.kind !== 'repair').reduce((s, t) => s + t.fns.length, 0), repairs = tasks.filter((t) => t.kind === 'repair').length;
  if (there.tasks !== tasks.length) throw new Error('that run was not on the same tasks');
  budget = fns ? Math.floor((there.spent.programs + learning.programs) / fns) : 0; edits = repairs ? Math.floor((there.spent.edits + learning.edits) / repairs) : 0;
  shared = { by: n, there: there.spent, learning, functions: fns, repairs };
  // never less than that generation had: spending counts what was tried, and a search that ended early leaves some unspent
  budget = Math.max(budget, there.budget); edits = Math.max(edits, there.edits);
} else budget = number(o.budget ?? SETTINGS.budget, 'budget');

// THE ARM
let lib = gen.library, counts = gen.counts, note = null;
const kind = arm.split(':')[0];
if (!['learned', 'random', 'cut', 'noback', 'without'].includes(kind)) throw new Error('the arm is learned, random, cut, noback or without:<piece>');
if (kind === 'without') {
  const piece = arm.slice(8); if (!lib.learned.some((p) => p.name === piece)) throw new Error(`generation ${N} has no piece ${piece}`);
  ({ lib, counts } = lessPieces(lib, counts, [piece]));
}
if (kind === 'cut') {
  if (!N) throw new Error('generation 0 has learned nothing: there is nothing to cut as many of');
  const was = load(state, N - 1), passed = Object.fromEntries(Object.entries(was.passed).map(([id, w]) => [id, w.filter((x) => x.fns.length)]).filter(([, w]) => w.length));
  const r = await ask({ do: 'cut', passed, lib: was.library, like: lib, seed }, SETTINGS.seconds.learn);
  ({ lib, counts } = r);
  note = `${lib.learned.length} pieces cut at random, against ${gen.library.learned.length} learned${r.counted ? '' : '; it has no counts, which is unfair to it'}`;
}
const log = await openLog(work, nameOf(N, arm, seed));
const { answers, said, spent } = await solveAll({ tasks, ask, log: log?.task, job: { arm: kind === 'random' ? 'random' : 'learned', lib, counts, budget, edits, margin, margins: o.margins ? [0, 4, 8, 16] : undefined, seed, useBack: kind !== 'noback' }, seconds: SETTINGS.seconds.task, quiet: o.quiet });

const name = nameOf(N, arm, seed, as ? `-as${as[1]}` : o.budget && budget !== SETTINGS.budget ? `-b${budget}` : '');
fs.mkdirSync(runs, { recursive: true });
fs.writeFileSync(path.join(runs, `${name}.answers.json`), text(answers));
fs.writeFileSync(path.join(runs, `${name}.said.json`), text({ split: o.split, generation: N, arm, seed, budget, edits, margin, shared, note, tasks: tasks.length, spent, library: lib.learned.map((p) => p.name), generationWrote: gen.hashes, code: sha(text(code)), answers: sha(text(answers)), said }));
const n = (s) => Object.values(said).filter((x) => x.status === s).length;
console.log(`${name}: ${n('offer')} offers, ${n('guess')} guesses, ${n('none')} with nothing. Tried ${spent.programs} programs, ${spent.edits} edited files.${note ? ` ${note}.` : ''}`);
console.log(`Now: node exam/check.mjs ${o.split} state/runs/${name}.answers.json ${name}`);
