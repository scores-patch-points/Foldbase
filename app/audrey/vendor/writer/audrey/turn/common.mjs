// What learn.mjs and solve.mjs share: where things are, one job in the sandbox, the tasks, the spending, the record.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { run } from './run.mjs';
import { countsWithout, without } from './writeout.mjs';

export const AUDREY = path.join(import.meta.dirname, '..');
export const SETTINGS = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'settings.json'), 'utf8'));
export const sha = (x) => createHash('sha256').update(x).digest('hex');
export const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
export const text = (x) => `${JSON.stringify(x, null, 1)}\n`;
const ORGANS = ['tongue', 'grow', 'doubt', 'weave', 'mend', 'turn'];
export const FILES = ['library', 'counts', 'passed', 'refused', 'voids', 'answers-TRAIN', 'spent'];

/** --name value, or --name alone. */
export function options(argv, known) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].replace(/^--/, '');
    if (!argv[i].startsWith('--') || !known.includes(name)) throw new Error(`not an option: ${argv[i]}. There are: ${known.map((k) => `--${k}`).join(' ')}`);
    o[name] = argv[i + 1] === undefined || argv[i + 1].startsWith('--') ? true : argv[++i];
  }
  return o;
}
export const number = (x, name) => { const n = Number(x); if (!Number.isInteger(n) || n < 0) throw new Error(`--${name} is a whole number, not ${x}`); return n; };

/** Every file of the organs, at the path it has in the sandbox. `organs`: another folder of organs, for tests with stand-ins; what it lacks is taken from here. */
export function bundle(organs = AUDREY) {
  const files = {};
  const walk = (dir, to) => { for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) { if (e.isDirectory()) { if (e.name !== 'test' && !e.name.startsWith('.')) walk(path.join(dir, e.name), `${to}/${e.name}`); } else if (/\.(mjs|cjs|js|json)$/.test(e.name)) files[`${to}/${e.name}`] = fs.readFileSync(path.join(dir, e.name), 'utf8'); } };
  for (const o of ORGANS) { const own = path.join(organs, o), dir = o === 'turn' || !fs.existsSync(own) ? path.join(AUDREY, o) : own; if (fs.existsSync(dir)) walk(dir, `audrey/${o}`); }
  return files;
}
/** The TypeScript package's parser, for mending files: handed in by AUDREY_TS (its folder). It reads code and runs none. */
export function parser() {
  const dir = process.env.AUDREY_TS;
  if (!dir) { console.error('Repairs have no parser: AUDREY_TS (the folder of the `typescript` package) is not set.'); return {}; }
  return Object.fromEntries(['package.json', 'lib/typescript.js'].map((f) => [`audrey/vendor/typescript/${f}`, fs.readFileSync(path.join(dir, f), 'utf8')]));
}
export const hashes = (files) => Object.fromEntries(Object.entries(files).map(([f, t]) => [f, sha(t)]));

/** The open tasks. HELD only from the file that the examiner's own opening writes; the seal itself is never touched. */
export function tasksOf(split, exam) {
  if (split === 'TRAIN' || split === 'DEV') return readJson(path.join(exam, 'tasks', `${split}.json`));
  if (split !== 'HELD') throw new Error('the split is TRAIN, DEV or HELD');
  const open = path.join(exam, '.work', 'held-tasks.json');
  if (!fs.existsSync(open)) throw new Error('HELD is refused: it is sealed, and only the final examiner opens it (exam/open-held.mjs)');
  return readJson(open);
}

/** One worker. A finished job is kept under the hash of everything it was given, so that a run that was stopped goes on where it was. */
export function worker({ files, forRepairs = {}, work, keep = true, memory = 1500 }) {
  if (os.getPriority() < 15) os.setPriority(15);
  const code = sha(text(hashes({ ...files, ...forRepairs })));
  return async (job, seconds) => {
    const input = JSON.stringify(job), kept = path.join(work, 'kept', `${sha(code + input)}.json`);
    if (keep && fs.existsSync(kept)) return { ...readJson(kept), kept: true };
    let r;
    for (let go = 1; go <= 2; go++) { // ended from outside or by the clock: once more, since a clock may not decide an answer
      r = await run({ ...files, ...(job.task?.kind === 'repair' ? forRepairs : {}), 'job.json': input }, ['--experimental-vm-modules', '--no-warnings', 'audrey/turn/worker.mjs'], { seconds, memory });
      if (r.status === 0) break;
      if (r.err) console.error(r.err.split('\n').slice(0, 6).join('\n'));
    }
    if (r.timedOut || r.signal || r.status === 137 || r.status === 126 || r.status === 125) throw new Error(`stopped by ${r.timedOut ? 'the clock' : 'something outside'} (${job.do} ${job.task?.id ?? ''}). Nothing was written: a clock may not decide an answer. What was finished is kept; run it again.`);
    if (r.status !== 0 && job.do !== 'solve') throw new Error(`${job.do} ended with ${r.status}: ${r.err.slice(0, 1500)}`);
    const said = r.err.split('\n').find((l) => /^\S*Error|heap/.test(l))?.replaceAll(/\S*\/(audrey\/)/g, '$1').slice(0, 200) ?? '';
    const out = r.status === 0 ? JSON.parse(r.out) : { status: 'none', text: null, fns: [], tried: 0, edits: 0, acts: [], fault: `the solver broke (${r.status}): ${said}` };
    if (keep) { fs.mkdirSync(path.dirname(kept), { recursive: true }); fs.writeFileSync(`${kept}.part`, JSON.stringify({ ...out, acts: undefined })); fs.renameSync(`${kept}.part`, kept); }
    return out;
  };
}

/** Solve every task of a list with one arm. -> { answers, said, spent } */
export async function solveAll({ tasks, ask, log, job, refused = {}, seconds, quiet }) {
  const answers = {}, said = {}, spent = { programs: 0, edits: 0 }, solved = {};
  for (const task of tasks) {
    const t0 = performance.now(), r = await ask({ do: 'solve', task, ...job, refused: refused[task.id] ?? [] }, seconds);
    if (r.text) answers[task.id] = r.text;
    said[task.id] = { status: r.status, ...(r.atMargin ? { atMargin: r.atMargin } : {}), ...(r.other ? { other: true } : {}), ...(r.fault ? { fault: r.fault } : {}), tried: r.tried, edits: r.edits, fns: r.fns.map(({ text: _, ...f }) => f) };
    solved[task.id] = r; spent.programs += r.tried; spent.edits += r.edits;
    if (!r.kept) await log?.(task, r.acts ?? [], r);
    if (!quiet) console.error(`${task.id} ${r.fault ?? r.status} ${r.tried + r.edits}${r.kept ? ' (kept)' : ` ${((performance.now() - t0) / 1000).toFixed(1)} s`}`);
  }
  return { answers, said, spent, solved };
}

/** A generation read back, and which of its files are not as they were written. */
export function load(state, n) {
  const dir = path.join(state, `gen-${n}`);
  if (!fs.existsSync(path.join(dir, 'inputs.json'))) throw new Error(`there is no generation ${n} yet: run it first`);
  const raw = Object.fromEntries([...FILES, 'inputs'].map((f) => [f, fs.readFileSync(path.join(dir, `${f}.json`), 'utf8')])), s = Object.fromEntries(Object.entries(raw).map(([f, t]) => [f, JSON.parse(t)]));
  s.hashes = hashes(raw); s.altered = FILES.filter((f) => s.inputs.wrote[f] !== s.hashes[f]);
  return s;
}
/** The library and counts of an arm that is a changed form of a generation's own. */
export function lessPieces(lib, counts, names) { return { lib: without(lib, names), counts: countsWithout(counts, names) }; }

/** The acts, on a throwaway Pharos log: only if Pharos is handed in (PHAROS_LIB, its lib/pharos.mjs). The log is a record, never an input. */
export async function openLog(work, name) {
  if (!process.env.PHAROS_LIB) { console.error('The acts are not written down: PHAROS_LIB is not set.'); return null; }
  for (const v of ['PHAROS', 'PHAROS_MEMBERS']) if (process.env[v]) throw new Error(`${v} is set: unset it, or these acts could reach another log`);
  const pharos = await import(pathToFileURL(process.env.PHAROS_LIB).href), dir = path.join(work, 'log', name);
  const h = pharos.open('audrey-learn', { writer: 'audrey', dir, members: false });
  const kindOf = (op, depth) => `audrey-${op.toLowerCase()}-${depth.toLowerCase()}`;
  let n = pharos.entries(h).length;
  const put = (op, depth, body, of = []) => {
    const kind = kindOf(op, depth), cell = `${op}·${depth}`;
    if (!pharos.hasKind(h, kind)) pharos.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${kind}`, body: { name: kind, cell } });
    return pharos.weaveUnchained(h, { cell, kind, addr: `turn:${name}:${n++}`, body: JSON.parse(JSON.stringify(body)), of }).id;
  };
  /** A verdict with nothing said before it is not written as one: its DEF must be there. */
  const task = async (t, acts, r) => {
    const def = put('DEF', 'Pattern', { task: t.id, want: 'a program that gives the shown answer for every shown example', check: 'equals' }), ids = [];
    for (const a of acts) {
      const of = a.of === undefined ? [] : [a.of].flat().map((i) => ids[i]).filter(Boolean);
      ids.push(a.op === 'EVA' && !of.length ? put('EVA', a.depth ?? 'Figure', { task: t.id, fn: a.fn, ...a.body }, [def]) : put(a.op, a.depth ?? 'Figure', { task: t.id, fn: a.fn, ...a.body }, of));
    }
    put('EVA', 'Pattern', { task: t.id, status: r.status, fault: r.fault }, [def]);
  };
  return { put, task };
}
