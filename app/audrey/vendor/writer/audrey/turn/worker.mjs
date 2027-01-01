// Runs inside the sandbox. job.json says what to do: solve one task, learn, cut at random, or count. The answer is one
// line of JSON. Every program of hers that runs, runs here. No clock is read.
import fs from 'node:fs';
import { loadSource } from './load.mjs';
import { same } from './same.mjs';
import { byName, inFull, writeOut } from './writeout.mjs';

const organ = async (name) => { for (const f of [`../${name}/${name}.mjs`, `../${name}/index.mjs`]) { const at = new URL(f, import.meta.url); if (fs.existsSync(at)) return import(at.href); } return null; };
const need = async (name) => { const o = await organ(name); if (!o) throw new Error(`the organ ${name} is not there`); return o; };
const job = JSON.parse(fs.readFileSync('job.json', 'utf8'));
const MOST_ACTS = 4000;

/** Does the printed code do on the shown examples what it was worked out to do? Read by the exam's own loader. */
const does = (texts, fn) => { try { const call = loadSource(texts.join('\n'), [fn.name]); return fn.visible.every((c) => same(call(fn.name, c.args), c.want)); } catch { return false; } };

async function solveFunctions({ task, arm, lib, counts, refused = [], budget, margin, margins, seed, useBack }) {
  const tongue = await need('tongue'), doubt = await need('doubt'), grow = arm === 'random' ? await import('./random.mjs') : await need('grow');
  const pieces = byName(lib), full = (body) => JSON.stringify(writeOut(body, pieces));
  const alone = task.fns.length === 1, helpers = {}, texts = [], fns = [], acts = [], grownAll = [];
  const no = alone ? refused.map((r) => r[task.fns[0].name]).filter(Boolean) : [];
  let tried = 0;
  for (const fn of task.fns) {
    const signs = tongue.signs(fn, task.say), more = { helpers, signs, counts };
    const grown = await grow.solve(fn, { lib, counts, signs, helpers, refused: no, budget, seed, useBack });
    tried += grown.tried;
    for (const a of grown.acts ?? []) if (acts.length < MOST_ACTS) acts.push({ ...a, fn: fn.name });
    if (no.length) grown.fits = unlike(grown.fits, no, { tongue, fn, lib, helpers, seed, full });
    const j = await doubt.judge(fn, grown, { lib, margin, seed, ...more });
    const row = { name: fn.name, status: j.status, tried: grown.tried, fits: grown.fits.length, how: grown.fits[0]?.how, ask: j.ask, why: j.why, lacking: j.lacking };
    if (margins) { row.atMargin = {}; for (const m of margins) row.atMargin[m] = (await doubt.judge(fn, grown, { lib, margin: m, seed, ...more })).status; }
    if (j.program && j.status !== 'none') {
      const text = tongue.print(j.program, fn.name, lib, { helpers });
      if (does([...texts, text], fn)) { row.program = j.program; row.text = text; texts.push(text); helpers[fn.name] = j.program; } // an earlier function that fits may be used by the later ones
      else { row.status = 'none'; row.fault = 'what she wrote does not do on the examples what she worked out'; row.text = text; }
    }
    fns.push(row); grownAll.push(grown);
  }
  let whole = fns.every((f) => f.program), other = false;
  if (whole && !alone && refused.some((r) => fns.every((f) => r[f.name] && JSON.stringify(r[f.name]) === full(f.program.body)))) { // the same set was marked wrong before: the next set that fits
    const set = nextSet(task, grownAll, refused, { tongue, lib, full });
    other = true; whole = !!set;
    if (set) set.forEach((s, i) => { fns[i].program = s.program; fns[i].text = s.text; if (s.changed) fns[i].how = s.how; });
    fns.forEach((f) => { if (f.status === 'offer') f.status = 'guess'; });
  }
  const status = !whole ? 'none' : fns.every((f) => f.status === 'offer') ? 'offer' : 'guess';
  const source = whole ? fns.map((f) => f.text).join('\n') : null;
  const atMargin = margins && Object.fromEntries(margins.map((m) => [m, !whole ? 'none' : fns.every((f) => f.atMargin[m] === 'offer') ? 'offer' : 'guess']));
  const text = source && task.kind === 'addition' ? `${task.files[task.edit]}\n${source}\nexport { ${task.fns.map((f) => f.name).join(', ')} };\n` : source;
  return { status, text, atMargin, other: other || undefined, fns, tried, edits: 0, acts };
}
/** Leave out what was marked wrong, and, if anything else is left, what does the same as it on the shown and on fresh inputs. */
function unlike(fits, no, { tongue, fn, lib, helpers, seed, full }) {
  const said = new Set(no.map((b) => JSON.stringify(b))), left = fits.filter((f) => !said.has(full(f.program.body)));
  let inputs; try { inputs = tongue.fresh(fn, seed); } catch { return left; }
  const does = (body) => JSON.stringify(inputs.map((args) => { try { const v = tongue.run(body, args, lib, helpers); return v === tongue.BAD ? 'BAD' : v; } catch { return 'BAD'; } }));
  const marks = new Set(no.map(does)), others = left.filter((f) => !marks.has(does(f.program.body)));
  return others.length ? others : left;
}
/** For a program of several functions: the first set of fits, cheapest ranks first, that holds and was not refused. */
function nextSet(task, grown, refused, { tongue, lib, full }) {
  const lists = grown.map((g) => g.fits.slice(0, 6)), sets = [];
  const go = (i, pick, sum) => { if (i === lists.length) { sets.push({ pick, sum }); return; } lists[i].forEach((_, r) => go(i + 1, [...pick, r], sum + r)); };
  go(0, [], 0);
  sets.sort((a, b) => a.sum - b.sum || (a.pick.join() < b.pick.join() ? -1 : 1));
  for (const { pick } of sets.slice(0, 200)) {
    const programs = pick.map((r, i) => lists[i][r].program);
    if (refused.some((r) => programs.every((p, i) => JSON.stringify(r[task.fns[i].name]) === full(p.body)))) continue;
    const all = Object.fromEntries(programs.map((p, i) => [task.fns[i].name, p])), texts = programs.map((p, i) => tongue.print(p, task.fns[i].name, lib, { helpers: all }));
    if (task.fns.every((fn, i) => does(texts.slice(0, i + 1), fn))) return programs.map((program, i) => ({ program, text: texts[i], how: lists[i][pick[i]].how, changed: pick[i] > 0 }));
  }
  return null;
}
async function solveRepair({ task, arm, lib, counts, edits, seed, refused = [] }) {
  const mend = await organ('mend'), go = arm === 'random' ? mend?.mendAtRandom : mend?.mend;
  if (!go) return { status: 'none', text: null, fns: [], tried: 0, edits: 0, acts: [], fault: arm === 'random' && mend ? 'mend has no random control' : 'the organ mend is not there' };
  const r = await go(task, { lib, counts, budget: edits, seed, refused });
  return { status: r.text ? r.status : 'none', text: r.text ?? null, fns: [{ name: task.fns[0].name, status: r.text ? r.status : 'none', tried: r.tried, lacking: r.lacking }], tried: 0, edits: r.tried, acts: (r.acts ?? []).slice(0, MOST_ACTS) };
}
/** Each passed task once, in the way that is cheapest to say with this library at equal odds; the earliest of equals. */
async function answersFrom(passed, lib) {
  const { bits } = await need('tongue'), out = [];
  for (const id of Object.keys(passed).sort()) {
    let best = null;
    for (const way of passed[id]) { const cost = way.fns.reduce((s, f) => s + bits(f.program, lib, null, { helpers: Object.fromEntries(way.fns.map((x) => [x.fn, x.program])) }), 0); if (!best || cost < best.cost) best = { cost, way }; }
    const helpers = Object.fromEntries(best.way.fns.map((f) => [f.fn, f.program]));
    best.way.fns.forEach((f, i) => out.push({ id, fn: f.fn, program: f.program, helpers: Object.fromEntries(Object.entries(helpers).slice(0, i)) }));
  }
  return out;
}
const DO = {
  solve: (j) => (j.task.kind === 'repair' ? solveRepair(j) : solveFunctions(j)),
  start: async () => { const t = await need('tongue'); return { hash: t.START.start, pieces: t.PIECES.length, constants: t.CONSTS.length }; },
  learn: async ({ passed, lib, barred, seed }) => {
    const weave = await need('weave'), answers = await answersFrom(passed, lib);
    if (!answers.length) return { lib, counts: {}, added: [], dropped: [], bitsBefore: 0, bitsAfter: 0, tried: 0, answers: 0 };
    const r = await weave.learn({ answers, lib, seed, barred });
    return { ...r, answers: answers.length };
  },
  cut: async ({ passed, lib, like, seed }) => {
    const weave = await need('weave'), start = { ...like, learned: [] }, answers = (await answersFrom(passed, lib)).map((a) => ({ ...a, program: inFull(a.program, byName(lib)), helpers: Object.fromEntries(Object.entries(a.helpers).map(([n, p]) => [n, inFull(p, byName(lib))])) }));
    const cut = await weave.cutAtRandom({ answers, lib: start, like, seed });
    return { lib: cut, counts: weave.countsOf ? await weave.countsOf({ answers, lib: cut }) : {}, counted: !!weave.countsOf };
  },
};
const out = await DO[job.do](job);
process.stdout.write(`${JSON.stringify(out, (k, v) => (typeof v === 'number' && !Number.isFinite(v) ? null : typeof v === 'symbol' ? 'BAD' : v))}\n`);
