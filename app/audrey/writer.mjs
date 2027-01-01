// writer.mjs: the connector to the code writer that `nexus/coding` owns (examples in, source out).
// DOES: infers the types from the examples, builds their task, asks their worker (turn/worker.mjs, unchanged,
// a dated copy in vendor/writer/, see copies.json at the top of the repo) in THEIR sandbox (turn/run.mjs: no network, no
// home folder, whole process group killed), and returns {status:'offer'|'guess'|'none', source, lacking}.
// Uses the newest state/gen-N of theirs if there is one that matches the copied starting pieces, else
// generation 0 (starting pieces only), and says which. AUDREY_WRITER_STATE names another state folder; 'none'
// (no such folder) pins generation 0.
// Does NOT: write programs itself, edit a repo, learn, mend files, or write outside the system temp folder.
// The budget is a count of programs. The clock is only a safety stop: it gives notMeasured, never "cannot".
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { run } from './vendor/writer/audrey/turn/run.mjs';

export const VENDOR = path.join(import.meta.dirname, 'vendor', 'writer');
export const THEIR_STATE = path.join(import.meta.dirname, 'state');   // none ships: generation 0, the starting pieces only
const DEFAULTS = JSON.parse(fs.readFileSync(path.join(VENDOR, 'audrey', 'turn', 'settings.json'), 'utf8')); // theirs: budget 500000, margin 8

const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
let bundled = null;
/** every module of the copy, at the path it has in the sandbox */
function bundle() {
  if (bundled) return bundled;
  const files = {};
  const walk = (dir) => { for (const e of fs.readdirSync(path.join(VENDOR, dir), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) { if (e.isDirectory()) { if (e.name !== 'test') walk(`${dir}/${e.name}`); } else if (/\.(mjs|json)$/.test(e.name)) files[`${dir}/${e.name}`] = fs.readFileSync(path.join(VENDOR, dir, e.name), 'utf8'); } };
  walk('audrey');
  return (bundled = files);
}

// ---- types -------------------------------------------------------------------------------------
const sortOf = (v) => {
  if (typeof v === 'string') return 'str';
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'number') return Number.isFinite(v) && !Object.is(v, -0) ? 'num' : null;
  if (Array.isArray(v)) return 'list';
  return v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype ? 'obj' : null;
};
const plain = (v) => { const s = sortOf(v); return s === 'list' ? v.every(plain) : s === 'obj' ? Object.values(v).every(plain) : s !== null; };
/** The one type of these values as the exam writes it ('num', 'str[]', 'obj'), or null if they have none. */
export function typeOfAll(values) {
  if (!values.length || !values.every(plain)) return null;
  const sorts = new Set(values.map(sortOf));
  if (sorts.size !== 1) return null;
  const [s] = sorts;
  if (s !== 'list') return s;
  const inner = typeOfAll(values.flat(1));
  return inner && `${inner}[]`;
}

/** -> { task } or { lacking }. Their language has no null, undefined, NaN, functions or mixed types. */
export function buildTask({ name, params, examples, say = '' }) {
  if (!params.length) return { lacking: 'no parameters: nothing to work from' };
  if (!examples.length) return { lacking: 'no examples' };
  if (examples.some((e) => e.args.length !== params.length)) return { lacking: `an example does not give exactly ${params.length} argument(s)` };
  const typed = [];
  for (let i = 0; i < params.length; i++) {
    const t = typeOfAll(examples.map((e) => e.args[i]));
    if (!t) return { lacking: `no one type for ${params[i]} (mixed, only empty lists, or a value their language has not got)` };
    typed.push([params[i], t]);
  }
  const ret = typeOfAll(examples.map((e) => e.want));
  if (!ret) return { lacking: 'no one type for the result (mixed, only empty lists, or a value their language has not got)' };
  return { task: { id: `shell-${name}`, kind: 'function', say, fns: [{ name, params: typed, ret, visible: examples.map(({ args, want }) => ({ args, want })) }] } };
}

// ---- asking ------------------------------------------------------------------------------------
async function ask(job, { seconds, memory, runner, extra = {}, entry = 'audrey/turn/worker.mjs' }) {
  const r = await runner({ ...bundle(), ...extra, 'job.json': JSON.stringify(job) }, ['--experimental-vm-modules', '--no-warnings', entry], { seconds, memory });
  if (r.status === 0) { try { return { out: JSON.parse(r.out) }; } catch { return { fault: 'the writer did not answer in JSON' }; } }
  if (r.timedOut || r.signal || [125, 126, 137].includes(r.status)) return { notMeasured: true, fault: `stopped by ${r.timedOut ? 'the clock' : 'something outside'}` };
  return { fault: `the writer broke (${r.status}): ${(r.err ?? '').split('\n').find((l) => /Error|heap/.test(l))?.slice(0, 200) ?? ''}` };
}

/** Their newest written generation that fits the copied pieces, or generation 0. */
async function generationOf(stateDir, opts) {
  const zero = (why) => ({ generation: 0, why, lib: { start: null, learned: [] }, counts: {} });
  let ns = [];
  try { ns = fs.readdirSync(stateDir).map((d) => /^gen-(\d+)$/.exec(d)?.[1]).filter(Boolean).map(Number).sort((a, b) => b - a); } catch { /* no state folder */ }
  if (!ns.length) return zero('no written generation: starting pieces only');
  const start = await ask({ do: 'start' }, opts);
  if (!start.out) return zero(`generation not read: ${start.fault}`);
  for (const n of ns) {
    try {
      const read = (f) => fs.readFileSync(path.join(stateDir, `gen-${n}`, `${f}.json`), 'utf8');
      const lib = read('library'), counts = read('counts'); read('inputs'); // inputs.json is written with the rest: a whole generation
      if (JSON.parse(lib).start === start.out.hash) return { generation: n, why: `their state/gen-${n} (library sha256 ${sha(lib).slice(0, 12)})`, lib: JSON.parse(lib), counts: JSON.parse(counts) };
    } catch { /* half written or unreadable: try the one before */ }
  }
  return zero('their generations are for other starting pieces than the copy: starting pieces only');
}

// prints their program again with the caller's parameter names, by their own printer, in the sandbox
const NAMED = `import fs from 'node:fs'; import { print } from './audrey/tongue/tongue.mjs';
const j = JSON.parse(fs.readFileSync('job.json', 'utf8'));
process.stdout.write(JSON.stringify({ text: print(j.program, j.name, j.lib, { names: j.names }) }));`;

const known = new Map();
/**
 * write({ name, params: [names], examples: [{ args, want }] }, options)
 *  -> { status: 'offer'|'guess'|'none', source: 'function name(params) {...}'|null, lacking: string|object|null,
 *       why, tried, generation, generationWhy, notMeasured? }
 */
export async function write(what, { seed = 7, budget = DEFAULTS.budget, margin = DEFAULTS.margin, seconds = 900, memory = 1500, stateDir = process.env.AUDREY_WRITER_STATE ?? THEIR_STATE, runner = run } = {}) {
  const none = (lacking, more = {}) => ({ status: 'none', source: null, lacking, why: null, tried: 0, generation: null, generationWhy: null, ...more });
  const built = buildTask(what);
  if (!built.task) return none(built.lacking);
  const opts = { seconds, memory, runner };
  const gen = await generationOf(stateDir, opts), at = { generation: gen.generation, generationWhy: gen.why };
  const job = { do: 'solve', task: built.task, arm: 'learned', lib: gen.lib, counts: gen.counts, budget, edits: 0, margin, seed, useBack: true, refused: [] };
  const key = runner === run ? sha(JSON.stringify(job)) : null; // the same job gives the same answer
  if (key && known.has(key)) return { ...known.get(key), ...at };
  const got = await ask(job, opts);
  if (!got.out) return none(got.fault, { ...at, notMeasured: !!got.notMeasured });
  const row = got.out.fns?.[0] ?? {};
  let source = got.out.status === 'none' ? null : row.text ?? null;
  if (source && what.params.some((p, i) => p !== 'abcdefgh'[i])) {
    const named = await ask({ program: row.program, name: what.name, names: what.params, lib: gen.lib }, { ...opts, extra: { 'named.mjs': NAMED }, entry: 'named.mjs' });
    if (!named.out) return none(`the writer's program could not be printed with these names: ${named.fault}`, { ...at, tried: got.out.tried, notMeasured: !!named.notMeasured });
    source = named.out.text;
  }
  const result = { status: source ? got.out.status : 'none', source, lacking: row.lacking ?? (source ? null : row.fault ?? got.out.fault ?? 'they did not say'), why: row.why?.words ?? null, tried: got.out.tried ?? 0, ...at };
  if (key && !got.out.fault) known.set(key, result);
  return result;
}
