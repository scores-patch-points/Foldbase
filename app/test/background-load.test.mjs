// A phone that holds a synced Foldbase (the owner, 1 Jan 2027: it must load in the background and be usable at once). The hashes are made ahead by the browser and never change a verdict; what was read whole is not fetched
// again when the app is opened, and what is missing here is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import * as core from '../vendor/pharos/core.mjs';
import { ahead, held, forget } from '../hash-ahead.mjs';
import { startOf, toKeep, stillWhole } from '../read-whole.mjs';
import { segmentEntries, hash8 } from '../vendor/pharos/carrier.mjs';
import { openSpace, proveEarly } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), node = (b) => createHash('sha256').update(b).digest('hex'), hex = (u) => Buffer.from(u).toString('hex');
core.configure({ cells });
const entry = (i, body = { name: `née ${i} 名` }) => { const e = { v: 1, cell: cells.cells[0].id, kind: 'k', addr: `a${i}`, body, of: [], seen: [], basis: {}, by: 'w', at: '2027-01-01T00:00:00.000Z' }; return { ...e, id: core.entryId(e) }; };

test('a piece read after its hashes were made gives what it gave before, and the hashes are Node\'s', async () => {
  const ents = Array.from({ length: 300 }, (_, i) => entry(i, { n: i, t: randomBytes(20), nested: { id: 'x', list: [1, null, 'ü'] } })), bytes = core.recordBytes(ents); forget();
  const before = segmentEntries('w/000001', bytes), seen = []; await ahead(bytes, { each: (e) => seen.push(e.id) });
  assert.ok(held().count >= 601, 'the piece, each record and each id'); assert.deepEqual(segmentEntries('w/000001', bytes), before); assert.deepEqual(seen, ents.map((e) => e.id));
  assert.equal(hex(core.sha256(bytes)), node(bytes)); assert.equal(hash8(bytes), node(bytes).slice(0, 8));
});
test('one changed byte, anywhere, is still found, also when the true piece was read ahead and when the false one was', async () => {
  const bytes = core.recordBytes([entry(1), entry(2), entry(3)]); forget(); await ahead(bytes);
  for (let i = 0; i < bytes.length; i++) { const bad = new Uint8Array(bytes); bad[i] ^= 1; await ahead(bad); assert.equal(hex(core.sha256(bad)), node(bad)); const got = segmentEntries('x', bad); assert.ok(got.damaged || got.ents.length < 3, `byte ${i}`); }
});
test('an entry whose id is a lie is refused, whether or not it was read ahead', async () => {
  const lie = { ...entry(1), body: { name: 'other' } }, bytes = core.recordBytes([lie]); forget(); await ahead(bytes); assert.equal(segmentEntries('x', bytes).ents.length, 0);
});
test('what a caller does to a hash it was given does not reach the next one', async () => { const b = core.recordBytes([entry(9)]); forget(); await ahead(b); core.sha256(b).fill(0); assert.equal(hex(core.sha256(b)), node(b)); });
test('bytes that are no piece, cut off, or empty: nothing is thrown', async () => { const b = core.recordBytes([entry(1)]); for (const x of [null, new Uint8Array(0), randomBytes(50), b.subarray(0, 20), b.subarray(0, b.length - 1)]) await ahead(x); });
test('an early look at a proof that is not shaped like one throws nothing', () => { for (const e of [null, {}, { kind: 'signature' }, { kind: 'signature', body: { key: 1, ids: 2 } }, { kind: 'capability', body: { scope: 'x' } }]) proveEarly('log', e); });

test('read whole is believed only under the same key and while the log here holds all of it', () => {
  const a = entry(1), b = entry(2), c = entry(3), read = new Map([['one', { key: 'k', ids: [a, b].map((e) => startOf(e.id)) }], ['two', { key: 'k', ids: [startOf(c.id)] }], ['old', { key: 'j', ids: [startOf(a.id)] }], ['waits', { key: 'k', ids: [startOf(a.id)] }]]);
  const kept = JSON.parse(JSON.stringify(toKeep(read, new Set(['one', 'two', 'old']), 'k')));
  assert.deepEqual([...stillWhole(kept, 'k', [a, b, c]).keys()], ['one', 'two']);
  assert.deepEqual([...stillWhole(kept, 'k', [a, c]).keys()], ['two'], 'b was lost here: its piece is fetched again');
  assert.equal(stillWhole(kept, 'new key', [a, b, c]).size, 0);
  for (const odd of [null, {}, { key: 'k', read: 'x' }, { key: 'k', read: [null, ['n'], ['n', []], [1, ['x']]] }]) assert.equal(stillWhole(odd, 'k', [a]).size, 0);
});
test('opened again, a device fetches nothing it has read, and gets what is new', async () => {
  const relay = await startRelay({ port: 0 }), open = (x, s) => openSpace({ name: 'bg', cells, autosync: false, syncMs: 3_600_000, ...s, ...x }), stores = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() }), all = [];
  const real = globalThis.fetch; let gets = 0;
  try {
    const mac = await open({}, stores()); all.push(mac); for (let i = 0; i < 6; i++) { mac.append('ws+', { id: `w${i}`, name: `w${i}` }); await mac.settle(); if (!i) await mac.share({ routes: [`relay:${relay.url}`] }); await mac.syncOnce(); }
    const link = await mac.deviceLink({ routes: [`relay:${relay.url}`], name: 'phone' }), s = stores(), has = (sp, id) => sp.view().some((e) => e.op === 'ws+' && e.body.id === id);
    let ph = await open({ join: link }, s); await ph.syncOnce(); await mac.syncOnce(); await ph.syncOnce(); await ph.settle(); assert.ok(has(ph, 'w5')); await new Promise((r) => setTimeout(r, 3300)); ph.close();
    const again = async () => { globalThis.fetch = async (u, o) => { const r = await real(u, o); if ((!o || !o.method || o.method === 'GET') && /\/s1/.test(decodeURIComponent(String(u)))) gets++; return r; }; gets = 0; const p = await open({}, s); await p.syncOnce(); const n = gets; globalThis.fetch = real; return [p, n]; };
    // the pieces it wrote itself the time before, in a lane it no longer writes to, are read once like anyone's; then they are known too
    let n; [ph, n] = await again(); const first = n; await ph.syncOnce(); await new Promise((r) => setTimeout(r, 3300)); ph.close();
    [ph, n] = await again(); all.push(ph); assert.ok(first < 6, `${first} the first time`); assert.ok(n <= 1, `${n} pieces fetched again`);
    mac.append('ws+', { id: 'new', name: 'new' }); await mac.settle(); await mac.syncOnce(); await ph.syncOnce(); assert.ok(has(ph, 'new') && has(ph, 'w0')); console.log(`pieces fetched on opening again: ${first}, then ${n}`);
  } finally { globalThis.fetch = real; for (const x of all) x.close(); await relay.close(); }
});
