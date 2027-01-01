// shadow.mjs: the same ask answered again on this computer, beside the frontier: by Elinor (the chat agent) alone, by a local
// model with what Elinor said, and by Audrey (the coding agent), who takes no words: she gets the files as they were and the
// tests the frontier wrote, and edits until more of them pass. Nothing they answer is run or shown as the reply. Each is compared with what the frontier actually did, by
// files and lines only: no model says whether two answers are the same.
//   EODB_CODE_ELINOR=<http://127.0.0.1:port of her chat>   EODB_CODE_LOCAL=<an Ollama model>
//   EODB_CODE_AUDREY=<path to another audrey.mjs, or off>     she is on unless it says off; the other two have no default
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { identsOf } from './organ.mjs';

const WAIT = 600_000;     // typed gap: ms one local answer is waited for
const CTX = 16_384;       // typed gap: tokens of context asked of the local model
const REPLY = 4_096;      // typed gap: tokens of that context left for the reply
const CHARS = 3;          // about what a token of code holds
const AUDREY = 600_000;   // typed gap: ms Audrey is given
export const FIRST = 60_000;   // typed gap: ms she is given when the person is waiting on her
const BEAR = 3_000;       // typed gap: characters of code lines shown beside the ask
const OLLAMA = 'http://127.0.0.1:11434';

const loopback = (u) => ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(u).hostname);
async function post(url, body, signal) {
  if (!loopback(url)) throw new Error('only this computer is asked');
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: signal || AbortSignal.timeout(WAIT), redirect: 'error' });
  if (!r.ok) throw new Error(`${r.status} from ${url}`);
  return r.text();
}

/** the code that bears on an ask, for an arm that is not given the coder's prompt: the file names, then every line that holds a
 *  name the ask writes as code. Each name has its turn, so a common one does not crowd out the rest. */
export function bearing(ask, files, textOf, room = BEAR) {
  const found = [...identsOf(ask)].map((id) => files.flatMap((f) => String(textOf(f) ?? '').split('\n').flatMap((l, i) => (l.includes(id) ? [`${f}:${i + 1}: ${l.trim().slice(0, 200)}`] : []))));
  const lines = new Set();
  for (let i = 0, size = 0; found.some((list) => i < list.length); i++) for (const list of found) if (i < list.length && !lines.has(list[i]) && size + list[i].length <= room) { lines.add(list[i]); size += list[i].length + 1; }
  return `The project's files: ${files.join(', ')}${lines.size ? `\nLines that hold what the ask names:\n${[...lines].join('\n')}` : ''}`;
}

/** Audrey's command: the copy beside this folder, unless EODB_CODE_AUDREY names another; 'off' leaves her out */
export const audreyCommand = () => (process.env.EODB_CODE_AUDREY === 'off' ? null : process.env.EODB_CODE_AUDREY || path.join(import.meta.dirname, '..', 'audrey', 'audrey.mjs'));

/** a file that is a test, by its path */
export const isTest = (p) => /(^|\/)(test|tests)\/|\.test\.[cm]?js$/.test(p);   // regex-ok: a file path

/** the lines a diff in her report adds, per file: what she offered when she would not write it herself */
export function offered(out) {
  const by = new Map(); let at = null;
  for (const l of String(out).split('\n')) {
    if (l.startsWith('+++ b/')) by.set((at = l.slice(6).trim()), []);
    else if (at && l.startsWith('+')) by.get(at).push(l.slice(1));
    else if (at && !l.startsWith(' ') && !l.startsWith('-') && !l.startsWith('@@')) at = null;
  }
  return [...by].map(([p, lines]) => ({ name: 'write_file', input: { path: p, content: lines.join('\n') } }));
}

/** Audrey on a throwaway copy: the files as they were (`were`: path -> text) with the frontier's tests (`tests`) laid over. She
 *  runs tests only in her own sandbox. `passes` is her own word for it: every test passes in her copy. `guess` is her word too:
 *  she does not trust the change and would not write it, so it is read from the diff she printed. */
export async function audreySay(cmd, were, tests, { signal, wait = AUDREY } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-')), repo = path.join(root, 'repo');
  const put = (p, text) => { const at = path.join(repo, p); if (!at.startsWith(repo + path.sep)) return; fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text); };
  try {
    fs.mkdirSync(repo);
    const start = new Map([...were, ...tests].filter(([, text]) => text !== null));
    for (const [p, text] of start) put(p, text);
    const { code, out } = await new Promise((done) => execFile(process.execPath, [cmd, 'fix', repo, '--write'],
      { timeout: wait, signal, maxBuffer: 1 << 24, env: { PATH: process.env.PATH, HOME: process.env.HOME, AUDREY_SESSIONS: path.join(root, 'sessions') } },
      (e, stdout, stderr) => done({ code: e ? e.code ?? e.signal : 0, out: String(stdout) + String(stderr) })));
    if (code !== 0 && code !== 1) throw new Error(`Audrey could not run (${code}): ${out.slice(-300)}`);
    const calls = [], files = new Map();   // files: each one she changed, whole
    for (const [p, text] of start) {
      const now = fs.readFileSync(path.join(repo, p), 'utf8');
      if (now === text) continue;
      files.set(p, now);
      const had = new Set(text.split('\n'));
      calls.push({ name: 'write_file', input: { path: p, content: now.split('\n').filter((l) => !had.has(l)).join('\n') } });
    }
    const unwritten = !calls.length ? offered(out) : [];
    return { files, say: out.slice(0, 4000), calls: calls.length ? calls : unwritten, passes: out.includes('All tests pass in the copy'), guess: out.includes('A GUESS') };
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

/** her words for an ask, from her own chat door. It goes on her log, like anything said to her. */
export async function elinorSay(url, ask, bear = '') {
  const lines = (await post(new URL('/say', url).href, { id: 'code-' + randomBytes(6).toString('hex'), text: bear ? `${ask}\n\n${bear}` : ask })).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const broke = lines.find((l) => l.error);
  if (broke) throw new Error(broke.error);
  // her lines carry their words as `note` or `looking`; anything else (a table, something found) is kept as it came. A line
  // with `calls` is an edit she proposes; her door sends none today.
  return { say: lines.map((l) => l.note || l.looking || l.text || (l.calls ? '' : JSON.stringify(l).slice(0, 2000))).filter(Boolean).join('\n'), calls: lines.flatMap((l) => l.calls || []) };
}

export async function localSay({ model, system, prompt, tools, url = OLLAMA }) {
  const schema = { type: 'object', properties: { say: { type: 'string' }, calls: { type: 'array', items: { type: 'object', properties: { tool: { type: 'string', enum: tools.map((t) => t.name) }, input: { type: 'object' } }, required: ['tool', 'input'] } } }, required: ['say', 'calls'] };
  const catalogue = tools.map((t) => `- ${t.name} ${JSON.stringify(t.input_schema.properties)}: ${t.description}`).join('\n');
  const sys = `${system}\n\nYou get one reply. Name the changes as "calls" to these tools; "say" carries your words.\n${catalogue}`;
  // a prompt past the window is cut silently by the runner, so it is cut here, from the middle, and counted: the ask ends it
  const room = (CTX - REPLY) * CHARS - sys.length, cut = Math.max(0, prompt.length - room), half = Math.max(0, room) >> 1;
  const messages = [{ role: 'system', content: sys }, { role: 'user', content: cut ? `${prompt.slice(0, half)}\n[…]\n${prompt.slice(prompt.length - half)}` : prompt }];
  const once = async () => {
    // streamed: a whole answer can take longer than fetch waits for a reply to begin (300 s)
    const got = (await post(url + '/api/chat', { model, stream: true, format: schema, options: { num_ctx: CTX, temperature: 0, seed: 1 }, messages })).split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const content = got.map((l) => l.message?.content || '').join(''), end = got.at(-1) || {};
    return { content, a: JSON.parse(content), used: { in: end.prompt_eval_count, out: end.eval_count, done: end.done_reason } };
  };
  let r = await once(), asked = 1;
  if (!r.a.calls?.length) {   // words alone: asked once more for the edit itself, without judging what kind of ask it was
    messages.push({ role: 'assistant', content: r.content }, { role: 'user', content: 'If the ask calls for a change, give it as calls now. If it calls for none, give no calls.' });
    const again = await once(); asked = 2;
    r = { ...again, a: { say: r.a.say, calls: again.a.calls } };
  }
  return { say: String(r.a.say || ''), calls: (r.a.calls || []).map((c) => ({ name: c.tool, input: c.input || {} })), used: r.used, cut, asked };
}

/** the arms that are switched on, one after the other (this computer holds one model at a time). A failure is named, not hidden. */
export async function shadows({ ask, system, prompt, tools, bear = '', elinor = process.env.EODB_CODE_ELINOR, local = process.env.EODB_CODE_LOCAL, restore = (x) => x }) {
  const arms = {};
  const arm = async (name, f) => { const t = Date.now(); try { arms[name] = { ...(await f()), ms: Date.now() - t }; } catch (e) { arms[name] = { failed: [e.message || e, e.cause?.code || e.cause?.message].filter(Boolean).join(': '), ms: Date.now() - t }; } };
  if (elinor) await arm('elinor', () => elinorSay(elinor, ask, bear));
  if (local) await arm(elinor ? 'elinor+local' : 'local', async () => {
    const hers = arms.elinor?.say ? `\n\nElinor, who works on this computer, said of this ask:\n${arms.elinor.say}` : '';
    const a = await localSay({ model: local, system, prompt: `${prompt}${hers}${bear ? `\n\n${bear}\n\nThe ask again: ${ask}` : ''}`, tools });
    return { ...a, say: restore(a.say), calls: restore(a.calls) };
  });
  return arms;
}

const solid = (l) => l.length > 3;   // a brace alone is no evidence
const norm = (lines) => lines.map((l) => l.trim()).filter(solid);

/** one arm against the frontier. frontier: { read, changed: [paths], added: [lines] }; files: the project's files.
 *  `within` is the strict reading of no difference that matters: every changed file named and every added line proposed. */
export function delta(frontier, arm, files, textOf = null) {
  const calls = arm.calls || [];
  const named = new Set([...calls.map((c) => c.input?.path).filter(Boolean), ...files.filter((f) => String(arm.say || '').includes(f))]);
  const proposed = new Set(norm(calls.flatMap((c) => String(c.input?.new ?? c.input?.content ?? '').split('\n'))));
  const needed = [...new Set([...frontier.changed, ...frontier.read])], added = norm(frontier.added);
  const missed = needed.filter((f) => !named.has(f)), lines = added.filter((l) => proposed.has(l)).length;
  // an edit is one that could be made: its old text stands exactly once in the file as it was when the ask came
  const edits = calls.filter((c) => c.input?.old !== undefined), applies = textOf ? edits.filter((c) => String(textOf(c.input.path) ?? '').split(String(c.input.old)).length === 2).length : null;
  return { edits: edits.length, applies, needed: needed.length, missed, extra: [...named].filter((f) => !needed.includes(f)), lines, of: added.length,
    within: !arm.failed && frontier.changed.length > 0 && frontier.changed.every((f) => named.has(f)) && lines === added.length };
}
