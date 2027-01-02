// Where a file lives, and its bytes as they are there (file-homes.mjs, FILE-HOMES.md): on each kind of disk, at a relay, in the person's own storage, and for a document, which is in the history.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startRelay } from '../relay.mjs';
import { openSpace, sha } from '../engine.mjs';
import { fsBackend } from '../fs-backend.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { readable, measure, standing, dump, DISKS } from '../file-homes.mjs';
import { account, madeFile, spaceWith } from './bulk-standins.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), te = new TextEncoder(), rnd = (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(b.subarray(i, Math.min(n, i + 65536))); return b; };
const kit = async (t) => { const done = []; t.after(async () => { for (const f of done.reverse()) await f(); }); const relay = await startRelay({ port: 0 }); done.push(() => relay.close()); return { relay, done, open: async (o = {}) => { const s = await openSpace({ cells, name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), autosync: false, ...o }); done.push(() => s.close()); return s; } }; };
const add = (s, name, bytes, type = 'text/plain') => { const hash = sha(bytes); s.blobs.put(hash, bytes, type); s.append('file+', { ws: 'w', hash, name, size: bytes.length, type, at: 'x' }); return hash; };
const prose = (n) => te.encode(Array.from({ length: n }, (_, i) => `Line ${i}: what the ${sha(te.encode(String(i))).slice(0, 12)} said to the lamp.`).join('\n'));

test('what can be read in stored bytes is counted, at any offset, and an unlocked copy never passes', () => {
  const f = prose(200), of = Math.floor(f.length / 16), off = new Uint8Array(f.length + 7); off.set(f, 7);
  assert.deepEqual(readable(f, f), { found: of, of }); assert.deepEqual(readable(f, off), { found: of, of }, 'moved by seven bytes'); assert.deepEqual(readable(f, rnd(f.length)), { found: 0, of });
  const g = rnd(8000), half = rnd(8000); half.set(g.subarray(0, 1600), 0); assert.deepEqual(readable(g, half), { found: 100, of: 500 }); assert.equal(standing(readable(g, half)), 'open', 'partly locked is not locked');
  const same = new Uint8Array(1 << 20); assert.deepEqual(readable(same, same), { found: 65536, of: 65536 }, 'a file that says one thing'); assert.equal(standing(readable(same, rnd(1 << 20))), 'locked');
  assert.equal(standing(readable(te.encode('short'), te.encode('short'))), 'unknown', 'too short to ask is not called locked'); assert.equal(measure({ bytes: f, plain: null }).standing, 'unknown');
});

test('bytes are shown as a disk shows them', () => {
  const [a, b] = dump(te.encode('0123456789abcdef\n!'), { rows: 4 });
  assert.equal(a.at, '000000'); assert.equal(a.text, '0123456789abcdef'); assert.ok(a.hex.startsWith('30 31 32')); assert.equal(b.at, '000010'); assert.equal(b.text, '·!'); assert.equal(a.hex.length, b.hex.length); assert.equal(dump(rnd(999), { wide: 8, rows: 3 }).length, 3);
});

test('a file here and at a relay: what is shown is what the disk and the relay hold, and none of it can be read', async (t) => {
  const { relay, open } = await kit(t), blobBackend = B.memoryBackend(), A = await open({ blobBackend });
  const before = JSON.stringify(A.viewAll().length);
  for (const [name, bytes] of [['a letter.txt', prose(100)], ['long.bin', rnd(6 * 1024 * 1024)], ['long.txt', prose(90_000)]]) {
    const hash = add(A, name, bytes); await A.settle(); if (!A.report().share) await A.share({ routes: [`relay:${relay.url}`] }); await A.syncOnce(); await A.syncOnce();
    const L = await A.homes({ hash }); assert.deepEqual(L.map((x) => x.kind), ['here', 'place'], name);
    const here = await L[0].see(), there = await L[1].see(); assert.ok(here && there, name);
    const [id, seq] = here.at.split('/'), rec = (await blobBackend.chunks(id)).find((c) => c.seq === Number(seq)).record;
    assert.deepEqual(Buffer.from(here.bytes), Buffer.concat([rec.iv, rec.ct]), 'the disk\'s own record'); assert.ok(relay.store.has(there.at), `the relay holds something called ${there.at}`); assert.deepEqual(Buffer.from(there.bytes), Buffer.from(relay.store.get(there.at)), 'the relay\'s own object');
    for (const x of [here, there]) { const m = measure(x); assert.equal(m.standing, 'locked'); assert.ok(m.of > 300, `${m.of} stretches asked about`); assert.ok(x.bytes.length > 0.9 * Math.min(x.plain.length, 1000)); }
    assert.ok(!there.at.includes(hash));
  }
  assert.ok(Number(before) <= A.viewAll().length);
});

test('a device that has only the name of a file shows what the place holds, and says it has nothing to compare', async (t) => {
  const { relay, open } = await kit(t), A = await open(), hash = add(A, 'x.txt', prose(50)), link = await A.share({ routes: [`relay:${relay.url}`] }); await A.settle(); await A.syncOnce();
  const J = await open({ join: link }); A.keepAt(hash, [A.nodeId, ...A.nodes().filter((n) => n.kind === 'place').map((n) => n.id)]); await A.settle(); await A.syncOnce(); await J.syncOnce();
  const L = await J.homes({ hash }), at = L.find((x) => x.kind === 'place'); assert.ok(at); assert.equal(await at.there(), true); const x = await at.see(); assert.ok(x.bytes.length); assert.ok(!J.blobs.has(hash), 'it did not take it'); assert.ok(!L.some((y) => y.kind === 'here')); assert.equal(measure(x).standing, 'unknown');
  const lone = add(A, 'never sent.txt', prose(9)); await A.settle(); const p = (await A.homes({ hash: lone })).find((y) => y.kind === 'place'); assert.equal(await p.there(), false); assert.equal(await p.see(), null, 'a place that does not have it is not said to');
  const dev = (await A.homes({ hash })).filter((y) => y.kind === 'device'); assert.ok(dev.every((y) => y.see === null), 'another device cannot be looked into from here');
});

test('on a computer\'s own disk, the file named is the file that is there, byte for byte', async (t) => {
  const { open } = await kit(t), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homes-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const A = await open({ backend: fsBackend(path.join(dir, 'store')), blobBackend: fsBackend(path.join(dir, 'blobs')), passphrase: 'stand-in', iterations: 1000 }), hash = add(A, 'n.txt', prose(60)); await A.settle();
  const x = await (await A.homes({ hash }))[0].see(); assert.deepEqual(Buffer.from(x.bytes), fs.readFileSync(path.join(dir, x.at))); assert.equal(measure(x).standing, 'locked');
});

test('the same record on each kind of disk', () => { const r = { iv: rnd(12), ct: rnd(40) }; for (const k of ['opfs', 'idb', 'vault', 'memory']) assert.deepEqual(Buffer.from(DISKS[k].bytes(r)), Buffer.concat([r.iv, r.ct])); });

test('a document is in the history: its own piece is found here and at the relay, under the name the relay uses', async (t) => {
  const { relay, open } = await kit(t), A = await open(), text = new TextDecoder().decode(prose(40));
  A.append('ws+', { id: 'w', name: 'W' }); A.append('doc+', { id: 'd1', ws: 'w', title: 'Lamp' }); await A.share({ routes: [`relay:${relay.url}`] }); await A.settle(); await A.syncOnce();
  A.append('doc=', { id: 'd1', title: text }); await A.settle(); await A.syncOnce(); A.append('ws+', { id: 'w2', name: 'later' }); await A.settle(); await A.syncOnce();
  const L = await A.homes({ id: 'd1' }); assert.deepEqual(L.map((x) => x.kind), ['here', 'place']);
  for (const h of L) { assert.ok(h.history); const x = await h.see(); assert.ok(x, h.kind); const m = measure(x); assert.ok(m.of > 100); assert.equal(m.standing, 'locked'); if (h.kind === 'place') assert.deepEqual(Buffer.from(x.bytes), Buffer.from(relay.store.get(x.at))); }
  assert.deepEqual(await A.homes({ id: 'nobody' }), []);
});

test('a large file in the person\'s own storage: one piece, as the account holds it', async () => {
  const dropbox = account(), A = await spaceWith({ dropbox }, {}, { limits: { piece: 64 * 1024, ownKey: 200 * 1024 } }); try {
    const f = madeFile('film.mp4', 10 * 64 * 1024 + 5000, 3, 'video/mp4'), id = await A.big.addPlace({ kind: 'dropbox', config: { account: 'dropbox' } }), { hash, finished } = await A.big.add(f, { ws: 'w', to: id }); await finished;
    const L = await A.homes({ hash }), x = await L[0].see(); assert.equal(L.length, 1); assert.equal(L[0].kind, 'large'); assert.equal(x.plain.length, 5000, 'the last piece, the smallest'); assert.deepEqual(Buffer.from(x.bytes), Buffer.from(dropbox.held.get(x.at))); assert.equal(measure(x).standing, 'locked');
  } finally { A.close(); }
});
