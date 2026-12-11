// agent.test.mjs: the loop in the page — a model, a few tools, a workspace handed in. Tested against an in-memory workspace and a
// fake endpoint, so what is checked is the loop itself: what it sends, what it does with a refusal, when it stops.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run, makeTools, clean, undo, VERSION } from '../agent.mjs';

/** a workspace in a Map: the same four things OPFS and a space both offer */
function memory(files = {}) {
  const m = new Map(Object.entries(files).map(([k, v]) => [clean(k), String(v)]));
  const dirs = () => { const s = new Set(['']); for (const k of m.keys()) { const parts = k.split('/'); for (let i = 1; i < parts.length; i++) s.add(parts.slice(0, i).join('/')); } return s; };
  return {
    m,
    async list(at) {
      const d = clean(at), out = [], seen = new Set();
      for (const dir of dirs()) if (dir && dir !== d && (d === '' || dir.startsWith(d + '/'))) { const name = dir.slice(d ? d.length + 1 : 0).split('/')[0]; const at2 = (d ? d + '/' : '') + name; if (!seen.has(at2)) { seen.add(at2); out.push({ name, dir: true, size: 0 }); } }
      for (const [k, v] of m) if ((d === '' || k.startsWith(d + '/')) && !k.slice(d ? d.length + 1 : 0).includes('/')) out.push({ name: k.slice(d ? d.length + 1 : 0), dir: false, size: v.length });
      return out.sort((a, b) => a.name.localeCompare(b.name));
    },
    async read(p) { const k = clean(p); if (!m.has(k)) throw new Error('no such file: ' + k); return m.get(k); },
    async write(p, text) { m.set(clean(p), String(text)); },
    async remove(p) { m.delete(clean(p)); },
  };
}

/** an endpoint that answers with the queued messages, in order, and records what it was sent */
function endpoint(queue) {
  const sent = [];
  const fetchImpl = async (url, init) => {
    sent.push(JSON.parse(init.body));
    const next = queue.shift();
    if (typeof next === 'function') return next();
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: next }] }) };
  };
  return { fetchImpl, sent };
}
const call = (name, args) => ({ content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
const P = { url: 'https://models.example/v1', key: 'k', model: 'm' };

test('a task answered without a tool: one request, the text, no changes', async () => {
  const fs = memory({ 'a.txt': 'x' });
  const { fetchImpl, sent } = endpoint([{ content: 'nothing to do' }]);
  const r = await run({ provider: P, fs, task: 'say hi', fetchImpl });
  assert.equal(r.text, 'nothing to do');
  assert.equal(r.steps, 1);
  assert.deepEqual(r.changes, []);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].messages.at(-1).content, 'say hi');
  assert.ok(sent[0].tools.some((t) => t.function.name === 'edit_file'), 'the model is told what it may call');
});

test('a tool call is run, its result goes back to the model, and the change is reported with what was there before', async () => {
  const fs = memory({ 'notes.txt': 'one\ntwo\n' });
  const { fetchImpl, sent } = endpoint([call('edit_file', { path: 'notes.txt', find: 'two', replace: '2' }), { content: 'done' }]);
  const r = await run({ provider: P, fs, task: 'number it', fetchImpl });
  assert.equal(r.text, 'done');
  assert.equal(r.steps, 2);
  assert.equal(fs.m.get('notes.txt'), 'one\n2\n');
  assert.equal(sent[1].messages.find((m) => m.role === 'tool').content, 'edited notes.txt: replaced 3 characters with 1');
  assert.deepEqual(r.changes.map((c) => [c.path, c.before, c.after]), [['notes.txt', 'one\ntwo\n', 'one\n2\n']]);
});

test('a refusal is answered to the model as text, not thrown: it can try another way', async () => {
  const fs = memory({ 'dup.txt': 'x x' });
  const { fetchImpl, sent } = endpoint([call('edit_file', { path: 'dup.txt', find: 'x', replace: 'y' }), { content: 'I need more text' }]);
  const r = await run({ provider: P, fs, task: 'change x', fetchImpl });
  assert.equal(r.text, 'I need more text');
  assert.match(sent[1].messages.find((m) => m.role === 'tool').content, /appears 2 times/);
  assert.equal(fs.m.get('dup.txt'), 'x x', 'nothing half-changed');
  assert.deepEqual(r.changes, []);
});

test('a path that climbs out is refused, and said so to the model', async () => {
  const fs = memory({});
  const { fetchImpl, sent } = endpoint([call('read_file', { path: '../../etc/passwd' }), { content: 'sorry' }]);
  await run({ provider: P, fs, task: 'read it', fetchImpl });
  assert.match(sent[1].messages.find((m) => m.role === 'tool').content, /climbs out/);
  assert.throws(() => clean('/etc/passwd'), /absolute/);
  assert.throws(() => clean('a/../../b'), /climbs out/);
  assert.equal(clean('./a//b/'), 'a/b');
});

test('a model that keeps calling tools is stopped at the budget rather than looping for ever', async () => {
  const fs = memory({ 'a.txt': 'x' });
  const { fetchImpl, sent } = endpoint(Array.from({ length: 10 }, () => call('list_files', { path: '' })));
  const r = await run({ provider: P, fs, task: 'keep going', maxSteps: 3, fetchImpl });
  assert.equal(r.stopped, 'budget');
  assert.equal(r.steps, 3);
  assert.equal(sent.length, 3);
});

test('a provider that refuses says what it said, not just a status', async () => {
  const fs = memory({});
  const { fetchImpl } = endpoint([() => ({ ok: false, status: 401, json: async () => ({ error: { message: 'invalid api key' } }) })]);
  await assert.rejects(() => run({ provider: P, fs, task: 'x', fetchImpl }), /invalid api key/);
});

test('streamed tool calls are assembled from their deltas, and the text is passed on as it arrives', async () => {
  const fs = memory({ 'a.txt': 'x' });
  const enc = new TextEncoder();
  const sse = (parts) => new ReadableStream({ start(c) { for (const p of parts) c.enqueue(enc.encode('data: ' + JSON.stringify(p) + '\n\n')); c.enqueue(enc.encode('data: [DONE]\n\n')); c.close(); } });
  const first = sse([
    { choices: [{ delta: { content: 'I will look' } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c9', function: { name: 'read_' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'file', arguments: '{"path":"a' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '.txt"}' } }] } }] },
  ]);
  let n = 0;
  const fetchImpl = async () => (n++ === 0 ? { ok: true, status: 200, body: first.getReader ? { getReader: () => first.getReader() } : first } : { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'read it' } }] }) });
  const said = [];
  const r = await run({ provider: { ...P, stream: true }, fs, task: 'look', fetchImpl, onText: (t) => said.push(t) });
  assert.equal(r.text, 'read it');
  assert.deepEqual(said, ['I will look', 'read it'], 'each round\'s text is passed on as it arrives');
  assert.ok(fs.m.has('a.txt'));
});

test('a change can be put back, and a file the agent made can be taken away', async () => {
  const fs = memory({ 'keep.txt': 'old' });
  await undo(fs, { path: 'keep.txt', before: 'old' });
  assert.equal(fs.m.get('keep.txt'), 'old');
  await fs.write('made.txt', 'new');
  const r = await undo(fs, { path: 'made.txt', before: null });
  assert.deepEqual(r, { removed: 'made.txt' });
  assert.equal(fs.m.has('made.txt'), false);
});

test('the tools are usable on their own, and say what they did', async () => {
  const fs = memory({ 'src/a.js': 'let a = 1\nlet b = 2\n' });
  const set = makeTools(fs);
  assert.match(await set.call('read_file', { path: 'src/a.js', from: 2, to: 2 }).then((x) => x.text), /^2\tlet b = 2$/);
  assert.match(await set.call('search_files', { text: 'let b' }).then((x) => x.text), /src\/a\.js:2:/);
  assert.match(await set.call('list_files', { path: 'src' }).then((x) => x.text), /a\.js/);
  assert.equal((await set.call('nope', {})).ok, false);
  assert.equal(typeof VERSION, 'string');
});

test('a model on another machine is used only encrypted; a plain address is refused before anything is sent', async (t) => {
  let asked = 0;
  const real = globalThis.fetch;
  globalThis.fetch = async () => { asked++; return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'x' } }] }) }; };
  t.after(() => { globalThis.fetch = real; });
  const fs = memory({});
  await assert.rejects(() => run({ provider: { url: 'http://10.0.0.5:11434/v1', model: 'm' }, fs, task: 'x' }), /not encrypted/);
  assert.equal(asked, 0, 'nothing left this computer');
  // and one on this computer needs no encryption: there is nowhere for it to go
  const r = await run({ provider: { url: 'http://127.0.0.1:11434/v1', model: 'm' }, fs, task: 'x' });
  assert.equal(r.text, 'x');
});


test('over real HTTP: the request is what an OpenAI-shaped server expects, and the loop finishes the job', async (t) => {
  const http = await import('node:http');
  const seen = [];
  let n = 0;
  const s = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
      seen.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body) });
      const msg = n++ === 0
        ? { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'write_file', arguments: '{"path":"hello.txt","content":"hi"}' } }] }
        : { role: 'assistant', content: 'wrote it' };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: msg }] }));
    });
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => s.close(r)));
  const fs = memory({});
  const r = await run({ provider: { url: `http://127.0.0.1:${s.address().port}/v1`, key: 'sk-test', model: 'm' }, fs, task: 'make a file' });
  assert.equal(r.text, 'wrote it');
  assert.equal(fs.m.get('hello.txt'), 'hi');
  assert.equal(seen[0].url, '/v1/chat/completions');
  assert.equal(seen[0].auth, 'Bearer sk-test');
  assert.equal(seen[0].body.model, 'm');
  assert.equal(seen[0].body.messages.at(-1).content, 'make a file');
  assert.match(seen[1].body.messages.at(-1).content, /wrote hello.txt/);
});

