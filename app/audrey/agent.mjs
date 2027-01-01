#!/usr/bin/env node
// Elinor's coding agent: the loop. No language model; the same seed gives the same edits.
//
//   DEF   copy the repo into a sandbox folder, run its tests there (node --test, TAP), count what passes
//   LOOK  find the declarations the failures and the tests point at            (look.mjs)
//   PRO   ask each proposer, in order, for candidate edits                      (propose/*.mjs). When the best
//         target only throws and a test saw that throw, it alone is pointed at. At most perProposer offers of
//         each are tried in turn; runs left over after that go to the offers not reached, same order
//   EVA   apply ONE candidate, run the tests; kept only if strictly more tests pass, or all pass, or a test
//         file that could not load now loads (a step on the way, taken back at the end if nothing came of
//         it); and only if no test that passed is lost and guard.mjs finds no copied answer. Otherwise undone.
//         A run that times out is "not measured": the candidate is undone, not judged.
//   REC   every step is a line on the log (log.mjs); after a kept edit, LOOK again from the first proposer
// The tests run twice at the start, and a gain is run twice before it is kept: a test name that passes in one
// and not the other is flaky and counts for nothing. (A flicker that happens to agree twice still gets through.)
// Stops when all tests pass, when the budget (counts, not clocks) is spent, or when no proposer has
// anything left that helps. It works on a copy, never edits a test file, and ends with no fewer passing
// tests than it started with (it undoes everything if a last check says otherwise).
//
// ===================== THE PROPOSER INTERFACE (others build against this) =====================
// A proposer is   async function name(ctx) -> candidate[]      (its function name is its name in the log;
//                                                               set fn.proposerName to override)
// ctx = {
//   root      absolute path of the repo COPY in the sandbox. Read it through ctx.tools; never write to it.
//   output    the failing output: the TAP text of the latest test run, paths inside root made repo-relative
//   failing   [{ name, file, line, error, errorName, code, failureType, stack, expected, actual, operator }]
//   counts    { tests, pass, fail } of the latest run
//   targets   look.targets: [{ file, name, start, end, exported, score, why: [string] }], best first
//   look      the whole LOOK result: { testFiles, failingTests, imports, files, missing, frames, targets }
//             (shapes are written above `look()` in look.mjs)
//   tools     looking only: { root, list() -> [file], read(file) -> string|null,
//             search(stringOrRegExp, { files?, max? }) -> [{ file, line, text }], isTest(file) -> boolean }
//             All files are repo-relative with forward slashes.
//   seed      the run's integer seed
//   rng       () -> number in [0, 1): dealt from (seed, round, proposer name). The ONLY randomness allowed.
//   history   every candidate tried so far in this run, oldest first:
//             [{ round, proposer, edit, kept, reason, passBefore, passAfter }]
//   kept      the candidates kept so far (what the copy now differs from the repo by), oldest first
//   round     1, 2, 3...: how many times LOOK has run
//   budget    { runs, perProposer, rounds, offers } as given (see BUDGET below)
// }
// A candidate is ONE whole edit; the loop applies one, tests it, and keeps or undoes it:
//   { file, find, add, why? }          `find` (exact text) must occur exactly once in the file; it is
//                                      replaced by `add`. find === '' appends `add` (creating the file).
//   { file, start, end, text, why? }   replace text[start, end) by `text`; offsets are indexes into the
//                                      file as a UTF-8 string, as ts.mjs gives them.
//   { edits: [edit, edit...], why? }   a group, applied in the order given, all or none (so a later
//                                      edit of the same file sees the earlier one's result).
//   Any of them may carry  wants: [name]   a guess about what a test means by `name`: kept only if, among the
//                                      tests that use that name, at least one passes with the edit in place.
// Rules for a proposer: return candidates best first; no clocks, no Math.random, no network, no model;
// do not write files; throwing is logged and counts as offering nothing. A candidate is refused without
// a test run if it names a test file, a path outside the repo, text that is not found (or found twice),
// changes nothing, or leaves a JavaScript/TypeScript file that does not parse. The loop never tries the
// same candidate twice between two kept edits. After a kept edit all offsets are stale: the loop asks again.
//
// runAgent({ repo, commit?, testCommand? | tests?, seed?, proposers?, budget?, log?, timeout?, keep? })
//   repo         folder of the repo                    commit   take the tracked files at this commit
//   tests        repo-relative test files              testCommand  e.g. 'node --test test/' or 'npm test'
//                (neither given: package.json's test script if it is a node command, else node's patterns)
//   extra        { file: text } new files laid over the copy first (a test written from examples)
//   aim          [test file]: work on these only. The whole suite is run before and after; if a test that passed
//                is lost, everything is undone. The result then has whole: { start, end, lost, measured }
//   modules      true: bring the repo's node_modules into the copy (a cheap clone), so its packages load
//   proposers    default [mechanical, token]           log      path of the jsonl log, or null
//   BUDGET       { runs: 80 test runs after the first, perProposer: 40 candidates tried per proposer per
//                round, rounds: 25 LOOKs, offers: 400 candidates a proposer need not exceed }
//   -> { ok, stopped: 'green'|'budget'|'dry'|'nothing-failing'|'no-tests'|'not-measured'|'breaks-others', start, end: { tests, pass, fail },
//        kept: [{ proposer, edit, gain }], tried, runs, rounds, changed: { file: newText|null }, testsUntouched,
//        before: { file: oldText|null }, failing, missing (at the end), timeouts, plan,
//        log: [lines], ms, box? }
// replay({ log, proposers? }) reruns the last run in a log file and says whether the edits came out the same.
//
// Does NOT: write to the repo it was given, commit, install packages, or run anything outside the sandbox.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { ts } from './deps.mjs';
import { ts as syn } from './threads.mjs';
import { copyRepo, makeTools, dropBox, looksLikeTest } from './tools.mjs';
import { parseTap } from './tap.mjs';
import { look, missingNames, testsUsing } from './look.mjs';
import { ignores, lost, passed } from './guard.mjs';
import { openLog, readLog, editsOf } from './log.mjs';
import { mechanical } from './propose/mechanical.mjs';
import { token } from './propose/token.mjs';

export const DEFAULT_BUDGET = { runs: 80, perProposer: 40, rounds: 25, offers: 400 };
const CODE = /\.[cm]?[jt]sx?$/;
const nameOf = (fn) => fn.proposerName ?? fn.name ?? 'anonymous';

/** A small seeded generator (mulberry32) dealt from the seed and a label. */
export function rngFor(seed, label) {
  let a = crypto.createHash('sha256').update(`${seed}|${label}`).digest().readUInt32LE(0);
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * Is this target a function not yet written whose own throw is what a test saw? Its body is one `throw` of an
 * error made from a plain string, and a failure carries that string. Then writing IT is the work.
 */
export function unwritten(text, target, failing) {
  if (text == null || !target?.name) return false;
  let said = null;
  const visit = (n) => {
    if (said != null) return;
    const fn = syn.isFunctionDeclaration(n) ? n : syn.isVariableDeclaration(n) && n.initializer && (syn.isArrowFunction(n.initializer) || syn.isFunctionExpression(n.initializer)) ? n.initializer : null;
    const only = fn && n.name?.text === target.name && fn.body && syn.isBlock(fn.body) && fn.body.statements.length === 1 ? fn.body.statements[0] : null;
    const word = only && syn.isThrowStatement(only) && syn.isNewExpression(only.expression) ? only.expression.arguments?.[0] : null;
    if (word && syn.isStringLiteral(word) && word.text.length >= 8) said = word.text; else syn.forEachChild(n, visit);
  };
  visit(syn.createSourceFile(target.file, text, syn.ScriptTarget.Latest, true));
  return said != null && failing.some((f) => String(f.error ?? '').includes(said));
}

/** Turn `tests` or a test command into node arguments and the test files they name. Only node commands. */
export function testPlan(tools, { tests = null, testCommand = null } = {}) {
  const all = tools.list();
  const under = (dir) => all.filter((f) => f.startsWith(dir.replace(/\/+$/, '') + '/') && /\.[cm]?js$/.test(f));
  if (tests?.length) return { flags: [], files: [...tests], runner: true };
  const defaults = () => all.filter((f) => looksLikeTest(f) && /\.[cm]?js$/.test(f));
  const notes = [], more = () => (notes.length ? { note: notes.join('; ') } : {});
  let words = testCommand == null ? null : Array.isArray(testCommand) ? [...testCommand] : splitWords(testCommand);
  const given = !!words;
  if (!words || /^(npm|yarn|pnpm)$/.test(words[0])) {
    const asked = words ? words.filter((w) => w !== 'run' && !w.startsWith('-'))[1] ?? 'test' : 'test';
    const found = fromScript(tools, asked, notes);
    if (!found && given) throw new Error(`${words.join(' ')}: ${notes.at(-1) ?? 'no test script in package.json'}`);
    words = found;
  }
  if (!words) return { flags: [], files: defaults(), runner: true, ...more() };
  const env = [];
  while (/^[A-Za-z_]\w*=/.test(words[0] ?? '') || words[0] === 'cross-env') { const w = words.shift(); if (w !== 'cross-env') env.push(w); }
  if (words[0] === 'node') words.shift();
  else if (words[0] && !words[0].startsWith('-') && !/[*?[{]|\.[cm]?js$/.test(words[0]) && tools.read(words[0]) == null && !under(words[0]).length) throw new Error(`not a node command: ${words.join(' ')} (I run node's own test runner only)`);
  if (words.some((w) => /^(&&|\|\||[;|&<>])$/.test(w)) || /^(npm|npx|yarn|pnpm)$/.test(words[0])) throw new Error(`not a plain node command: ${words.join(' ')}`);
  const flags = [], files = []; let runner = false;
  // the sandbox gives a bare environment, so NAME=value in front of the command is set by a line node loads first
  if (env.length) flags.push(`--import=data:text/javascript,${encodeURIComponent(env.map((e) => { const i = e.indexOf('='); return `process.env[${JSON.stringify(e.slice(0, i))}]=${JSON.stringify(e.slice(i + 1))};`; }).join(''))}`);
  for (const w of words) {
    if (w === '--test') runner = true;
    else if (/^--test-reporter/.test(w) || /^--test-concurrency/.test(w)) continue;
    else if (w.startsWith('-')) flags.push(w);
    else if (/[*?[{]/.test(w)) files.push(...fs.globSync(w, { cwd: tools.root }).map((f) => f.split(path.sep).join('/')).sort());
    else if (under(w).length && tools.read(w) == null) { const named = under(w).filter((f) => looksLikeTest(f.split('/').pop())); files.push(...(named.length ? named : under(w))); } // helpers and fixtures beside the tests are not tests
    else files.push(w.replace(/^\.\//, ''));
  }
  if (runner && !files.length) files.push(...defaults());
  return { flags, files: [...new Set(files)], runner, ...more() };
}
const splitWords = (line) => (String(line).trim().match(/(?:[^\s'"]|'[^']*'|"[^"]*")+/g) ?? []).map((w) => w.replace(/'([^']*)'|"([^"]*)"/g, (_, a, b) => a ?? b));
/** The node command inside a package.json script: the first `node` part of an && chain, through `npm run x`. Null, with a note, if there is none. */
function fromScript(tools, name, notes, depth = 4) {
  let scripts; try { scripts = JSON.parse(tools.read('package.json')).scripts ?? {}; } catch { return null; }
  if (typeof scripts[name] !== 'string') return null;
  const parts = scripts[name].split(/&&|;/).map((p) => splitWords(p)).filter((p) => p.length);
  const first = (p) => p.find((w) => w !== 'cross-env' && !/^[A-Za-z_]\w*=/.test(w));
  const pick = parts.find((p) => first(p) === 'node' && p.includes('--test')) ?? parts.find((p) => first(p) === 'node');
  if (pick) { if (parts.length > 1) notes.push(`only "${pick.join(' ')}" of the ${name} script is run`); return pick; }
  for (const p of parts) if (depth > 0 && /^(npm|yarn|pnpm)$/.test(p[0])) { const next = p.filter((w) => w !== 'run' && !w.startsWith('-'))[1], deeper = [], got = next && next !== name ? fromScript(tools, next, deeper, depth - 1) : null; if (got) { notes.push(...deeper, ...(parts.length > 1 ? [`only "${p.join(' ')}" of the ${name} script is run`] : [])); return got; } }
  notes.push(`the ${name} script (${scripts[name]}) is not a node command; running files that look like tests with node --test`);
  return null;
}

export async function runAgent({ repo, commit = null, testCommand = null, tests = null, seed = 1, proposers = [mechanical, token], budget = {}, log = null, timeout = 120_000, keep = false, aim = null, extra = null, modules = false } = {}) {
  const began = Date.now();
  budget = { ...DEFAULT_BUDGET, ...budget };
  const journal = openLog(log);
  const { box, root } = copyRepo(repo, { commit, modules });
  try {
    for (const [f, text] of Object.entries(extra ?? {})) {
      const full = path.resolve(root, f);
      if (!full.startsWith(root + path.sep) || fs.existsSync(full)) throw new Error(`extra file is outside the repo or already there: ${f}`);
      fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, text);
    }
    const plan = testPlan(makeTools({ box, root }), { tests, testCommand });
    for (const f of Object.keys(extra ?? {})) if (looksLikeTest(f) && !plan.files.includes(f)) plan.files.push(f);
    const tools = makeTools({ box, root, tests: plan.files });
    journal.step('DEF', 'a repo, its tests and a seed', { repo: path.resolve(repo), commit, seed, tests, testCommand, proposers: proposers.map(nameOf), budget, ...(extra ? { extra } : {}), ...(modules ? { modules } : {}), ...(aim ? { aim } : {}) },
      { files: tools.list().length, testFiles: plan.files, flags: plan.flags, ...(plan.note ? { note: plan.note } : {}) });

    // test files as they were: checked after every run, put back if the code under test changed them
    const guarded = tools.list().filter((f) => tools.isTest(f));
    const before = new Map(guarded.map((f) => [f, fs.readFileSync(path.join(root, f))]));
    const testsIntact = () => {
      let intact = true;
      for (const [f, bytes] of before) {
        const full = path.join(root, f);
        if (!fs.existsSync(full) || !fs.readFileSync(full).equals(bytes)) { intact = false; fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, bytes); }
      }
      return intact;
    };

    let limit = timeout;
    const argsFor = (files) => (plan.runner ? ['--test', '--test-reporter=tap', '--test-concurrency=1', ...plan.flags, ...files.map((f) => path.join(root, f))]
      : [...plan.flags, ...files.map((f) => path.join(root, f))]);
    const aimed = aim ?? plan.files, args = argsFor(aimed);
    const runTests = async (args1 = args, limit1 = limit) => {
      const r = await tools.runAsync(args1, { timeout: limit1 });
      const tap = parseTap(r.stdout, root);
      if (!plan.runner && !tap.tests) { tap.pass = r.status === 0 ? 1 : 0; tap.fail = 1 - tap.pass; tap.tests = 1; tap.text += '\n' + parseTap(r.stderr, root).text; }
      if (r.timedOut) { tap.pass = 0; tap.fail = Math.max(tap.fail, 1); }
      const intact = testsIntact();
      return { ...tap, status: r.status, timedOut: r.timedOut, reaped: r.reaped, ms: r.ms, intact, green: !r.timedOut && intact && r.status === 0 && tap.fail === 0 && tap.pass > 0 };
    };
    const brief = (s) => ({ tests: s.tests, pass: s.pass, fail: s.fail, green: s.green, ...(s.timedOut ? { timedOut: true } : {}), ...(s.intact ? {} : { testsChangedByRun: true }),
      failing: s.failing.map((f) => f.name).sort().slice(0, 50) });

    // a test that passes in one run and not in another of the SAME files says nothing about an edit: its name is
    // noted, and it is left out of every count and of what counts as lost
    const flaky = new Set();
    const compare = (a, b) => {
      if (a.timedOut || b.timedOut) return;
      const x = passed(a.text), y = passed(b.text);
      for (const name of new Set([...x.keys(), ...y.keys()])) if ((x.get(name) ?? 0) !== (y.get(name) ?? 0)) flaky.add(name);
    };
    const view = (s) => {
      if (!flaky.size) return s;
      const ok = passed(s.text), failing = s.failing.filter((f) => !flaky.has(f.name));
      return { ...s, failing, pass: s.pass - [...flaky].reduce((n, name) => n + (ok.get(name) ?? 0), 0), fail: s.fail - (s.failing.length - failing.length) };
    };
    const gainsOn = (s, next) => next.intact && !next.timedOut && next.pass >= s.pass && (next.pass > s.pass || next.green || (next.pass === s.pass && next.tests > s.tests && loadFailures(next) < loadFailures(s)));
    const loadFailures = (s) => s.failing.filter((f) => f.name === f.file).length;

    const whole0 = aim ? await runTests(argsFor(plan.files)) : null;
    if (whole0) journal.step('DEF', 'the whole suite, to see at the end that nothing was broken', { aim }, brief(whole0));
    let unfiltered = await runTests(), runs = 0, round = 0, tried = 0, stopped = null;
    // a safety stop for a candidate that never ends; wide, so that a busy machine does not decide what is kept
    limit = Math.min(timeout, Math.max(30_000, unfiltered.ms * 10));
    if (!unfiltered.timedOut && unfiltered.tests && !unfiltered.green) compare(unfiltered, await runTests());
    let state = view(unfiltered);
    const start = state;
    journal.step('DEF', 'the tests run and say what fails', { run: ['node', ...args.map((a) => (a.startsWith(root) ? path.relative(root, a) : a))] }, { ...brief(state), ...(flaky.size ? { flaky: [...flaky].sort() } : {}) });
    const history = [], kept = [], seen = new Set(), was = {}; let timeouts = start.timedOut ? 1 : 0;
    const testTexts = guarded.filter((f) => CODE.test(f)).map((f) => ({ file: f, text: before.get(f).toString('utf8') }));
    if (start.timedOut) stopped = 'not-measured';
    else if (!plan.files.length || !state.tests) stopped = 'no-tests';
    else if (state.green) stopped = 'nothing-failing';

    // what the counts do not show: a passing test lost, an answer copied, a guess at a name that no test bears out
    const objection = (edit, whole, from, to) => {
      const gone = lost(from.text, to.text).filter((name) => !flaky.has(name));
      if (gone.length) return `breaks a test that passed: ${gone[0]}`.slice(0, 200);
      for (const f of Object.keys(whole)) { const now = CODE.test(f) ? tools.read(f) : null; const no = now == null ? null : ignores(whole[f], now, f, testTexts); if (no) return no; }
      if (edit.wants?.length) {
        const after = look({ tools: tools.view, tap: to, tests: aimed });
        for (const name of edit.wants) {
          const all = testsUsing(tools.view, after.imports, name), bad = after.failingTests.filter((t) => t.names.includes(name)).length;
          if (all && bad >= all) return `every test that uses ${name} still fails`;
        }
      }
      return null;
    };
    // try one proposer's offers in order, at most `cap` of them; returns those not reached
    let better = false;
    const tryFrom = async (who, offered, cap) => {
      let here = 0, at = 0;
      for (const raw of offered) {
        if (runs >= budget.runs || here >= cap) return offered.slice(at); // the rest wait
        at++;
        const edit = tidy(raw), key = JSON.stringify(shape(edit));
        if (seen.has(key)) continue;
        seen.add(key); here++; tried++;
        const expected = 'more tests pass than ' + state.pass;
        const whole = {}; // the files it names, as they are now
        for (const e of edit?.edits ?? (edit ? [edit] : [])) if (typeof e.file === 'string' && !(e.file in whole)) whole[e.file] = tools.read(e.file);
        const applied = edit ? tools.edit(edit) : { ok: false, reason: 'not an edit' };
        let reason = applied.ok ? null : applied.reason;
        if (applied.ok && ts) {
          const broken = applied.files.find((f) => CODE.test(f) && !ts.parses(tools.read(f), f));
          if (broken) { tools.undo(); reason = `does not parse: ${broken}`; }
        }
        if (reason) {
          journal.step('EVA', expected, { proposer: who, edit: edit ?? raw }, { kept: false, refused: reason });
          history.push({ round, proposer: who, edit: edit ?? raw, kept: false, reason, passBefore: state.pass, passAfter: null });
          continue;
        }
        const first = await runTests(); runs++;
        if (first.timedOut) timeouts++;
        let next = view(first), better1 = gainsOn(state, next);
        if (better1) { // a gain is run once more before it is believed; what differs between the two is flaky
          const second = await runTests();
          if (second.timedOut) timeouts++;
          compare(first, second);
          state = view(unfiltered); next = view(second);
          better1 = gainsOn(state, next);
        }
        const against = !better1 ? null : objection(edit, whole, state, next);
        const keepIt = better1 && !against;
        if (!keepIt) tools.undo();
        journal.step('EVA', expected, { proposer: who, edit }, { kept: keepIt, ...brief(next), ...(against ? { against } : {}) });
        const reason2 = keepIt ? (next.pass > state.pass || next.green ? 'more pass' : 'a test file now loads') : next.timedOut ? 'timed out: not measured' : against ?? 'no more pass';
        history.push({ round, proposer: who, edit, kept: keepIt, reason: reason2, passBefore: state.pass, passAfter: next.pass });
        if (keepIt) {
          kept.push({ proposer: who, edit, gain: next.pass - state.pass, ...(next.pass > state.pass || next.green ? {} : { loadsOnly: true }) }); unfiltered = first; state = next; seen.clear();
          for (const [f, text] of Object.entries(whole)) if (!(f in was)) was[f] = text;
          journal.step('REC', 'what worked is kept', { proposer: who, why: edit.why ?? null }, { pass: state.pass, fail: state.fail, kept: kept.length });
          better = true;
          return [];
        }
      }
      return [];
    };
    while (!stopped) {
      if (round >= budget.rounds || runs >= budget.runs) { stopped = 'budget'; break; }
      round++;
      let found;
      try { found = look({ tools: tools.view, tap: state, tests: aimed }); } catch (e) { journal.step('LOOK', 'targets', { round }, { error: String(e.message) }); stopped = 'dry'; break; }
      journal.step('LOOK', 'declarations the failures and tests point at', { round },
        { targets: found.targets.filter((t) => t.score > 1).slice(0, 12).map((t) => `${t.file}#${t.name}:${t.score}`), files: found.files.length, missing: found.missing });
      better = false;
      // a function that only throws, and whose throw the tests saw, is the work: nothing else is pointed at
      const todo = found.targets.filter((t) => ts && unwritten(tools.read(t.file), t, state.failing));
      const targets = todo.length && todo[0] === found.targets[0] ? todo : found.targets;
      const waiting = [];
      for (const proposer of proposers) {
        if (runs >= budget.runs) break;
        const who = nameOf(proposer);
        const ctx = { root, output: state.text, failing: state.failing, counts: { tests: state.tests, pass: state.pass, fail: state.fail }, targets, look: found,
          tools: tools.view, seed, rng: rngFor(seed, `${round}|${who}`), history: [...history], kept: [...kept], round, budget: { ...budget } };
        let offered;
        try { offered = await proposer(ctx); if (!Array.isArray(offered)) throw new Error('did not return a list'); }
        catch (e) { journal.step('PRO', 'candidate edits', { round, proposer: who }, { error: String(e?.message ?? e).slice(0, 300) }); continue; }
        journal.step('PRO', 'candidate edits', { round, proposer: who }, { offered: offered.length });
        waiting.push([who, await tryFrom(who, offered, budget.perProposer)]);
        if (better) break;
      }
      // runs left and nothing better: go back to what was offered and not reached, in the same order
      for (const [who, rest] of waiting) { if (better || runs >= budget.runs) break; if (rest.length) await tryFrom(who, rest, Infinity); }
      if (state.green) stopped = 'green';
      else if (!better) stopped = runs >= budget.runs ? 'budget' : 'dry';
    }

    // the last word: run once more; if that shows fewer passing than at the start, take everything back
    // (before that, steps at the end that only let a file load, and that nothing came of, are taken back)
    let end = state, dropped = 0;
    while (kept.at(-1)?.loadsOnly) { tools.undo(); kept.pop(); dropped++; }
    if (dropped) journal.step('REC', 'scaffolding that led to no passing test is taken back', { dropped }, { kept: kept.length });
    if (kept.length || dropped) {
      end = view(await runTests());
      if (end.timedOut) timeouts++;
      if (end.pass < view(start).pass) { while (tools.undo()); kept.length = 0; end = view(await runTests()); }
    }
    let whole = null;
    if (whole0) {
      const count = (s) => ({ tests: s.tests, pass: s.pass, fail: s.fail });
      const whole1 = kept.length ? await runTests(argsFor(plan.files), timeout) : whole0, measured = !whole0.timedOut && !whole1.timedOut, gone = measured ? lost(whole0.text, whole1.text).filter((name) => !flaky.has(name)) : [];
      if (gone.length) { while (tools.undo()); kept.length = 0; stopped = 'breaks-others'; end = view(await runTests()); }
      whole = { start: count(whole0), end: count(whole1), lost: gone, measured };
      journal.step('REC', 'the whole suite loses nothing', { aim }, whole);
    }
    const untouched = [...before].every(([f, bytes]) => fs.existsSync(path.join(root, f)) && fs.readFileSync(path.join(root, f)).equals(bytes));
    const changed = {};
    for (const k of kept) for (const e of k.edit.edits ?? [k.edit]) changed[e.file] = tools.read(e.file);
    for (const f of Object.keys(was)) if (!(f in changed)) delete was[f];
    journal.step('REC', 'an end: all green, or the budget, or nothing left to try', { stopped, rounds: round, runs, tried },
      { start: { tests: start.tests, pass: start.pass, fail: start.fail }, end: { tests: end.tests, pass: end.pass, fail: end.fail }, green: end.green, kept: kept.length, testsUntouched: untouched });
    return { ok: end.green, stopped, start: { tests: start.tests, pass: start.pass, fail: start.fail }, end: { tests: end.tests, pass: end.pass, fail: end.fail },
      kept, tried, runs, rounds: round, changed, before: was, testsUntouched: untouched, timeouts, flaky: [...flaky].sort(), plan, ...(whole ? { whole } : {}),
      failing: end.failing, missing: missingNames(end.text), log: journal.lines, ms: Date.now() - began, ...(keep ? { box, root } : {}) };
  } finally {
    if (!keep) dropBox(box);
  }
}

// a candidate cut down to what the interface names, so nothing else rides into the log
function tidy(c) {
  if (!c || typeof c !== 'object') return null;
  const why = { ...(typeof c.why === 'string' ? { why: c.why.slice(0, 400) } : {}), ...(Array.isArray(c.wants) && c.wants.length ? { wants: c.wants.map(String) } : {}) };
  const one = (e) => (e && typeof e.find === 'string' && typeof e.add === 'string' ? { file: e.file, find: e.find, add: e.add }
    : e && Number.isInteger(e.start) && Number.isInteger(e.end) && typeof e.text === 'string' ? { file: e.file, start: e.start, end: e.end, text: e.text } : null);
  if (Array.isArray(c.edits)) { const edits = c.edits.map(one); return edits.length && edits.every(Boolean) ? { edits, ...why } : null; }
  const e = one(c);
  return e ? { ...e, ...why } : null;
}
const shape = (e) => (e ? (({ why, wants, ...rest }) => rest)(e) : null);

/** Rerun the last run of a log file with the same repo, tests, seed and budget; compare the edits tried. */
export async function replay({ log, proposers = [mechanical, token] }) {
  const lines = readLog(log).at(-1) ?? [];
  const head = lines[0]?.did;
  if (!head?.repo) throw new Error('no run in this log');
  const again = await runAgent({ repo: head.repo, commit: head.commit, tests: head.tests, testCommand: head.testCommand, seed: head.seed, budget: head.budget, extra: head.extra ?? null, modules: !!head.modules, aim: head.aim ?? null, proposers, log: null });
  const was = editsOf(lines).map((e) => JSON.stringify(e)), now = editsOf(again.log).map((e) => JSON.stringify(e));
  let at = 0; while (at < was.length && at < now.length && was[at] === now[at]) at++;
  const same = was.length === now.length && at === was.length;
  return { same, edits: was.length, firstDifference: same ? null : at, result: again };
}

// ---- command line -------------------------------------------------------------------------------
// node agent.mjs <repo> [--commit sha] [--test "node --test test/"] [--seed n] [--runs n] [--log file]
//                       [--out folder]     write the changed files there (inside this folder or the temp dir)
// node agent.mjs --replay <log.jsonl>
if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(import.meta.filename)) {
  const argv = process.argv.slice(2), opt = {}; let repo = null;
  for (let i = 0; i < argv.length; i++) { if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[++i]; else repo = argv[i]; }
  if (opt.replay) {
    const r = await replay({ log: opt.replay });
    console.log(JSON.stringify({ same: r.same, edits: r.edits, firstDifference: r.firstDifference }, null, 2));
    process.exit(r.same ? 0 : 1);
  }
  if (!repo) { console.error('usage: node agent.mjs <repo> [--commit sha] [--test "node --test test/"] [--seed n] [--runs n] [--log file] [--out folder] | --replay <log>'); process.exit(2); }
  let out = null;
  if (opt.out) {
    out = path.resolve(opt.out);
    const allowed = [import.meta.dirname, fs.realpathSync(import.meta.dirname), os.tmpdir(), fs.realpathSync(os.tmpdir()), '/tmp', '/private/tmp'];
    if (!allowed.some((a) => out === a || out.startsWith(a + path.sep))) { console.error(`--out must be inside ${allowed[0]} or ${allowed[2]}`); process.exit(2); }
  }
  const r = await runAgent({ repo, commit: opt.commit ?? null, testCommand: opt.test ?? null, seed: Number(opt.seed ?? 1), log: opt.log ?? null, budget: opt.runs ? { runs: Number(opt.runs) } : {} });
  if (out) for (const [file, text] of Object.entries(r.changed)) if (text != null) { fs.mkdirSync(path.dirname(path.join(out, file)), { recursive: true }); fs.writeFileSync(path.join(out, file), text); }
  const { log: _lines, changed, before: _before, failing: _failing, plan: _plan, ...summary } = r;
  console.log(JSON.stringify({ ...summary, changed: Object.keys(changed) }, null, 2));
  process.exit(r.ok ? 0 : 1);
}
