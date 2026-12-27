// Which devices are the person's own is written so that only those devices can read it (keys/con-figure/own-list.mjs, engine ownSay). Real engines over a real relay; a friend holds the whole Foldbase, by a link shared the old way.
// What would show it wrong: the friend's copy, or anything on the relay the friend can open, naming a device as the person's; a list the friend writes being believed; a removed device still opening what is written later.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as OL from '../keys/con-figure/own-list.mjs';
import * as PQ from '../keys/con-figure/pq-wrap.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), opened = [], relays = [];
const open = async (o = {}) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...o }); opened.push(s); return s; };
test.after(async () => { for (const s of opened) s.close(); for (const r of relays) await r.close(); });
const sync = async (...all) => { for (let i = 0; i < 3; i++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
async function home({ friend = true } = {}) {
  const relay = await startRelay({ port: 0 }); relays.push(relay); const routes = [`relay:${relay.url}`];
  const desk = await open(); desk.append('ws+', { id: 'w1', name: 'db' });
  const phone = await open({ join: await desk.ownLink({ routes, refreshable: true }) }); await sync(phone, desk);
  const pal = friend ? await open({ join: await desk.share({ routes, edit: true }) }) : null; await sync(...[pal, desk, phone].filter(Boolean));
  return { desk, phone, pal, routes };
}
const wrote = (s) => s.raw().map((e) => ({ kind: e.kind, body: e.body, of: e.of }));

test('sealed with a list of a fixed look: how many can open it, and who, does not show', async () => {
  const boxes = [1, 2, 3].map(() => PQ.newBox()), one = await OL.sealSaid({ k: 'a', v: 1 }, { me: boxes[0].pub }, 'x'), three = await OL.sealSaid({ k: 'a', v: 'longer than it was' }, { a: boxes[0].pub, b: boxes[1].pub, c: boxes[2].pub }, 'x');
  assert.equal(one.to.length, 8); assert.equal(three.to.length, 8); assert.equal(JSON.stringify(one).length, JSON.stringify(three).length);
  for (const b of boxes) assert.deepEqual((await OL.openSaid(three, b.secret, 'x')).v, 'longer than it was');
  assert.equal(await OL.openSaid(one, boxes[1].secret, 'x'), null); assert.equal(await OL.openSaid(one, boxes[0].secret, 'another log'), null);
});
test('the person\'s devices know each other; a member who holds the whole log cannot tell which they are', async () => {
  const { desk, phone, pal } = await home();
  assert.ok(desk.ownNodes().includes(phone.devicePub)); assert.ok(phone.ownNodes().includes(phone.devicePub));
  assert.deepEqual(pal.ownNodes(), []);
  const said = wrote(pal).filter((e) => e.kind === 'device-set' || e.kind === 'own'); assert.ok(said.some((e) => e.kind === 'own'));
  assert.ok(!said.some((e) => JSON.stringify(e.body).includes(phone.devicePub)), 'nothing said of a device names the phone');
  assert.ok(!pal.members().some((m) => m.id === phone.devicePub.slice(0, 8) && m.mine));
});
test('saying by hand that a device is mine is sealed too, and does what it did', async () => {
  const { desk, phone, pal } = await home(); assert.equal(await desk.verifyMember(phone.devicePub, await phone.myCode()), true);
  desk.markMine(phone.devicePub); await sync(desk, phone, pal);
  assert.ok(desk.members().find((m) => m.pub === phone.devicePub).mine); assert.ok(phone.members().find((m) => m.self).mine); assert.ok(!pal.members().find((m) => m.pub === phone.devicePub).mine);
  assert.ok(!wrote(pal).some((e) => e.kind === 'device-set' && 'mine' in e.body));
  desk.markMine(phone.devicePub, false); await sync(desk, phone); assert.ok(!phone.members().find((m) => m.self).mine);
});
test('a list the friend writes is not believed', async () => {
  const { desk, phone, pal } = await home(); const boxes = Object.fromEntries(desk.members().map((m) => [m.pub, m.box]));
  pal.append('own=', await OL.sealSaid({ k: 'nodes', at: Date.now() + 1e9, v: { own: [pal.devicePub], mine: [pal.devicePub] } }, boxes, desk.rootPub)); await sync(pal, desk, phone);
  for (const s of [desk, phone]) { assert.ok(!s.ownNodes().includes(pal.devicePub)); assert.ok(!s.members().some((m) => m.pub === pal.devicePub && m.mine)); }
});
test('any of the person\'s devices can put a thing by for the others, while nobody else is in', async () => {
  const { desk, phone } = await home({ friend: false }); await phone.ownSay('link:a', { x: 1 }); await sync(phone, desk);
  assert.deepEqual(desk.ownRead().get('link:a'), { x: 1 }); await desk.ownSay('link:a', null); await sync(desk, phone); assert.equal(phone.ownRead().has('link:a'), false);
});
test('with others in, a device that joined writes nothing there: that it wrote would say whose it is', async () => {
  const { phone } = await home(); await assert.rejects(phone.ownSay('link:a', 1), (e) => e.code === 'OTHERS');
});
test('a device added later can read what was put by before; one taken out cannot read what comes after', async () => {
  const { desk, phone, routes } = await home({ friend: false }); await desk.ownSay('k', 'one'); await sync(desk, phone);
  const lap = await open({ join: await desk.ownLink({ routes, refreshable: true }) }); await sync(lap, desk, phone, lap); assert.equal(lap.ownRead().get('k'), 'one');
  const box = await lap.exportIdentity(); await desk.removeDevices([lap.devicePub]); await desk.ownSay('k', 'two'); await sync(desk, phone);
  assert.equal(phone.ownRead().get('k'), 'two');
  const newest = desk.raw().filter((e) => e.kind === 'own').at(-1); assert.equal(await OL.openSaid(newest.body, Uint8Array.from(Buffer.from(box.secrets['box-xw1'], 'base64')), desk.rootPub), null);
});
test('what is sealed for the owner\'s devices names none of them, and one marked later is given it', async () => {
  const { desk, phone, pal } = await home(); const w = await desk.sealForOwners('secret'); assert.ok(!JSON.stringify(w).includes(desk.devicePub)); assert.equal(w.to.length, 8);
  assert.equal(await desk.openForMe(w), 'secret'); assert.equal(await pal.openForMe(w), null);
  const old = { [desk.devicePub]: await desk.sealFor(desk.members().find((m) => m.self).box, 'as before') }; assert.equal(await desk.openForMe(old), 'as before', 'a seal from before still opens');
});
test('marks from before are read until there is a list, then carried into it', async () => {
  const { desk, phone, pal } = await home(); assert.ok(!phone.ownRead().has('nothing'));
  desk.append('dev=', { device: pal.devicePub, mine: true }); await sync(desk, phone); assert.ok(!phone.members().some((m) => m.pub === pal.devicePub && m.mine), 'once there is a list, an old mark says nothing');
});
test('one identity on two devices: the other end sees one, whichever answers, and both read everything', async () => {
  const relay = await startRelay({ port: 0 }); relays.push(relay); const routes = [`relay:${relay.url}`], quiet = { eras: { everyMs: Infinity }, rotation: { everyMs: 0 } };
  const a1 = await open({ name: 'link', ...quiet }), pal = await open({ name: 'theirs', join: await a1.share({ routes, edit: true }) }); await sync(pal, a1); a1.append('ws+', { id: 'w1', name: 'one' }); await sync(a1);
  const back = { backend: B.memoryBackend(), blobBackend: B.memoryBackend() }, a2 = await open({ name: 'mine too', ...quiet, ...back, adopt: await a1.exportIdentity() });
  assert.equal(a2.devicePub, a1.devicePub); assert.equal(a2.rootPub, a1.rootPub); assert.ok(a2.view().some((e) => e.op === 'ws+'));
  a2.append('ws+', { id: 'w2', name: 'two' }); pal.append('ws+', { id: 'w3', name: 'three' }); await sync(a2, pal, a1, a2);
  for (const s of [a1, a2, pal]) assert.deepEqual(s.view().filter((e) => e.op === 'ws+' && e.ok).map((e) => e.body.id).sort(), ['w1', 'w2', 'w3']);
  assert.equal(pal.members().length, 2); assert.equal(pal.raw().filter((e) => e.kind === 'frame').length, 1);
  await a2.settle(); a2.close(); const again = await open({ name: 'mine too', ...quiet, ...back }); assert.equal(again.view().filter((e) => e.op === 'ws+').length, 3); assert.equal(again.devicePub, a1.devicePub);
  await assert.rejects(open({ name: 'mine too', ...back, adopt: await a1.exportIdentity() }), (e) => e.code === 'BAD_JOIN');
});
test('an identity put on another device opens with syncing on, as the app opens it', async () => {
  const relay = await startRelay({ port: 0 }); relays.push(relay); const a1 = await open({ name: 'link' }); await a1.share({ routes: [`relay:${relay.url}`], edit: true }); a1.append('ws+', { id: 'w1', name: 'one' }); await sync(a1);
  const a2 = await open({ name: 'mine too', autosync: true, adopt: await a1.exportIdentity() }); assert.ok(a2.view().some((e) => e.op === 'ws+'));
});
