// infer-seal.mjs and what infer.mjs does with it: a model request and its reply are for the asking device and the serving device only. Real devices over a real
// relay; the model is a stand-in. What would show it wrong: a member of the space finding the words of a prompt or a reply anywhere in its own log; a request
// run or a reply taken that the one device asked did not handle; a word sent unsealed because a node could not seal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { ask, serveOnce, pending, serving, askable, read, deviceOf, NOT_SEALED, T } from '../infer.mjs';
import { newBox, sealRequest, openRequest, sealReply, openReply } from '../infer-seal.mjs';
import { agentTurn } from '../agent-door.mjs';
import { recordAsks } from '../infer.mjs';
const ASKED = []; recordAsks((r) => ASKED.push(r));   // nothing is asked unless it is written down first

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
const open = async (extra = {}) => { const sp = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, ...extra }); opened.push(sp); return sp; };
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });

/** the maker, and as many joined devices as asked for, all over one relay */
async function world(n = 2, maker = mk()) {
  const r = await startRelay({ port: 0 }); relays.push(r);
  const A = await open(maker);
  const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle(); await A.syncOnce();
  const rest = []; for (let i = 1; i < n; i++) rest.push(await open({ join: link }));
  return [A, ...rest];
}
function runtime(models, say = (req) => `[${req.model}] ${req.prompt}`) {
  const calls = [];
  return { calls, def: models[0], async models() { return models; }, async generate(req) { calls.push(req); return { text: say(req), model: req.model, usage: { in: 3, out: 4 } }; } };
}
const waitFor = async (f, ms = 15_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await f()) return true; await new Promise((r) => setTimeout(r, 25)); } return false; };
const reaches = async (...nodes) => assert.ok(await waitFor(async () => { for (const n of nodes) await n.syncOnce(); return nodes.every((n) => pending(n).length > 0); }), 'the request reached the node');
const quick = { waitMs: 6000, pollMs: 25 };
/** every word a device holds: its whole log, machinery and all */
const holds = (space) => JSON.stringify(space.raw()) + JSON.stringify(space.view());
const requests = (space) => space.view().filter((e) => e.op === 'infer+');

test('a third device of the space holds the request and the reply, and can read neither', async () => {
  const [A, G, M] = await world(3);
  const rt = runtime(['m:1'], () => 'REPLY-c1d9 the answer');
  await serveOnce(A, { generate: rt }); await G.syncOnce();
  const asking = ask(G, { prompt: 'PROMPT-7f3a what is in the file', system: 'SYSTEM-02be be brief', ...quick });
  await reaches(A); await serveOnce(A, { generate: rt });
  const got = await asking;
  assert.equal(got.text, 'REPLY-c1d9 the answer', 'the asker reads it');
  assert.deepEqual(got.usage, { in: 3, out: 4 });
  assert.equal(rt.calls[0].prompt, 'PROMPT-7f3a what is in the file', 'so does the device that ran it');

  await M.syncOnce();
  const [req] = requests(M), done = M.view().find((e) => e.op === 'infer-done+');
  assert.ok(req && done, 'M holds both entries');
  for (const word of ['PROMPT-7f3a', 'SYSTEM-02be', 'REPLY-c1d9', 'what is in the file', 'the answer']) for (const [who, sp] of [['M', M], ['the node', A], ['the asker', G]]) assert.ok(!holds(sp).includes(word), `${who}'s log holds "${word}"`);
  // what it can see, said plainly: who asked whom, for which model, and how long
  assert.deepEqual(Object.keys(req.body).sort(), ['id', 'seal', 'to']);
  assert.deepEqual(Object.keys(done.body).sort(), ['node', 'req', 'seal']);
  assert.equal(req.body.to, deviceOf(A.writer));
  // and it cannot open them: not with a key of its own, and not with the key it holds for the space's sealed messages
  const ctx = { log: M.logName, id: req.body.id, from: deviceOf(G.writer), to: req.body.to, model: '' };
  assert.equal(await openRequest(newBox().secret, ctx, req.body.seal), null);
  await assert.rejects(M.openSealed(req.body.seal.w));
  assert.equal(await openReply(crypto.getRandomValues(new Uint8Array(32)), ctx, done.body.seal), null);
});

test('an agent\'s source code and command output are not readable by a third device either', async () => {
  const [A, G, M] = await world(3);
  const rt = runtime(['m:1'], () => JSON.stringify({ tool: 'reply', text: 'DONE-55aa' }));
  await serveOnce(A, { generate: rt }); await G.syncOnce();
  const messages = [{ role: 'user', content: 'fix it' }, { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read', arguments: '{"path":"secret.js"}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'const APIKEY_9b7e = "hunter2-SOURCE";' }];
  const tools = [{ type: 'function', function: { name: 'read', description: 'Read a file.', parameters: { type: 'object', properties: { path: { type: 'string' } } } } }];
  const turning = agentTurn(G, { model: 'm:1', messages, tools, waitMs: 8000 });
  await reaches(A); await serveOnce(A, { generate: rt });
  assert.equal((await turning).content, 'DONE-55aa');
  assert.match(rt.calls[0].messages.map((m) => m.content).join('\n'), /hunter2-SOURCE/, 'the model was given the file');
  await M.syncOnce();
  for (const word of ['hunter2-SOURCE', 'APIKEY_9b7e', 'secret.js', 'DONE-55aa', 'fix it']) assert.ok(!holds(M).includes(word), `M reads "${word}"`);
});

test('a member that offers the same model is never asked while a trusted device serves it, and cannot take or block a request', async () => {
  const [A, G, M] = await world(3);
  const ra = runtime(['m:1']), rm = runtime(['m:1']);
  await serveOnce(M, { generate: rm }); await serveOnce(A, { generate: ra }); await G.syncOnce();
  assert.equal(askable(G, 'm:1').length, 2, 'both can be sealed to');
  assert.ok(G.trustsDevice(A.devicePub), 'the maker\'s own device is trusted');
  assert.ok(!G.trustsDevice(M.devicePub), 'a device that joined by link is not, until someone says so');
  for (let i = 0; i < 3; i++) {
    const asking = ask(G, { prompt: `question ${i}`, ...quick });
    await reaches(A, M);
    const req = M.view().filter((e) => e.op === 'infer+').at(-1);
    M.append('infer-claim+', { req: req.body.id, node: deviceOf(M.writer), at: Date.now() }); await M.settle(); await M.syncOnce();   // M grabs at it
    M.append('infer-done+', { req: req.body.id, node: deviceOf(M.writer), text: 'FORGED', model: 'm:1' }); await M.settle(); await M.syncOnce();   // and answers it, unsealed
    M.append('infer-done+', { req: req.body.id, node: deviceOf(M.writer), seal: await sealReply(crypto.getRandomValues(new Uint8Array(32)), { log: M.logName, id: req.body.id, from: deviceOf(G.writer), to: deviceOf(A.writer), model: '' }, { text: 'FORGED' }) }); await M.settle(); await M.syncOnce();
    await A.syncOnce();
    assert.equal((await serveOnce(A, { generate: ra })).served.length, 1, 'the device that was asked still takes it');
    assert.equal((await asking).text, `[m:1] question ${i}`);
  }
  assert.equal((await serveOnce(M, { generate: rm })).served.length, 0);
  assert.equal(rm.calls.length, 0, 'M ran nothing');
});

test('a trusted device that stays silent is waited for: the request is not handed to a device that is not trusted', async () => {
  const [A, G, M] = await world(3);
  const ra = runtime(['m:1']), rm = runtime(['m:1']);
  await serveOnce(A, { generate: ra }); await serveOnce(M, { generate: rm }); await G.syncOnce();
  await assert.rejects(ask(G, { prompt: 'only for A', waitMs: 900, pollMs: 25, claimMs: 100 }), (e) => e.code === 'TIMEOUT' && /Only devices you trust were asked/.test(e.message));   // regex-ok: asserting on words of our own
  const written = G.raw().filter((e) => e.kind === 'infer');   // every copy ever written, the withdrawn one with it
  assert.deepEqual(written.map((e) => e.body.to), [deviceOf(A.writer)], 'one copy, sealed to the trusted device alone');
  assert.equal((await serveOnce(M, { generate: rm })).served.length, 0);
  assert.equal(rm.calls.length, 0);
});

test('a device that does not claim is followed by the next: one runs it, the other\'s copy is withdrawn, and it is asked last from then on', async (t) => {
  const [, G, C, D] = await world(4);   // two devices of equal standing
  G.trustsDevice = () => true;   // both are the person's own
  const rc = runtime(['m:1']), rd = runtime(['m:1']);
  await serveOnce(C, { generate: rc }); await serveOnce(D, { generate: rd }); await G.syncOnce();
  t.mock.method(Math, 'random', () => 1e-9);   // chance falls on the first of those listed: C
  assert.equal(askable(G, 'm:1')[0].device, deviceOf(C.writer));
  const asking = ask(G, { prompt: 'anyone', waitMs: 10_000, pollMs: 25, claimMs: 300 });
  assert.ok(await waitFor(async () => { await D.syncOnce(); return pending(D, (r) => r.to === deviceOf(D.writer)).length > 0; }), 'D is asked once C has said nothing');
  await serveOnce(D, { generate: rd });
  const got = await asking;
  assert.equal(got.node, deviceOf(D.writer));
  await C.syncOnce();
  assert.equal((await serveOnce(C, { generate: rc })).served.length, 0, 'C wakes later and finds nothing to do');
  assert.equal(rc.calls.length, 0);

  const before = requests(G).length;
  const again = ask(G, { prompt: 'once more', waitMs: 10_000, pollMs: 25, claimMs: 5000 });
  await reaches(D); await serveOnce(D, { generate: rd });
  assert.equal((await again).node, deviceOf(D.writer));
  assert.equal(requests(G).length, before + 1, 'asked D straight away');
});

test('a node that starts again has a new key: what was sealed to the old one is sealed again, and the old one can open nothing', async () => {
  const disk = mk();
  const [A, G] = await world(2, disk);
  const before = runtime(['m:1']);
  await serveOnce(A, { generate: before }); await G.syncOnce();
  const oldKey = serving(G)[0].card.box;
  const asking = ask(G, { prompt: 'survives a restart', waitMs: 20_000, pollMs: 25, claimMs: 60_000 });
  await reaches(A);
  await A.settle(); A.close();
  const A2 = await open(disk), after = runtime(['m:1']);
  await A2.syncOnce();
  const first = await serveOnce(A2, { generate: after });
  assert.ok(first.advertised, 'a new key is said');
  assert.equal(first.served.length, 0, 'the copy sealed to the old key does not open');
  assert.ok(await waitFor(async () => (await serveOnce(A2, { generate: after })).served.length > 0), 'the asker sealed it again');
  assert.equal((await asking).text, '[m:1] survives a restart');
  assert.notEqual(serving(G)[0].card.box, oldKey);
  assert.equal(before.calls.length, 0);
});

test('a node that cannot be sealed to is not asked: nothing is written, and the words say why', async () => {
  const [A, G, M] = await world(3);
  M.append('infer-node=', { device: deviceOf(M.writer), models: ['old:1'], def: 'old:1' }); await M.settle(); await M.syncOnce(); await G.syncOnce();   // an older node
  assert.equal(serving(G).length, 1);
  await assert.rejects(ask(G, { prompt: 'PLAIN-31fc', model: 'old:1', ...quick }), (e) => e.code === 'NO_SEAL' && /update/.test(e.message) && /Nothing was sent/.test(e.message));
  await assert.rejects(agentTurn(G, { model: 'old:1', messages: [{ role: 'user', content: 'PLAIN-31fc' }] }), (e) => e.code === 'NO_SEAL');
  assert.equal(requests(G).length, 0, 'no request was written');
  assert.ok(!holds(G).includes('PLAIN-31fc'));
  // a card that names the maker's device but holds another key was not signed by it, so it is no card
  await serveOnce(A, { generate: runtime(['m:1']) }); await M.syncOnce();
  const real = serving(M).find((n) => n.card).card, sent = M.view().find((e) => e.op === 'infer-node=' && e.body.seal);
  M.append('infer-node=', { device: deviceOf(M.writer), models: ['old:1'], def: 'old:1', seal: { ...sent.body.seal, box: newBox().pub } }); await M.settle(); await M.syncOnce(); await G.syncOnce();
  await assert.rejects(ask(G, { prompt: 'x', model: 'old:1', ...quick }), (e) => e.code === 'NO_SEAL');
  assert.ok(real.box.startsWith('xw1.'), 'the real node\'s key is the hybrid one');
});

test('a request that came unsealed is refused, not run, and the older device that wrote it is told', async () => {
  const [A, G] = await world(2);
  const rt = runtime(['m:1']);
  await serveOnce(A, { generate: rt }); await G.syncOnce();
  G.append('infer+', { id: 'old1', prompt: 'from an older device' }); await G.settle(); await G.syncOnce();
  const pass = await serveOnce(A, { generate: rt });
  assert.equal(rt.calls.length, 0, 'the model did not run');
  assert.equal(pass.served.length, 0);
  await G.syncOnce();
  assert.equal(G.view().find((e) => e.op === 'infer-done+' && e.body.req === 'old1').body.error, NOT_SEALED);
  assert.equal(pending(A).length, 0);
});

test('a sealed request copied by another member is not run again, under its own id or another', async () => {
  const [A, G, M] = await world(3);
  const rt = runtime(['m:1']);
  await serveOnce(A, { generate: rt }); await G.syncOnce();
  const asking = ask(G, { prompt: 'mine', ...quick });
  await reaches(A); await serveOnce(A, { generate: rt }); await asking;
  await M.syncOnce();
  const { id, to, seal } = requests(M)[0].body;
  M.append('infer+', { id, to, seal }); M.append('infer+', { id: 'copy1', to, seal }); await M.settle(); await M.syncOnce(); await A.syncOnce();
  assert.equal((await serveOnce(A, { generate: rt })).served.length, 0);
  assert.equal(rt.calls.length, 1, 'it ran the once');
});

test('what a sealed request holds is checked as before: over the line is not run, and words around it are not read', async () => {
  const [A, G] = await world(2);
  const rt = runtime(['m:1']);
  await serveOnce(A, { generate: rt }); await G.syncOnce();
  const node = askable(G)[0];
  const write = async (id, content) => {
    const ctx = { log: G.logName, id, from: deviceOf(G.writer), to: node.device, model: '' };
    const { key, seal } = await sealRequest(node.card.box, ctx, content);
    G.append('infer+', { id, to: node.device, seal }); await G.settle(); await G.syncOnce(); await serveOnce(A, { generate: rt }); await G.syncOnce();
    return openReply(key, ctx, read(G).done.get(id)[0].body.seal);
  };
  assert.match((await write('big1', { prompt: 'x'.repeat(T.maxPrompt + 1) })).error, /not a request/);
  assert.match((await write('junk1', 'just a string')).error, /not a request/);
  assert.equal(rt.calls.length, 0);
  assert.equal((await write('url1', { prompt: 'p', url: 'http://169.254.169.254/', endpoint: 'http://evil.example' })).text, '[m:1] p');
  assert.ok(!('url' in rt.calls[0]) && !('endpoint' in rt.calls[0]), 'only the fields a request has reach the runtime');
});

test('a sealed thing opens only for what it was sealed for', async () => {
  const box = newBox(), ctx = { log: 'L', id: 'r1', from: 'aaaa', to: 'bbbb', model: 'm' };
  const { key, seal } = await sealRequest(box.pub, ctx, { prompt: 'p' });
  assert.equal((await openRequest(box.secret, ctx, seal)).content.prompt, 'p');
  for (const k of Object.keys(ctx)) assert.equal(await openRequest(box.secret, { ...ctx, [k]: 'other' }, seal), null, `moved to another ${k}`);
  const reply = await sealReply(key, ctx, { text: 't' });
  assert.equal((await openReply(key, ctx, reply)).text, 't');
  assert.equal(await openReply(key, { ...ctx, id: 'r2' }, reply), null, 'the reply to another request');
  assert.equal(await openReply(key, ctx, { c: seal.c }), null, 'a request is not read as a reply');
});

test('a second key under a trusted device\'s name does not replace it', () => {
  const E = (op, body, writer) => ({ id: `${op}${Math.random()}`, op, body, writer, ok: true, ts: 1, of: [], seen: [] });
  const node = (pub) => E('infer-node=', { device: 'aaaaaaaa', models: ['m'], seal: { pub, box: newBox().pub } }, 'aaaaaaaa.t1');
  const good = node('good'), other = node('other');
  const stub = (trusted) => ({ view: () => [good, other], inferCardFrom: () => true, trustsDevice: (p) => trusted.includes(p) });
  assert.equal(read(stub(['good'])).nodes.get('aaaaaaaa').card.pub, 'good');
  assert.equal(read(stub([])).nodes.get('aaaaaaaa').card.pub, 'other', 'control: with no trust the newest word stands');
});
