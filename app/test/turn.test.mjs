// Direct links between devices use the TURN server the space has set (turn.mjs), as video playback does. Real engines, a real relay, and the browser's peer connection stood in for; what is read is the
// configuration each peer connection was actually made with, and the introduction that actually left.
// What would show it wrong: a connection made without the server the founder set, or with one a linked device named, or with one that was taken away; an introduction that leaves before the server has
// given its address, which is the only address that works when the two networks cannot reach each other.
import { iceFor } from '../turn.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { install } from './rtc-standin.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { webrtcChannel } from '../direct.mjs';
import { described } from '../media.mjs';
import { iceOf, passesAlong } from '../turn.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

install();
const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const FAST = { pollMs: 30, listenMs: 0, answerMs: 3000, callMs: 1500, waits: [0, 100, 300] };
const opened = [], relays = [];
const open = async (extra = {}) => { const sp = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, rtc: FAST, ...extra }); opened.push(sp); return sp; };
const closeAll = async () => { for (const sp of opened.splice(0)) sp.close(); for (const r of relays.splice(0)) await r.close(); };
test.after(closeAll);
test.afterEach(closeAll);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const id = (s) => s.devicePub.slice(0, 8);
const linked = (a, b) => a.directPeers().includes(id(b));
const until = async (what, spaces, label, ms = 30000) => {
  const t = Date.now();
  for (;;) { if (what()) return; if (Date.now() - t > ms) assert.fail(`did not happen: ${label}`); for (const s of spaces) { await s.settle(); await s.syncOnce(); } await sleep(40); }
};
const TURN = { urls: ['turn:relay.example:3478'], username: 'ours', credential: 'secret' };
/** every peer connection made from here on, with the servers it was given */
function watch(t) {
  const made = [], Real = globalThis.RTCPeerConnection;
  globalThis.RTCPeerConnection = class extends Real { constructor(config) { super(config); made.push(config?.iceServers ?? []); } };
  t.after(() => { globalThis.RTCPeerConnection = Real; });
  return made;
}
/** two devices of one space, synced through a relay, neither with direct connections on yet */
async function two(rtc = FAST) {
  const r = await startRelay(); relays.push(r);
  const A = await open({ rtc }), link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const G = await open({ join: link, rtc });
  for (let i = 0; i < 3; i++) { await A.syncOnce(); await G.syncOnce(); }
  return { A, G };
}
const connect = async (A, G) => { await A.setDirect(true); await G.setDirect(true); await until(() => linked(A, G) && linked(G, A), [A, G], 'the two devices connect straight'); };

test('1. the founder sets a server, and both devices make their direct connections with it', async (t) => {
  const { A, G } = await two();
  A.append('ice=', TURN);
  await until(() => G.iceServers().length === 1, [A, G], 'the setting reaches the other device');
  assert.deepEqual(G.iceServers(), [TURN]); assert.deepEqual(A.iceServers(), [TURN]);
  const made = watch(t);
  await connect(A, G);
  assert.ok(made.length >= 2, 'control: a connection was made at each end');
  for (const servers of made) assert.deepEqual(servers, [TURN]);
});

test('2. control: with no server set, the same two devices connect with none', async (t) => {
  const { A, G } = await two();
  const made = watch(t);
  await connect(A, G);
  assert.ok(made.length >= 2);
  for (const servers of made) assert.deepEqual(servers, []);
});

test('3. only the founder\'s word: a linked device cannot name the server, and one the founder took away is not used', async (t) => {
  const { A, G } = await two();
  G.append('ice=', { urls: ['turn:theirs.example:3478'], username: 'x', credential: 'y' }); await G.settle();
  assert.deepEqual(G.iceServers(), [], 'not even on the device that wrote it');
  A.append('ice=', TURN);
  await until(() => G.iceServers().length === 1, [G, A], 'control: the founder\'s arrives');
  assert.deepEqual(G.iceServers(), [TURN]);
  G.append('ice=', { urls: ['turn:theirs.example:3478'] });
  assert.deepEqual(G.iceServers(), [TURN], 'and writing another afterwards changes nothing');
  A.append('ice=', { urls: [] });
  await until(() => G.iceServers().length === 0, [A, G], 'taken away');
  const made = watch(t);
  await connect(A, G);
  assert.ok(made.length >= 2);
  for (const servers of made) assert.deepEqual(servers, []);
});

test('4. what counts as a setting: the owner\'s newest, and only addresses of that kind', () => {
  const e = (urls, mine = true) => ({ op: 'ice=', mine, body: { urls, username: 'u', credential: 'c' } }), owns = (x) => x.mine;
  assert.deepEqual(iceOf([e(['turn:a.example:3478'])], owns), [{ urls: ['turn:a.example:3478'], username: 'u', credential: 'c' }], 'control');
  assert.deepEqual(iceOf([e(['turn:a.example:3478']), e(['turns:b.example:5349'])], owns)[0].urls, ['turns:b.example:5349'], 'the newest');
  assert.deepEqual(iceOf([e(['turn:a.example:3478']), e(['turn:b.example:3478'], false)], owns)[0].urls, ['turn:a.example:3478'], 'somebody else\'s is passed over');
  assert.deepEqual(iceOf([e(['turn:a.example:3478']), e([])], owns), [], 'taken away');
  for (const bad of [['https://a.example'], ['stun:a.example:3478'], ['turn:a.example:3478', 'javascript:x'], 'turn:a.example:3478', null]) assert.deepEqual(iceOf([e(bad)], owns), [], JSON.stringify(bad));
  assert.ok(passesAlong([TURN]) && passesAlong([{ urls: 'turns:x:5349' }]) && !passesAlong([{ urls: 'stun:x:3478' }]) && !passesAlong([]));
});

test('5. the page has the last word on its own device: it is handed the space\'s server, and a private device uses none', async (t) => {
  const seen = [];
  const { A, G } = await two({ ...FAST, ice: (set) => { seen.push(set); return []; } });
  A.append('ice=', TURN);
  await until(() => G.iceServers().length === 1, [A, G], 'the setting reaches the other device');
  const made = watch(t);
  await connect(A, G);
  assert.ok(seen.length >= 2 && seen.every((s) => JSON.stringify(s) === JSON.stringify([TURN])), 'it was handed the space\'s server');
  for (const servers of made) assert.deepEqual(servers, [], 'and what it answered is what was used');
  const page = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
  assert.ok(page.includes('rtc:{ice:(set)=>window.EODB_ICE?window.EODB_ICE(set):[]}'), 'the app passes the space\'s server on');
  assert.ok(page.includes("window.EODB_ICE=(set)=>window.EODB_TURNLIB.iceFor({outside:!guard('private'),set,node:window.EODB_TURN});"), 'and uses it unless this device is private');
  assert.deepEqual([iceFor({ outside: false, set: [TURN] }), iceFor({ set: [TURN] })], [[], [TURN]]);
});

/** a peer connection that gathers on a schedule: [[ms, candidate]] */
function gathering(schedule) {
  const on = [], pc = { iceGatheringState: 'gathering', localDescription: { sdp: 'v=0' }, addEventListener: (kind, f) => { if (kind === 'icecandidate') on.push(f); } };
  for (const [ms, c] of schedule) setTimeout(() => { pc.localDescription.sdp += `\na=candidate:${c}`; for (const f of on) f({ candidate: { candidate: c } }); }, ms);
  return pc;
}
const slowRelay = () => gathering([[100, '1 1 udp 1 203.0.113.9 5000 typ srflx'], [900, '2 1 udp 1 198.51.100.7 3478 typ relay']]);

test('6. an introduction waits for the server\'s own address when a server is set, and only then', async () => {
  const without = await described(slowRelay());
  assert.ok(without.includes('typ srflx') && !without.includes('typ relay'), 'control: with no server set, it leaves soon after the first outside address');
  const withOne = await described(slowRelay(), { relay: true });
  assert.ok(withOne.includes('typ relay'), 'with one, the address that goes through it is in the introduction');
});

test('7. a direct channel given a TURN server sends an offer that holds its address', async () => {
  const Real = globalThis.RTCPeerConnection;
  globalThis.RTCPeerConnection = class {
    constructor() { const g = slowRelay(); Object.assign(this, g); this.localDescription = null; }
    createDataChannel() { return { readyState: 'connecting' }; }
    async createOffer() { return { type: 'offer', sdp: 'v=0' }; }
    async setLocalDescription() { if (!this.localDescription) { const on = [], add = this.addEventListener; this.localDescription = { sdp: 'v=0' }; this.addEventListener = (kind, f) => { if (kind === 'icecandidate') on.push(f); else add(kind, f); }; for (const [ms, c] of [[100, '1 1 udp 1 203.0.113.9 5000 typ srflx'], [900, '2 1 udp 1 198.51.100.7 3478 typ relay']]) setTimeout(() => { this.localDescription.sdp += `\na=candidate:${c}`; for (const f of on) f({ candidate: { candidate: c } }); }, ms); } }
    close() {}
  };
  const stop = new AbortController();
  try {
    const offer = await new Promise((resolve) => {
      webrtcChannel({ signaler: { onMessage() {}, send: async (m) => resolve(m.offer) }, initiator: true, config: { iceServers: [TURN] }, openMs: 8000, signal: stop.signal }).catch(() => {});
    });
    assert.ok(offer.sdp.includes('typ relay'));
  } finally { stop.abort(); globalThis.RTCPeerConnection = Real; await sleep(20); }
});
