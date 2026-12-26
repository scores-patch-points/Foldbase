// Messages over radio (radio-chat.mjs), kept in the log. What is attacked: a member who is not the maker making the radio transmit, a message sent
// twice, a stranger filling the log. The last test is over REAL Reticulum on this machine (no radio); it skips `lxmf-absent` without rns and lxmf.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { radioChat } from '../radio-chat.mjs';
import { startRadio, piece } from '../reticulum/radio.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const stops = [];
after(async () => { for (const s of stops.reverse()) await s(); });
const open = async (x = {}) => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...x }); stops.push(async () => s.close()); return s; };
const sync = async (...s) => { for (let i = 0; i < 4; i++) for (const x of s) await x.syncOnce(); };
const ops = (s, op) => s.view().filter((e) => e.op === op).map((e) => e.body);
const PEER = 'ab'.repeat(16);

test('what arrives is written down; a page piece, a command address and a flood are not', async () => {
  const s = await open(), rc = radioChat(s, { send: () => {}, skip: ['cd'.repeat(16)], now: () => 1000 });
  assert.equal(rc.incoming(PEER, 'hello'), true);
  assert.equal(rc.incoming('cd'.repeat(16), 'status'), false);
  assert.equal(rc.incoming(PEER, piece('0123abcd', 1, 1, 'a page')), false);
  assert.equal(rc.incoming('not an address', 'x'), false);
  let kept = 1; for (let i = 0; i < 40; i++) if (rc.incoming(PEER, 'again ' + i)) kept++;
  assert.equal(kept, 20); assert.equal(ops(s, 'radio+').length, 20);
});

test('only what the maker’s own device wrote is transmitted, and only once', async () => {
  const relay = await startRelay({ port: 0 }); stops.push(() => relay.close());
  const home = await open(), link = await home.share({ routes: [`relay:${relay.url}`] }), other = await open({ join: link });
  await sync(home, other, home);
  const sent = [], rc = radioChat(home, { send: (to, x) => sent.push([to, x]) });
  home.append('radio-out+', { id: 'mine', peer: PEER, x: 'from me' });
  other.append('radio-out+', { id: 'theirs', peer: PEER, x: 'use your radio for me' });
  await other.settle(); await home.settle(); await sync(other, home, other, home);
  assert.equal(await rc.flush(), 1); await home.settle(); assert.equal(await rc.flush(), 0);
  assert.deepEqual(sent, [[PEER, 'from me']]);
  assert.deepEqual(ops(home, 'radio-done+'), [{ of: 'mine', ok: true }]);
});

test('a radio that refuses is said in the log', async () => {
  const s = await open(), rc = radioChat(s, { send: () => { throw new Error('Radio is off.'); } });
  s.append('radio-out+', { id: 'a', peer: PEER, x: 'x' }); await s.settle();
  assert.equal(await rc.flush(), 0); assert.deepEqual(ops(s, 'radio-done+'), [{ of: 'a', ok: false, why: 'Radio is off.' }]);
});

test('a space holding radio messages is not said to be for other people', async () => {
  const s = await open(); s.append('radio+', { id: 'a', peer: PEER, x: 'private' }); await s.settle();
  await assert.rejects(() => s.setAudience('others'), { code: 'HOLDS_MAIL' });
});

const py = process.env.EODB_RNS_PYTHON || 'python3';
const skip = spawnSync(py, ['-c', 'import RNS, LXMF']).status === 0 ? false : 'lxmf-absent';
test('over real Reticulum: a message goes from one node to the other and the answer comes back', { skip, timeout: 600000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eodb-radio-chat-')); stops.push(async () => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const port = await new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const node = async (name, iface) => {
    const d = path.join(tmp, name + '-rns'); fs.mkdirSync(d);
    fs.writeFileSync(path.join(d, 'config'), `[reticulum]\n  enable_transport = No\n  share_instance = No\n[interfaces]\n  [[link]]\n    enabled = yes\n${iface}\n`);
    const r = await startRadio({ dir: path.join(tmp, name), python: py, rnsConfig: d }); stops.push(r.stop);
    const s = await open(); let line; const rc = radioChat(s, { send: (to, x) => line.send(to, x) });
    line = await r.listen((from, x) => rc.incoming(from, x)); stops.push(async () => line.close());
    return { r, s, rc };
  };
  const a = await node('a', `    type = TCPServerInterface\n    listen_ip = 127.0.0.1\n    listen_port = ${port}`), b = await node('b', `    type = TCPClientInterface\n    target_host = 127.0.0.1\n    target_port = ${port}`);
  const arrives = async (who, text) => { const end = Date.now() + 240000; while (Date.now() < end) { if (ops(who.s, 'radio+').some((m) => m.x === text)) return true; await new Promise((ok) => setTimeout(ok, 500)); } return false; };
  await new Promise((ok) => setTimeout(ok, 8000));   // the two hear each other's announces
  a.s.append('radio-out+', { id: '1', peer: b.r.address, x: 'is the well dry' }); await a.s.settle(); await a.rc.flush();
  assert.equal(await arrives(b, 'is the well dry'), true);
  b.s.append('radio-out+', { id: '2', peer: a.r.address, x: 'until spring' }); await b.s.settle(); await b.rc.flush();
  assert.equal(await arrives(a, 'until spring'), true);
  assert.equal(ops(a.s, 'radio+')[0].peer, b.r.address);
});

test('the desktop app holds what the radio heard until the page has written it down, and sends what the page asks', async () => {
  const { createRequire } = await import('node:module'), { createRadioHost } = createRequire(import.meta.url)('../../desktop/radio.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eodb-radio-host-')); stops.push(async () => fs.rmSync(dir, { recursive: true, force: true }));
  let hear; const sent = [];
  const fake = { LICENCE: { short: '', ours: '', conditions: [], source: '' }, PINS: {}, REGIONS: {}, parsePiece: (t) => (t.startsWith('[') ? {} : null), getRns: async () => 'py', rnsPython: () => 'py',
    startRadio: async () => ({ process: { on() {} }, status: async () => ({ address: PEER, interfaces: [] }), listen: async (on) => { hear = on; return { send: (to, x) => sent.push([to, x]), close() {} }; }, stop: async () => {} }) };
  fs.mkdirSync(path.join(dir, 'radio'), { recursive: true });
  const h = createRadioHost({ dir, load: async () => fake });
  assert.throws(() => h.send(PEER, 'x'), /off/);
  await h.start({ yes: true });
  hear(PEER, 'one'); hear(PEER, '[page piece'); hear(PEER, 'two');
  assert.deepEqual(h.take(0).map((m) => m.text), ['one', 'two']);
  assert.deepEqual(h.take(1).map((m) => m.text), ['two']);
  h.send(PEER, 'back'); assert.deepEqual(sent, [[PEER, 'back']]);
  await h.stop();
});
