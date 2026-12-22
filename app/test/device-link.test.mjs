// device-link.test.mjs: the "add a device" QR is named by the person showing it, made fresh each time, and does not outlive the showing.
// Unlike ownLink (one standing link, reused forever) this never caches: each call is for one device, not a crowd.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as A from '../vendor/pharos/access.mjs';
import * as RS from '../rules-space.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = []; let relay;
after(async () => { for (const s of opened) { try { s.close(); } catch (e) { /* already closed */ } } await relay?.close().catch(() => {}); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'devlink', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
const sync = async (all, rounds = 3) => { for (let r = 0; r < rounds; r++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
const say = (s, name) => s.append('ws+', { id: name.replaceAll(' ', '-'), name });
const counts = (s, name) => s.view().some((e) => e.op === 'ws+' && e.body.name === name && e.ok);

async function founder() {
  relay ||= await startRelay({ port: 0 });
  const F = await open(); say(F, 'start');
  await RS.setRule(F, 'add', 'founder'); await RS.setRule(F, 'newDevice', 'write');
  return { F, routes: [`relay:${relay.url}`] };
}

test('a device link is refused with no name', async () => {
  const { F, routes } = await founder();
  await assert.rejects(() => F.deviceLink({ routes, name: '' }), (e) => e.code === 'NEEDS_NAME');
  await assert.rejects(() => F.deviceLink({ routes }), (e) => e.code === 'NEEDS_NAME');
});

test('asking twice gives two different links, each good for one device', async () => {
  const { F, routes } = await founder();
  const a = await F.deviceLink({ routes, name: 'Kit\u2019s laptop' });
  const b = await F.deviceLink({ routes, name: 'Kit\u2019s laptop' });
  assert.notEqual(a, b, 'unlike ownLink, asking again makes a fresh link');
});

test('the device that opens it is already called what the giver named it, and writes once the history the link was made from has arrived and been confirmed', async () => {
  const { F, routes } = await founder();
  const link = await F.deviceLink({ routes, name: 'Kit\u2019s laptop' }); await F.settle();
  const O = await open({ join: link });
  assert.equal(O.deviceName, 'Kit\u2019s laptop', 'named by whoever shared the link, not self-chosen');
  assert.equal(O.mirror, false, 'a device link is not a mirror');
  assert.throws(() => say(O, 'too early'), (e) => e.code === 'PIN_UNVERIFIED', 'held until the pin verifies (join-pin.test.mjs)');
  await sync([O, F, O, F]); assert.equal(O.report().share.pin.state, 'verified');
  say(O, 'from the new device'); await sync([O, F]);
  assert.ok(counts(F, 'from the new device'));
});

test('a view-only device link still carries the name, but reads only', async () => {
  const { F, routes } = await founder();
  const link = await F.deviceLink({ routes, name: 'Front desk tablet', mirror: true }); await F.settle();
  const O = await open({ join: link });
  assert.equal(O.deviceName, 'Front desk tablet');
  assert.equal(O.mirror, true);
});

test('the invite is short-lived, not a standing bearer link', async () => {
  const { F, routes } = await founder();
  const link = await F.deviceLink({ routes, name: 'Loaner phone' });
  const j = parseJoin(link), inv = A.parseInvite(j.invite);
  assert.ok(inv.until, 'it ends');
  const mins = (new Date(inv.until).getTime() - Date.now()) / 60000;
  assert.ok(mins > 1 && mins <= 11, `expected roughly ten minutes, got ${mins}`);
});

test('a name longer than 60 characters is trimmed, and whitespace-only is refused', async () => {
  const { F, routes } = await founder();
  const long = 'x'.repeat(90);
  const link = await F.deviceLink({ routes, name: long }); await F.settle();
  const O = await open({ join: link });
  assert.equal(O.deviceName.length, 60);
  await assert.rejects(() => F.deviceLink({ routes, name: '   ' }), (e) => e.code === 'NEEDS_NAME');
});
