// A MeshCore radio (meshcore.mjs, mesh-chat.mjs, mesh-ui.js) against a stand-in that answers with the firmware's frames (companion v1.19.0). What is attacked:
// a push taken for an answer, a message lost between the radio and the log, a member who is not the maker making the radio transmit, a stranger's name run as code.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as M from '../meshcore.mjs';
import { meshChat, onAir, horizon, PEER, PER_MINUTE, STALE } from '../mesh-chat.mjs';
import * as F from '../few-bytes.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const stops = []; after(async () => { for (const s of stops.reverse()) await s(); });
const open = async (x = {}) => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...x }); stops.push(async () => s.close()); return s; };
const sync = async (...s) => { for (let i = 0; i < 4; i++) for (const x of s) await x.syncOnce(); };
const ops = (s, op) => s.view().filter((e) => e.op === op).map((e) => e.body);
const tick = (ms = 0) => new Promise((ok) => setTimeout(ok, ms));

const T = (s, n) => { const b = Buffer.alloc(n); b.write(s); return b; }, U = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }, I = (n) => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
const ANN = 'a1'.repeat(32), HILL = 'b2'.repeat(32);
const node = (code, key, type, name, hops = 255) => Buffer.concat([Buffer.from([code]), Buffer.from(key, 'hex'), Buffer.from([type, 0, hops]), Buffer.alloc(64), T(name, 32), U(1767000000), I(36165000), I(-86784000), U(1)]);
const onChannel = (i, text, snr = -13, hops = 2) => Buffer.concat([Buffer.from([17, snr & 255, 0, 0, i, hops, 0]), U(1767000100), Buffer.from(text)]);
const direct = (key, text) => Buffer.concat([Buffer.from([16, 20, 0, 0]), Buffer.from(key.slice(0, 12), 'hex'), Buffer.from([255, 0]), U(1767000200), Buffer.from(text)]);
/** the stand-in radio */
function standIn({ freq = 869618, sf = 8, name = 'Radio', receipt = 'late', mute = () => false } = {}) {
  let data, shut = () => {}; const r = { sent: [], got: [], queue: [], params: [freq, 62500, sf, 5], name, chans: Array.from({ length: 4 }, () => ['', Buffer.alloc(16)]) }; r.chans[0] = ['Public', Buffer.alloc(16, 7)];
  r.push = (b) => data(new Uint8Array(b)); r.drop = () => shut();
  const self = () => Buffer.concat([Buffer.from([5, 1, 22, 22]), Buffer.alloc(32, 9), I(0), I(0), Buffer.alloc(4), U(r.params[0]), U(r.params[1]), Buffer.from([r.params[2], r.params[3]]), Buffer.from(r.name)]);
  r.link = { onData: (f) => { data = f; }, onClose: (f) => { shut = f; }, close: () => { r.closed = true; shut(); }, send: async (bytes) => {
    const b = Buffer.from(bytes); r.got.push(b); if (mute(b)) return;
    r.push(Buffer.from([0x80, ...Buffer.alloc(32, 5)]));   // a push arrives before every answer: it answers nothing
    const say = (x) => r.push(x), ok = () => say(Buffer.from([0]));
    if (b[0] === 1) say(self());
    else if (b[0] === 22) say(Buffer.concat([Buffer.from([13, 11, 50, r.chans.length]), U(123456), T('1 Dec 2026', 12), T('Heltec V3', 40), T('v1.19.0', 20)]));
    else if (b[0] === 6) say(Buffer.from([1, 6]));
    else if (b[0] === 31) say(Buffer.concat([Buffer.from([18, b[1]]), T(r.chans[b[1]][0], 32), r.chans[b[1]][1]]));
    else if (b[0] === 32) { r.chans[b[1]] = [b.subarray(2, 34).toString().split('\0')[0], Buffer.from(b.subarray(34, 50))]; ok(); }
    else if (b[0] === 4) { say(Buffer.concat([Buffer.from([2]), U(2)])); say(node(3, ANN, 1, 'Ann')); say(node(0x8a, HILL, 2, 'Hill top')); say(node(3, HILL, 2, 'Hill top', 1)); say(Buffer.concat([Buffer.from([4]), U(1)])); }
    else if (b[0] === 8) { r.name = b.subarray(1).toString(); ok(); }
    else if (b[0] === 11) { r.params = [b.readUInt32LE(1), b.readUInt32LE(5), b[9], b[10]]; ok(); }
    else if (b[0] === 10) say(r.queue.shift() || Buffer.from([10]));
    else if (b[0] === 3) { r.sent.push([r.chans[b[2]][0], b.subarray(7).toString()]); ok(); }
    else if (b[0] === 2) { r.sent.push([b.subarray(7, 13).toString('hex'), b.subarray(13).toString()]); const ack = Buffer.from([1, 2, 3, r.sent.length]), a = Buffer.concat([Buffer.from([0x82]), ack, U(900)]);
      if (receipt === 'early') r.push(a); say(Buffer.concat([Buffer.from([6, 0]), ack, U(1000)])); if (receipt === 'late') setTimeout(() => r.push(a), 5); }
    else say(Buffer.from([1, 1]));
  } };
  return r;
}

test('it says what the radio is, whom it knows and its channels, and asks for nothing that transmits', async () => {
  const s = standIn(), r = await M.openRadio(s.link);
  assert.deepEqual([r.info.name, r.info.model, r.info.version, r.info.freq, r.info.bw, r.info.sf, r.info.cr], ['Radio', 'Heltec V3', 'v1.19.0', 869.618, 62.5, 8, 5]);
  assert.deepEqual(r.channels, ['Public']);
  assert.deepEqual(r.nodes().map((n) => [n.name, n.kind, n.hops, n.lat]).sort(), [['Ann', 'person', null, 36.165], ['Hill top', 'repeater', 1, 36.165]]);
  assert.deepEqual(s.sent, []); assert.ok(!s.got.some((b) => [2, 3, 7, 11].includes(b[0])));
});

test('TennMesh: its settings are sent as published, read back, and recognised; a #channel’s key is made from its name', async () => {
  const s = standIn(), r = await M.openRadio(s.link);
  assert.equal(M.networkOf(r.info), ''); await r.setRadio(M.NETWORKS.tennmesh);
  assert.deepEqual(s.params, [910525, 62500, 7, 5]); assert.equal(M.networkOf(r.info), 'tennmesh'); assert.equal(M.networkOf({ ...r.info, cr: 8 }), 'tennmesh');
  await r.joinChannel('#test'); await r.joinChannel('#test'); assert.deepEqual(r.channels, ['Public', '#test']);
  assert.equal(s.chans[1][1].toString('hex'), createHash('sha256').update('#test').digest('hex').slice(0, 32));
  await assert.rejects(() => r.joinChannel('test'), /#test/);
  await r.setName('Mike'); assert.equal(r.info.name, 'Mike');
});

test('frames cut short anywhere, and frames nobody knows, are never read as something else and never throw', () => {
  for (const f of [node(3, ANN, 1, 'Ann'), onChannel(0, 'Ann: hi'), direct(ANN, 'hi'), Buffer.from([0x88, 10, 200, 0x15, 2, 1, 2, 9, 9]), Buffer.from([0x88, 1, 1, 0x14, 0, 0])]) for (let n = 0; n <= f.length; n++) M.readFrame(new Uint8Array(f.subarray(0, n)));
  for (let c = 0; c < 256; c++) for (const n of [1, 2, 5, 40]) M.readFrame(new Uint8Array(n).fill(c));
  assert.deepEqual(M.readFrame(new Uint8Array([0x88, 256 - 26, 256 - 108, 0x15, 2, 1, 2, 9, 9])), { t: 'heard', snr: -6.5, rssi: -108, what: 'channel message', hops: 2, bytes: 6 });
});

test('what was heard is kept, each before the next is asked for, and a flood waits in the radio', async () => {
  const s = standIn(), r = await M.openRadio(s.link), space = await open(); let t = 1e12; const c = meshChat(space, r, { now: () => t });
  s.queue.push(onChannel(0, 'Bob: are the roads open: yes?'), direct(ANN, 'only for you'), onChannel(0, 'no name here'));
  assert.equal(await c.take(), 3);
  assert.deepEqual(ops(space, 'mesh+').map(({ id, ...b }) => b), [{ peer: 'c:Public', x: 'are the roads open: yes?', who: 'Bob', hops: 2, snr: -3.25 }, { peer: 'n:' + ANN, x: 'only for you', who: 'Ann', hops: 0, snr: 5 }, { peer: 'c:Public', x: 'no name here', hops: 2, snr: -3.25 }]);
  for (let i = 0; i < 40; i++) s.queue.push(onChannel(0, 'Eve: ' + i));
  await c.take(); assert.equal(ops(space, 'mesh+').length, PER_MINUTE); assert.equal(s.queue.length, 43 - PER_MINUTE, 'the rest is still in the radio');
  t += 61_000; await c.take(); assert.equal(ops(space, 'mesh+').length, 2 * PER_MINUTE);
  await assert.rejects(() => space.setAudience('others'), { code: 'HOLDS_MAIL' });
});

test('only what the maker’s own device wrote is transmitted, once, and what became of it is said', async () => {
  const relay = await startRelay({ port: 0 }); stops.push(() => relay.close());
  const home = await open(), link = await home.share({ routes: [`relay:${relay.url}`] }), other = await open({ join: link }); await sync(home, other, home);
  const s = standIn(), r = await M.openRadio(s.link), c = meshChat(home, r);
  home.append('mesh-out+', { id: '1', peer: 'c:Public', x: 'hello mesh' }); home.append('mesh-out+', { id: '2', peer: 'n:' + ANN, x: 'hello Ann' }); home.append('mesh-out+', { id: '3', peer: 'c:#nowhere', x: 'x' });
  home.append('mesh-out+', { id: '4', peer: 'c:Public', x: 'é'.repeat(80) }); home.append('mesh-out+', { id: '5', peer: 'n:' + 'c3'.repeat(32), x: 'x' });
  home.append('retract', { of: home.append('mesh-out+', { id: '6', peer: 'c:Public', x: 'taken back' }).id });
  other.append('mesh-out+', { id: 'theirs', peer: 'c:Public', x: 'use your radio for me' });
  await other.settle(); await home.settle(); await sync(other, home, other, home);
  assert.ok(ops(home, 'mesh-out+').some((b) => b.id === 'theirs'), 'it did arrive');
  assert.equal(await c.flush(), 2); assert.equal(await c.flush(), 0);
  assert.deepEqual(s.sent, [['Public', 'hello mesh'], [ANN.slice(0, 12), 'hello Ann\r']]);
  assert.deepEqual(ops(home, 'mesh-done+'), [{ of: '1', ok: true }, { of: '2', ok: true, got: true }, { of: '3', ok: false, why: 'The radio is not on #nowhere.' }, { of: '4', ok: false, why: 'Too long for one radio message.' }, { of: '5', ok: false, why: 'The radio has not heard of them yet.' }]);
});

test('a receipt that comes before its answer counts, and none is said as none', async () => {
  for (const [receipt, got] of [['early', true], ['never', false]]) { const r = await M.openRadio(standIn({ receipt }).link); assert.deepEqual(await r.sendNode(ANN, 'x'), { got }); }
});

test('a message waits for a radio that went away, but not for over a day', async () => {
  const s = standIn({ mute: (b) => b[0] === 3 }), r = await M.openRadio(s.link, { wait: 20 }), space = await open();
  space.append('mesh-out+', { id: 'a', peer: 'c:Public', x: 'x' }); await space.settle();
  assert.equal(await meshChat(space, r).flush(), 0); assert.equal(r.closed, true, 'a radio that does not answer is let go'); assert.deepEqual(ops(space, 'mesh-done+'), []);
  const s2 = standIn(), late = meshChat(space, await M.openRadio(s2.link), { now: () => Date.now() + STALE + 1000 });
  assert.equal(await late.flush(), 0); assert.deepEqual(s2.sent, []); assert.match(ops(space, 'mesh-done+')[0].why, /over a day/);
});

test('addresses', () => { for (const [p, ok] of [['c:#test', true], ['c:', false], ['n:' + ANN, true], ['n:' + ANN.slice(0, 12), false], ['n:' + 'zz'.repeat(32), false], [ANN, false], [null, false]]) assert.equal(PEER(p), ok, String(p)); });

test('Bluetooth: bytes go both ways, a lost radio is noticed, and a refused one is let go', async () => {
  const mk = (fail) => { const on = {}, notify = {}; const d = { wrote: [], addEventListener: (n, f) => { on[n] = f; }, removeEventListener() {}, gatt: { connected: false, connect: async () => { d.gatt.connected = true; return { getPrimaryService: async (u) => { assert.equal(u, M.UART.service); return { getCharacteristic: async (c) => (c === M.UART.write ? { writeValueWithResponse: async (b) => d.wrote.push([...b]) } : { addEventListener: (n, f) => { notify.f = f; }, startNotifications: async () => { if (fail) throw new Error('not paired'); } }) }; } }; }, disconnect: () => { d.gatt.connected = false; on.gattserverdisconnected(); } }, say: (b) => notify.f({ target: { value: new DataView(Uint8Array.from([0, ...b]).buffer, 1) } }) }; return d; };
  const d = mk(), l = await M.bluetoothLink(d), in_ = []; let shut = 0; l.onData((b) => in_.push([...b])); l.onClose(() => shut++);
  await l.send(Uint8Array.of(1, 2)); d.say([3, 4]); assert.deepEqual([d.wrote, in_], [[[1, 2]], [[3, 4]]]);
  d.gatt.disconnect(); l.close(); assert.equal(shut, 1);
  const bad = mk(true); await assert.rejects(() => M.bluetoothLink(bad), /not paired/); assert.equal(bad.gatt.connected, false);
});

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const ui = (x = {}) => { const ctx = vm.createContext({ window: {}, document: { addEventListener() {}, getElementById: () => null }, navigator: { bluetooth: { requestDevice() {} } }, setInterval() {}, setTimeout, clearTimeout, console, Date, Math, Map, Set, Promise, Number, String, esc, ic: () => '', U: { sel: 'messages' }, LOG: [], MSG: { open: null }, render() {}, ...x });
  vm.runInContext('const talkLog=()=>LOG,talkIn=()=>(typeof ENGINE==='undefined'?{settle(){}}:ENGINE),privReady=async()=>talkIn(),talkPut=(o,b)=>appendQ(o,b);', ctx); vm.runInContext(fs.readFileSync(path.join(here, '..', 'mesh-ui.js'), 'utf8') + '\nglobalThis.MESH=MESH;globalThis.talks=meshTalks;globalThis.rows=meshRows;', ctx); return ctx; };
test('the screen: a stranger’s name is shown, never run; wrong settings are named; each message says what became of it', async () => {
  const bad = '<img src=x onerror=alert(1)>\');alert(1)//', s = standIn({ name: bad }), r = await M.openRadio(s.link); s.push(node(0x8a, 'c4'.repeat(32), 1, bad.slice(0, 31))); s.chans[1] = [bad.slice(0, 31), Buffer.alloc(16, 1)];
  const r2 = await M.openRadio(s.link); s.push(node(0x8a, 'c4'.repeat(32), 1, bad.slice(0, 31))); void r;
  const c = ui(); c.MESH.radio = r2; c.MESH.M = M;
  let h = c.vMesh(); assert.ok(!h.includes('<img')); assert.ok(!/onclick="[^"]*alert\(1\)/.test(h)); assert.match(h, /not TennMesh’s settings/); assert.match(h, /Nothing heard yet/);
  await r2.setRadio(M.NETWORKS.tennmesh); s.push(Buffer.from([0x88, 20, 200, 0x11, 1, 7, 9])); h = c.vMesh(); assert.match(h, /TennMesh: 910\.525 MHz/); assert.match(h, /1 heard since connecting\. Last: announcement/); assert.match(h, /Repeaters: 1\. People: 2\./); assert.match(h, /Join #tn-middle/);
  assert.match(ui({ navigator: {} }).vMesh(), /cannot reach a radio itself/);
  const at = Date.now(), e = (id, op, body) => ({ id, op, body, ts: at }), L = [e('1', 'mesh+', { id: 'a', peer: 'c:#test', x: 'hi', who: 'Bob', hops: 2 }), e('2', 'mesh-out+', { id: 'b', peer: 'c:#test', x: 'yo' }), e('3', 'mesh-out+', { id: 'c', peer: 'n:' + ANN, x: 'q', who: 'Ann' }), e('4', 'mesh-done+', { of: 'c', ok: true, got: false }), e('5', 'mesh+', { id: 'd', peer: 'c:#test', x: 'gone' }), e('6', 'retract', { of: '5' })];
  const u = ui({ LOG: L }); assert.equal(JSON.stringify([...u.rows()].map(([p, m]) => [p.slice(0, 7), m.map((x) => [x.name, x.x, x.state])])), JSON.stringify([['c:#test', [['Bob', 'hi', 'passed on 2×'], ['', 'yo', 'waiting for a radio']]], ['n:' + ANN.slice(0, 5), [['', 'q', 'sent, no receipt']]]]));
  assert.equal(JSON.stringify(u.talks().map((t) => t.name)), '["#test","Ann"]');
});

test('the first message heard in an unsaved Foldbase is kept: saving it puts another space in the place of the one that was open', async () => {
  const s = standIn(), radio = await M.openRadio(s.link), first = await open(), saved = await open(); s.queue.push(onChannel(0, 'Bob: hi'));
  const c = ui({ ENGINE: first, FRAMED: false, UNSAVED: true, refreshLog() {}, keepNow: async () => { c.ENGINE = saved; c.UNSAVED = false; return true; } });
  c.MESH.C = { meshChat }; c.MESH.D = await import('../mesh-data.mjs'); c.MESH.radio = radio; await c.meshTick();
  assert.equal(ops(saved, 'mesh+').length, 1); assert.equal(ops(first, 'mesh+').length, 0);
});

test('the desktop app picks the one radio, asks about several, and answers no page but ours', async () => {
  const { wireMeshPick } = createRequire(import.meta.url)('../../desktop/mesh-pick.cjs');
  const run = async (lists, { own = true, choose = async () => 1, most = 60 } = {}) => { let on; const got = []; wireMeshPick({ on: (n, f) => { assert.equal(n, 'select-bluetooth-device'); on = f; } }, { own: () => own, choose, wait: 5, most }); for (const l of lists) on({ preventDefault() {} }, l.map((x) => ({ deviceId: x, deviceName: x })), (id) => got.push(id)); await tick(120); return got; };
  assert.deepEqual(await run([[], ['a']]), ['a']); assert.deepEqual(await run([['a'], ['a', 'b']]), ['b']); assert.deepEqual(await run([['a', 'b']], { choose: async () => 2 }), ['']); assert.deepEqual(await run([[]]), ['']); assert.deepEqual(await run([['a']], { own: false }), ['']);
});

/** what the other person's radio and its Bluetooth make of a text (firmware v1.19.0): over 160 is refused, a zero ends it, a control letter drops it, and their app gets 173 bytes, 16 of them not text */
const through = (key, text) => { let b = Buffer.from(text); if (b.includes(0)) b = b.subarray(0, b.indexOf(0)); if (b.length > 160) return 'refused'; if (b.some((x) => x < 32 && ![9, 10, 13].includes(x))) return 'dropped'; return direct(key, b).subarray(0, 173); };
test('a message filled to the last byte comes through whole, always under what the radio cuts; one letter more is refused before it is sent', async () => {
  const words = F.taught(JSON.parse(fs.readFileSync(path.join(here, '..', F.LESSONS)))), w = { pack: async (...x) => words.pack(...x), read: async (...x) => words.read(...x), level: async () => 1 }, N = 'n:' + ANN, room = M.roomFor(N); assert.equal(room, 156);
  let seed = 11; const rnd = (n) => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0, (seed >>> 8) % n), some = ['the road is out ', 'call Mom ', 'ok ', '4127 ', '36.0912 ', '👍🏽', 'é', '水', 'LOL ', '\n', '👨‍👩‍👧 ', '\t', 'Zq#x ']; let full = 0;
  for (let i = 0; i < 60; i++) { const level = i % 2, l = Array.from({ length: 500 }, () => some[rnd(i % 5 ? some.length : 3)]), size = async (n) => M.bytesOf(await onAir(N, M.carried(l.slice(0, n).join('')), { words: w, level })); let lo = 0, hi = l.length; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (await size(m) <= room) lo = m; else hi = m - 1; }
    const x = M.carried(l.slice(0, lo).join('')), air = await onAir(N, x, { words: w, level }), got = M.readFrame(through(ANN, air)); full += M.bytesOf(air) >= room - 8; assert.equal(got.cut, undefined); assert.equal(got.text, air); assert.equal(got.text[0] === F.MARK ? words.read(got.text).text : got.text.replace(/[\r\t]$/, ''), x); }   // regex-ok: the mark a plain message ends with
  assert.ok(full > 40, `${full} of 60 were nearly full`);
  const s = standIn({ name: 'Ünï' }), r = await M.openRadio(s.link); await assert.rejects(() => r.sendNode(ANN, 'x'.repeat(157)), /Too long/); const c = M.roomFor('c:Public', 'Ünï'); await assert.rejects(() => r.sendChannel('Public', 'x'.repeat(c + 1)), /Too long/); assert.equal(s.sent.length, 0);
  await r.sendChannel('Public', 'x'.repeat(c)); assert.equal(M.bytesOf('Ünï: ') + c, 159);
});
test('a message that was cut on the way is never shown as if it were whole, and nothing later is built on it', async () => {
  const words = F.taught(JSON.parse(fs.readFileSync(path.join(here, '..', F.LESSONS)))), w = { pack: async (...x) => words.pack(...x), read: async (...x) => words.read(...x), level: async () => 1 }, s = standIn(), r = await M.openRadio(s.link), space = await open(), c = meshChat(space, r, { words: w });
  let long = 'The bridge at 4127 Old Tasker Mill Road is shut, bring Zbigniew '; while (M.bytesOf(words.pack(long)) < 158) long += String.fromCodePoint(0x4e00 + long.length * 37); const packed = words.pack(long); assert.ok(M.bytesOf(packed) <= 160);
  s.queue.push(through(ANN, packed), through(ANN, 'p'.repeat(160)), through(ANN, 'whole')); await c.take(); const [a, b, d] = ops(space, 'mesh+');
  assert.match(a.x, /end cut off/); assert.equal(a.cut, true); assert.equal(a.wire !== undefined, true); assert.equal(b.cut, true); assert.equal(b.x, 'p'.repeat(157)); assert.equal(d.cut, undefined);
  assert.deepEqual(horizon(space.view(), 'n:' + ANN).more.shared, ['whole']);
});
test('letters a radio does not carry are taken out as one writes, or refused with a reason: never sent to be lost', async () => {
  for (const [x, y] of [['a\u0007b', 'ab'], ['We are safe\u0000 not', 'We are safe not'], ['\rhi\r\nyou\r', 'hi\nyou'], ['a\ud83d b', 'a\ufffd b'], ['\ufeffhi👍🏽\t', '\ufeffhi👍🏽'.trim()], ['\u0001', '']]) assert.equal(M.carried(x), y, JSON.stringify(x));
  const s = standIn({ receipt: 'early' }), r = await M.openRadio(s.link), space = await open(), c = meshChat(space, r); for (const [i, x] of ['bad\u0000one', ' ', 'y'.repeat(157), 'good'].entries()) space.append('mesh-out+', { id: 'i' + i, peer: 'n:' + ANN, x });
  await space.settle(); await c.flush(); const done = ops(space, 'mesh-done+'); assert.deepEqual(done.map((d) => d.ok), [false, false, false, true]); assert.match(done[0].why, /does not carry/); assert.match(done[1].why, /nothing in it/); assert.match(done[2].why, /Too long/); assert.equal(s.sent.length, 1);
});
