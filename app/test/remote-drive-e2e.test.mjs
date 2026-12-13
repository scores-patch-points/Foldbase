// Remote drive end to end, on real devices and a real relay: the trust ceremony (compare codes, mark mine),
// an ask travelling the log, the host answering from its own state, the viewer reading the answer back — and a
// stranger's ask answered by no one. Nothing is dialled; everything below rides the sync both devices already do.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as D from '../remote-drive.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
after(async () => { for (const s of opened) s.close(); for (const r of relays) await r.close(); });
const open = async (x = {}) => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...x }); opened.push(s); return s; };
const sync = async (...s) => { for (let i = 0; i < 4; i++) for (const x of s) await x.syncOnce(); };
const bodies = (s, op) => s.view().filter((e) => e.op === op).map((e) => e.body);
const ASKID = 'ab12cd34ef56ab78';

test('1. ON REAL DEVICES: marking (after comparing codes) is the merge; a marked device is answered, a stranger is not, and the answer is the host\u2019s own state', async () => {
  const relay = await startRelay({ port: 0 }); relays.push(relay);
  const routes = [`relay:${relay.url}`];
  const dana = await open(), link = await dana.share({ routes });
  const phone = await open({ join: link }), carol = await open({ join: link });
  await sync(dana, phone, carol, dana, phone, carol);
  for (const [n, s] of [['dana', dana], ['phone', phone], ['carol', carol]])
    assert.equal(s.members().length, 3, `control: ${n} sees three devices with box keys`);
  assert.equal(dana.members().filter((m) => m.mine).length, 1, 'control: only the maker is marked at first');

  const code = await phone.myCode();
  assert.equal(await dana.verifyMember(phone.devicePub, code), true, 'control: the code the phone shows checks out on the desktop');
  dana.markMine(phone.devicePub, true); await dana.settle(); await sync(dana, phone, carol, dana);
  assert.equal(dana.members().find((m) => m.pub === phone.devicePub).mine, true, 'control: the mark travelled; the desktop named the phone its own');
  assert.equal(phone.members().find((m) => m.pub === phone.devicePub).mine, true, 'control: the phone sees the same mark');

  const ask = D.askBody({ id: ASKID, from: phone.devicePub, to: dana.devicePub, op: 'where', params: {} });
  phone.append('remote-ask+', ask); await phone.settle(); await sync(phone, dana);
  assert.ok(bodies(dana, 'remote-ask+').some((b) => b.id === ASKID), 'control: the ask travelled the log to the desktop');

  const mine = (s) => new Set(s.members().filter((m) => m.mine).map((m) => m.pub));
  const answered = await D.answerAsks({ asks: bodies(dana, 'remote-ask+'), tells: bodies(dana, 'remote-tell+'), me: dana.devicePub, state: { sel: 'docs', view: null }, paired: (bodies, a) => mine(dana).has(a) });
  assert.equal(answered.length, 1, 'one ask, one tell');
  assert.deepEqual([answered[0].req, answered[0].from, answered[0].to], [ASKID, dana.devicePub, phone.devicePub]);
  assert.deepEqual(answered[0].result, { sel: 'docs', view: null });
  for (const t of answered) dana.append('remote-tell+', t);
  await dana.settle(); await sync(dana, phone);
  const back = D.tellFor(bodies(phone, 'remote-tell+'), ASKID, dana.devicePub);
  assert.ok(back, 'the answer travelled the log back to the phone');
  assert.deepEqual(back.result, { sel: 'docs', view: null }, 'and it is the desktop\u2019s own state, not a picture of it');

  const answeredAgain = await D.answerAsks({ asks: bodies(dana, 'remote-ask+'), tells: bodies(dana, 'remote-tell+'), me: dana.devicePub, state: { sel: 'home', view: null }, paired: (bodies, a) => mine(dana).has(a) });
  assert.deepEqual(answeredAgain, [], 'an answered ask is not answered twice, even as the host moves on');

  const stranger = D.askBody({ id: 'cd34ef56ab78ab12', from: carol.devicePub, to: dana.devicePub, op: 'where', params: {} });
  carol.append('remote-ask+', stranger); await carol.settle(); await sync(carol, dana);
  const forStranger = await D.answerAsks({ asks: bodies(dana, 'remote-ask+'), tells: bodies(dana, 'remote-tell+'), me: dana.devicePub, state: { sel: 'docs', view: null }, paired: (bodies, a) => mine(dana).has(a) });
  assert.deepEqual(forStranger.filter((t) => t.req === stranger.id), [], 'an unmarked device\u2019s ask is never answered');
});

test('2. ON REAL DEVICES: each node uses the other\u2019s capability — the pool works in both directions, and lists itself', async () => {
  const relay = await startRelay({ port: 0 }); relays.push(relay);
  const routes = [`relay:${relay.url}`];
  const dana = await open(), link = await dana.share({ routes });
  const phone = await open({ join: link });
  await sync(dana, phone, dana, phone);
  assert.equal(await dana.verifyMember(phone.devicePub, await phone.myCode()), true, 'control: the code checks out');
  dana.markMine(phone.devicePub, true);
  await dana.settle(); await sync(dana, phone, dana);
  const mine = (s) => new Set(s.members().filter((m) => m.mine).map((m) => m.pub));
  const isMine = (s) => (bodies, a) => mine(s).has(a);
  const danaCaps = { temp: async () => 21.5 };
  const phoneCaps = { battery: async () => 88 };

  const capsAsk = D.askBody({ id: 'aa11bb22cc33dd44', from: phone.devicePub, to: dana.devicePub, op: 'caps', params: {} });
  phone.append('remote-ask+', capsAsk); await phone.settle(); await sync(phone, dana);
  const capsTell = await D.answerAsks({ asks: bodies(dana, 'remote-ask+'), tells: [], me: dana.devicePub, caps: danaCaps, paired: isMine(dana) });
  assert.deepEqual(capsTell[0].result, { ops: ['where', 'caps', 'run'], caps: ['temp'] }, 'the desktop lists what the pool can draw on it for');
  for (const t of capsTell) dana.append('remote-tell+', t);
  await dana.settle(); await sync(dana, phone);
  assert.deepEqual(D.tellFor(bodies(phone, 'remote-tell+'), capsAsk.id, dana.devicePub).result.caps, ['temp']);

  const runAsk = D.askBody({ id: 'bb22cc33dd44ee55', from: phone.devicePub, to: dana.devicePub, op: 'run', params: { cap: 'temp', params: {} } });
  phone.append('remote-ask+', runAsk); await phone.settle(); await sync(phone, dana);
  const runTell = await D.answerAsks({ asks: bodies(dana, 'remote-ask+'), tells: bodies(dana, 'remote-tell+'), me: dana.devicePub, caps: danaCaps, paired: isMine(dana) });
  const one = runTell.find((t) => t.req === runAsk.id);
  assert.deepEqual(one && one.result, { ok: true, value: 21.5 }, 'the phone used the desktop\u2019s capability from across the relay');
  for (const t of runTell) dana.append('remote-tell+', t);
  await dana.settle(); await sync(dana, phone);
  assert.deepEqual(D.tellFor(bodies(phone, 'remote-tell+'), runAsk.id, dana.devicePub).result, { ok: true, value: 21.5 });

  const backAsk = D.askBody({ id: 'cc33dd44ee55ff66', from: dana.devicePub, to: phone.devicePub, op: 'run', params: { cap: 'battery', params: {} } });
  dana.append('remote-ask+', backAsk); await dana.settle(); await sync(dana, phone);
  const backTell = await D.answerAsks({ asks: bodies(phone, 'remote-ask+'), tells: bodies(phone, 'remote-tell+'), me: phone.devicePub, caps: phoneCaps, paired: isMine(phone) });
  assert.deepEqual(backTell.find((t) => t.req === backAsk.id).result, { ok: true, value: 88 }, 'and the desktop used the phone\u2019s — respective devices, one pool');
});
