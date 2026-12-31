// diagnose.mjs: a call apart from the coding. It is shown where the local answers differed from the frontier's and asks what
// would have to be true for this computer to have given the frontier's answer. It may look at the code, but only what is
// surfed and folded for it, never all of it, and it touches no file: it ends in suggestions, and perhaps an organ to try.
//   EODB_CODE_ELINOR_CODE=<a folder of her code>   read beside the coder's own and the project's; no default
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { makeEgress } from '../agent-egress.mjs';
import { compose, newView } from './fold.mjs';
import { childEnv } from './work.mjs';
import { outcomes, commitsAt, filesAt } from './predict.mjs';
import { compliant, trial, split, identsOf } from './organ.mjs';
import { audreyCommand } from './shadow.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHOWN = 6;        // typed gap: differences shown in one call
const STEPS = 6;        // typed gap: model calls in one diagnosis
const GIVEN = 6_000;    // typed gap: characters of one looked-up result

const str = { type: 'string' };
const tool = (name, description, properties, required) => ({ name, description, input_schema: { type: 'object', properties, required, additionalProperties: false } });
export const TOOLS = [
  tool('search', 'Find a fixed string in the code; gives path:line:text.', { pattern: str }, ['pattern']),
  tool('read_file', 'Read lines from..to of a file of the code.', { path: str, from: { type: 'integer' }, to: { type: 'integer' } }, ['path']),
  tool('report', 'End with what you found. needs: each thing that would have to be true locally, with where in the code it belongs and a check that would show it. organ: optional, one program.', {
    needs: { type: 'array', items: { type: 'object', properties: { what: str, stage: { type: 'string', enum: ['seeing', 'knowing', 'doing'] }, where: str, check: str }, required: ['what', 'stage', 'where', 'check'] } },
    organ: str }, ['needs']),
];
const SYSTEM = `You study why the programs on one computer answered differently from a frontier model. You are not asked to do the coding.
For each difference say what would have had to be true for the local programs to give the frontier's answer: whether they lacked
the sight of something (seeing), knowledge of it (knowing), or the means to make the change (doing). Name the place in the code and a
check, something a program can verify, that would show it is now true. Use search and read_file to look before you say.
You may also offer an organ: one JavaScript file, "export function predict({ idents, files, commits, past })" returning up to ten paths
likely to be needed. idents: names the ask writes as code. files: every path. commits: [[paths]] newest first. past: [{ idents, read, changed }].
No imports, no patterns (regular expressions), no access to anything but the input. It is kept only if it does better on asks you are not shown.`;

/** the code the call may look into: the coder's own, the project's, and hers where a folder is named */
async function library({ work, project, elinorCode, audreyCode }) {
  const tracked = (dir) => new Promise((res) => execFile('git', ['ls-files', '-z'], { cwd: dir, env: childEnv(), maxBuffer: 16 << 20 }, (e, so) => res(e ? [] : so.split('\0').filter(Boolean))));
  const all = new Map();
  const add = (label, dir, names) => { for (const f of names) { if (!['.mjs', '.js', '.md'].includes(path.extname(f))) continue; try { const p = path.join(dir, f), st = fs.lstatSync(p); if (st.isFile() && st.size < 200_000) all.set(`${label}/${f}`, fs.readFileSync(p, 'utf8')); } catch { /* gone since it was listed */ } } };
  add('coder', HERE, fs.readdirSync(HERE));
  add('project', work.rootOf(project), await work.files(project));
  if (elinorCode) add('elinor', elinorCode, await tracked(elinorCode));
  // Audrey's folder also holds exam checks and practice tasks: her code goes, those do not
  if (audreyCode) add('audrey', audreyCode, (await tracked(audreyCode)).filter((f) => !['exam-copy', 'stig', 'tasks', 'fixtures', 'results'].includes(f.split('/')[0])));
  return all;
}

const clip = (s) => (s.length > GIVEN ? s.slice(0, GIVEN) + '\n… ask for a narrower part' : s);
function look(all, c) {
  if (c.name === 'search') {
    const hits = [];
    for (const [f, t] of all) t.split('\n').forEach((l, i) => { if (c.input.pattern && l.includes(c.input.pattern) && hits.length < 60) hits.push(`${f}:${i + 1}:${l.slice(0, 200)}`); });
    return hits.join('\n') || 'no matches';
  }
  const t = all.get(c.input.path);
  if (t === undefined) return 'no such file';
  return clip(t.split('\n').slice(Math.max(0, (c.input.from || 1) - 1), c.input.to || undefined).join('\n'));
}

/** how a difference reads to the call */
const tell = (s) => [`ASK: ${s.ask}`, `FRONTIER read [${s.frontier.read.join(', ')}] changed [${s.frontier.changed.join(', ')}]`, s.frontier.added.length ? `FRONTIER added:\n${s.frontier.added.slice(0, 40).join('\n')}` : `FRONTIER said: ${s.frontier.reply.slice(0, 600)}`,
  ...Object.entries(s.arms).map(([who, a]) => `${who.toUpperCase()}${a.passes === undefined ? '' : ` (tests all pass: ${a.passes}; she calls it a guess: ${a.guess})`} ${a.failed ? 'failed: ' + a.failed : `said: ${a.say.slice(0, 600) || '(nothing)'}\n  missed files [${s.delta[who].missed.join(', ')}], ${s.delta[who].lines} of ${s.delta[who].of} added lines`}`)].join('\n');

export const shadowsOf = async (work, project) => (await work.entries(project, 'shadow')).map((e) => JSON.parse(e.text));

export async function diagnose({ work, project, engine, elinorCode = process.env.EODB_CODE_ELINOR_CODE, audreyCode = audreyCommand() && path.dirname(audreyCommand()), roots = [], names = [] }) {
  const done = await outcomes(work, project), use = done.filter((o) => o.ok && (o.read.length || o.changed.length));
  const shownAsks = new Set(use.slice(0, split(use)).map((o) => o.ask));   // the held-out asks are never shown
  const differ = (await shadowsOf(work, project)).filter((s) => shownAsks.has(s.ask) && Object.values(s.delta).some((d) => !d.within)).slice(-SHOWN);
  if (!differ.length) return { nothing: 'no difference on record outside the held-out asks' };

  const egress = makeEgress({ key: new Uint8Array(randomBytes(32)), roots, names });
  const all = await library({ work, project, elinorCode, audreyCode });
  const report = differ.map(tell).join('\n\n');
  // surfed by the names at issue, not by the whole report: the whole report would reach everything
  const about = [...new Set(differ.flatMap((s) => [...identsOf(s.ask), ...Object.values(s.delta).flatMap((d) => d.missed)]))].join(' ');
  const folded = compose({ asks: [{ ask: `predict surf shadow ${about}`, reply: '' }], steps: [], names: [...all.keys()], text: (p) => all.get(p) ?? null, view: newView(), plan: '' });
  const found = [];
  let answer = null, sentChars = 0;
  for (let n = 0; n < STEPS && !answer; n++) {
    const prompt = egress.sealText([...folded.parts, `DIFFERENCES\n${report}`, ...found, n === STEPS - 1 ? 'This is the last step: call report now.' : ''].join('\n\n'));
    sentChars += prompt.length;
    const reply = await engine.step({ system: SYSTEM, prompt, blocks: [prompt], marks: [], tools: TOOLS });
    for (const c of reply.calls) {
      const input = egress.restoreValue(c.input || {});
      if (c.name === 'report') { answer = input; break; }
      if (c.name === 'search' || c.name === 'read_file') found.push(`${c.name} ${JSON.stringify(c.input)}:\n${look(all, { name: c.name, input })}`);
    }
    if (!answer && !reply.calls.length) break;
  }
  if (!answer) return { nothing: 'the call ended without a report', sentChars };

  const out = { needs: Array.isArray(answer.needs) ? answer.needs : [], codeFiles: all.size, codeChars: [...all.values()].reduce((t, x) => t + x.length, 0), sentChars };
  if (answer.organ) {
    const why = compliant(answer.organ);
    if (why) out.organ = { refused: why };
    else try { out.organ = await trial(answer.organ, use, { filesAt: (o) => filesAt(work, project, o), commitsAt: (o) => commitsAt(work, project, o.head) }); }
    catch (e) { out.organ = { refused: String(e.message || e) }; }
    await work.enter(project, 'organ', JSON.stringify({ code: answer.organ, ...out.organ }));
  }
  await work.enter(project, 'diagnosis', JSON.stringify(out));
  return out;
}
