// The ten minutes of a device link limit how long the LINK lets a device in. A device that got in stays in until somebody removes it.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as RS from '../rules-space.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const RealDate = Date, MIN = 60e3; let offset = 0;
globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])); } static now() { return RealDate.now() + offset; } };
beforeEach(() => { offset = 0; });
const opened = []; let relay;
after(async () => { for (const s of opened) { try { s.close(); } catch (e) { /* already closed */ } } await relay?.close().catch(() => {}); globalThis.Date = RealDate; });
const open = async (extra = {}) => { const s = await openSpace({ name: 'stays', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
const sync = async (...all) => { for (let r = 0; r < 4; r++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
const say = (s, name) => s.append('ws+', { id: name.replaceAll(' ', '-'), name });
const counts = (s, name) => s.view().some((e) => e.op === 'ws+' && e.body.name === name && e.ok);
const listed = (F, s) => F.devices().some((d) => d.pub === s.devicePub);

async function founder(extra = {}) {
  relay ||= await startRelay({ port: 0 });
  const F = await open(extra); say(F, 'start');
  await RS.setRule(F, 'add', 'founder'); await RS.setRule(F, 'newDevice', 'write');
  return { F, routes: [`relay:${relay.url}`] };
}
async function joined(extra = {}, linkOpts = {}) {
  const { F, routes } = await founder(extra);
  const link = await F.deviceLink({ routes, name: 'Phone', ...linkOpts }); await F.settle(); await F.syncOnce();   // the link's own entry is at the relay before the device opens it (the pin)
  const O = await open({ join: link });
  return { F, O, routes, link };
}
/** both ways, under whatever key is current */
async function works(F, O, tag) {
  say(O, 'from the device ' + tag); say(F, 'from the founder ' + tag); await sync(O, F);
  assert.equal(O.report().share.removed, false, 'not removed ' + tag);
  assert.ok(listed(F, O), 'listed ' + tag);
  assert.ok(counts(F, 'from the device ' + tag), 'the founder counts its write ' + tag);
  assert.ok(counts(O, 'from the founder ' + tag), 'it reads the founder ' + tag);
  assert.ok(counts(O, 'from the device ' + tag), 'it sees its own write ' + tag);
}

for (const autosync of [false, true]) test(`a device that got in by a device link stays in after the ten minutes (founder autosync ${autosync})`, async () => {
  const { F, O } = await joined({ autosync });
  await sync(O, F);
  offset = 11 * MIN;
  await works(F, O, 'at 11');
  await F.sweepLeases(); await sync(F, O);
  await works(F, O, 'after the sweep');
  offset = 60 * 24 * 40 * MIN;
  await works(F, O, 'forty days on');
});

test('the founder was away when the ten minutes ran out: its next pass lets the device that got in stay, with what it wrote meanwhile', async () => {
  const { F, O } = await joined({ autosync: true });   // O's grant and box key are at the relay; F has not looked
  await O.settle(); await O.syncOnce();
  offset = 30 * MIN;
  say(O, 'written while the founder was away'); await O.settle(); await O.syncOnce();
  assert.ok(counts(O, 'written while the founder was away'), 'its own write does not vanish while it waits');
  await sync(F, O);
  assert.ok(counts(F, 'written while the founder was away'));
  await works(F, O, 'after');
});

test('an expired link lets nobody new in', async () => {
  const { F, O, link } = await joined({ autosync: true });
  await sync(O, F);
  offset = 11 * MIN;
  await assert.rejects(open({ join: link }), (e) => e.code === 'LINK_EXPIRED');
  await sync(F, O);
  assert.equal(F.devices().length, 1);
});

test('a fresh link opened on a device whose clock is 15 minutes ahead: refused, and the words name this device\'s clock and the time it says, not the connection', async () => {
  const { F, routes } = await founder();
  const link = await F.deviceLink({ routes, name: 'Phone' }); await F.settle(); await F.syncOnce();
  offset = 15 * MIN;   // the joining device's clock only: the link was made a moment ago
  const said = () => new Date().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }), before = said();   // the minute may turn while it opens
  await assert.rejects(open({ join: link }), (e) => ['LINK_ENDED', 'LINK_EXPIRED'].includes(e.code) && e.message.includes('ask for a new one') && e.message.includes("check this device's date and time") && (e.message.includes(before) || e.message.includes(said())));
});

test('the page, shown that error, does not blame the connection', async () => {
  const fs = await import('node:fs'), vm = await import('node:vm');
  const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8'), at = page.indexOf('function failOpen(');
  const run = (err) => { const cx = vm.createContext({ window: { __ENGINE_ERROR: err }, document: { body: {} }, esc: (x) => String(x) }); vm.runInContext(page.slice(at, page.indexOf('\n', at)), cx); try { vm.runInContext('failOpen()', cx); } catch (e) { /* it throws after drawing */ } return cx.document.body.innerHTML; };
  for (const code of ['LINK_ENDED', 'LINK_EXPIRED']) assert.ok(!run({ code, message: 'x' }).includes('Check your connection'), code);
  assert.ok(run({ code: 'NO_ROUTE', message: 'x' }).includes('Check your connection'), 'control: a network failure still says so');
});

test('removing a device that stayed keeps it out, and it cannot write', async () => {
  const { F, O, routes } = await joined({ autosync: true });
  await sync(O, F); offset = 11 * MIN; await works(F, O, 'first');
  const link2 = await F.deviceLink({ routes, name: 'Laptop' }); const L = await open({ join: link2 }); await sync(L, F, O);
  await F.removeDevices([O.devicePub]); await sync(F, O, L);
  assert.equal(O.report().share.removed, true);
  assert.throws(() => say(O, 'after removal'), (e) => e.code === 'REMOVED');
  offset = 60 * MIN; await sync(F, O, L);
  assert.ok(!listed(F, O), 'it stays out');
  await works(F, L, 'the other one');
});

test('a key change, made while the device is in, keeps it in', async () => {
  const { F, O, routes } = await joined({ autosync: true });
  await sync(O, F); offset = 11 * MIN; await sync(F, O);
  const other = await F.deviceLink({ routes, name: 'Other' }); const L = await open({ join: other }); await sync(L, F, O);
  await F.removeDevices([L.devicePub]); await sync(F, O, L);
  await works(F, O, 'after somebody else was removed');
});

test('a mirror link, then "let this device change things", then past the ten minutes', async () => {
  const { F, O } = await joined({ autosync: true }, { mirror: true });
  await sync(O, F);
  offset = 11 * MIN; await sync(F, O);
  assert.equal(O.mirror, true);
  assert.ok(listed(F, O));
  await RS.letIn(F, O.devicePub); await sync(F, O);
  await works(F, O, 'let in late');
});

test('"let this device change things" inside the ten minutes', async () => {
  const { F, O } = await joined({ autosync: true }, { mirror: true });
  await sync(O, F); await RS.letIn(F, O.devicePub); await sync(F, O);
  offset = 11 * MIN;
  await works(F, O, 'let in early');
});

test('a device that joined cannot hand out links of its own', async () => {
  const { O, routes } = await joined({ autosync: true });
  await assert.rejects(O.deviceLink({ routes, name: 'Third' }), (e) => e.code === 'NOT_FOUNDER');
});

test('two devices on one link within the ten minutes both stay', async () => {
  const { F, O, link } = await joined({ autosync: true });
  const P = await open({ join: link }); await sync(O, P, F);
  offset = 11 * MIN;
  await works(F, O, 'first'); await works(F, P, 'second');
});

test('a device keeps the name its link gave it, whichever of its two grants is read first', async () => {
  const { F, routes } = await founder(), said = [];
  for (let i = 0; i < 6; i++) {   // the order follows the entries' ids, so it differs from one device to the next
    const name = `Device ${i}`; said.push(name);
    const O = await open({ join: await F.deviceLink({ routes, name }) }); await sync(F, O);
  }
  await sync(F); assert.deepEqual(F.devices().map((d) => d.name).sort(), said);
});
