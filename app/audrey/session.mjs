// A session: one piece of work on a person's repo, and its one append-only log (sessions/NNNN.jsonl).
//   fix      run the loop on a copy; hand back the diff, what was done, what was not, and what is missing
//   add      write the examples as a new test file in the copy, then the same loop
//   apply    write a session's result to the repo: only if more tests pass, no test was edited, and the files
//            are still as they were read. What undo needs is on the log before anything is written.
//   undo     put the files back, if they are still as this left them
//   why      walk a session's log in plain words      again   rerun it and say whether the edits came out the same
// The proposers, none of which uses a language model, in this order: mechanical, constant, writer (the
// code writer nexus/coding owns, through propose/writer.mjs; left out when that file is not there or does not
// load), weave, token, search, arity, constantGuess, writerGuess (what the writer itself does not trust).
// The writer is held to the same price as the search: no function is written from fewer than 2 examples, and
// no body with code in it is replaced on fewer than 3. AUDREY_WRITER=off leaves it out.
// Does NOT: commit, touch git, install anything, edit a test, or write anywhere but the repo it was told to and
// its own sessions folder. "All tests pass" is said only of a last run that showed it.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { runAgent, replay } from './agent.mjs';
import { readLog } from './log.mjs';
import { repoFiles, looksLikeTest } from './tools.mjs';
import { unifiedAll } from './diff.mjs';
import { namedFunctions } from './guard.mjs';
import { findRivals, show } from './rivals.mjs';
import { ts } from './threads.mjs';
import { pathToFileURL } from 'node:url';
import { literal, examples, testTexts } from './propose/common.mjs';
import { mechanical } from './propose/mechanical.mjs';
import { constant, constantGuess } from './propose/constant.mjs';
import { arity } from './propose/arity.mjs';
import { token } from './propose/token.mjs';
import searchAll from './propose/search.mjs';
import weave from './propose/weave.mjs';

export const SESSIONS = process.env.AUDREY_SESSIONS ?? path.join(import.meta.dirname, 'sessions');
export const LEAST = 3; // examples a body that already says something must be shown before the search may replace it
const sha = (t) => (t == null ? null : crypto.createHash('sha256').update(t).digest('hex'));

/**
 * The search, held to a price: something small fits three examples and is not the function. A body with real
 * code in it is replaced only when the tests show LEAST examples or more; an empty one needs two.
 */
export function carefulSearch(notes = { held: new Set(), offered: [] }) {
  async function search(ctx) {
    const out = [], offers = await searchAll(ctx);
    const tests = ctx.tools.list().filter((f) => ctx.tools.isTest(f)).map((file) => ({ file, text: ctx.tools.read(file) ?? '' }));
    for (const o of offers) {
      const text = ctx.tools.read(o.file), fn = namedFunctions(text, o.file).find((f) => f.name === o.target), need = !fn || fn.empty ? 2 : LEAST, have = examples(tests, o.target).length;
      if (have < need) { if (![...notes.held].some((h) => h.startsWith(`${o.target}: `))) notes.held.add(`${o.target}: the tests show ${have} plain example(s), and I want ${need} before I write it from examples. The first small thing that fits is  ${o.text.replace(/[{}]|return |;/g, '').trim().slice(0, 80)}  (not written)`); }
      else out.push(o);
    }
    for (const o of out) notes.offered.push({ ...o, base: ctx.tools.read(o.file) });
    return out;
  }
  return Object.assign(search, { notes });
}
/** The writer's proposers, if the connector is there and loads; otherwise why not. */
export async function loadWriter(file = path.join(import.meta.dirname, 'propose', 'writer.mjs')) {
  const none = (why) => ({ writer: null, guess: null, why });
  if (process.env.AUDREY_WRITER === 'off') return none('the writer is switched off (AUDREY_WRITER=off)');
  if (!fs.existsSync(file)) return none(`the writer is not connected: there is no ${path.basename(file)}`);
  try {
    const m = await import(pathToFileURL(file).href), writer = m.writer ?? m.default;
    return typeof writer === 'function' ? { writer, guess: m.writerGuess ?? null, why: null } : none('the writer is not connected: its file exports no proposer');
  } catch (e) { return none(`the writer could not be loaded: ${String(e.message).split('\n')[0].slice(0, 160)}`); }
}
export const WRITER = await loadWriter();

/** Ask `ask` only about functions the tests show enough examples of (the search's price, see carefulSearch). */
export function priced(ask, name) {
  return Object.assign(async (ctx) => {
    const tests = testTexts(ctx);
    const targets = ctx.targets.filter((t) => {
      const text = ctx.tools.read(t.file); if (text == null || !t.name) return false;
      const fn = namedFunctions(text, t.file).find((f) => f.name === t.name);
      return examples(tests, t.name).length >= (!fn || fn.empty ? 2 : LEAST);
    });
    return targets.length ? ask({ ...ctx, targets }) : [];
  }, { proposerName: name });
}

/**
 * THE DEFAULT ORDER, for the command and for the DEV scorer (tasks/score.mjs): mechanical, constant, writer,
 * weave, token, search; then arity, constantGuess and writerGuess, which have fixture tests behind them and no
 * DEV gain. DEV reason for arity coming late (results/base-dev.json, seed 1): placed second it took up to 40 or
 * more of the 80 runs on most tasks, built nothing, and its one kept edit was outside the blanked function.
 */
export const ORDER = ['mechanical', 'constant', 'writer', 'weave', 'token', 'search', 'arity', 'constantGuess', 'writerGuess'];
/** every proposer by name, priced as the command prices it; one that is missing (no writer) is left out */
export function named(names, { search = carefulSearch(), writer = WRITER.writer, writerGuess = writer === WRITER.writer ? WRITER.guess : null, random = null } = {}) {
  const all = { mechanical, arity, constant, writer: writer && priced(writer, 'writer'), weave, token, constantGuess, search, writerGuess: writerGuess && priced(writerGuess, 'writerGuess'), random };
  for (const n of names) if (!(n in all)) throw new Error(`no proposer called ${n}`);
  return names.map((n) => all[n]).filter(Boolean);
}

/** The proposers in order. `on` { name, file }: when one function is being added, only that one is worked on. */
export function proposers({ search = carefulSearch(), on = null, writer = WRITER.writer, writerGuess = writer === WRITER.writer ? WRITER.guess : null } = {}) {
  const [first, ...all] = named(ORDER, { search, writer, writerGuess });
  if (!on) return [first, ...all];
  return [first, ...all.map((p) => Object.assign((ctx) => p({ ...ctx, targets: ctx.targets.filter((t) => t.name === on.name && t.file === on.file) }), { proposerName: p.proposerName ?? p.name }))];
}

// ---- the session's log -------------------------------------------------------------------------
const logs = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^\d{4,}\.jsonl$/.test(f)).sort((a, b) => parseInt(a) - parseInt(b)) : []);
export function newSession(dir = SESSIONS) {
  fs.mkdirSync(dir, { recursive: true });
  for (let n = (parseInt(logs(dir).at(-1) ?? '0') || 0) + 1; ; n++) { const file = path.join(dir, `${String(n).padStart(4, '0')}.jsonl`); try { fs.closeSync(fs.openSync(file, 'wx')); return file; } catch (e) { if (e.code !== 'EEXIST') throw e; } }
}
export function openSession(id = null, dir = SESSIONS) {
  const all = logs(dir), pick = id == null ? all.at(-1) : all.find((f) => parseInt(f) === Number(id));
  if (!pick) throw new Error(id == null ? 'there is no session yet' : `there is no session ${id}`);
  return path.join(dir, pick);
}
const linesOf = (file) => readLog(file).at(-1) ?? [];
function note(file, cell, expected, did, happened) {
  const n = (linesOf(file).at(-1)?.n ?? -1) + 1;
  fs.appendFileSync(file, JSON.stringify({ n, cell, expected, did, happened }) + '\n');
}

// ---- fix and add -------------------------------------------------------------------------------
async function work({ repo, test = null, extra = null, aim = null, seed = 1, runs = 120, sessions = SESSIONS, goal, name = null, file = null, examples: given = null }) {
  repo = path.resolve(repo);
  if (!fs.existsSync(repo) || !fs.statSync(repo).isDirectory()) throw new Error(`no such folder: ${repo}`);
  const log = newSession(sessions), notes = { held: new Set(), offered: [] };
  let r;
  try { r = await runAgent({ repo, testCommand: test, extra, aim, modules: true, seed, budget: { runs }, proposers: proposers({ search: carefulSearch(notes), on: name ? { name, file } : null }), log }); }
  catch (e) { if (!fs.statSync(log).size) fs.rmSync(log); throw e; }
  const after = { ...(r.changed ?? {}), ...(extra ?? {}) }, before = { ...r.before };
  for (const f of Object.keys(extra ?? {})) before[f] = null;
  const texts = new Map(repoFiles(repo).filter((f) => looksLikeTest(f) || r.plan.files.includes(f)).filter((f) => /\.[cm]?js$/.test(f)).map((f) => [f, fs.readFileSync(path.join(repo, f), 'utf8')]));
  for (const [f, t] of Object.entries(extra ?? {})) texts.set(f, t);
  const tests = [...texts].map(([file, text]) => ({ file, text }));
  const s = { ...r, id: path.basename(log, '.jsonl'), logFile: log, repo, goal, name, file, examples: given, extra, before, after, gained: r.end.pass - r.start.pass, stubs: stubsIn(r, tests), doubts: [] };
  for (const k of r.kept.filter((x) => x.proposer === 'search')) {
    const o = notes.offered.find((x) => x.file === k.edit.file && x.start === k.edit.start && x.end === k.edit.end && x.text === k.edit.text); if (!o) continue;
    const exs = examples(tests, o.target), rival = findRivals({ repo, extra, modules: true, changed: r.changed, exs, name: o.target, file: o.file, base: o.base, offers: notes.offered.filter((x) => x.base === o.base), kept: k.edit });
    s.doubts.push({ name: o.target, examples: exs.length, ...rival });
  }
  s.written = r.kept.filter((x) => /^writer/.test(x.proposer)).map((x) => ({ why: x.edit.why ?? 'a function body', guess: x.proposer === 'writerGuess' }));
  s.writerOut = WRITER.writer ? null : WRITER.why;
  const used = new Set(r.failing.flatMap((f) => (texts.get(f.file) ?? '').split('\n').slice(Math.max(0, (f.line ?? 1) - 1)).join('\n').split(/\n(?=(?:test|it|describe)\()/)[0].match(/[A-Za-z_$][\w$]*/g) ?? []));
  const inTest = (h) => { const n = h.split(':')[0]; return used.has(n); };
  s.held = r.ok ? [] : [...notes.held].filter(inTest);
  s.diff = Object.keys(r.changed).length ? unifiedAll(before, after) : '';
  s.missing2 = whatIsMissing(s, tests);
  s.writable = writable(s);
  note(log, 'REC', 'the person is told only what the last run showed', { goal, repo, ...(name ? { name, file } : {}) },
    { gained: s.gained, green: r.ok, stubs: s.stubs.map((x) => x.name), doubts: s.doubts, missing: s.missing2, writable: s.writable.ok, ...(s.writable.ok ? {} : { because: s.writable.why }), before, after });
  return s;
}
export const fix = (opts) => work({ ...opts, goal: 'fix' });

/** 'fn(1, 2) => 3' -> { name, args: 'text', want: 'text' }. Both sides must be plain values. */
export function readExample(line, name = null) {
  const src = ts.createSourceFile('e.mjs', `(${line})`, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  void src;
  const open = line.indexOf('('), fn = line.slice(0, open).trim();
  const bad = (why) => { throw new Error(`cannot read the example "${line}": ${why}. Write it as  ${name ?? 'fn'}(1, 2) => 3`); };
  if (open < 0 || !/^[A-Za-z_$][\w$]*$/.test(fn)) bad('it must start with the function name and its arguments');
  if (name && fn !== name) bad(`it calls ${fn}, not ${name}`);
  for (let at = line.indexOf('=>'); at >= 0; at = line.indexOf('=>', at + 1)) {
    const value = (text) => { const f = ts.createSourceFile('e.mjs', `(${text}\n)`, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS), s = f.statements[0]; return f.parseDiagnostics.length || f.statements.length !== 1 || !ts.isExpressionStatement(s) || !ts.isParenthesizedExpression(s.expression) ? null : s.expression.expression; };
    const call = value(line.slice(0, at)), want = value(line.slice(at + 2));
    if (!call || !want || !ts.isCallExpression(call) || call.expression.getText() !== fn) continue;
    const NONE = literal(call);
    if ([...call.arguments, want].some((n) => literal(n) === NONE)) bad('only plain values can be used (numbers, text, true, false, null, undefined, lists, objects)');
    return { name: fn, args: call.arguments.map((a) => a.getText()).join(', '), want: want.getText(), count: call.arguments.length };
  }
  return bad('there is no "=> value" after the call');
}

/** The test file for the examples: one test each, so that part of the way can be seen. */
export function examplesTest(name, spec, exs) {
  return `// Examples of ${name}, as they were given.\nimport test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { ${name} } from '${spec}';\n\n`
    + exs.map((e) => `test(${JSON.stringify(`${name}(${e.args}) => ${e.want}`)}, () => {\n  assert.deepEqual(${name}(${e.args}), ${e.want});\n});\n`).join('\n');
}
const RESERVED = new Set('arguments await break case catch class const continue debugger default delete do else enum eval export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield'.split(' '));
export async function add({ repo, file, name, example = [], ...opts }) {
  if (!file || !name) throw new Error('add needs --file and --name');
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) throw new Error(`not a function name: ${name}`);
  if (RESERVED.has(name)) throw new Error(`"${name}" is a reserved word in JavaScript; a function cannot be called that`);
  file = path.posix.normalize(file.split(path.sep).join('/'));
  if (path.isAbsolute(file) || file.startsWith('..')) throw new Error(`--file must be inside the repo: ${file}`);
  if (!/\.[cm]?js$/.test(file)) throw new Error(`I write .js, .mjs and .cjs files, not ${file}`);
  if (looksLikeTest(file)) throw new Error(`${file} looks like a test file; I do not write functions into tests`);
  if (!example.length) throw new Error(`add needs examples: --example '${name}(1, 2) => 3', three or more if you can`);
  const exs = [...new Map(example.map((e) => readExample(e, name)).map((e) => [`${e.args}`, e])).values()];
  if (exs.length < example.length) { const all = example.map((e) => readExample(e, name)); for (const a of all) if (exs.find((e) => e.args === a.args).want !== a.want) throw new Error(`two examples give ${name}(${a.args}) different answers`); }
  const files = repoFiles(repo), homes = files.filter((f) => /\.[cm]?js$/.test(f) && looksLikeTest(f.split('/').pop())).map((f) => path.posix.dirname(f));
  const dir = homes.sort((a, b) => a.length - b.length || (a < b ? -1 : 1))[0] ?? 'test';
  let where; for (let i = 1; ; i++) { where = path.posix.join(dir, `${name}.examples${i > 1 ? i : ''}.test.mjs`); if (!files.includes(where) && !fs.existsSync(path.join(repo, where))) break; }
  const rel = path.posix.relative(dir, file), extra = { [where]: examplesTest(name, rel.startsWith('.') ? rel : `./${rel}`, exs) };
  const s = await work({ repo, ...opts, extra, aim: [where], goal: 'add', name, file, examples: exs });
  return Object.assign(s, { name, file, examples: exs, testFile: where });
}

// ---- what to say -------------------------------------------------------------------------------
function stubsIn(r, tests) {
  const out = [];
  for (const [file, text] of Object.entries(r.changed)) {
    if (text == null || !/\.[cm]?js$/.test(file)) continue;
    const old = r.before[file] == null ? [] : namedFunctions(r.before[file], file).map((f) => f.name);
    for (const f of namedFunctions(text, file)) if (f.empty && !old.includes(f.name) && /\{\s*return undefined;\s*\}$/.test(f.text)) out.push({ file, name: f.name, examples: examples(tests, f.name).length });
    for (const m of text.matchAll(/^(?:export )?const ([\w$]+) = undefined;$/gm)) if (!(r.before[file] ?? '').includes(m[0])) out.push({ file, name: m[1], examples: 0, value: true });
    for (const m of text.matchAll(/^(?:export )?class ([\w$]+) \{\n  constructor\([^)]*\) \{\}\n\}$/gm)) if (!(r.before[file] ?? '').includes(m[0])) out.push({ file, name: m[1], examples: 0, cls: true });
  }
  return out;
}
const short = (t, n = 90) => { const one = String(t ?? '').split('\n').map((l) => l.trim()).filter(Boolean); return (one[0]?.endsWith(':') && one[1] ? `${one[0]} ${one[1]}` : one[0] ?? '').slice(0, n); };
const RUNNERS = new Set(['test', 'it', 'expect', 'describe', 'beforeEach', 'afterEach', 'beforeAll', 'afterAll', 'jest', 'vi']);
/** the file a "cannot find module" names, if it is in the person's folder as a link */
function linkedFile(repo, m) {
  const full = path.isAbsolute(m.spec) ? m.spec : m.from ? path.join(path.dirname(path.resolve(repo, m.from)), m.spec) : path.join(repo, m.spec);
  const rel = path.isAbsolute(m.spec) ? m.spec.replace(/^.*?\/repo\//, '') : path.relative(repo, full);
  try { return !rel.startsWith('..') && fs.lstatSync(path.join(repo, rel)).isSymbolicLink() ? rel : null; } catch { return null; }
}
function whatIsMissing(s, tests) {
  const out = [], say = (t) => { if (!out.includes(t)) out.push(t); };
  if (s.stopped === 'no-tests') { say('a test: I found no test file node can run. Name one with --test "node --test path/to/file.test.mjs", or use add with examples'); return out; }
  if (s.stopped === 'not-measured') { say('time: the tests did not finish on the first run, so nothing was measured. Try --test with fewer files, or a quieter machine'); return out; }
  if (s.goal === 'add' && !s.ok) say(s.examples.length < 2 ? `more examples of ${s.name}: I do not write a function from one; give two or more, three is better` : `a body for ${s.name}: nothing I can build or borrow fits all ${s.examples.length} example(s)`);
  for (const m of s.missing) {
    if (s.goal === 'add' && m.kind === 'module' && s.file.endsWith(m.spec.replace(/^(\.\.?\/)+/, ''))) continue; // the file add would have made
    const linked = m.kind === 'module' ? linkedFile(s.repo, m) : null;
    if (linked) say(`the file ${linked}: it is a link, and in a folder without git I do not copy links into my working copy`);
    else if (m.kind === 'undefined' && RUNNERS.has(m.name)) say(`${m.name}: the tests use it and node's test runner does not give it (they look written for Jest, Mocha or Vitest, which I do not run)`);
    else if (m.kind === 'package') say(`the package "${m.name}": it is not in the repo's node_modules (I install nothing)`);
    else if (m.kind === 'module') say(`the file ${m.spec}${m.from ? `, which ${m.from} asks for` : ''}`);
    else if (m.kind === 'export') say(`${m.name}, which ${m.spec} does not export and I could not find under a near name`);
    else if (m.kind === 'undefined') say(`${m.name}: used, and declared nowhere I can see`);
  }
  for (const x of s.stubs) say(x.cls ? `what class ${x.name} in ${x.file} does: only an empty one stands there` : x.value ? `the value of ${x.name} in ${x.file}: nothing in the repo or the failures gives it` : `what ${x.name} in ${x.file} does: the tests show ${x.examples} plain example(s)${x.examples < 3 ? '; three or more like  assert.equal(' + x.name + '(1), 2)  would let me look for it' : ', and nothing I can build or borrow fits them'}`);
  for (const h of s.held ?? []) say(h);
  if (!s.ok && s.failing.length && s.stopped === 'budget') say(`more tries: the count of ${s.runs} test runs was used up (--runs allows more)`);
  for (const l of s.log) if (l.cell === 'EVA' && /not UTF-8/.test(l.happened.refused ?? '')) for (const e of l.did.edit.edits ?? [l.did.edit]) if (!s.ok) say(`a way to change ${e.file}: it is not UTF-8 text, and I do not rewrite such a file (I could not put it back byte for byte)`);
  if (!s.ok && s.failing.length && s.writerOut) say(`the code writer: ${s.writerOut}. Functions that need more than one small expression are beyond me without it`);
  if (!s.ok && !out.length && s.failing.length) say('an idea I do not have: every change I know how to make at the places below was tried or did not apply');
  void tests;
  return out;
}
function writable(s) {
  const no = (why) => ({ ok: false, why });
  if (!Object.keys(s.changed).length) return no('there is no change to write');
  if (!s.testsUntouched) return no('a test file was changed while the tests ran');
  const edited = Object.keys(s.changed).find((f) => s.before[f] != null && (looksLikeTest(f) || s.plan.files.includes(f)));
  if (edited) return no(`${edited} is a test file, and I never write an edited test`);
  if (s.goal === 'add' && !s.ok) return no('not every example passes');
  if (s.kept.some((k) => /Guess$/.test(k.proposer))) return no('part of it is a guess I do not trust, and I do not write guesses; read the diff and make the change yourself if it is right');
  if (s.end.pass <= s.start.pass) return no('no more tests pass than before');
  return { ok: true };
}

/** The session in plain words. */
export function report(s) {
  const out = [], say = (l = '') => out.push(l), t = (c) => `${c.pass} of ${c.tests} pass`;
  say(`Session ${s.id}. Worked on a copy of ${s.repo}.`);
  if (s.plan.note) say(`Tests: ${s.plan.note}.`);
  if (s.stopped === 'no-tests') say('I found no tests to run, so I changed nothing.');
  else if (s.stopped === 'not-measured') say('Not measured: the tests did not finish in time. That says nothing about the code. I changed nothing.');
  else if (s.stopped === 'nothing-failing') say(s.goal === 'add' ? `Nothing to do: ${s.name} is already there and every example passes.` : `Nothing to do: all ${s.end.tests} tests pass already.`);
  else {
    if (s.goal === 'add') say(`${s.name}: ${s.end.tests < s.examples.length ? 0 : s.end.pass} of its ${s.examples.length} example(s) pass in the copy.`);
    else say(`Tests before: ${t(s.start)}. After: ${t(s.end)}.${s.ok ? ' All tests pass in the copy.' : ''}`);
    if (!s.ok) say(s.gained > 0 ? `Partly done: ${s.end.fail} still fail(s).` : 'Not done.');
    if (s.goal !== 'add' && s.start.tests < s.end.tests) say(`(${s.end.tests - s.start.tests} test(s) could not even be loaded before.)`);
  }
  if (s.whole && s.kept.length + s.whole.lost.length) say(!s.whole.measured ? 'The rest of the tests did not finish in time: not measured.' : s.whole.lost.length ? `It broke tests that passed (${s.whole.lost.slice(0, 3).join('; ')}), so I took it all back.` : `The whole suite with these: ${t(s.whole.end)}${s.whole.end.fail > s.end.fail ? `; ${s.whole.end.fail - s.end.fail} fail(s) that I was not asked about` : ''}. None that passed is lost.`);
  if (s.kept.length) { say(); say('What I did, one step at a time:'); s.kept.forEach((k, i) => say(`  ${i + 1}. ${k.edit.why ?? k.proposer}${k.loadsOnly ? ' (only lets a test file load)' : ` (+${k.gain} passing${k.gain === 1 && ['constantGuess', 'token'].includes(k.proposer) ? '; one test is thin evidence, look at this one' : ''})`}`)); }
  const refused = [...new Map(s.log.filter((l) => l.cell === 'EVA' && l.happened.against).map((l) => [l.happened.against, l.did.edit.why ?? 'a change'])).entries()];
  if (!s.ok && refused.length) { say(); say('More tests would pass with these, and I refused them:'); for (const [because, what] of refused.slice(0, 5)) say(`  - ${what}: ${because}`); }
  if (s.stubs.length) { say(); say(`Not real code yet: ${s.stubs.map((x) => `${x.name} (${x.file})`).join(', ')} give(s) back nothing. ${s.ok ? 'The tests pass, but they do not ask anything of it.' : 'It only lets the other tests run.'}`); }
  for (const d of s.doubts) {
    say(); say(`${d.name} fits the ${d.examples} example(s). That is not proof that it is the function you mean.`);
    if (d.ask) { say(`  ${d.apart} other small expression(s) fit them too and are not the same. One place they part:`); for (const a of d.ask.answers) say(`    ${d.ask.call} is ${a.value} by  ${a.expression}${a.chosen ? '   <- the one I wrote' : ''}`); say('  If the one I wrote is wrong there, add that line as an example and run this again.'); }
    else if (d.others) say(`  ${d.others} other small expression(s) fit too; I found no input where they differ.`);
  }
  for (const w of s.written ?? []) { say(); say(w.guess ? `A GUESS, and the writer does not trust it: ${w.why}. Read it before you keep it.` : `${w.why}. It fits those examples; that is not proof that it is the function you mean.`); }
  if (!s.ok && s.failing.length) {
    say(); say('Still failing:');
    for (const f of s.failing.slice(0, 12)) say(`  ${f.file ? `${f.file}:${f.line}  ` : ''}${f.name === f.file ? 'the file does not load' : f.name}: ${f.expected !== undefined && f.actual !== undefined && !/\n/.test(f.expected + f.actual) ? `expected ${f.expected}, got ${f.actual}` : short(f.error)}`);
    if (s.failing.length > 12) say(`  and ${s.failing.length - 12} more`);
    const at = s.log.filter((l) => l.cell === 'LOOK' && l.happened.targets).at(-1)?.happened.targets.slice(0, 4).map((x) => x.replace(/:\d+$/, '')); if (at?.length) say(`  Most likely places: ${at.join(', ')}`);
  }
  if (s.missing2.length) { say(); say(s.ok ? 'Worth knowing, what is missing:' : 'What I am missing:'); for (const m of s.missing2) say(`  - ${m}`); }
  if (s.flaky?.length) { say(); say(`Flaky (passed in one run and not in another, so counted for nothing): ${s.flaky.slice(0, 5).join('; ')}${s.flaky.length > 5 ? ` and ${s.flaky.length - 5} more` : ''}.`); }
  if (s.timeouts) { say(); say(`${s.timeouts} test run(s) did not finish in time and were not measured.`); }
  if (s.testFile && s.diff) { say(); say(`Your examples are in the new test file ${s.testFile}.`); }
  if (s.diff) { say(); say(s.writable.ok ? 'The change:' : `How far I got (cannot be written: ${s.writable.why}):`); say(); say(s.diff.trimEnd()); }
  return out.join('\n');
}

// ---- write and undo ----------------------------------------------------------------------------
const now = (repo, f) => { const full = path.join(repo, f); return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null; };
const utf8 = (full) => { const bytes = fs.readFileSync(full); return Buffer.from(bytes.toString('utf8'), 'utf8').equals(bytes); };
/** A place we may write: inside the repo for real, and not through a link. */
function safe(repo, f) {
  const base = fs.realpathSync(repo); let dir = path.dirname(path.join(base, f));
  while (!fs.existsSync(dir)) dir = path.dirname(dir);
  const real = fs.realpathSync(dir); if (real !== base && !real.startsWith(base + path.sep)) return false;
  try { return !fs.lstatSync(path.join(base, f)).isSymbolicLink(); } catch { return true; }
}
export function apply(s) {
  if (!s.writable.ok) return { ok: false, why: s.writable.why };
  const files = Object.keys(s.after).filter((f) => s.after[f] !== (s.before[f] ?? null)).sort();
  for (const f of files) {
    if (!safe(s.repo, f)) return { ok: false, why: `${f} is a link, or leads out of the repo` };
    if (now(s.repo, f) !== (s.before[f] ?? null)) return { ok: false, why: `${f} changed while I worked; run it again` };
    if (s.before[f] != null && !utf8(path.join(s.repo, f))) return { ok: false, why: `${f} is not UTF-8 text: I could not put it back byte for byte` };
  }
  const made = []; // folders that are not there yet, deepest last, so undo can take them away
  for (const f of files) for (let d = path.posix.dirname(f), up = []; ; d = path.posix.dirname(d)) { if (d === '.' || fs.existsSync(path.join(s.repo, d))) { for (const x of up) if (!made.includes(x)) made.push(x); break; } up.unshift(d); }
  note(s.logFile, 'REC', 'the repo now holds what the last run tested', { write: files, repo: s.repo }, { was: Object.fromEntries(files.map((f) => [f, s.before[f] ?? null])), left: Object.fromEntries(files.map((f) => [f, sha(s.after[f])])), made });
  try { for (const f of files) { fs.mkdirSync(path.dirname(path.join(s.repo, f)), { recursive: true }); fs.writeFileSync(path.join(s.repo, f), s.after[f]); } }
  catch (e) { return { ok: false, partly: true, why: `writing stopped part-way (${e.message}); audrey undo ${Number(s.id)} puts back what was written` }; }
  return { ok: true, files };
}
/** Undo a session's write; with no id, the newest one that wrote and was not undone. */
export function undo({ id = null, sessions = SESSIONS } = {}) {
  const wrote = (file) => { const l = linesOf(file), w = l.findLast((x) => x.did?.write); return w && !l.some((x) => x.n > w.n && x.did?.undo && x.happened.ok) ? w : null; };
  const file = id != null ? openSession(id, sessions) : logs(sessions).map((f) => path.join(sessions, f)).findLast((f) => wrote(f));
  const w = file && wrote(file);
  if (!w) return { ok: false, why: id != null ? `session ${id} wrote nothing that is still in place` : 'no session wrote anything that is still in place' };
  const { repo } = w.did, name = path.basename(file, '.jsonl');
  for (const f of w.did.write) {
    if (!safe(repo, f)) return { ok: false, why: `${f} is a link, or leads out of the repo` };
    const cur = now(repo, f); // as we left it, or (a write or undo cut short) already as it was
    if (sha(cur) !== w.happened.left[f] && cur !== w.happened.was[f]) return { ok: false, id: name, why: `${f} was changed after I wrote it; undoing would lose that. Nothing was undone` };
  }
  for (const f of w.did.write) { if (w.happened.was[f] == null) fs.rmSync(path.join(repo, f), { force: true }); else fs.writeFileSync(path.join(repo, f), w.happened.was[f]); }
  for (const d of [...w.happened.made].reverse()) { try { fs.rmdirSync(path.join(repo, d)); } catch { /* something else is in it */ } }
  note(file, 'REC', 'the repo is as it was before the write', { undo: w.did.write, repo }, { ok: true });
  return { ok: true, id: name, repo, files: w.did.write };
}

// ---- why and again -----------------------------------------------------------------------------
const told = (e) => (e?.edits ? `${e.edits.length} changes together` : e?.text !== undefined ? `${e.file}: put ${JSON.stringify(e.text.slice(0, 70))}` : e?.add !== undefined ? `${e.file}: ${e.find ? `${JSON.stringify(e.find.slice(0, 30))} -> ` : 'add '}${JSON.stringify(e.add.slice(0, 70))}` : 'something that is not an edit');
export function why({ id = null, all = false, sessions = SESSIONS } = {}) {
  const file = openSession(id, sessions), lines = linesOf(file), out = [`Session ${path.basename(file, '.jsonl')}`];
  if (!lines.length) return `${out[0]}: its log is empty.`;
  let failed = [];
  const flush = () => { const shown = all ? failed : failed.slice(0, 5); for (const f of shown) out.push(`   tried ${f}`); if (failed.length > shown.length) out.push(`   and ${failed.length - shown.length} more that did not help (--all shows them)`); failed = []; };
  for (const l of lines) {
    const d = l.did, h = l.happened;
    if (l.cell !== 'EVA') flush();
    if (l.cell === 'DEF' && d.repo) out.push(`Repo ${d.repo}, seed ${d.seed}. Test files: ${h.testFiles.join(', ') || 'none'}.${h.note ? ` (${h.note})` : ''}`);
    else if (l.cell === 'DEF' && d.aim) out.push(`The whole suite first: ${h.timedOut ? 'did not finish' : `${h.pass} of ${h.tests} pass`}`);
    else if (l.cell === 'DEF') out.push(`First run: ${h.timedOut ? 'did not finish; not measured' : `${h.pass} of ${h.tests} pass`}${h.failing.length ? `. Failing: ${h.failing.join('; ')}` : ''}`);
    else if (l.cell === 'LOOK') out.push(h.error ? `Look ${d.round}: ${h.error}` : `Look ${d.round}: the failures point at ${h.targets.slice(0, 4).join(', ') || 'nothing I can name'}${h.missing.length ? `; missing: ${h.missing.map((m) => m.name ?? m.spec).join(', ')}` : ''}`);
    else if (l.cell === 'PRO') out.push(`  ${d.proposer}: ${h.error ? `stopped: ${h.error}` : h.offered ? `${h.offered} idea(s)` : 'no idea'}`);
    else if (l.cell === 'EVA') {
      const text = `${d.edit?.why ?? told(d.edit)}. Expected ${l.expected}; ${h.refused ? `not run: ${h.refused}` : h.timedOut ? 'did not finish: not measured' : `saw ${h.pass} of ${h.tests}`}${h.against ? `, but ${h.against}` : ''}`;
      if (h.kept) { flush(); out.push(`   KEPT ${text}`); } else failed.push(text);
    } else if (l.cell === 'REC' && d.stopped) out.push(`End (${{ green: 'all pass', budget: 'the count of tries was used up', dry: 'nothing left to try', 'nothing-failing': 'nothing was failing', 'no-tests': 'no tests', 'not-measured': 'not measured', 'breaks-others': 'it broke other tests, so all was undone' }[d.stopped]}): ${h.start.pass} -> ${h.end.pass} passing of ${h.end.tests}, ${d.runs} test runs, ${h.kept} step(s) kept.`);
    else if (l.cell === 'REC' && d.aim) out.push(`The whole suite after: ${h.measured ? `${h.end.pass} of ${h.end.tests} pass; lost: ${h.lost.join('; ') || 'none'}` : 'not measured'}`);
    else if (l.cell === 'REC' && d.write) out.push(`Written to the repo: ${d.write.join(', ')}`);
    else if (l.cell === 'REC' && d.undo) out.push(`Undone: ${d.undo.join(', ')}`);
    else if (l.cell === 'REC' && d.goal) for (const m of h.missing) out.push(`Missing: ${m}`);
    else if (l.cell === 'REC' && d.dropped) out.push(`Took back ${d.dropped} step(s) that led to no passing test.`);
  }
  flush();
  return out.join('\n');
}
export async function again({ id = null, sessions = SESSIONS } = {}) {
  const log = openSession(id, sessions), lines = linesOf(log), g = lines.find((l) => l.did?.goal)?.did;
  const wrote = lines.findLast((l) => l.did?.write);
  if (wrote && !lines.some((l) => l.n > wrote.n && l.did?.undo && l.happened.ok)) throw new Error(`session ${Number(path.basename(log, '.jsonl'))} was written to your repo, so it cannot be done again from the same start; undo it first`);
  return replay({ log, proposers: proposers({ on: g?.name ? { name: g.name, file: g.file } : null }) });
}
export { show };
