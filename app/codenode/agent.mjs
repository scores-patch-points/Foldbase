// agent.mjs: the coding loop on this node. What Claude is given each step is folded (fold.mjs), then sealed by the frontier
// door's sealer (agent-egress.mjs); a stand-in is turned back only here, as a tool runs or as a reply is shown. File edits
// run and are versioned; commands and anything that writes to GitHub wait for a yes, and run in a box that holds only the project.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import { makeEgress, TOKEN } from '../agent-egress.mjs';
import { refuseOffDevice } from '../ai-doors.mjs';
import { LIMIT } from './work.mjs';
import { compose, newView } from './fold.mjs';
import { makeSender, since } from './send.mjs';
import { predict } from './predict.mjs';
import { shadows, delta, bearing, audreySay, isTest, audreyCommand, FIRST } from './shadow.mjs';
import { SYSTEM, NEXT, door } from './gary.mjs';
import { MODEL } from './engine.mjs';

export { MODEL };
const STEPS = 30;   // typed gap: model calls in one turn

const str = { type: 'string' }, num = { type: 'integer' };
const tool = (name, description, properties, required = Object.keys(properties)) => ({ name, description, eager_input_streaming: true, input_schema: { type: 'object', properties, required, additionalProperties: false } });
export const TOOLS = [
  tool('search', 'Find a fixed string in the project; gives path:line:text. Use it to surf to the code before reading.', { pattern: str }),
  tool('read_file', 'Read a file, or lines from..to of it.', { path: str, from: num, to: num }, ['path']),
  tool('note', 'Leave a short plan on the project log when the work needs more than this step. It replaces the last one, later steps are given it, and the files and names in it are surfaced. An empty text closes the plan.', { text: str }),
  tool('write_file', 'Create or overwrite one file of the project with its full new content.', { path: str, content: str }),
  tool('edit_file', 'Replace one exact piece of a file that occurs once. Prefer this to write_file for a change to an existing file.', { path: str, old: str, new: str }),
  tool('bash', 'Run a shell command in the project folder. The person is asked first. It reaches the project\'s files and the installed tools, nothing else of theirs.', { command: str }),
  tool('gh', 'Run the GitHub CLI in the project, one argument per item, without the leading "gh". Reading a pull request, issue, run or repository runs at once; anything else asks the person first.', { args: { type: 'array', items: str } }),
];

const READS = { pr: ['list', 'view', 'status', 'checks', 'diff'], issue: ['list', 'view', 'status'], repo: ['list', 'view'], run: ['list', 'view'] };
const asksFirst = (name, input) => name === 'bash' || (name === 'gh' && !(READS[input.args[0]]?.includes(input.args[1]) && input.args.every((a) => a !== '--web' && a !== '-w')));

/** a tool's input as its schema says, or a reason it is not */
function checked(t, input) {
  const s = t.input_schema;
  if (!input || typeof input !== 'object') return 'not an object';
  for (const k of s.required) if (!(k in input)) return `missing ${k}`;
  for (const [k, v] of Object.entries(input)) {
    const p = s.properties[k];
    if (!p) return `unknown ${k}`;
    if (p.type === 'array' ? !Array.isArray(v) || !v.every((x) => typeof x === 'string') : p.type === 'integer' ? !Number.isInteger(v) : typeof v !== p.type) return `${k} is the wrong type`;
  }
  return '';
}
const unknownStandIn = (text) => { TOKEN.lastIndex = 0; return TOKEN.test(text); };

export function makeSession({ work, project, engine, onEvent = () => {}, roots = [os.homedir()], names = [] }) {
  const id = randomBytes(12).toString('hex');
  const egress = makeEgress({ key: new Uint8Array(randomBytes(32)), roots, names });
  const asks = [], steps = [], turns = [], view = newView(), seenWhole = new Set(), sender = makeSender();   // held only while this server runs, so stand-ins never need keeping on disk
  const waiting = new Map(), always = new Set();
  let busy = false, stopper = null, sentN = 0, settled = Promise.resolve();   // local answers finish after the turn; one turn's wait for the last's
  const sentDir = path.join(work.kept, 'sent-' + id);

  /** what left this computer, kept sealed at rest so the person can read it back */
  async function sent(what) {
    fs.mkdirSync(sentDir, { recursive: true, mode: 0o700 });
    const n = sentN++;
    fs.writeFileSync(path.join(sentDir, String(n)), await work.sealTo(`${id}/${n}`, Buffer.from(JSON.stringify(what))), { mode: 0o600 });
  }
  async function readSent() {
    const out = [];
    for (let n = 0; n < sentN; n++) out.push(JSON.parse(await work.openFrom(`${id}/${n}`, fs.readFileSync(path.join(sentDir, String(n))))));
    return out;
  }

  const approve = (name, input, signal) => new Promise((resolve) => {
    const ask = randomBytes(9).toString('hex');
    const text = name === 'bash' ? input.command : 'gh ' + input.args.join(' ');
    if (always.has(text)) return resolve(true);
    const done = (yes, keep) => { if (!waiting.delete(ask)) return; if (yes && keep) always.add(text); signal.removeEventListener('abort', no); onEvent({ type: 'answered', ask, yes }); resolve(yes); };
    const no = () => done(false);
    waiting.set(ask, done);
    signal.addEventListener('abort', no, { once: true });
    onEvent({ type: 'ask', ask, tool: name, text });
  });

  async function perform(name, real, signal) {
    if (name === 'note') {
      if (unknownStandIn(real.text)) throw new Error('that names a stand-in that does not exist; nothing was written');
      await work.note(project, real.text);
      onEvent({ type: 'note', text: real.text });
      return 'on the log';
    }
    if (name === 'search') return work.search(project, real.pattern);
    if (name === 'read_file') {
      const all = work.read(project, real.path).toString('utf8');
      if (!real.from && !real.to) seenWhole.add(real.path);
      return real.from || real.to ? all.split('\n').slice(Math.max(0, (real.from || 1) - 1), real.to || undefined).join('\n') : all;
    }
    if (name === 'write_file' || name === 'edit_file') {
      const incoming = name === 'write_file' ? real.content : real.new;
      if (name === 'write_file' && !seenWhole.has(real.path) && textOf(real.path) !== null) throw new Error('only part of that file has been given; change it with edit_file, or read it whole first');
      if (unknownStandIn(incoming)) throw new Error('that names a stand-in that does not exist; nothing was written');
      await work.record(project, { also: [real.path], by: 'before' });   // the file as it was is kept, so the edit can be undone
      let next = incoming;
      if (name === 'edit_file') {
        const now = work.read(project, real.path).toString('utf8'), parts = now.split(real.old);
        if (!real.old || parts.length !== 2) throw new Error(`the passage occurs ${real.old ? parts.length - 1 : 0} times; it must occur once`);
        next = parts.join(real.new);
      }
      if (Buffer.byteLength(next) > LIMIT) throw new Error('too large');
      work.write(project, real.path, next);
      for (const v of await work.record(project, { also: [real.path], by: 'edit' })) onEvent({ type: 'version', path: v.path, n: v.n });
      seenWhole.add(real.path);
      return 'written';
    }
    const r = name === 'bash' ? await work.runIn(project, '/bin/sh', ['-c', real.command]) : await work.runIn(project, 'gh', real.args);
    if (signal.aborted) throw new Error('stopped');
    if (!r.ok) throw new Error(r.text || 'failed');
    return r.text || '(no output)';
  }

  const textOf = (p) => { try { const bytes = work.read(project, p); return bytes.includes(0) ? null : bytes.toString('utf8'); } catch { return null; } };
  const lastVersions = () => new Map(work.versions(project).map((v) => [v.path, v.n]));

  /** what this turn changed, each with what it started from */
  function changesSince(mark, at) {
    const out = new Map();
    for (const v of work.versions(project).slice(at)) {
      const c = out.get(v.path) || { path: v.path, from: mark.get(v.path) || 0, to: 0 };
      if (v.by === 'before' && !c.to) c.from = v.n; else c.to = v.n;
      out.set(v.path, c);
    }
    return [...out.values()].filter((c) => c.to);
  }

  /** one turn: the person's ask, then steps until Claude gives no more calls */
  async function ask(text) {
    if (busy) throw new Error('still working');
    busy = true; stopper = new AbortController();
    const { signal } = stopper;
    onEvent({ type: 'you', text });
    const now = { ask: text, reply: '' };
    let mark = new Map(), at = 0, guess = null, shown = null, finished = false;
    const read = new Set();
    let beside = null, bear = '', were = new Map();   // for the local arms: the code that bears, and each file as it was
    try {
      refuseOffDevice('https://api.anthropic.com', { sealed: true });
      await work.record(project, { by: 'before turn' });
      mark = lastVersions(); at = work.versions(project).length;
      asks.push(now);
      for (const s of steps) s.fresh = false;
      // Audrey goes first: where the project has tests she runs them on a copy, and a change that makes every one of them pass,
      // and that she does not call a guess, is written. Claude is then told what she did and takes the ask from there.
      const hands = audreyCommand(), held = hands ? await work.files(project) : [];
      if (held.some(isTest)) try {
        const had = new Map(held.map((p) => [p, textOf(p)]));
        onEvent({ type: 'tool', call: `audrey${asks.length}`, name: 'audrey', about: 'the tests' });
        const a = await audreySay(hands, had, new Map(), { signal, wait: FIRST });
        const sure = a.passes && !a.guess;
        onEvent({ type: 'result', call: `audrey${asks.length}`, name: 'audrey', about: 'the tests', ok: a.passes });
        // a file the person changed while she worked is theirs: nothing of hers is written then
        if (!signal.aborted && sure && a.files.size && [...a.files.keys()].every((p) => textOf(p) === had.get(p))) {
          for (const [p, text] of a.files) {   // recorded as an edit of its own: else the coder's next "before" would pass for the start, and Undo would stop short of hers
            await work.record(project, { also: [p], by: 'before' }); work.write(project, p, text);
            for (const v of await work.record(project, { also: [p], by: 'edit' })) onEvent({ type: 'version', path: v.path, n: v.n });
          }
          steps.push({ name: 'audrey', args: { path: [...a.files.keys()].join(' ') }, result: `Audrey changed ${[...a.files.keys()].join(', ')}, and every test passes with it.`, ok: true, fresh: true, turn: asks.length });
          onEvent({ type: 'text', text: `Audrey changed ${[...a.files.keys()].join(', ')}: every test passes with it.\n` });
        }
      } catch { onEvent({ type: 'result', call: `audrey${asks.length}`, name: 'audrey', about: 'did not finish', ok: false }); }   // the ask goes to Claude as it is
      if (signal.aborted) throw new Error('stopped');
      try {   // on the log before Claude is asked; a failure here never stops the work
        const files = await work.files(project);
        guess = await predict({ work, project, ask: text, files, text: textOf });
        guess.n = await work.enter(project, 'prediction', JSON.stringify({ kind: 'guess', ...guess }));
        guess.had = new Set(files);
      } catch { guess = null; }
      let blocks = [], marked = 0, after = [];   // this ask's prompt as last sent, and what has happened since
      for (let n = 0; ; n++) {
        if (n >= STEPS) throw new Error('too many steps; say "go on" to continue');
        if (signal.aborted) throw new Error('stopped');
        const folded = compose({ asks, steps, names: await work.files(project), text: textOf, view, plan: (await work.notes(project)).at(-1)?.text || '' });
        for (const p of folded.whole) seenWhole.add(p);
        shown ||= folded.full;
        door(`${SYSTEM}\n${NEXT}`);
        const parts = folded.parts.map((p) => egress.sealText(p)), tail = egress.sealText(folded.tail), system = egress.sealText(SYSTEM);   // fails closed
        const add = after.length ? egress.sealText(since(after)) : '', size = (list) => list.reduce((t, b) => t + b.length, 0);
        const mode = sender.choose({ last: add ? size(blocks) : 0, add: add.length, fresh: size(parts) + tail.length });
        if (mode === 'grow') blocks = [...blocks, add]; else { blocks = [...parts, tail]; marked = folded.stable; }
        const marks = [marked - 1, sender.caches ? blocks.length - 1 : -1].filter((i) => i >= 0);
        const prompt = blocks.join('\n');
        if (!n && (process.env.EODB_CODE_ELINOR || process.env.EODB_CODE_LOCAL || audreyCommand())) {   // the same ask, answered here too (shadow.mjs)
          const names = await work.files(project);
          were = new Map(names.map((p) => [p, textOf(p)]));
          bear = bearing(text, names, (p) => were.get(p));
          beside = settled.then(() => shadows({ ask: text, system, prompt, bear, tools: TOOLS, restore: (x) => egress.restoreValue(x) }));
        }
        await sent({ system: n ? undefined : system, prompt: mode === 'grow' ? add : prompt });
        onEvent({ type: 'context', chars: prompt.length, repo: folded.repo, files: folded.full, mode });
        let held = '';   // a stand-in may arrive in pieces: text is shown a line at a time
        const show = (d) => { held += d; const cut = held.lastIndexOf('\n') + 1; if (cut) { onEvent({ type: 'text', text: egress.restoreText(held.slice(0, cut)) }); held = held.slice(cut); } };
        const reply = await engine.step({ system, prompt, blocks, marks, tools: TOOLS, signal, onText: show });
        sender.saw(mode, reply.usage);
        if (reply.usage) onEvent({ type: 'usage', ...reply.usage });
        after = [];
        if (held) onEvent({ type: 'text', text: egress.restoreText(held) });
        if (reply.text) now.reply = egress.restoreText(reply.text);
        if (!reply.calls.length) break;
        for (const s of steps) s.fresh = false;
        for (const c of reply.calls) {
          const args = egress.restoreValue(c.input || {}), call = randomBytes(6).toString('hex');
          const about = String(args.path || args.command || args.pattern || args.args?.join(' ') || '');
          let out, ok = true;
          try {
            const t = TOOLS.find((x) => x.name === c.name);
            const why = t ? checked(t, c.input) : 'no such tool';
            if (why) throw new Error(why);
            if (signal.aborted) throw new Error('stopped');
            if (asksFirst(c.name, c.input) && !(await approve(c.name, c.input, signal))) throw new Error('the person said no');
            onEvent({ type: 'tool', call, name: c.name, about });
            out = await perform(c.name, args, signal);
          } catch (e) { out = String(e.message || e); ok = false; }
          onEvent({ type: 'result', call, name: c.name, about, ok });
          if (ok && c.name === 'read_file') read.add(path.normalize(args.path));
          steps.push({ name: c.name, args, result: out, ok, fresh: true, turn: asks.length });
          after.push(steps.at(-1));
        }
      }
      finished = true;
    } catch (e) {
      onEvent({ type: 'error', text: signal.aborted ? 'stopped' : egress.restoreText(String(e.message || e)) });
    } finally {
      await work.record(project, { by: 'turn' }).catch(() => []);
      const changes = changesSince(mark, at);
      let added = [];
      if (changes.length) { turns.push(changes); onEvent({ type: 'changes', turn: turns.length - 1, files: await Promise.all(changes.map(counted)) }); }
      const addedBy = new Map();
      if (beside) for (const c of changes) addedBy.set(c.path, (await diffOf(turns.length - 1, c.path).catch(() => [])).flat().filter((l) => l[0] === '+').map((l) => l.slice(1)));
      added = [...addedBy.values()].flat();
      if (guess) {
        const known = (list) => [...list].filter((p) => guess.had.has(p));
        await work.enter(project, 'prediction', JSON.stringify({ kind: 'outcome', of: guess.n, ok: finished, ask: guess.ask, head: guess.head, files: guess.files, by: guess.by, shown: shown || [], read: known(read), changed: known(changes.map((c) => c.path)) })).catch(() => {});
        if (beside && finished) {   // not waited for: the person's turn is over
          const frontier = { read: known(read), changed: known(changes.map((c) => c.path)), added, reply: now.reply }, files = [...guess.had];
          // Audrey goes last: the tests she is given are the ones this turn wrote, and she is compared on the rest
          const audrey = audreyCommand(), tests = new Map(audrey ? frontier.changed.concat([...addedBy.keys()].filter((p) => !guess.had.has(p))).filter(isTest).map((p) => [p, textOf(p)]) : []);
          const rest = { read: frontier.read.filter((p) => !tests.has(p)), changed: frontier.changed.filter((p) => !tests.has(p)), added: [...addedBy].filter(([p]) => !tests.has(p)).flatMap(([, l]) => l) };
          settled = beside.then(async (arms) => {
            if (tests.size) { const t = Date.now(); try { arms.audrey = { ...(await audreySay(audrey, were, tests)), given: [...tests.keys()], ms: Date.now() - t }; } catch (e) { arms.audrey = { failed: String(e.message || e), given: [...tests.keys()], ms: Date.now() - t }; } }
            if (!Object.keys(arms).length) return;
            const compared = Object.entries(arms).map(([who, a]) => [who, delta(who === 'audrey' ? rest : frontier, a, files, (p) => were.get(p))]);
            await work.enter(project, 'shadow', JSON.stringify({ of: guess.n, ask: text, bearing: bear, frontier, arms, delta: Object.fromEntries(compared) }));
          }).catch(() => {});
        }
      }
      busy = false;
      onEvent({ type: 'done', sealed: egress.stats().sealed });
    }
  }

  async function counted(c) {
    const [was, is] = await Promise.all([work.before(project, c.path, c.from), work.bytesOf(project, c.path, c.to)]);
    const d = diff(was?.toString('utf8') ?? '', is.toString('utf8'));
    return { ...c, added: d.filter((l) => l[0] === '+').length, removed: d.filter((l) => l[0] === '-').length };
  }
  async function diffOf(turn, p) {
    const c = turns[turn]?.find((x) => x.path === p);
    if (!c) throw new Error('no such change');
    const [was, is] = await Promise.all([work.before(project, p, c.from), work.bytesOf(project, p, c.to)]);
    return diff(was?.toString('utf8') ?? '', is.toString('utf8'));
  }
  async function undo(turn) {
    if (busy) throw new Error('still working');
    if (!turns[turn]) throw new Error('no such turn');
    await work.undo(project, turns[turn]);
    steps.push({ name: 'undo', args: {}, result: `the person undid: ${turns[turn].map((c) => c.path).join(', ')}`, ok: true, fresh: false });
    onEvent({ type: 'undone', turn });
  }

  return {
    id, project, ask, readSent, diffOf, undo,
    get busy() { return busy; },
    get settled() { return settled; },
    answer: (askId, yes, keep) => { const f = waiting.get(askId); if (f) f(yes === true, keep === true); return !!f; },
    stop: () => stopper?.abort(),
  };
}

/** lines of two texts, each marked ' ', '-' or '+' (longest common subsequence; very large middles are shown replaced) */
export function diff(a, b) {
  const x = a ? a.split('\n') : [], y = b ? b.split('\n') : [];
  let s = 0, e = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  const p = x.slice(s, x.length - e), q = y.slice(s, y.length - e), mid = [];
  if (p.length * q.length > 4_000_000) mid.push(...p.map((l) => '-' + l), ...q.map((l) => '+' + l));
  else {
    const L = Array.from({ length: p.length + 1 }, () => new Uint32Array(q.length + 1));
    for (let i = p.length - 1; i >= 0; i--) for (let j = q.length - 1; j >= 0; j--) L[i][j] = p[i] === q[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    for (let i = 0, j = 0; i < p.length || j < q.length;) {
      if (i < p.length && j < q.length && p[i] === q[j]) { mid.push(' ' + p[i]); i++; j++; }
      else if (i < p.length && (j >= q.length || L[i + 1][j] >= L[i][j + 1])) mid.push('-' + p[i++]);
      else mid.push('+' + q[j++]);
    }
  }
  return [...x.slice(Math.max(0, s - 3), s).map((l) => ' ' + l), ...mid, ...x.slice(x.length - e, x.length - e + 3).map((l) => ' ' + l)];
}
