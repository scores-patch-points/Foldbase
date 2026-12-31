// The icon beside the clock (desktop/tray.cjs) and the desktop app letting the person's other devices in (desktop/remote-host.cjs): what it says, and that only it can turn control on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { usePure, generateKey, signBytes } from '../vendor/pharos/identity-pure.mjs';
import { serve } from '../pipe/server.mjs';
import { remoteAsk, askNode, settings } from '../remote-end.mjs';

usePure();
const need = createRequire(import.meta.url), { describe, template, picture, createTray } = need('../../desktop/tray.cjs'), { createRemoteHost } = need('../../desktop/remote-host.cjs');
const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8'), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const closers = []; test.after(async () => { for (const c of closers.reverse()) await c(); });
const until = async (f, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms;) { const v = await f(); if (v) return v; await wait(40); } return null; };
const page = (o = {}) => ({ online: true, open: true, share: { pending: 0 }, places: [{ kind: 'relay', host: 'relay.example', ok: true }], account: 'a'.repeat(64), devices: [{ name: 'Laptop', self: true, status: 'active' }, { name: 'Phone', self: false, status: 'active' }, { name: 'Lost', self: false, status: 'revoked' }], ...o });
const facts = (o = {}) => ({ page: page(), control: { on: false, ways: [] }, inNow: [], ...o });
const act = () => { const did = []; return { did, ...Object.fromEntries(['show', 'quit', 'turn', 'end', 'keep'].map((k) => [k, (...a) => did.push([k, ...a])])) }; };
const all = (items) => items.flatMap((i) => [i, ...all(i.submenu || [])]);

test('it says how this computer is connected, and never says connected when no place answers', () => {
  assert.equal(describe(facts()).state, 'Connected'); assert.equal(describe(facts()).icon, 'on');
  for (const p of [null, page({ open: false }), page({ online: false }), page({ places: [] }), page({ share: null }), page({ places: [{ kind: 'relay', host: 'x', ok: false }] }), page({ places: [{ kind: 'relay', host: 'x', ok: null }] })]) { const d = describe(facts({ page: p })); assert.equal(d.icon, 'off', d.state); assert.notEqual(d.state, 'Connected'); }
  const d = describe(facts()); assert.deepEqual(d.places, ['relay.example: working']); assert.deepEqual(d.devices, ['Laptop (this one)', 'Phone'], 'a removed device is not listed');
});

test('someone in: another picture, their device\u2019s name first, and one press ends it', () => {
  const f = facts({ inNow: [{ name: 'Phone', way: 'ssh', since: '2026-12-30T10:00:00Z' }], control: { on: true, ways: ['ssh'] } }), a = act(), m = template(f, a);
  assert.equal(describe(f).icon, 'in'); assert.match(describe(f).tip, /Phone is controlling/); assert.match(m[0].label, /Controlling this computer now/); assert.match(m[1].label, /Phone, by SSH/);
  m.find((i) => i.label === 'End it now').click(); assert.deepEqual(a.did, [['end']]);
});

test('control is off until pressed, and cannot be pressed before the devices are linked', () => {
  const a = act(), ways = (f) => all(template(f, a)).filter((i) => /^By /.test(i.label));   // regex-ok: our own menu
  assert.deepEqual(ways(facts()).map((i) => i.checked), [false, false, false]); assert.ok(ways(facts({ page: page({ account: null }) })).every((i) => !i.enabled)); ways(facts())[0].click(); assert.deepEqual(a.did, [['turn', 'ssh', true]]);
  for (const f of ['desktop/preload.cjs']) assert.ok(!/foldbase:remote|EODB_CONNECTION/.test(read(f)), 'a page is given no way to the switch');   // regex-ok: names in our own code
  assert.ok(!/ipcMain/.test(read('desktop/remote-host.cjs')));   // regex-ok: a name in our own code
});

test('the pictures: three that differ, at every size', () => {
  for (const size of [16, 18, 24, 48]) for (const black of [true, false]) { const p = ['on', 'off', 'in'].map((k) => picture(size, k, black)); assert.equal(p[0].length, size * size * 4); assert.ok(p[0].some((v) => v > 200)); assert.ok(!p[0].equals(p[1]) && !p[0].equals(p[2]) && !p[1].equals(p[2])); for (let i = 0; i < p[0].length; i += 4) assert.ok(Math.max(p[0][i], p[0][i + 1], p[0][i + 2]) <= p[0][i + 3], 'colour times alpha'); }
});

test('an open menu is not replaced while nothing changes; the count shows on a Mac', () => {
  let menus = 0, title = '', f = facts(); class Tray { setImage() {} setToolTip() {} setTitle(t) { title = t; } setContextMenu() { menus++; } isDestroyed() { return false; } destroy() {} on() {} }
  const im = { addRepresentation() {}, setTemplateImage() {}, toPNG() {} }, t = createTray({ Tray, Menu: { buildFromTemplate: (x) => x }, nativeImage: { createEmpty: () => im, createFromBitmap: () => im }, platform: 'darwin', facts: () => f, act: act() });
  t.look(); t.look(); assert.equal(menus, 1); f = facts({ inNow: [{ name: 'Phone', way: 'term', since: '2026-12-30T10:00:00Z' }] }); t.look(); assert.equal(menus, 2); assert.equal(title, ' 1'); t.end();
});

test('the desktop app: off, a device is refused; pressed, it reaches the login; ended, it is out and stays out; a page that goes away ends it too', { timeout: 60000 }, async () => {
  const enc = (s) => new TextEncoder().encode(s), who = () => { const k = generateKey(); return { pub: k.pub, sign: (t) => signBytes(k.priv, enc(t)) }; }, desk = who(), phone = who(), acct = 'b'.repeat(64);
  const R = await serve({ homes: true }); closers.push(R.close); const relay = `ws://127.0.0.1:${R.port}/`;
  const login = net.createServer((c) => { c.write('login:'); c.on('error', () => {}); }); await new Promise((r) => login.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => { login.close(r); }));
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'tr-')), mine = `${dir}/p`; fs.mkdirSync(mine); closers.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const devices = [{ pub: desk.pub, name: 'Desk', self: true, status: 'active' }, { pub: phone.pub, name: 'Phone', self: false, status: 'active' }]; let there = true, clock = 0;
  const ran = async (code) => { if (!there) throw new Error('no page'); const m = /^EODB_CONNECTION_SIGN\((.*)\)$/s.exec(code); if (!m) return page({ account: acct, me: desk.pub, relay, devices }); return desk.sign(JSON.parse(`[${m[1]}]`)[0]); };   // regex-ok: our own call
  const H = createRemoteHost({ dir, page: ran, everyMs: 200, clock: () => Date.now() + clock }); closers.push(() => H.stop()); await H.start(); fs.writeFileSync(path.join(dir, 'remote.json'), JSON.stringify({ on: false, ways: [], sshPort: login.address().port }));
  const ask = await remoteAsk({ dir: mine, relay, acct, me: phone.pub, sign: phone.sign, own: () => [desk.pub, phone.pub], devices: () => devices.map((d) => ({ ...d, self: d.pub === phone.pub })) }); closers.push(() => ask.stop());
  const go = () => askNode(mine, { device: 'Desk', way: 'ssh' });
  const reach = async () => { let last; for (const end = Date.now() + 12000; Date.now() < end; await wait(200)) { try { return await go(); } catch (e) { last = e; } } throw last; };   // turned on, it is there soon, not at once: a busy computer takes longer await assert.rejects(go(), /did not answer/);
  H.turn('ssh', true); assert.deepEqual(settings(dir).ways, ['ssh']); const { socket } = await reach(); let gone = false; socket.resume(); socket.on('close', () => { gone = true; }); assert.ok(await until(() => H.facts().inNow[0]?.name === 'Phone'));
  H.endAll(); assert.ok(await until(() => gone, 3000)); await wait(300); await assert.rejects(go(), /did not answer/);
  H.turn('ssh', true); const b = (await reach()).socket; gone = false; b.resume(); b.on('close', () => { gone = true; }); there = false; clock = 25000; assert.ok(await until(() => gone, 4000), 'nobody is a device of an account that cannot be read');
});

test('linked devices are named, with their system and when they were last heard', () => {
  const now = 1e12, page = { online: true, open: true, share: {}, places: [], devices: [], linked: [{ name: 'hall-server', system: 'Linux', now: false, last: now - 5 * 60000 }, { name: 'Phone', system: '', now: true, last: 0 }, { name: 'f73830a3', system: '', now: false, last: 0 }] };
  assert.deepEqual(describe({ page, inNow: [] }, now).linked, ['hall-server, Linux, last heard 5 min ago', 'Phone, connected now', 'f73830a3, not heard from yet']);
  assert.ok(template({ page, inNow: [] }, {}).some((x) => x.label === 'Linked devices (3)'));
  assert.ok(template({ page: { ...page, linked: [] }, inNow: [] }, {}).some((x) => x.label === 'No devices are linked yet'));
});
