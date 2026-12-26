// A device that joins by link after something was deleted must be able to write. The door refused an entry that was withdrawn before it arrived, so the history the link pins
// could never be held whole: the pin never verified, and the new device was refused every write (PIN_UNVERIFIED), also after reopening.
// What would show it wrong: the new device cannot write, or does not hold the deleted entry beside its withdrawal, or cannot restore it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
const opened = []; let relay;
after(async () => { for (const s of opened) { try { s.close(); } catch (e) { /* closed */ } } await relay?.close().catch(() => {}); });
const stores = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const open = async (x = {}) => { const s = await openSpace({ name: 'Foldbase', ...stores(), cells, autosync: false, syncMs: 3_600_000, ...x }); opened.push(s); return s; };
const write = async (s, op, b) => { const e = s.append(op, b); await s.settle(); return e; };
const codeOf = async (f) => { try { await f(); return 'ok'; } catch (e) { return e.code || e.message; } };

test('something in the bin, then a new device by link: it can write, also after reopening, and can restore what was deleted', async () => {
  relay = await startRelay({ port: 0 }); const route = `relay:${relay.url}`;
  const a = await open(); await write(a, 'ws+', { id: 'w1', name: 'db' });
  const d = await write(a, 'doc+', { id: 'd1', ws: 'w1', title: 'binned', kind: 'note' });
  await write(a, 'retract', { of: d.id });
  for (let i = 0; i < 3; i++) await write(a, 'chat+', { id: `k${i}`, title: 'x' });
  const link = await a.deviceLink({ routes: [route], name: 'new' }); await a.syncOnce();
  const st = stores(), n = await open({ ...st, join: link });
  for (let i = 0; i < 5; i++) { await n.syncOnce(); await a.syncOnce(); }
  assert.equal(await codeOf(() => write(n, 'chat+', { id: 'z', title: 'from the new device' })), 'ok', 'the new device can write');
  assert.ok(n.raw().some((e) => e.id === d.id), 'the new device holds the deleted entry, beside its withdrawal');
  const r = n.view().find((e) => e.op === 'retract' && e.body.of === d.id);
  assert.ok(r, 'it sees the withdrawal');
  await write(n, 'retract', { of: r.id, why: 'restore' }); for (let i = 0; i < 3; i++) { await n.syncOnce(); await a.syncOnce(); }
  assert.ok(a.view().some((e) => e.id === d.id) && n.view().some((e) => e.id === d.id), 'restored on both');
  n.close();
  const m = await open({ ...st }); await m.syncOnce();
  assert.equal(await codeOf(() => write(m, 'chat+', { id: 'z2', title: 'again' })), 'ok', 'and after reopening');
});
