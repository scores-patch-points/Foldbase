// Storage and AI answers as one commons (app/commons-ledger.mjs), and reading a copy back before it counts (redundancy.mjs, engine checkFileAt).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ledger, inTurn, BYTES_PER_ANSWER } from '../commons-ledger.mjs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { addFile } from '../connect/data.mjs';

const file = (id, by, hash, size) => ({ id, kind: 'file+', by, body: { hash, size } });

test('who gave and who used, both resources, adding to zero; the generous are answered first and nobody is dropped', () => {
  const b = ledger([file('1', 'aaaa', 'h1', 5000)], [{ asker: 'aaaa', server: 'bbbb' }, { asker: 'bbbb', server: 'bbbb' }]);
  const of = Object.fromEntries(b.perDevice.map((d) => [d.device, d]));
  assert.equal(of.aaaa.computeUsed, 1); assert.equal(of.bbbb.computeGiven, 1); assert.equal(of.bbbb.computeUsed, 0, 'its own question is not counted');
  assert.equal(of.aaaa.balance, -5000 - BYTES_PER_ANSWER);
  assert.ok(Math.abs(b.conserved) < 1e-9, String(b.conserved));
  const turn = inTurn([{ id: 'x', by: 'aaaa.t' }, { id: 'y', by: 'bbbb.t' }], b);
  assert.deepEqual(turn.map((r) => r.id), ['y', 'x']);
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
