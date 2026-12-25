// file-again.test.mjs: a file deleted for good, and later added again by the person, is a file again: here, after a restart, and on another device. The real engine, in memory.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { startRelay } from '../relay.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const open = (stores, extra = {}) => openSpace({ name: 'again', ...stores, cells, autosync: false, syncMs: 3_600_000, ...extra });
const bytes = new TextEncoder().encode('the same words, chosen twice'), hash = sha(bytes);
const add = (sp) => { sp.blobs.put(hash, bytes, 'text/plain', { again: true }); return sp.append('file+', { ws: 'w1', hash, name: 'a.txt', size: bytes.length, type: 'text/plain' }).id; };
const forever = async (sp, id) => { sp.append('retract', { of: id }); sp.append('tomb+', { of: id, kind: 'file' }); await sp.settle(); await sp.sweepTombstones(); };
const same = (sp) => { const v = sp.blobs.get(hash); return !!v && sha(v.bytes) === hash; };

test('added again on the same device: it opens, stays through the sweep, and is there after a restart; deleted again, it is gone again', async () => {
  const st = mk(); let sp = await open(st); sp.append('ws+', { id: 'w1', name: 'S' });
  const first = add(sp); await sp.settle(); assert.ok(same(sp), 'control');
  await forever(sp, first); assert.equal(sp.blobs.has(hash), false, 'control: deleted for good');
  assert.equal(sp.blobs.put(hash, bytes, ''), false, 'control: a stray copy does not bring it back');
  const second = add(sp); await sp.settle(); await sp.sweepTombstones(); assert.ok(same(sp), 'it is a file again');
  sp.close(); sp = await open(st); assert.ok(same(sp), 'after a restart');
  await forever(sp, second); assert.equal(sp.blobs.has(hash), false); sp.close();
  sp = await open(st); assert.equal(sp.blobs.has(hash), false, 'and it does not come back by itself'); sp.close();
});

test('deleted while it is still being saved: it does not come back at the next start', async () => {
  const st = mk(); let sp = await open(st); sp.append('ws+', { id: 'w1', name: 'S' });
  const id = add(sp); sp.append('tomb+', { of: id, kind: 'file' }); await sp.blobs.erase(hash); await sp.settle(); sp.close();
  sp = await open(st); assert.equal(sp.blobs.has(hash), false); sp.close();
});

/** the maker and a device that keeps everything, over one place; a file is added, deleted for good on both, and added again */
async function twice(route, extra = {}) {
  const A = await open(mk(), extra), link = await A.share({ routes: [route] }), G = await open(mk(), { join: link, holdEverything: true, ...extra });
  try {
    const both = async () => { for (let i = 0; i < 4; i++) for (const s of [A, G]) { await s.settle(); await s.syncOnce(); } };
    A.append('ws+', { id: 'w1', name: 'S' }); const first = add(A); await both(); assert.ok(same(G), 'control: it arrived');
    await forever(A, first); await A.deleteAtPlaces([first]); await both(); await G.sweepTombstones(); assert.equal(G.blobs.has(hash), false, 'control: gone there too');
    add(A); await both(); assert.ok(same(A), 'here'); assert.ok(same(G), 'and there');
  } finally { A.close(); G.close(); }
}
test('another device that had deleted it too gets it again, through a place that can delete', async () => {
  const m = new Map(), copy = (b) => new Uint8Array(b);
  const carrier = { async list() { return [...m.keys()]; }, async get(n) { return m.has(n) ? copy(m.get(n)) : null; }, async putNew(n, b) { if (m.has(n)) throw Object.assign(new Error('there'), { status: 409 }); m.set(n, copy(b)); }, async del(n) { m.delete(n); } };
  await twice('mailbox:one', { adapters: { mailbox: () => carrier } });
});
test('the same through a relay, which keeps the old locked copy under the file\'s name', { todo: 'typed gap: the new copy needs a name of its own there; until then it is only on the device that added it, and the other says it cannot be opened' }, async () => {
  const relay = await startRelay({ port: 0 });
  try { await twice(`relay:${relay.url}`); } finally { await relay.close(); }
});
