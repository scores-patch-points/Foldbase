// Storage and AI answers as one commons (app/commons-ledger.mjs), and reading a copy back before it counts (redundancy.mjs, engine checkFileAt).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ledger, inTurn, waitState, recent } from '../commons-ledger.mjs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { addFile } from '../connect/data.mjs';

const file = (id, by, hash, size) => ({ id, kind: 'file+', by, body: { hash, size } });

test('who gave and who used add to zero, and the rate is the one the network shows', () => {
  const b = ledger([file('1', 'aaaa', 'h1', 5000), { id: '2', kind: 'keep=', by: 'aaaa', body: { hash: 'h1', nodes: ['bbbb'] } }], [{ asker: 'aaaa', server: 'bbbb' }, { asker: 'bbbb', server: 'bbbb' }]);
  const of = Object.fromEntries(b.perDevice.map((d) => [d.device, d]));
  assert.equal(of.aaaa.computeUsed, 1); assert.equal(of.bbbb.computeUsed, 0, 'its own question is not counted');
  assert.equal(b.rate, 5000); assert.equal(of.aaaa.balance, -10000);
  assert.ok(Math.abs(b.conserved) < 1e-9, String(b.conserved));
  assert.deepEqual(b.behind, ['aaaa']);
});

test('order changes only when the material says answering is strained; nobody is dropped', () => {
  const b = ledger([], [{ asker: 'aaaa', server: 'bbbb' }]), q = [{ id: 'x', by: 'aaaa.t' }, { id: 'y', by: 'bbbb.t' }];
  const waits = Array.from({ length: 32 }, (_, i) => 1000 + (i % 5) * 100);
  assert.equal(waitState(waits.slice(0, 8), 1e9).state, 'unknown', 'too little to say what is usual');
  assert.equal(waitState(waits, 1200).state, 'ok');
  assert.equal(waitState(waits, 60_000).state, 'strained');
  for (const [health, order] of [[waitState(waits, 1200), ['x', 'y']], [waitState([], 60_000), ['x', 'y']], [waitState(waits, 60_000), ['y', 'x']]]) assert.deepEqual(inTurn(q, b, health).map((r) => r.id), order);
});

test('old traces stop counting once forgetting them changes nothing; a change of who takes is kept', () => {
  const pair = (asker, server, n) => Array.from({ length: n }, () => ({ asker, server }));
  assert.ok(recent(pair('aaaa', 'bbbb', 64)).length < 64);
  assert.equal(recent([...pair('bbbb', 'aaaa', 48), ...pair('aaaa', 'bbbb', 16)]).length, 64);
});

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
const place = (liar) => { const m = new Map(); return { async list() { return [...m.keys()]; }, async get(n) { return m.has(n) ? m.get(n).slice() : null; }, async putNew(n, b) { if (m.has(n)) throw Object.assign(new Error('exists'), { status: 409 }); m.set(n, liar && /^b/.test(n) ? new Uint8Array(3) : b.slice()); } }; };
for (const readBack of [false, true]) test(`a place that lists a file and cannot give it ${readBack ? 'is not counted when read back' : 'is counted without read-back (the fault)'}`, async () => {
  const places = new Map([['mailbox:https://box.alpha.example#t', place(false)], ['mailbox:https://box.beta.example#t', place(true)]]);
  const sp = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, redundancy: { readBack }, adapters: { mailbox: (u) => places.get(u) } });
  try {
    for (const u of places.keys()) await sp.addRoute(u);
    await addFile(sp, { name: 'deeds.txt', bytes: new TextEncoder().encode('deeds '.repeat(200)) });
    for (let i = 0; i < 3; i++) { await sp.settle(); await sp.syncOnce(); await sp.redundancy.settled(); }
    await sp.redundancy.check();
    assert.equal(sp.redundancy.summary().single.length, readBack ? 1 : 0, JSON.stringify(sp.redundancy.summary().single));
  } finally { sp.close(); }
});
