// Each waiting call over shared memory gets its own answer (native/node/shared.mjs): many calls one after another from several threads, answers of all lengths, some longer than the room
import test from 'node:test'; import assert from 'node:assert/strict'; import { Worker } from 'node:worker_threads'; import { answering } from '../native/node/shared.mjs';
const SHARED = new URL('../native/node/shared.mjs', import.meta.url).href;
const SIDE = `const { parentPort, workerData } = require('node:worker_threads'); import(${JSON.stringify(SHARED)}).then(({ waited }) => { const S = { port: parentPort, sab: null }; let wrong = 0; for (let i = 1; i <= workerData.calls; i++) { const long = i % 997 === 0 ? 300000 + i : i % 60, out = waited(S, new Uint8Array(new Uint32Array([i, long]).buffer)); if (out.length !== long + 4 || new DataView(out.buffer).getUint32(0, true) !== i || (long && out[long + 3] !== (i & 255))) wrong++; } parentPort.postMessage({ wrong }); });`;
test('no call is given another call\'s answer', { timeout: 60000 }, async () => {
  let turn = Promise.resolve(); const serve = async (body) => { const [i, long] = new Uint32Array(body), out = new Uint8Array(long + 4).fill(i & 255, 4); new DataView(out.buffer).setUint32(0, i, true); return out.buffer; };
  const wrong = await Promise.all([1, 2, 3].map(() => new Promise((ok, no) => { const w = new Worker(SIDE, { eval: true, workerData: { calls: 30000 } }), heard = answering(serve, (f) => { turn = turn.then(f); }); w.on('error', no); w.on('message', (m) => { if (heard({ ...m })) return; w.terminate(); ok(m.wrong); }); })));
  assert.deepEqual(wrong, [0, 0, 0]);
});
