// infer-proxy.mjs: the space's models answered as an Ollama on this computer, which is how the Ask chat (The Fold's chat, at FOLD_MOUTH_URL) is pointed at another
// device's model. Real devices over a real relay and real HTTP to the proxy; the model is a stand-in, so this proves the path and the doors, not any model's words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { ask, serve, serveOnce, pending, ollama, T } from '../infer.mjs';
import { listenProxy } from '../infer-proxy.mjs';
import { recordAsks } from '../infer.mjs';
const ASKED = []; recordAsks((r) => ASKED.push(r));   // nothing is asked unless it is written down first

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [], closers = [];
const open = async (extra = {}) => { const sp = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, ...extra }); opened.push(sp); return sp; };
test.after(async () => { for (const c of closers) await c(); for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });

async function world(n = 2) {
  const r = await startRelay({ port: 0 }); relays.push(r);
  const A = await open();
  const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle(); await A.syncOnce();
  const rest = []; for (let i = 1; i < n; i++) rest.push(await open({ join: link }));
  return [A, ...rest];
}
function runtime(models, { delay = 0 } = {}) {
  const calls = [];
  return { calls, def: models[0], async models() { return models; },
    async generate(req) { calls.push(req); if (delay) await new Promise((r) => setTimeout(r, delay)); const last = (req.messages || [{ content: req.prompt }]).at(-1).content; return { text: `[${req.model}] ${last}`, model: req.model }; } };
}
/** a space with one serving node (A, answering on a timer) and a device with the proxy on it (G) */
async function proxied(models = ['m:1'], opts = {}) {
  const [A, G] = await world(2), rt = runtime(models, opts);
  const stop = serve(A, { generate: rt, passMs: 40 }); closers.push(async () => stop());
  const t0 = Date.now(); while (Date.now() - t0 < 10_000) { await G.syncOnce(); if (models.every((m) => G.view().some((e) => e.op === 'infer-node=' && e.body.models.includes(m)))) break; await new Promise((r) => setTimeout(r, 50)); }
  const proxy = await listenProxy(G, { port: 0, waitMs: opts.waitMs || 4000 }); closers.push(proxy.close);
  return { A, G, rt, proxy, post: (p, body, headers = {}) => fetch(proxy.url + p, { method: 'POST', headers, body: JSON.stringify(body) }) };
}
/** wait for a condition, not for a duration: these tests share a machine with other work, and a fixed wait is a bet on how busy it is */
const waitFor = async (f, ms = 15_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await f()) return true; await new Promise((r) => setTimeout(r, 25)); } return false; };
const lines = async (r) => (await r.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l));

test('the proxy lists what the space serves, in the shapes The Fold\'s chat reads: tags, then show for each', async () => {
  const { proxy, post } = await proxied(['alpha:1b', 'beta:7b']);
  const tags = await (await fetch(proxy.url + '/api/tags')).json();
  assert.deepEqual(tags.models.map((m) => m.name), ['alpha:1b', 'beta:7b']);
  const shown = await (await post('/api/show', { model: 'beta:7b' })).json();
  assert.ok(shown.capabilities.includes('completion'), 'the chat keeps only models that can write text');
  const no = await post('/api/show', { model: 'gamma:1b' });
  assert.equal(no.status, 404);
  assert.match((await no.json()).error, /not served by any device/);
});

test('a conversation goes through whole, with its roles and options, and the answer comes back as Ollama sends it', async () => {
  const { rt, post } = await proxied(['m:1']);
  const messages = [{ role: 'system', content: 'be brief' }, { role: 'user', content: 'one' }, { role: 'assistant', content: 'uno' }, { role: 'user', content: 'two?' }];
  const r = await post('/api/chat', { model: 'm:1', stream: false, messages, format: 'json', keep_alive: '30m', options: { temperature: 0.4, seed: 7, num_predict: 220 } });
  const j = await r.json();
  assert.equal(j.message.content, '[m:1] two?');
  assert.equal(j.done, true);
  const got = rt.calls.at(-1);
  assert.deepEqual(got.messages, messages, 'the turns reached the model as they were, roles and all');
  assert.deepEqual({ t: got.temperature, seed: got.seed, max: got.maxTokens, format: got.format }, { t: 0.4, seed: 7, max: 220, format: 'json' });
  const big = await post('/api/chat', { model: 'm:1', stream: false, messages: [{ role: 'user', content: 'x' }], options: { num_predict: 10 ** 9 } });
  assert.equal((await big.json()).done, true);
  assert.equal(rt.calls.at(-1).maxTokens, T.maxTokens, 'a request cannot raise the node\'s own limit');
});

test('stream is Ollama\'s default: the whole answer as one line, then the end, each line ending in a newline', async () => {
  const { post } = await proxied(['m:1']);
  const r = await post('/api/chat', { model: 'm:1', messages: [{ role: 'user', content: 'hi' }] });   // no `stream`: the default
  assert.match(r.headers.get('content-type'), /ndjson/);
  const text = await r.text();
  assert.ok(text.endsWith('\n'));
  const l = text.split('\n').filter(Boolean).map((x) => JSON.parse(x));
  assert.equal(l.length, 2);
  assert.deepEqual([l[0].done, l[0].message.content, l[1].done], [false, '[m:1] hi', true]);
});

test('a model nobody serves, no device serving, a bad body: each is an error line the chat can read, never a hang', async () => {
  const { post, proxy } = await proxied(['m:1']);
  const miss = await post('/api/chat', { model: 'huge:70b', messages: [{ role: 'user', content: 'x' }] });
  assert.equal(miss.status, 404);
  const text = await miss.text();
  assert.ok(text.endsWith('\n'), 'an error is a line too, or a reader that splits on newlines never sees it');
  assert.match(JSON.parse(text).error, /huge:70b.*--infer/);
  assert.equal((await post('/api/chat', { messages: [{ role: 'user', content: 'x' }] })).status, 400, 'no model named');
  assert.equal((await post('/api/chat', { model: 'm:1', messages: [{ role: 'tool', content: 'x' }] })).status, 400, 'a role that is not a conversation\'s');
  assert.equal((await post('/api/chat', { model: 'm:1', messages: [] })).status, 400);
  assert.equal((await fetch(proxy.url + '/api/chat', { method: 'POST', body: '{nope' })).status, 400);
  assert.equal((await fetch(proxy.url + '/api/pull', { method: 'POST', body: '{}' })).status, 404, 'what is not Ollama\'s chat is not served');
  assert.equal((await post('/api/chat', { model: 'm:1', messages: [{ role: 'user', content: 'x'.repeat(T.maxPrompt + 1) }] })).status, 413);
});

test('it is shut to web pages and to every address but this computer\'s', async () => {
  const { proxy, post } = await proxied(['m:1']);
  const body = { model: 'm:1', stream: false, messages: [{ role: 'user', content: 'x' }] };
  assert.equal((await post('/api/chat', body, { Origin: 'https://evil.example' })).status, 403, 'a page says where it came from');
  assert.equal((await post('/api/chat', body, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await fetch(proxy.url + '/api/tags', { headers: { 'Sec-Fetch-Site': 'none' } })).status, 403);
  // a name that resolves to this computer but is not its own: the Host says so
  const status = await new Promise((resolve, reject) => {
    const u = new URL(proxy.url);
    const q = http.request({ host: '127.0.0.1', port: u.port, path: '/api/tags', headers: { Host: 'rebound.example' } }, (res) => { res.resume(); resolve(res.statusCode); });
    q.on('error', reject); q.end();
  });
  assert.equal(status, 403);
  const [, G] = await world(2);
  await assert.rejects(listenProxy(G, { port: 0, host: '0.0.0.0' }), /this computer only/);
  await assert.rejects(listenProxy(G, { port: 0, host: '192.168.1.5' }), /this computer only/);
  assert.equal((await post('/api/chat', body)).status, 200, 'control: the same request from a program is answered');
});

test('a client that goes away takes its request back, so the devices are not left to answer no one', async () => {
  const [A, G] = await world(2);
  const rt = runtime(['m:1']);
  await serveOnce(A, { generate: rt }); await G.syncOnce();   // serving, but nobody takes requests now
  const proxy = await listenProxy(G, { port: 0, waitMs: 30_000 }); closers.push(proxy.close);
  const gone = new AbortController();
  const p = fetch(proxy.url + '/api/chat', { method: 'POST', signal: gone.signal, body: JSON.stringify({ model: 'm:1', stream: false, messages: [{ role: 'user', content: 'never mind' }] }) }).catch(() => 'aborted');
  assert.ok(await waitFor(async () => { await A.syncOnce(); return pending(A).length === 1; }), 'control: it was asked');
  gone.abort(); assert.equal(await p, 'aborted');
  const until = Date.now() + 5000; while (Date.now() < until && pending(A).length) { await new Promise((r) => setTimeout(r, 100)); await A.syncOnce(); }
  assert.equal(pending(A).length, 0, 'withdrawn');
  assert.equal((await serveOnce(A, { generate: rt })).served.length, 0);
});

test('several chats at once through one proxy: each gets its own answer', async () => {
  const { post } = await proxied(['m:1'], { delay: 30 });
  const asks = ['a', 'b', 'c'].map((w) => post('/api/chat', { model: 'm:1', stream: false, messages: [{ role: 'user', content: w }] }).then((r) => r.json()));
  assert.deepEqual((await Promise.all(asks)).map((j) => j.message.content).sort(), ['[m:1] a', '[m:1] b', '[m:1] c']);
});

test('a request written by hand around ask() with a bad conversation or format is left alone by every node', async () => {
  const [A, G] = await world(2), rt = runtime(['m:1']);
  await serveOnce(A, { generate: rt }); await G.syncOnce();
  for (const [i, extra] of [[1, { messages: [{ role: 'tool', content: 'x' }] }], [2, { messages: 'hello' }], [3, { prompt: 'p', format: 'xml' }], [4, { prompt: 'p', format: { a: 'x'.repeat(T.maxFormat) } }]]) G.append('infer+', { id: `bad${i}`, ...extra });
  await G.settle(); await A.syncOnce();
  assert.equal((await serveOnce(A, { generate: rt })).served.length, 0);
  assert.equal(rt.calls.length, 0);
  await assert.rejects(ask(G, { messages: [{ role: 'tool', content: 'x' }], waitMs: 200 }), (e) => e.code === 'BAD_MESSAGES');
  await assert.rejects(ask(G, { prompt: 'p', format: 'xml', waitMs: 200 }), (e) => e.code === 'BAD_FORMAT');
});

test('Ollama: only models that can write text are offered (an embedding model is not), and each is asked about once', async () => {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push(url);
    const reply = url.endsWith('/api/tags') ? { models: [{ name: 'chat:1', digest: 'a' }, { name: 'embed:1', digest: 'b' }, { name: 'old:1', digest: 'c' }] }
      : JSON.parse(init.body).model === 'chat:1' ? { capabilities: ['completion', 'tools'] } : JSON.parse(init.body).model === 'embed:1' ? { capabilities: ['embedding'] } : {};   // an older Ollama says nothing
    return { ok: true, status: 200, json: async () => reply };
  };
  const o = ollama({ fetch: f });
  assert.deepEqual(await o.models(), ['chat:1', 'old:1']);
  await o.models();
  assert.equal(calls.filter((u) => u.endsWith('/api/show')).length, 3, 'asked once each, not on every pass');
});
