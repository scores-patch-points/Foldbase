// agent-door.mjs and the agent half of infer-proxy.mjs: an agent tool (OpenCode's requests, as captured, and the in-page agent) runs a model that another
// device of the space serves. Real devices over a real relay and real HTTP; the model is a stand-in, so this proves the path, the shapes and the doors, not
// any model's words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { serve, ask, ollama, serving, T } from '../infer.mjs';
import { listenProxy } from '../infer-proxy.mjs';
import { sharedModels, spaceFetch, WHAT_IS_KEPT } from '../agent-door.mjs';
import { run as runAgent } from '../agent.mjs';
import { recordAsks } from '../infer.mjs';
const ASKED = []; recordAsks((r) => ASKED.push(r));   // nothing is asked unless it is written down first

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [], closers = [];
const open = async (extra = {}) => { const sp = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra }); opened.push(sp); return sp; };
test.after(async () => { for (const c of closers) await c(); for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });

/** a stand-in runtime: `script(request)` says what the model writes back */
function runtime(script, { models = ['m:1'], windows = { 'm:1': 32768 } } = {}) {
  const calls = [];
  return { calls, def: models[0], async models() { return models; }, windows: () => windows,
    async generate(req) { calls.push(req); return { text: script(req, calls.length), model: req.model, usage: { in: 11, out: 7 } }; } };
}
/** a space with a serving node (A) and a device with the proxy on it (G) */
async function world(script, { agents = true, ...opts } = {}) {
  const r = await startRelay({ port: 0 }); relays.push(r);
  const A = await open(), link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle(); await A.syncOnce();
  const G = await open({ join: link });
  const rt = runtime(script, opts), stop = serve(A, { generate: rt, passMs: 40 }); closers.push(async () => stop());
  const t0 = Date.now(); while (Date.now() - t0 < 15_000 && !sharedModels(G).length) { await G.syncOnce(); await new Promise((res) => setTimeout(res, 40)); }
  const onAsk = [], proxy = await listenProxy(G, { port: 0, agents, waitMs: 20_000, onAsk: (a) => onAsk.push(a) }); closers.push(proxy.close);
  return { A, G, rt, proxy, onAsk, post: (p, body) => fetch(proxy.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) };
}
const TOOLS = [{ type: 'function', function: { name: 'read', description: 'Read a file.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } }];
const readCall = () => JSON.stringify({ tool: 'read', arguments: { path: 'hello.txt' } });
const asked = (G) => G.view().filter((e) => e.op === 'infer+').length;

test('what OpenCode\'s Ollama provider checks before it lists a model is all there', async () => {
  const { proxy, post } = await world(() => 'x');
  const tags = await (await fetch(proxy.url + '/api/tags')).json();
  const m = tags.models[0];
  // the fields and types its schema names (opencode 2.5.1): a model missing one is left out of the list without a word
  for (const k of ['name', 'model', 'modified_at', 'digest']) assert.equal(typeof m[k], 'string', k);
  assert.equal(typeof m.size, 'number');
  for (const k of ['format', 'family', 'parameter_size', 'quantization_level']) assert.equal(typeof m.details[k], 'string', k);
  const shown = await (await post('/api/show', { model: 'm:1' })).json();
  assert.equal(typeof shown.modified_at, 'string');
  assert.equal(typeof shown.details.format, 'string');
  assert.deepEqual(shown.capabilities, ['completion', 'tools']);
  assert.equal(shown.model_info['space.context_length'], 32768, 'the window the serving device says');
  const open = await (await fetch(proxy.url + '/v1/models')).json();
  assert.deepEqual(open.data.map((d) => [d.id, d.context_window]), [['m:1', 32768]]);
  assert.equal((await fetch(proxy.url + '/v1/models/nope')).status, 404);
});

test('until whoever runs the door allows it, no agent work goes into the space; models are still listed and a plain chat still answers', async () => {
  const { G, proxy, post } = await world(() => 'plain answer', { agents: false });
  const before = asked(G);
  for (const [p, body] of [['/v1/chat/completions', { model: 'm:1', messages: [{ role: 'user', content: 'secret code' }] }], ['/api/chat', { model: 'm:1', stream: false, messages: [{ role: 'user', content: 'secret code' }], tools: TOOLS }]]) {
    const r = await post(p, body);
    assert.equal(r.status, 403, p);
    const why = JSON.stringify(await r.json());
    assert.ok(why.includes('--infer-agents') && why.includes(WHAT_IS_KEPT), 'it says what would be kept and how to allow it');
  }
  assert.equal(asked(G), before, 'nothing was written');
  assert.equal((await (await fetch(proxy.url + '/v1/models')).json()).data.length, 1);
  assert.equal((await (await post('/api/chat', { model: 'm:1', stream: false, messages: [{ role: 'user', content: 'hi' }] })).json()).message.content, 'plain answer');
});

test('the OpenAI door: a tool call, its result, and the answer, the model given a folded prompt and no tool protocol', async () => {
  const { rt, post, onAsk } = await world((req, i) => (i === 1 ? readCall() : JSON.stringify({ tool: 'reply', text: 'it says hello' })));
  const messages = [{ role: 'system', content: 'agent' }, { role: 'user', content: 'What does hello.txt say?' }];
  const first = await (await post('/v1/chat/completions', { model: 'm:1', messages, tools: TOOLS, max_completion_tokens: 27_000 })).json();
  const tc = first.choices[0].message.tool_calls[0];
  assert.equal(first.choices[0].finish_reason, 'tool_calls');
  assert.equal(first.choices[0].message.content, null);
  assert.deepEqual([tc.function.name, JSON.parse(tc.function.arguments)], ['read', { path: 'hello.txt' }]);
  assert.deepEqual(first.usage, { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 });
  const format = rt.calls[0].format;
  assert.deepEqual(Object.keys(format.anyOf[0].properties), ['tool', 'arguments'], 'the order crossed the space, which sorts the keys of what it holds');
  assert.equal(rt.calls[0].maxTokens, T.maxTokens);

  const second = await (await post('/v1/chat/completions', { model: 'm:1', tools: TOOLS, messages: [...messages, first.choices[0].message, { role: 'tool', tool_call_id: tc.id, content: '1: hello there' }] })).json();
  assert.equal(second.choices[0].message.content, 'it says hello');
  assert.equal(second.choices[0].finish_reason, 'stop');
  const given = rt.calls[1].messages;
  assert.ok(given.every((m) => ['system', 'user', 'assistant'].includes(m.role)));
  assert.match(given.at(-1).content, /hello there/);
  assert.equal(onAsk.at(-1).folded.steps, 1);
  assert.ok(!JSON.stringify(onAsk).includes('hello'), 'what is reported of a request is counts, never its words');
});

test('asked to stream, the same reply comes as server-sent events in one piece', async () => {
  const { post } = await world(() => readCall());
  const r = await post('/v1/chat/completions', { model: 'm:1', stream: true, stream_options: { include_usage: true }, messages: [{ role: 'user', content: 'read it' }], tools: TOOLS });
  assert.match(r.headers.get('content-type'), /event-stream/);
  const events = (await r.text()).split('\n\n').filter(Boolean).map((e) => e.replace(/^data: /, ''));   // regex-ok: the event framing
  assert.equal(events.at(-1), '[DONE]');
  const chunks = events.slice(0, -1).map((e) => JSON.parse(e));
  assert.equal(chunks[0].choices[0].delta.tool_calls[0].function.name, 'read');
  assert.equal(chunks[1].choices[0].finish_reason, 'tool_calls');
  assert.equal(chunks[2].usage.total_tokens, 18);
});

test('the Ollama door with tools answers in Ollama\'s shape', async () => {
  const { post } = await world(() => readCall());
  const j = await (await post('/api/chat', { model: 'm:1', stream: false, messages: [{ role: 'user', content: 'read it' }], tools: TOOLS })).json();
  assert.deepEqual(j.message.tool_calls, [{ function: { name: 'read', arguments: { path: 'hello.txt' } } }]);
  assert.equal(j.done, true);
  assert.equal(j.eval_count, 7);
  const miss = await post('/api/chat', { model: 'none:1', stream: false, messages: [{ role: 'user', content: 'x' }], tools: TOOLS });
  assert.equal(miss.status, 404);
});

test('the in-page agent runs on a shared model: it reads, edits and answers in its own workspace', async () => {
  const script = [
    JSON.stringify({ tool: 'read_file', arguments: { path: 'math.js' } }),
    JSON.stringify({ tool: 'edit_file', arguments: { path: 'math.js', find: 'a - b', replace: 'a + b' } }),
    JSON.stringify({ tool: 'reply', text: 'fixed' }),
  ];
  const { G, rt } = await world((req, i) => script[i - 1]);
  const files = new Map([['math.js', 'export const add = (a, b) => a - b;']]);
  const disk = { list: async () => [...files.keys()].map((name) => ({ name, dir: false })), read: async (p) => { if (!files.has(p)) throw new Error('no such file'); return files.get(p); }, write: async (p, v) => { files.set(p, v); }, exists: async (p) => files.has(p) };
  const r = await runAgent({ provider: { url: 'https://space.invalid', model: 'm:1', stream: false }, fs: disk, task: 'fix add', fetchImpl: spaceFetch(G, { waitMs: 20_000 }) });
  assert.equal(r.text, 'fixed');
  assert.equal(files.get('math.js'), 'export const add = (a, b) => a + b;');
  assert.equal(r.stopped, 'answered');
  assert.match(rt.calls[2].messages.map((m) => m.content).join('\n'), /a \+ b/, 'the model was given the file as it stood after its own edit');
  const gone = await spaceFetch(G)('', { body: JSON.stringify({ model: 'gone:1', messages: [{ role: 'user', content: 'x' }] }) });
  assert.equal(gone.status, 404);
});

test('an Ollama node says each model\'s window, and gives a long prompt a window it fits (a short one is left as it was)', async () => {
  const calls = [];
  const f = async (url, init = {}) => {
    if (url.endsWith('/api/chat')) calls.push(JSON.parse(init.body));
    const reply = url.endsWith('/api/tags') ? { models: [{ name: 'q:1', digest: 'a' }] }
      : url.endsWith('/api/show') ? { capabilities: ['completion'], model_info: { 'qwen2.context_length': 32768 } }
      : { message: { content: 'ok' }, prompt_eval_count: 900, eval_count: 3 };
    return { ok: true, status: 200, json: async () => reply };
  };
  const o = ollama({ fetch: f });
  assert.deepEqual(await o.models(), ['q:1']);
  assert.deepEqual(o.windows(), { 'q:1': 32768 });
  await o.generate({ prompt: 'short', model: 'q:1', temperature: 0, maxTokens: 100 });
  assert.equal(calls[0].options.num_ctx, undefined);
  const got = await o.generate({ prompt: 'x'.repeat(30_000), model: 'q:1', temperature: 0, maxTokens: 4096 });
  assert.equal(calls[1].options.num_ctx, 16384, 'a power of two that holds the prompt and the reply');
  assert.deepEqual(got.usage, { in: 900, out: 3 });
  await o.generate({ prompt: 'x'.repeat(600_000), model: 'q:1', temperature: 0, maxTokens: 4096 });
  assert.equal(calls[2].options.num_ctx, 32768, 'never more than the model has');
});

test('what a node says of its models reaches the other devices', async () => {
  const { G } = await world(() => 'x', { models: ['m:1', 'n:2'], windows: { 'm:1': 8192 } });
  assert.deepEqual(sharedModels(G).map((m) => [m.model, m.window, m.devices.length]), [['m:1', 8192, 1], ['n:2', null, 1]]);
  assert.equal(serving(G)[0].schemaText, true);
  const answer = await ask(G, { model: 'm:1', prompt: 'p', format: '{"type":"object","properties":{"z":{},"a":{}}}', waitMs: 15_000, pollMs: 40 });
  assert.equal(answer.text, 'x');
  assert.deepEqual(answer.usage, { in: 11, out: 7 });
});

test('--infer-agents is only for a door: without --infer-proxy the node does not start', () => {
  const r = spawnSync(process.execPath, [path.join(here, '..', 'headless.mjs'), '--infer-agents'], { env: { ...process.env, EODB_PASSPHRASE: 'x', EODB_DIR: fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'eodb-door-')) }, encoding: 'utf8', timeout: 60_000 });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--infer-agents goes with --infer-proxy/);
});
