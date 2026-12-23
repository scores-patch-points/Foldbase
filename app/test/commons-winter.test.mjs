// A winter store (commons-winter.mjs, mailbox.mjs --winter): it takes pieces for others only while its own computer has room, worked out from its own looks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { roomOf, fallsOf } from '../commons-winter.mjs';
import { serve } from '../mailbox/mailbox.mjs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { addFile } from '../connect/data.mjs';

const looks = (n, fall, free = 1e9) => Array.from({ length: n }, (_, i) => ({ free: free - i * fall, held: 0 }));

test('nothing is taken before the computer is known; then the free space beyond its own use, never past the ceiling', () => {
  assert.deepEqual(roomOf(looks(4, 1000), 1e12), { state: 'unknown', reserve: null, room: 0 });
  const r = roomOf(looks(40, 1000), 1e12);
  assert.deepEqual([r.state, r.reserve, r.room], ['measured', 1000, 1e9 - 39 * 1000 - 1000]);
  assert.equal(roomOf(looks(40, 1000), 5000).room, 5000);
  assert.deepEqual(fallsOf([{ free: 100, held: 0 }, { free: 40, held: 60 }]), [0], 'what the store wrote is not the computer\'s use');
});

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'winter-'));
const disk = (bytes) => () => ({ bsize: 1, bavail: bytes });
const put = (port, name, headers = {}) => fetch(`http://127.0.0.1:${port}/v1/objects/${name}`, { method: 'PUT', headers, body: 'sealed' }).then((r) => r.status);

test('a stranger is asked to pay, and is refused when there is no room', async () => {
  const roomy = tmp(), full = tmp();
  for (const d of [roomy, full]) fs.writeFileSync(path.join(d, 'looks.json'), JSON.stringify(looks(20, 0)));
  const a = await serve({ datadir: roomy, winter: 1e9, statfs: disk(1e9) }), b = await serve({ datadir: full, winter: 1e9, statfs: disk(0) });
  try { assert.equal(await put(a.port, 'x'), 428); assert.equal(await put(b.port, 'x'), 507); } finally { await a.close(); await b.close(); }
});

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
test('a space of another account puts a file there and reads it back', async () => {
  const d = tmp(); fs.writeFileSync(path.join(d, 'looks.json'), JSON.stringify(looks(20, 0)));
  const s = await serve({ datadir: d, winter: 1e9, statfs: disk(1e9) });
  const sp = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, redundancy: { readBack: true } });
  try {
    await sp.addRoute(`mailbox:http://127.0.0.1:${s.port}`);
    const bytes = new TextEncoder().encode('deeds '.repeat(200));
    await addFile(sp, { name: 'deeds.txt', bytes });
    for (let i = 0; i < 3; i++) { await sp.settle(); await sp.syncOnce(); await sp.redundancy.settled(); }
    const hash = sp.viewAll().find((e) => e.op === 'file+').body.hash;
    assert.equal(await sp.checkFileAt(`mailbox:http://127.0.0.1:${s.port}`, hash), true);
  } finally { sp.close(); await s.close(); }
});
