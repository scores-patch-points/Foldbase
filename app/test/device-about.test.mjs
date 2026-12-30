// device-about.mjs and engine.mjs setAbout: a device's own name reaches the devices it is linked to, by itself only where all of them are the person's own, and is only ever shown as that device's word.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { aboutOf, mayTell, linkedDevices, lines } from '../device-about.mjs';

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), cells = JSON.parse(fs.readFileSync(path.join(app, 'vendor', 'pharos', 'cells.json'), 'utf8'));
const { computerName } = createRequire(import.meta.url)('../../desktop/system-info.cjs');
const relays = [], spaces = [];
after(async () => { for (const s of spaces) { try { s.close(); } catch { /* closed */ } } for (const r of relays) await r.close().catch(() => {}); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'Foldbase', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, passphrase: 'pw', iterations: 1000, syncMs: 3_600_000, ...extra }); spaces.push(s); return s; };
const sync = async (...all) => { for (let r = 0; r < 4; r++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
const ago = () => 'just now';

test('a name set on one device is seen on the other, both ways, and the person\'s own name is kept beside it', async () => {
  const relay = await startRelay({ port: 0 }); relays.push(relay);
  const a = await open(), b = await open({ join: await a.share({ routes: [`relay:${relay.url}`] }) });
  await sync(a, b);
  a.setProfile({ username: 'Ana' }); assert.ok(a.setAbout({ computer: 'Studio Mac', kind: 'computer', system: 'macOS' }));
  assert.ok(b.setAbout({ computer: 'hall-server', kind: 'server', system: 'Linux' }));
  assert.equal(b.setAbout({ computer: 'hall-server', kind: 'server', system: 'Linux' }), null, 'the same again writes nothing');
  await sync(a, b);
  const seenByA = linkedDevices(a).find((x) => x.pub === b.devicePub), seenByB = linkedDevices(b).find((x) => x.id === a.devicePub.slice(0, 8));
  assert.equal(seenByA.about.computer, 'hall-server'); assert.equal(seenByA.device, 'hall-server'); assert.equal(seenByA.edits, true); assert.ok(seenByA.last && seenByA.first && seenByA.wrote && seenByA.heard);
  assert.equal(seenByB.name, 'Ana'); assert.equal(seenByB.about.computer, 'Studio Mac');
  a.setProfile({ ...a.profile(), username: 'Ana B' }); assert.equal(a.profile().about.computer, 'Studio Mac', 'changing the person\'s name keeps the device\'s');
  a.setProfile({ username: 'Ana C' }); assert.equal(a.profile().about.computer, 'Studio Mac', 'also from a caller that does not know of it');
  a.setAbout(null); await sync(a, b); const later = linkedDevices(b).find((x) => x.id === a.devicePub.slice(0, 8)); assert.equal(later.about, null); assert.equal(later.name, 'Ana C');
  const said = lines(seenByA, ago).join('\n'); assert.match(said, /Always-on computer, Linux/); assert.match(said, /can edit/); assert.match(said, /Last heard just now, by 127\.0\.0\.1/);
  assert.ok(!linkedDevices(a).some((x) => x.pub === a.devicePub), 'this device is not in its own list');
});

test('it is told by itself only among the person\'s own devices, and never against their word', async () => {
  const relay = await startRelay({ port: 0 }); relays.push(relay);
  const a = await open(); assert.equal(mayTell(a), false, 'nobody is linked');
  const link = await a.share({ routes: [`relay:${relay.url}`] }); assert.equal(mayTell(a), true, 'positive control: only this person'); assert.equal(mayTell(a, 'off'), false);
  const b = await open({ join: link }); await sync(a, b);
  if (a.ownDevices().others.length) assert.equal(mayTell(a), false, 'someone who may be another person is linked');
  assert.equal(b.onOwnList(), false); assert.equal(mayTell(b), false, 'a device that joined and was never listed as the maker\'s own says nothing by itself'); assert.equal(mayTell(b, 'on'), true);
  await a.setAudience('others'); assert.equal(mayTell(a), false); assert.equal(mayTell(a, 'on'), true);
});

test('what another device says is cut to plain short text', async () => {
  const a = await open(); a.setAbout({ computer: `x\u202Egnp\u0000${'y'.repeat(200)}`, kind: 'toaster', system: { a: 1 }, more: 'no' });
  const got = a.profile().about; assert.deepEqual(Object.keys(got).sort(), ['computer', 'kind', 'system']); assert.equal(got.computer.length, 60); assert.ok(!/[\u202E\u0000]/.test(got.computer)); assert.equal(got.kind, ''); assert.equal(got.system, '');   // regex-ok: control characters
});

test('a browser is named for what it is, and the desktop app by its computer', () => {
  const ua = (userAgent, maxTouchPoints = 0) => aboutOf({ userAgent, maxTouchPoints });
  assert.deepEqual(ua('Mozilla/5.0 (Linux; Android 15) AppleWebKit Chrome/140 Mobile Safari/537'), { computer: 'Chrome on Android', kind: 'phone', system: 'Android' });
  assert.equal(ua('Mozilla/5.0 (Macintosh) Version/18 Safari/605', 5).system, 'iPadOS'); assert.equal(ua('Mozilla/5.0 (Windows NT 10.0) Chrome/140 Edg/140').computer, 'Edge on Windows');
  assert.deepEqual(aboutOf({ userAgent: '' }, { name: 'Den PC', system: 'Windows' }), { computer: 'Den PC', kind: 'computer', system: 'Windows' });
  const os = (p, h) => ({ platform: () => p, hostname: () => h });
  assert.equal(computerName(os('darwin', 'x.local'), () => 'My Mac\n'), 'My Mac'); assert.equal(computerName(os('darwin', 'x.local'), () => { throw new Error('none'); }), 'x'); assert.equal(computerName(os('linux', 'box')), 'box');
});
