// codenode: a turn with a stand-in for Claude. What leaves is sealed, what is written is real, commands wait, versions come back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { makeWork } from '../codenode/work.mjs';
import { makeSession, diff, TOOLS } from '../codenode/agent.mjs';
import { apiEngine } from '../codenode/engine.mjs';
import { compose, newView } from '../codenode/fold.mjs';
import { makeSender, TTL } from '../codenode/send.mjs';
import { outcomes, score } from '../codenode/predict.mjs';
import { bearing, localSay, delta, offered } from '../codenode/shadow.mjs';
import { graph, named, stack, surf } from '../codenode/surf.mjs';
import { SYSTEM, NEXT, read } from '../codenode/gary.mjs';
import { makeCodeRoutes } from '../codenode/routes.mjs';
import { compliant, runOrgan, trial } from '../codenode/organ.mjs';
import { diagnose, shadowsOf } from '../codenode/diagnose.mjs';

const SECRET = 'sk-ant-api03-' + 'Q7x'.repeat(30);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'codenode-'));
/** each step is a function of the prompt sent, returning content blocks */
const standIn = (steps, seen = []) => ({ beta: { messages: { stream: (params) => {
  seen.push(JSON.parse(JSON.stringify(params)));
  const c = params.messages[0].content, content = steps.shift()(typeof c === 'string' ? c : c.map((b) => b.text).join('\n'));
  let text = () => {};
  return { on: (_, f) => { text = f; }, finalMessage: async () => { for (const b of content) if (b.type === 'text') text(b.text); return { content, stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn' }; } };
} } } });
const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
const said = (text) => () => [{ type: 'text', text }];
const session = (o) => makeSession({ ...o, engine: apiEngine(o.client) });

test('a secret never leaves, and is written back where it belongs', async () => {
  const work = makeWork({ dir: tmp() });
  await work.create({ name: 'p' });
  fs.writeFileSync(path.join(work.rootOf('p'), 'env.txt'), `key=${SECRET}\n`);
  const seen = [], events = [];
  const client = standIn([
    () => [use('1', 'read_file', { path: 'env.txt' })],
    (p) => [use('2', 'write_file', { path: 'copy.txt', content: p.match(/key=⟦[a-z]+\.[0-9a-f]{8}⟧\n/)[0] })],
    said('done'),
  ], seen);
  const s = session({ work, project: 'p', client, onEvent: (e) => events.push(e) });
  await s.ask(`copy the key ${SECRET}`);
  assert.ok(!JSON.stringify(seen).includes(SECRET));
  assert.ok(!JSON.stringify(await s.readSent()).includes(SECRET));
  assert.equal(fs.readFileSync(path.join(work.rootOf('p'), 'copy.txt'), 'utf8'), `key=${SECRET}\n`);
  assert.ok(events.some((e) => e.type === 'version' && e.path === 'copy.txt'));
  for (const f of fs.readdirSync(work.kept, { recursive: true })) { const p = path.join(work.kept, f); if (fs.statSync(p).isFile()) assert.ok(!fs.readFileSync(p).includes(SECRET), f); }
});

test('a command waits for a yes; a no runs nothing', async () => {
  const work = makeWork({ dir: tmp() });
  await work.create({ name: 'p' });
  const seen = [];
  const client = standIn([() => [use('1', 'bash', { command: 'touch ran' })], said('ok'), () => [use('2', 'bash', { command: 'touch ran' })], said('ok')], seen);
  let yes = false;
  const s = session({ work, project: 'p', client, onEvent: (e) => { if (e.type === 'ask') setImmediate(() => s.answer(e.ask, yes)); } });
  await s.ask('no');
  assert.ok(!fs.existsSync(path.join(work.rootOf('p'), 'ran')));
  yes = true;
  await s.ask('yes');
  assert.ok(fs.existsSync(path.join(work.rootOf('p'), 'ran')));
});

test('an earlier version comes back, and nothing is erased', async () => {
  const work = makeWork({ dir: tmp() });
  await work.create({ name: 'p' });
  work.write('p', 'a.html', 'one');
  await work.record('p');
  work.write('p', 'a.html', 'two');
  await work.restore('p', 'a.html', 1);
  assert.equal(work.read('p', 'a.html').toString(), 'one');
  assert.deepEqual(work.versions('p', 'a.html').map((v) => v.n), [1, 2, 3]);
  assert.equal((await work.bytesOf('p', 'a.html', 2)).toString(), 'two');
});

test('nothing outside the project, nor git\'s own folder', async () => {
  const work = makeWork({ dir: tmp() });
  await work.create({ name: 'p' });
  fs.symlinkSync(os.tmpdir(), path.join(work.rootOf('p'), 'out'));
  fs.symlinkSync('/nowhere/at/all', path.join(work.rootOf('p'), 'dangling'));
  for (const bad of ['../x', '/etc/hosts', 'out/x', 'dangling', '.git/config', '.GIT/config']) assert.throws(() => work.write('p', bad, 'x'), bad);
  assert.throws(() => work.rootOf('..'));
  await assert.rejects(work.create({ repo: '--upload-pack=x/y' }));
});

test('a viewed page needs its ticket and is sandboxed', async () => {
  const work = makeWork({ dir: tmp() });
  await work.create({ name: 'p' });
  work.write('p', 'n.md', '# <script>');
  const code = makeCodeRoutes({ work, client: standIn([]) });
  const server = http.createServer((req, res) => { const u = new URL(req.url, 'http://x'); const say = (r, c, b) => { r.writeHead(c); r.end(JSON.stringify(b)); }; return u.pathname.startsWith('/view/') ? code.view(req, res, u) : code.route(req, res, u, say); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${server.address().port}`;
  try {
    const { ticket } = await (await fetch(`${at}/code/files?project=p`)).json();
    const r = await fetch(`${at}/view/${ticket}/p/n.md`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-security-policy'), /^sandbox /);
    assert.ok(!(await r.text()).includes('<script>'));
    assert.equal((await fetch(`${at}/view/0.bad/p/n.md`)).status, 403);
    assert.equal((await fetch(`${at}/view/${ticket}/other/n.md`)).status, 403);
  } finally { server.close(); }
});

test('the prompt does not grow with the work, and surfs to what the ask names', () => {
  const repo = { 'price.js': 'export function shippingCost(total) { return total > 50 ? 0 : 5; }\n' };
  for (let i = 0; i < 80; i++) repo[`other${i}.js`] = `export const thing${i} = ${i};\n`.repeat(100);
  const step = (i) => ({ name: 'read_file', args: { path: `other${i}.js` }, result: repo[`other${i}.js`], ok: true, fresh: false });
  const at = (n) => compose({ asks: [{ ask: 'change shippingCost to free over 40' }], steps: Array.from({ length: n }, (_, i) => step(i)), names: Object.keys(repo), text: (p) => repo[p] ?? null, room: 20_000 });
  const small = at(5), big = at(70);
  assert.ok(small.full.includes('price.js') && big.chars <= 26_000, `${big.chars}`);
  assert.ok(big.repo > 5 * big.chars);
});

test('a turn can be read as a diff and undone', async () => {
  assert.deepEqual(diff('a\nb\nc', 'a\nB\nc'), [' a', '-b', '+B', ' c']);
  const work = makeWork({ dir: tmp() });
  await work.create({ name: 'p' });
  work.write('p', 'a.txt', 'one\n');
  const events = [];
  const s = session({ work, project: 'p', client: standIn([() => [use('1', 'edit_file', { path: 'a.txt', old: 'one', new: 'two' }), use('2', 'write_file', { path: 'new.txt', content: 'x' })], said('ok')]), onEvent: (e) => events.push(e) });
  await s.ask('change it');
  const made = events.find((e) => e.type === 'changes');
  assert.deepEqual(made.files.map((f) => f.path).sort(), ['a.txt', 'new.txt']);
  await s.undo(made.turn);
  assert.equal(work.read('p', 'a.txt').toString(), 'one\n');
  assert.ok(!fs.existsSync(path.join(work.rootOf('p'), 'new.txt')));
});

test('what this node writes to Claude passes Gary: facts, no bans, no apparatus, the ask last', () => {
  const tools = TOOLS.map((t) => t.description).join('\n');
  assert.deepEqual(read(`${SYSTEM}\n${NEXT}\n${tools}`).map((f) => f.rule), []);
  const p = compose({ asks: [{ ask: 'change a' }], steps: [{ name: 'read_file', args: { path: 'a.js' }, result: 'const uniqueLine = 1;', ok: true, fresh: true }], names: ['a.js'], text: () => 'const uniqueLine = 1;' }).prompt;
  assert.ok(p.endsWith('THE ASK\nchange a'));
  assert.equal(p.split('uniqueLine').length, 2, 'a file is given once');
});

test('a large file is surfed inside, unchanged parts stay in front, and nothing of the story rides along', () => {
  const fn = (name, n) => `export function ${name}(x) {\n${'  x += 1;\n'.repeat(n)}  return x;\n}\n`;
  const repo = { 'big.js': Array.from({ length: 30 }, (_, i) => fn(`filler${i}`, 20)).join('') + fn('shippingCost', 5) + fn('taxRate', 5) };
  const view = newView(), steps = [], names = ['big.js'], text = (p) => repo[p] ?? null;
  const a = compose({ asks: [{ ask: 'change shippingCost' }], steps, names, text, view });
  assert.ok(a.prompt.includes('export function shippingCost') && a.chars < repo['big.js'].length / 2, `${a.chars}`);
  assert.deepEqual(a.whole, []);
  const b = compose({ asks: [{ ask: 'change shippingCost' }, { ask: 'now taxRate, secretly' }], steps, names, text, view });
  assert.deepEqual(b.parts.slice(0, a.parts.length), a.parts);
  assert.equal(a.stable, 0);
  assert.equal(b.stable, a.parts.length);
  assert.ok(b.parts.length > a.parts.length && !b.tail.includes('change shippingCost'));
});

test('a plan note goes on the log, outlives the session and steers what the next step is shown', async () => {
  const work = makeWork({ dir: tmp() });
  await work.create({ name: 'p' });
  work.write('p', 'far.js', 'export const harbourDues = 1;\n');
  work.write('p', 'near.js', 'export const other = 2;\n');
  const first = session({ work, project: 'p', client: standIn([() => [use('1', 'note', { text: 'next: raise harbourDues in far.js; owner dana@example.org' })], said('noted')]), onEvent: () => {} });
  await first.ask('plan the change');
  assert.ok(!fs.readFileSync(path.join(work.dir, 'kept', 'p.notes'), 'utf8').includes('harbourDues'), 'sealed at rest');
  let seen = '';
  const second = session({ work, project: 'p', client: standIn([(p) => { seen = p; return [{ type: 'text', text: 'ok' }]; }]), onEvent: () => {} });
  await second.ask('go on');
  assert.match(seen, /PLAN ON THE LOG\nnext: raise harbourDues in far\.js/);
  assert.match(seen, /export const harbourDues = 1;/);
  assert.ok(!seen.includes('dana@example.org'));
  assert.equal((await work.notes('p')).length, 1);
});

test('the sender grows a prompt only while the other end is seen to cache it', () => {
  let t = 0;
  const s = makeSender({ off: false, now: () => t });
  const sizes = { last: 30_000, add: 2_000, fresh: 25_000 };
  s.saw('fresh', {});
  assert.equal(s.choose(sizes), 'grow');
  s.saw('grow', { read: 0 });
  assert.equal(s.choose(sizes), 'grow');
  s.saw('grow', { read: 0 });
  assert.equal(s.choose(sizes), 'fresh');
  assert.equal(s.caches, false);
  const u = makeSender({ off: false, now: () => t });
  u.saw('fresh', {}); t += TTL;
  assert.equal(u.choose(sizes), 'fresh', 'a pause longer than the cache');
  assert.equal(makeSender({ off: true }).choose(sizes), 'fresh');
});

test('a prediction is on the log before Claude is asked, then what Claude did; the prompt never sees it', async () => {
  const work = makeWork({ dir: tmp() });
  await work.create({ name: 'p' });
  work.write('p', 'dues.js', 'export const harbourDues = 1;\n');
  work.write('p', 'other.js', 'export const x = 2;\n');
  const theirs = path.join(tmp(), 'theirs.mjs');
  fs.writeFileSync(theirs, "export const predict = ({ files }) => [...files, 'not-there.js'];\n");
  process.env.EODB_CODE_PREDICTOR = theirs;
  let before = -1, prompt = '';
  const s = session({ work, project: 'p', client: standIn([(p) => { before = fs.readFileSync(path.join(work.kept, 'p.predictions'), 'utf8').split('\n').filter(Boolean).length; prompt = JSON.stringify(p); return [use('1', 'edit_file', { path: 'dues.js', old: '= 1', new: '= 3' })]; }, said('ok')]), onEvent: () => {} });
  try { await s.ask('raise harbourDues'); } finally { delete process.env.EODB_CODE_PREDICTOR; }
  assert.equal(before, 1, 'the guess was written first');
  assert.ok(!prompt.includes('theirs'));
  const [o] = await outcomes(work, 'p');
  assert.deepEqual(o.changed, ['dues.js']);
  assert.ok(o.by.names.includes('dues.js'));
  assert.deepEqual([...o.by.theirs].sort(), ['dues.js', 'other.js']);
  assert.equal(score([o]).by.theirs.changed.hit, 1);
});

test('a name is known by the file that declares it: the same spelling elsewhere is another thing', () => {
  const m = (INS, CON = [], SIG = []) => ({ INS, CON, SIG });
  const g = graph(new Map([['a.js', m(['fmt'])], ['b.js', m(['fmt'])], ['c.js', m([], ['./a.js'], ['fmt'])], ['d.js', m([], [], ['fmt'])]]));
  assert.deepEqual(g.users.get('a.js#fmt'), ['c.js']);
  assert.equal(g.users.get('b.js#fmt'), undefined);
  assert.deepEqual(surf({ g, ask: 'change fmt' }).uses, ['c.js'], 'd.js has no link, so which fmt it means cannot be told');
});

test('name search stands unless a level has cause, and it says the cause', () => {
  const m = (INS, CON = [], SIG = []) => ({ INS, CON, SIG });
  const g = graph(new Map([['a.js', m(['fmt', 'clock'])], ['b.js', m(['fmt'])], ['u.js', m([], ['./b.js'], ['fmt'])]]));
  const run = (ask) => stack({ g, ask, hits: named(g, ask), spelling: ['u.js', 'b.js', 'a.js'] });
  assert.deepEqual(run('fix the clock `fmt`'), { files: ['a.js', 'u.js', 'b.js'], fired: [{ level: 'ambiguous', name: 'fmt', meant: 'a.js' }] });
  assert.deepEqual(run('fix `fmt`'), { files: ['u.js', 'b.js', 'a.js'], fired: [] }, 'cannot tell which: silent');
  assert.deepEqual(run('fix the clock fmt'), { files: ['u.js', 'b.js', 'a.js'], fired: [] }, 'an ordinary word is no cause');
  assert.deepEqual(stack({ g, ask: 'hm', hits: [], spelling: [], recent: ['b.js'], linked: ['u.js'] }).files, ['b.js', 'u.js']);
});

test('local answers are compared by files and lines, after the turn', async () => {
  const work = makeWork({ dir: tmp() });
  await work.create({ name: 'p' });
  fs.writeFileSync(path.join(work.rootOf('p'), 'a.js'), 'export const a = 1;\n');
  const her = http.createServer((req, res) => res.end(JSON.stringify({ note: 'look in a.js' }) + '\n'));
  await new Promise((r) => her.listen(0, '127.0.0.1', r));
  process.env.EODB_CODE_ELINOR = `http://127.0.0.1:${her.address().port}`;
  try {
    const s = session({ work, project: 'p', client: standIn([() => [use('1', 'edit_file', { path: 'a.js', old: '1', new: '2' })], said('done')]) });
    await s.ask('make a two');
    await s.settled;
  } finally { delete process.env.EODB_CODE_ELINOR; her.close(); }
  const [got] = await shadowsOf(work, 'p');
  assert.deepEqual(got.frontier.changed, ['a.js']);
  assert.deepEqual(got.delta.elinor.missed, []);
  assert.equal(got.delta.elinor.lines, 0);
  assert.equal(got.delta.elinor.within, false);
});

test('an organ with a pattern or a reach outside is refused; a plain one runs apart', async () => {
  assert.match(compliant('export function predict(i) { return i.files.filter((f) => /a/.test(f)); }'), /pattern/);
  assert.match(compliant('import fs from "node:fs"; export function predict() { return []; }'), /import/);
  assert.match(compliant('export function predict(i) { return i.files.constructor("return 1")(); }'), /constructor/);
  const code = 'export function predict({ files }) { return [...files, "not/there"]; } // a / b';
  assert.equal(compliant(code), '');
  assert.deepEqual(await runOrgan(code, [{ idents: [], files: ['a.js'], commits: [], past: [] }]), [['a.js']]);
});

test('an organ is kept only if it beats the predictor in use on asks held out', async () => {
  const list = Array.from({ length: 18 }, (_, i) => ({ ask: `ask ${i}`, by: { names: [] }, read: [], changed: ['a.js'] }));
  const at = { filesAt: async () => ['a.js', 'b.js'], commitsAt: async () => [] };
  assert.equal((await trial('export function predict() { return ["a.js"]; }', list, at)).keep, true);
  assert.equal((await trial('export function predict() { return ["b.js"]; }', list, at)).keep, false);
});

test('the diagnostic call looks at folded code and never sees the held-out asks', async () => {
  const work = makeWork({ dir: tmp() });
  await work.create({ name: 'p' });
  for (let i = 0; i < 6; i++) {
    await work.enter('p', 'prediction', JSON.stringify({ kind: 'outcome', ok: true, ask: `ask number ${i}`, head: '', by: { names: [] }, read: [], changed: ['a.js'] }));
    await work.enter('p', 'shadow', JSON.stringify({ ask: `ask number ${i}`, frontier: { read: [], changed: ['a.js'], added: [], reply: '' }, arms: { elinor: { say: '', calls: [] } }, delta: { elinor: { missed: ['a.js'], lines: 0, of: 0, within: false } } }));
  }
  const prompts = [];
  const steps = [[{ name: 'search', input: { pattern: 'export function delta' } }], [{ name: 'report', input: { needs: [{ what: 'w', stage: 'seeing', where: 'coder/shadow.mjs', check: 'c' }], organ: 'export function predict() { return ["a.js"]; }' } }]];
  const engine = { step: async ({ prompt }) => { prompts.push(prompt); return { calls: steps.shift() }; } };
  const out = await diagnose({ work, project: 'p', engine });
  assert.equal(out.needs.length, 1);
  assert.match(prompts[1], /coder\/shadow\.mjs:\d+/);
  assert.ok(!prompts.some((p) => p.includes('ask number 4') || p.includes('ask number 5')));
  assert.equal(out.organ.held, 2);
  assert.equal(out.organ.keep, false);   // two wins could be chance
});

test('a local arm is shown the code that bears, asked once more for its edit, and an edit that cannot apply is counted', async () => {
  const text = { 'a.js': 'export const STEPS = 3;\n', 'b.js': 'use(STEPS);\n' };
  const bear = bearing('raise `STEPS`', ['a.js', 'b.js'], (p) => text[p]);
  assert.match(bear, /a\.js:1: export const STEPS/);
  assert.match(bear, /b\.js:1: use\(STEPS\)/);
  const got = [], replies = [{ say: 'raise it', calls: [] }, { say: '', calls: [{ tool: 'edit_file', input: { path: 'a.js', old: '3', new: '40' } }] }];
  const model = http.createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { got.push(JSON.parse(b)); res.end(JSON.stringify({ message: { content: JSON.stringify(replies[got.length - 1]) }, done_reason: 'stop', prompt_eval_count: 9 }) + '\n'); }); });
  await new Promise((r) => model.listen(0, '127.0.0.1', r));
  try {
    const a = await localSay({ model: 'm', system: 's', prompt: 'x'.repeat(100_000) + 'END', tools: [{ name: 'edit_file', input_schema: { properties: {} }, description: 'd' }], url: `http://127.0.0.1:${model.address().port}` });
    assert.equal(a.asked, 2);
    assert.equal(a.say, 'raise it');
    assert.ok(a.cut > 0 && got[0].messages[1].content.endsWith('END'));
    const d = delta({ read: [], changed: ['a.js'], added: [] }, a, ['a.js', 'b.js'], (p) => text[p]);
    assert.deepEqual([d.edits, d.applies], [1, 1]);
    assert.equal(delta({ read: [], changed: [], added: [] }, { say: '', calls: [{ input: { path: 'a.js', old: 'nope', new: 'x' } }] }, ['a.js'], (p) => text[p]).applies, 0);
  } finally { model.close(); }
});

test('Audrey gets the files as they were and the frontier\'s new test, and is compared on the rest', async () => {
  const work = makeWork({ dir: tmp() });
  await work.create({ name: 'p' });
  fs.writeFileSync(path.join(work.rootOf('p'), 'a.js'), 'export const a = 1;\n');
  const stand = path.join(tmp(), 'audrey.mjs');   // a stand-in for her command: it sees a.js as it was, and the test
  fs.writeFileSync(stand, "import fs from 'node:fs'; const repo = process.argv[3]; const a = fs.readFileSync(repo + '/a.js', 'utf8'); if (a.includes('1') && fs.existsSync(repo + '/a.test.js')) { fs.writeFileSync(repo + '/a.js', a.replace('1', '2')); console.log('All tests pass in the copy.'); }\n");
  process.env.EODB_CODE_AUDREY = stand;
  try {
    const s = session({ work, project: 'p', client: standIn([() => [use('1', 'edit_file', { path: 'a.js', old: '1', new: '2' }), use('2', 'write_file', { path: 'a.test.js', content: '// expects two\n' })], said('done')]) });
    await s.ask('make a two');
    await s.settled;
  } finally { delete process.env.EODB_CODE_AUDREY; }
  const [got] = await shadowsOf(work, 'p');
  assert.deepEqual(got.arms.audrey.given, ['a.test.js']);
  assert.equal(got.arms.audrey.passes, true);
  assert.deepEqual([got.delta.audrey.needed, got.delta.audrey.missed, got.delta.audrey.within], [1, [], true]);
});

test('a change Audrey offers but will not write is read from the diff she prints', () => {
  const out = 'A GUESS\n\n--- a/m.mjs\n+++ b/m.mjs\n@@ -1 +1,2 @@\n one\n+two\n\nNothing was written to your repo.';
  assert.deepEqual(offered(out), [{ name: 'write_file', input: { path: 'm.mjs', content: 'two' } }]);
});

test('Audrey goes first where there are tests: a sure change is written and Claude is told', async () => {
  const work = makeWork({ dir: tmp() });
  await work.create({ name: 'p' });
  fs.writeFileSync(path.join(work.rootOf('p'), 'a.js'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(work.rootOf('p'), 'a.test.js'), '// expects two\n');
  const stand = path.join(tmp(), 'audrey.mjs');
  fs.writeFileSync(stand, "import fs from 'node:fs'; const f = process.argv[3] + '/a.js', a = fs.readFileSync(f, 'utf8'); if (a.includes('1')) fs.writeFileSync(f, a.replace('1', '2')); console.log('All tests pass in the copy.');\n");
  process.env.EODB_CODE_AUDREY = stand;
  const seen = [];
  try {
    const s = session({ work, project: 'p', client: standIn([(req) => { seen.push(JSON.stringify(req)); return said('done'); }]) });
    await s.ask('tidy up');
    await s.settled;
  } finally { delete process.env.EODB_CODE_AUDREY; }
  assert.equal(fs.readFileSync(path.join(work.rootOf('p'), 'a.js'), 'utf8'), 'export const a = 2;\n');
  assert.ok(seen[0].includes('Audrey changed a.js'));
});

test('Stop ends Audrey too, and a file changed while she worked is left as the person made it', async () => {
  const work = makeWork({ dir: tmp() });
  await work.create({ name: 'p' });
  const a = path.join(work.rootOf('p'), 'a.js'), stand = path.join(tmp(), 'audrey.mjs'), began = path.join(tmp(), 'began');
  fs.writeFileSync(a, 'export const a = 1;\n');
  fs.writeFileSync(path.join(work.rootOf('p'), 'a.test.js'), '// expects two\n');
  const body = (ms) => `import fs from 'node:fs'; const f = process.argv[3] + '/a.js'; fs.writeFileSync(${JSON.stringify(began)}, 'x'); await new Promise((r) => setTimeout(r, ${ms})); fs.writeFileSync(f, 'export const a = 2;\\n'); console.log('All tests pass in the copy.');\n`;
  const started = async () => { while (!fs.existsSync(began)) await new Promise((r) => setTimeout(r, 20)); };
  process.env.EODB_CODE_AUDREY = stand;
  try {
    fs.writeFileSync(stand, body(60_000));
    let asked = 0;
    const s = session({ work, project: 'p', client: standIn([() => { asked++; return said('done'); }, said('done')]) });
    const t = Date.now(), turn = s.ask('tidy up').catch(() => {});
    await started(); s.stop(); await turn;
    assert.ok(Date.now() - t < 20_000);
    assert.equal(asked, 0);
    assert.equal(fs.readFileSync(a, 'utf8'), 'export const a = 1;\n');
    fs.rmSync(began); fs.writeFileSync(stand, body(1500));
    const again = s.ask('tidy up');
    await started(); fs.writeFileSync(a, 'export const a = 9;\n'); await again; await s.settled;
    assert.equal(fs.readFileSync(a, 'utf8'), 'export const a = 9;\n');
  } finally { delete process.env.EODB_CODE_AUDREY; }
});

test('Undo takes back what Audrey wrote as well as what was written after her in the same file', async () => {
  const work = makeWork({ dir: tmp() });
  await work.create({ name: 'p' });
  const a = path.join(work.rootOf('p'), 'a.js'), stand = path.join(tmp(), 'audrey.mjs');
  fs.writeFileSync(a, 'export const a = 1;\n');
  fs.writeFileSync(path.join(work.rootOf('p'), 'a.test.js'), '// expects two\n');
  fs.writeFileSync(stand, "import fs from 'node:fs'; fs.writeFileSync(process.argv[3] + '/a.js', 'export const a = 2;\\n'); console.log('All tests pass in the copy.');\n");
  process.env.EODB_CODE_AUDREY = stand;
  try {
    const s = session({ work, project: 'p', client: standIn([() => [use('1', 'edit_file', { path: 'a.js', old: 'a = 2', new: 'a = 2, b = 3' })], said('done')]) });
    await s.ask('add b'); await s.settled;
    assert.equal(fs.readFileSync(a, 'utf8'), 'export const a = 2, b = 3;\n');
    await s.undo(0);
    assert.equal(fs.readFileSync(a, 'utf8'), 'export const a = 1;\n');
  } finally { delete process.env.EODB_CODE_AUDREY; }
});
