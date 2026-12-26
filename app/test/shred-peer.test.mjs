// "Delete a file for good" (shred) must reach a device that already holds the bytes. The bin's own delete writes tomb+, and the sweep on every device destroys what a tomb+ names; shred wrote only retract, so a peer kept the bytes.
// What would show it wrong: the peer still holds the bytes after shred and a few passes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSpace, sha } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
const open = (x = {}) => openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...x });

test('shred takes the bytes from a peer that already holds them', async () => {
  const r = await startRelay(), A = await open(), link = await A.share({ routes: [`relay:${r.url}`] }), Bee = await open({ join: link, holdEverything: true });
  const rounds = async () => { for (let i = 0; i < 4; i++) for (const s of [A, Bee]) await s.syncOnce(); };
  try {
    await rounds();
    const bytes = new Uint8Array(50000).map((_, i) => (i * 31 + 7) & 255), hash = sha(bytes);
    A.blobs.put(hash, bytes, 'text/plain'); A.append('file+', { ws: 'w1', hash, name: 'a.txt', size: bytes.length, type: 'text/plain' });
    await rounds();
    assert.ok(Bee.blobs.has(hash), 'the peer holds the bytes before (else this test proves nothing)');
    await A.shred(hash); await rounds();
    assert.ok(!Bee.blobs.has(hash), 'the peer no longer holds the bytes');
    assert.ok(A.viewAll().some((e) => e.op === 'tomb+'), 'shred leaves a tombstone');
  } finally { A.close(); Bee.close(); await r.close(); }
});
