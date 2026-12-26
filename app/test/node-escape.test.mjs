// A headless node follows the McCauley rule (commons-escape.mjs) as the app does. EXPLORATORY: one machine, loopback relays.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Session } from '../connect/session.mjs';
import { addFile } from '../connect/data.mjs';
import { startRelay } from '../relay.mjs';

const relays = [], sessions = [], dir = fs.mkdtempSync(path.join(os.tmpdir(), 'node-escape-'));
after(async () => { for (const s of sessions) s.space?.close(); for (const r of relays) await r.close().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true }); });

test('a node has the organ on, and taking a place off is recorded as a reclaim after the file is elsewhere', async () => {
  const one = await startRelay({ port: 0 }), two = await startRelay({ port: 0 }); relays.push(one, two);
  const u1 = `relay:${one.url}`, u2 = `relay:${two.url.replace('127.0.0.1', 'localhost')}`;
  const s = new Session({ dir, write: true, syncMs: 3_600_000, words: 'made up words' }); sessions.push(s);
  await s._open({ name: 'n', isNew: true });
  const space = s.space;
  assert.ok(space.redundancy, 'the node opens with the organ');
  await space.addRoute(u1); await space.addRoute(u2);
  await addFile(space, { name: 'deeds.txt', bytes: new TextEncoder().encode('deeds') });
  await space.settle(); await space.syncOnce(); await space.redundancy.settled();
  await space.removeRoute(u1);
  await space.redundancy.settled();
  assert.deepEqual(space.redundancy.summary().leaving, [u1]);
  assert.ok(space.redundancy.audit().ledger.some((l) => l.kind === 'reclaim'), JSON.stringify(space.redundancy.audit().ledger));
});
