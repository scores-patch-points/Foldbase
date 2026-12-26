// resources.mjs and desktop/system-info.cjs: a device is described only by entries that count and by the device that signed them, the description can be
// taken back, an unchanged one is not written twice, and a shared model is asked and answered through the log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resourcesIn, gpuName, detect, announce, offerOf, serveModels, ask, serving, localModels } from '../resources.mjs';
import { recordAsks } from '../infer.mjs';
const ASKED = []; recordAsks((r) => ASKED.push(r));   // nothing is asked unless it is written down first

const { systemInfo } = createRequire(import.meta.url)('../../desktop/system-info.cjs');
const GB = 1024 ** 3;

/** a space that is only its log: every entry counts, and ids go up in the order written */
function miniSpace(writer = 'aaaa1111.t1') {
  const log = [];
  return { log, writer, logName: 'mini', view: () => log, append(op, body) { const e = { id: `e${String(log.length).padStart(4, '0')}`, op, body, writer, ok: true }; log.push(e); return e; }, settle: async () => {},
    inferCard: (box) => ({ pub: 'aaaa1111', box, sig: '' }), inferCardFrom: () => true, trustsDevice: () => true };   // the key a serving node is sealed to (infer.mjs): every card counts here too
}

test('only entries that count describe a device, the writer names it, and taking it back removes it', () => {
  const e = (id, body, more = {}) => ({ id, op: 'node-res=', writer: 'aaaa1111.t1', ok: true, body, ...more });
  assert.equal(resourcesIn([e('1', { device: 'someone-else', cores: 8 })]).get('aaaa1111').cores, 8, 'the signed writer, not the field');
  assert.equal(resourcesIn([e('1', { cores: 8 }, { ok: false })]).size, 0);
  assert.equal(resourcesIn([e('1', { cores: 8 }), e('2', { off: true })]).size, 0);
  assert.equal(resourcesIn([e('1', { cores: 8 }), { id: '2', op: 'retract', writer: 'aaaa1111.t1', ok: true, body: { of: '1' } }]).size, 0);
});

test('the graphics chip is read out of the browser string', () => {
  assert.equal(gpuName('ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Pro, Unspecified Version)'), 'Apple M2 Pro');
  assert.equal(gpuName('ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 Direct3D11 vs_5_0 ps_5_0, D3D11)'), 'NVIDIA GeForce RTX 3080');
  assert.equal(gpuName('Mali-G78'), 'Mali-G78');
});

test('the desktop app is believed about the machine; a browser is marked as saying only what it lets a page know', async () => {
  const nav = { hardwareConcurrency: 4, deviceMemory: 8, storage: { estimate: async () => ({ quota: 5 * GB, usage: GB }) } };
  const web = await detect({ nav, doc: null, host: null });
  assert.deepEqual([web.cores, web.memory, web.rough, web.free, web.total, web.allowed], [4, 8 * GB, true, 4 * GB, 5 * GB, true]);
  const desk = await detect({ nav, doc: null, host: { system: async () => ({ cores: 10, cpu: 'M2', memory: 32 * GB, free: 100 * GB, total: 500 * GB }) } });
  assert.deepEqual([desk.cores, desk.cpu, desk.memory, desk.rough, desk.free, desk.allowed], [10, 'M2', 32 * GB, false, 100 * GB, false]);
  const sys = systemInfo('/x', { system: { cpus: () => [{ model: ' Chip ' }, { model: 'Chip' }], totalmem: () => 7 }, files: { statfsSync: () => ({ bsize: 2, bavail: 3, blocks: 5 }) } });
  assert.deepEqual(sys, { cores: 2, cpu: 'Chip', memory: 7, free: 6, total: 10 });
});

test('only the figures of what is shared are said; once, again when it differs, and taken back when nothing is shared', async () => {
  const space = miniSpace(), info = { cores: 8, cpu: 'c', memory: 8 * GB, rough: true, gpu: 'G', free: 10.2 * GB, total: 20 * GB, allowed: true };
  assert.deepEqual(offerOf(info, { storage: true }), { shares: ['storage'], free: 10 * GB, total: 20 * GB, allowed: true }, 'sharing storage says nothing about the processor or graphics');
  assert.deepEqual(Object.keys(offerOf(info, { gpu: true })).sort(), ['cores', 'cpu', 'gpu', 'memory', 'rough', 'shares']);
  assert.equal(await announce(space, info, {}), false, 'nothing shared, nothing written');
  assert.equal(await announce(space, info, { storage: true }), true);
  assert.equal(await announce(space, { ...info, free: 10.1 * GB }, { storage: true }), false, 'the same to the nearest gigabyte');
  assert.equal(await announce(space, info, { storage: true, gpu: true }), true);
  assert.equal(await announce(space, info, {}), true);
  assert.equal(resourcesIn(space.log).size, 0);
  assert.equal(space.log.length, 3);
});

test('a shared model answers a request through the log, and stopping takes the offer back', async () => {
  const space = miniSpace();
  const generate = { def: 'tiny', models: async () => ['tiny'], generate: async ({ prompt }) => ({ text: `heard: ${prompt}` }) };
  assert.deepEqual(await localModels(generate), ['tiny']);
  assert.deepEqual(await localModels({ models: async () => { throw new Error('nothing there'); } }), []);
  const stop = serveModels(space, { generate, passMs: 5 });
  try {
    for (let i = 0; i < 400 && !serving(space).length; i++) await new Promise((r) => setTimeout(r, 5));   // the first pass says what it serves
    const got = await ask(space, { prompt: 'hello', pollMs: 5, waitMs: 2000 });
    assert.deepEqual([got.text, got.model, got.node], ['heard: hello', 'tiny', 'aaaa1111']);
    assert.ok(!JSON.stringify(space.log).includes('hello'), 'neither the question nor the answer is in the log unsealed');
  } finally { await stop(); }   // a failure must not leave the node's timer keeping the run alive
  await assert.rejects(ask(space, { prompt: 'again', waitMs: 50 }), (e) => e.code === 'NO_NODE');
});
