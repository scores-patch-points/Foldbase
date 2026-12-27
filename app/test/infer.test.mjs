// infer.mjs: a model run on another device of the space. Real devices over a real relay; the model is a stand-in, so this proves the path (request, claim,
// answer, who counts) and not any model's words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { actions } from '../history.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { ask, serve, serveOnce, pending, serving, nodesFor, answerOf, remoteAskModel, ollama, openaiCompatible, deviceOf, read, T, askable, answerHealth } from '../infer.mjs';
import { sealRequest } from '../infer-seal.mjs';
import { recordAsks } from '../infer.mjs';
const ASKED = []; recordAsks((r) => ASKED.push(r));   // nothing is asked unless it is written down first

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
const open = async (extra = {}) => { const sp = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, ...extra }); opened.push(sp); return sp; };
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });

/** a founder, and as many joined devices as asked for, all over one relay */
async function world(n = 2) {
  const r = await startRelay({ port: 0 }); relays.push(r);
  const A = await open();
  const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle(); await A.syncOnce();
  const rest = []; for (let i = 1; i < n; i++) rest.push(await open({ join: link }));
  return [A, ...rest];
}

/** a stand-in runtime: lists `models`, answers with what it was asked, and records every call it was given */
function runtime(models, { fail = null, def } = {}) {
  const calls = [];
  return { calls, def: def || models[0], async models() { return models; },
    async generate(req) { calls.push(req); if (fail) throw new Error(fail); return { text: `[${req.model}] ${req.prompt}`, model: req.model }; } };
}
/** wait for a condition, not for a duration: these tests share a machine with other work, and a fixed wait is a bet on how busy it is */
const waitFor = async (f, ms = 15_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await f()) return true; await new Promise((r) => setTimeout(r, 25)); } return false; };
/** the request an asker has just written has reached these nodes (each has synced and sees it pending) */
const reaches = async (...nodes) => assert.ok(await waitFor(async () => { for (const n of nodes) await n.syncOnce(); return nodes.every((n) => pending(n).length > 0); }), 'the request reached the node');
const quick = { waitMs: 3000, pollMs: 25 };

test('a device asks and another device answers: the request and the reply travel only as entries of the space', async () => {
  const [A, G] = await world(2);
  const rt = runtime(['tiny:1b']);
  assert.equal((await serveOnce(A, { generate: rt })).advertised, true, 'the node says what it serves');
  assert.deepEqual(serving(A).map((n) => n.models), [['tiny:1b']]);

  const asking = ask(G, { prompt: 'say hello', system: 'be brief', ...quick });
  // the node does its pass while the asker waits (in life: its own timer)
  await reaches(A);
  const pass = await serveOnce(A, { generate: rt });
  assert.equal(pass.served.length, 1);
  const got = await asking;

  assert.equal(got.text, '[tiny:1b] say hello');
  assert.equal(got.node, deviceOf(A.writer), 'who answered is read from the signed writer');
  assert.deepEqual({ prompt: rt.calls[0].prompt, system: rt.calls[0].system, model: rt.calls[0].model }, { prompt: 'say hello', system: 'be brief', model: 'tiny:1b' }, 'the node got the words and its own default model');
  // everything is in the log, in order: request, claim, answer
  await A.syncOnce();
  const ops = A.view().filter((e) => e.op.startsWith('infer')).map((e) => e.op);
  assert.deepEqual([...new Set(ops)].sort(), ['infer+', 'infer-claim+', 'infer-done+', 'infer-node=']);
  assert.equal(pending(A).length, 0, 'nothing is left waiting');
});

test('no device serving: it says so at once, and how to start one', async () => {
  const [, G] = await world(2);
  await assert.rejects(ask(G, { prompt: 'hi', ...quick }), (e) => e.code === 'NO_NODE' && /--infer/.test(e.message));
  assert.equal(G.view().filter((e) => e.op === 'infer+').length, 0, 'nothing was written for no one to read');
});

test('a model the node does not hold is not asked of it, and a request that names one it holds gets that one', async () => {
  const [A, G] = await world(2);
  const rt = runtime(['small:1b', 'big:8b']);
  await serveOnce(A, { generate: rt }); await G.syncOnce();
  assert.equal(nodesFor(G, 'big:8b').length, 1);
  await assert.rejects(ask(G, { prompt: 'x', model: 'huge:70b', ...quick }), (e) => e.code === 'NO_NODE' && /huge:70b/.test(e.message));
  const asking = ask(G, { prompt: 'x', model: 'big:8b', ...quick });
  await reaches(A); await serveOnce(A, { generate: rt });
  assert.equal((await asking).model, 'big:8b');
  assert.equal(rt.calls[0].model, 'big:8b');
});

test('a request cannot aim a node anywhere: the endpoint is the one its owner started it with', async () => {
  const [A, G] = await world(2);
  const seen = [], fakeFetch = async (url, init) => { seen.push(url); return { ok: true, status: 200, json: async () => (String(url).endsWith('/api/tags') ? { models: [{ name: 'm:1' }] } : { message: { content: 'ok' } }) }; };
  const rt = ollama({ url: 'http://127.0.0.1:11434/', model: 'm:1', fetch: fakeFetch });
  await serveOnce(A, { generate: rt }); await G.syncOnce();
  // a hostile writer puts extra fields on a request, inside the seal and outside it: none of them is read
  const node = askable(G, 'm:1')[0], ctx = { log: G.logName, id: 'evil1', from: deviceOf(G.writer), to: node.device, model: 'm:1' };
  const aim = { url: 'http://169.254.169.254/latest', endpoint: 'http://evil.example' };
  const { seal } = await sealRequest(node.card.box, ctx, { prompt: 'p', ...aim });
  G.append('infer+', { id: 'evil1', to: node.device, model: 'm:1', seal, ...aim }); await G.settle(); await G.syncOnce();
  assert.equal((await serveOnce(A, { generate: rt })).served.length, 1);
  assert.ok(seen.some((u) => u.endsWith('/api/chat')) && seen.every((u) => u.startsWith('http://127.0.0.1:11434/api/')), `only its own runtime was called: ${seen.join(' ')}`);
});

test('two nodes: the asker picks one, here the maker\'s own, and the other leaves the request alone', async () => {
  const [A, B2, G] = await world(3);
  const ra = runtime(['m:1']), rb = runtime(['m:1']);
  await serveOnce(A, { generate: ra }); await serveOnce(B2, { generate: rb }); await G.syncOnce();
  assert.equal(serving(G).length, 2);
  const asking = ask(G, { prompt: 'who', ...quick });
  await reaches(A, B2);
  const a = await serveOnce(A, { generate: ra });
  const b = await serveOnce(B2, { generate: rb });
  const got = await asking;
  assert.deepEqual([a.served.length, b.served.length], [1, 0], 'answered once, by the device asked');
  assert.equal(ra.calls.length + rb.calls.length, 1, 'the model ran once');
  assert.equal(got.text, '[m:1] who');
});

test('nobody answers in time: the request is withdrawn, so a node that wakes later does not run it', async () => {
  const [A, G] = await world(2);
  const rt = runtime(['m:1']);
  await serveOnce(A, { generate: rt }); await G.syncOnce();
  await assert.rejects(ask(G, { prompt: 'too late', waitMs: 300, pollMs: 40 }), (e) => e.code === 'TIMEOUT');
  await G.settle(); await A.syncOnce();
  assert.equal(pending(A).length, 0, 'a withdrawn request is not pending');
  const pass = await serveOnce(A, { generate: rt });
  assert.equal(pass.served.length, 0);
  assert.equal(rt.calls.length, 0);
});

test('the model fails: the asker is told, in words that carry nothing of the node\'s computer', async () => {
  const [A, G] = await world(2);
  const rt = runtime(['m:1'], { fail: 'connect ECONNREFUSED 127.0.0.1:11434 /Users/someone/secret' });
  await serveOnce(A, { generate: rt }); await G.syncOnce();
  const asking = ask(G, { prompt: 'x', ...quick }).catch((e) => e);
  await reaches(A); await serveOnce(A, { generate: rt });
  const e = await asking;
  assert.equal(e.code, 'NODE_FAILED');
  assert.ok(!/127\.0\.0\.1|Users|ECONNREFUSED/.test(e.message), e.message);   // regex-ok: a path and an address in an error, not language
});

test('a node whose model runtime is down stops saying it serves, so asking fails at once rather than waiting', async () => {
  const [A, G] = await world(2);
  const rt = runtime(['m:1']);
  await serveOnce(A, { generate: rt }); await G.syncOnce();
  assert.equal(serving(G).length, 1);
  const down = { def: 'm:1', async models() { throw new Error('refused'); }, async generate() { throw new Error('refused'); } };
  const pass = await serveOnce(A, { generate: down });
  assert.equal(pass.errors.length, 1);
  await G.syncOnce();
  assert.equal(serving(G).length, 0, 'its newest word says it serves nothing');
  await assert.rejects(ask(G, { prompt: 'x', ...quick }), (e) => e.code === 'NO_NODE');
});

test('an answer counts only from a device that serves models: a forged one is not read', async () => {
  const [A, G, M] = await world(3);
  const rt = runtime(['m:1']);
  await serveOnce(A, { generate: rt }); await G.syncOnce(); await M.syncOnce();
  const asking = ask(G, { prompt: 'real question', ...quick });
  assert.ok(await waitFor(async () => { await M.syncOnce(); return M.view().some((e) => e.op === 'infer+'); }), 'M sees the request');
  await M.syncOnce();
  const req = M.view().find((e) => e.op === 'infer+');
  M.append('infer-done+', { req: req.body.id, node: deviceOf(A.writer), model: 'm:1', text: 'FORGED' }); await M.settle(); await M.syncOnce();   // a member that is no node, naming a node in the body
  await G.syncOnce();
  assert.equal(answerOf(G, req.body.id), null, 'the forged answer is not an answer');
  await serveOnce(A, { generate: rt });
  assert.equal((await asking).text, '[m:1] real question');
});

test('a request over the line is refused by the asker, and by a node that meets one anyway', async () => {
  const [A, G] = await world(2);
  const rt = runtime(['m:1']);
  await serveOnce(A, { generate: rt }); await G.syncOnce();
  await assert.rejects(ask(G, { prompt: 'x'.repeat(T.maxPrompt + 1), ...quick }), (e) => e.code === 'TOO_LONG');
  G.append('infer+', { id: 'big1', prompt: 'x'.repeat(T.maxPrompt + 1) }); await G.settle(); await A.syncOnce();
  assert.equal((await serveOnce(A, { generate: rt })).served.length, 0);
  assert.equal(rt.calls.length, 0);
});

test('remoteAskModel is the (user, system) => text that swarms and automations take; serve() keeps a node answering', async () => {
  const [A, G] = await world(2);
  const rt = runtime(['m:1']);
  const stop = serve(A, { generate: rt, passMs: 50 });
  try {
    assert.ok(await waitFor(async () => { await G.syncOnce(); return serving(G).length > 0; }), 'the node has said it serves'); await G.syncOnce();
    const askModel = remoteAskModel(G, quick);
    assert.equal(await askModel('two plus two', 'be exact'), '[m:1] two plus two');
    assert.equal(rt.calls.at(-1).system, 'be exact');
  } finally { stop(); }
});

test('a node leaves alone a request for a model it does not hold, even one written by hand around ask()', async () => {
  const [A, G] = await world(2);
  const rt = runtime(['small:1b']);
  await serveOnce(A, { generate: rt }); await G.syncOnce();
  G.append('infer+', { id: 'hand1', prompt: 'p', model: 'huge:70b' }); await G.settle(); await G.syncOnce();
  const pass = await serveOnce(A, { generate: rt });
  assert.equal(pass.served.length, 0);
  assert.equal(rt.calls.length, 0, 'the model did not run');
  assert.equal(pending(A).length, 1, 'it stays pending, for a node that does hold that model');
});

test('only entries that count are read: an entry no grant reaches is nothing', () => {
  const E = (op, body, writer, ok) => ({ id: `${op}${Math.random()}`, op, body, writer, ok, ts: 1, of: [], seen: [] });
  const stub = (list) => ({ view: () => list });
  const good = [E('infer-node=', { device: 'aaaaaaaa', models: ['m'], def: 'm' }, 'aaaaaaaa.t1', true), E('infer+', { id: 'r1', prompt: 'p' }, 'bbbbbbbb.t1', true)];
  assert.equal(read(stub(good)).requests.length, 1, 'control: a counted request is read');
  assert.equal(read(stub(good)).nodes.size, 1, 'control: a counted node is read');
  const bad = good.map((e) => ({ ...e, ok: false }));
  assert.equal(read(stub(bad)).requests.length, 0);
  assert.equal(read(stub(bad)).nodes.size, 0);
  const claimBad = [good[0], good[1], E('infer-claim+', { req: 'r1' }, 'aaaaaaaa.t1', false), E('infer-done+', { req: 'r1', text: 'x' }, 'aaaaaaaa.t1', false)];
  assert.equal(read(stub(claimBad)).claims.size + read(stub(claimBad)).done.size, 0, 'a claim or an answer no grant reaches does not block or answer a request');
});

test('a device whose link was turned off can no longer spend a node: what it writes is held back, so the node never sees it', async () => {
  const [A, G] = await world(2);
  const rt = runtime(['m:1']);
  await serveOnce(A, { generate: rt }); await G.syncOnce();
  await A.unshare();   // the link G joined with is revoked
  const stop = serve(A, { generate: rt, passMs: 50 });
  try {
    await assert.rejects(ask(G, { prompt: 'let me in', waitMs: 600, pollMs: 40 }), (e) => e.code === 'TIMEOUT');
  } finally { stop(); }
  assert.equal(rt.calls.length, 0, 'the model never ran for it');
  assert.equal(pending(A).length, 0);
});

test('an automation\'s model node asks another device of the space, and the run is audited like any other', async () => {
  const [A, G] = await world(2);
  const rt = runtime(['m:1']);
  const stop = serve(A, { generate: rt, passMs: 50 });
  try {
    assert.ok(await waitFor(async () => { await G.syncOnce(); return serving(G).length > 0; }), 'the node has said it serves'); await G.syncOnce();
    const graph = { name: 'ask-it', nodes: [
      { id: 't', type: 'text', fields: { text: 'name a colour' } },
      { id: 'm', type: 'model', fields: { system: 'one word' } },
    ], edges: [{ from: 't', fromPort: 'text', to: 'm', toPort: 'prompt' }] };
    const run = await G.runAutomation(graph, {});
    assert.equal(run.ok, true, JSON.stringify(run.results));
    assert.equal(run.results.m.output.answer, '[m:1] name a colour');
    assert.equal(run.results.m.output.node, deviceOf(A.writer), 'the audit says which device did the thinking');
    assert.equal(rt.calls.at(-1).system, 'one word');
    assert.ok(G.automationLog().some((e) => e.op === 'auto-node+' && e.body.node === 'm' && e.body.ok), 'the node result is an entry');
  } finally { stop(); }
});

test('the model node uses a model on this device when the caller has one, and says what to do when nothing can answer', async () => {
  const [, G] = await world(2);
  const g = (fields) => ({ name: 'm', nodes: [{ id: 'm', type: 'model', fields }], edges: [] });
  const local = await G.runAutomation(g({ prompt: 'hi', model: 'x' }), { askModel: async (user, system, o) => `local:${user}:${o.model}` });
  assert.equal(local.results.m.output.answer, 'local:hi:x');
  assert.equal(local.results.m.output.node, 'this device');
  const none = await G.runAutomation(g({ prompt: 'hi' }), {});
  assert.equal(none.ok, false);
  assert.match(none.results.m.error, /--infer/, 'the error says how to start a node');
  const empty = await G.runAutomation(g({}), {});
  assert.match(empty.results.m.error, /something to ask/);
});

test('the person\'s list of what they did does not carry the machinery, and a timed-out request is not a "deletion"', async () => {
  const [A, G] = await world(2);
  const rt = runtime(['m:1']);
  await serveOnce(A, { generate: rt }); await G.syncOnce();
  await ask(G, { prompt: 'gone', waitMs: 200, pollMs: 40 }).catch(() => {});
  const asking = ask(G, { prompt: 'kept', ...quick });
  await reaches(A); await serveOnce(A, { generate: rt }); await asking;
  assert.deepEqual(actions(G.view()).filter((a) => /infer|answer|model|request/i.test(JSON.stringify(a))), []);   // regex-ok: asserting on words of our own labels
});

test('the runtimes: Ollama and an OpenAI-style server are called as they expect, and read back whole', async () => {
  const calls = [];
  const f = (reply) => async (url, init = {}) => { calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null }); return { ok: true, status: 200, json: async () => reply(url) }; };
  const o = ollama({ url: 'http://127.0.0.1:11434///', model: 'a', fetch: f((u) => (u.endsWith('/api/tags') ? { models: [{ name: 'a' }, { model: 'b' }] } : { message: { content: ' hi ' } })) });
  assert.deepEqual(await o.models(), ['a', 'b']);
  assert.deepEqual(await o.generate({ prompt: 'p', system: 's', model: 'a', temperature: 0.5, maxTokens: 9 }), { text: 'hi', model: 'a' });
  const chat = calls.find((c) => c.url === 'http://127.0.0.1:11434/api/chat');
  assert.deepEqual(chat.body, { model: 'a', stream: false, messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'p' }], options: { temperature: 0.5, num_predict: 9 } });

  calls.length = 0;
  const c = openaiCompatible({ url: 'http://127.0.0.1:8080/v1', key: 'k', fetch: f((u) => (u.endsWith('/models') ? { data: [{ id: 'x' }] } : { choices: [{ message: { content: 'yo' } }] })) });
  assert.deepEqual(await c.models(), ['x']);
  assert.deepEqual(await c.generate({ prompt: 'p', model: 'x', temperature: 0, maxTokens: 5 }), { text: 'yo', model: 'x' });
  assert.equal(calls[0].init.headers.Authorization, 'Bearer k');
  assert.deepEqual(calls[1].body, { model: 'x', stream: false, messages: [{ role: 'user', content: 'p' }], temperature: 0, max_tokens: 5 });

  for (const make of [ollama, openaiCompatible]) assert.throws(() => make({ url: 'http://elsewhere.example:1' }), /not on this computer/);
  const down = ollama({ fetch: async () => ({ ok: false, status: 503, json: async () => ({}) }) });
  await assert.rejects(down.models(), /503/);
});

test('how answering is going is read from the log: a real wait is a number, and too few answers say "unknown"', async () => {
  const [A, G] = await world(2), rt = runtime(['tiny:1b']);
  await serveOnce(A, { generate: rt });
  const asking = ask(G, { prompt: 'hi', ...quick });
  await reaches(A);
  const waiting = answerHealth(A, Date.now() + 5000);
  assert.equal(waiting.waiting, 1); assert.ok(waiting.oldest >= 5000, String(waiting.oldest));
  await serveOnce(A, { generate: rt }); await asking; await A.syncOnce();
  const after = answerHealth(A);
  assert.deepEqual([after.state, after.why, after.waiting, after.oldest], ['unknown', 'insufficient_history', 0, 0]);
});
