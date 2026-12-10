// A Nostr relay as an introducer (`nostr:wss://…`): two devices of a space that cannot reach one relay of the space's own find each other through a public one and connect straight, and what the relay holds
// is sealed, signed by throwaway keys, and named by a hash only the space's devices can work out. The browser's peer connection is stood in for (rtc-standin.mjs), the Nostr relay is a stand-in that holds to NIP-01.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { install } from './rtc-standin.mjs';
import { startNostrRelay } from './nostr-standin.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { vetRoute } from '../route-policy.mjs';
import * as Nostr from '../nostr.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

install();
const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const FAST = { pollMs: 30, listenMs: 0, answerMs: 3000, callMs: 1500, waits: [0, 100, 300] };
const opened = [], closers = [];
const open = async (extra = {}) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, syncMs: 3_600_000, rtc: FAST, retryMs: 20, ...extra }); opened.push(sp); return sp; };
test.afterEach(async () => { for (const sp of opened.splice(0)) sp.close(); for (const c of closers.splice(0)) await c(); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const id = (s) => s.devicePub.slice(0, 8);
const add = (s, name) => s.append('ws+', { id: name.replace(/ /g, '-'), name });
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const linked = (a, b) => a.directPeers().includes(id(b));
const until = async (what, spaces, label, ms = 10000) => { const t = Date.now(); for (;;) { if (what()) return; if (Date.now() - t > ms) assert.fail(`did not happen: ${label}`); for (const s of spaces) { await s.settle(); await s.syncOnce(); } await sleep(40); } };
/** two devices that synced once through an ordinary relay; `keepRelay` leaves it running, else it is switched off: no relay of the space's own is left */
async function pair({ keepRelay = false, routes = null } = {}) {
  const r = await startRelay(), n = await startNostrRelay(); closers.push(() => n.close(), () => r.close());
  const A = await open(); add(A, 'start'); const link = await A.share({ routes: typeof routes === 'function' ? routes(r, n) : [`relay:${r.url}`, `nostr:${n.url}`] }); await A.settle();
  const G = await open({ join: link });
  for (let i = 0; i < 3; i++) for (const s of [A, G]) { await s.settle(); await s.syncOnce(); }
  if (!keepRelay) await r.close();
  await A.setDirect(true); await G.setDirect(true);
  return { r, n, A, G };
}

test('1. with no relay of the space\'s own, two devices connect through a Nostr relay alone, and then sync both ways with nothing between them', async () => {
  const { n, A, G } = await pair();
  await until(() => linked(A, G) && linked(G, A), [A, G], 'the two devices meet through the Nostr relay');
  assert.ok(n.accepted() >= 2, 'an offer and an answer went through it');
  add(A, 'from the first'); await until(() => names(G).includes('from the first'), [A, G], 'A to G');
  add(G, 'from the second'); await until(() => names(A).includes('from the second'), [G, A], 'G to A');
  assert.ok(A.routeList().some((x) => x.uri === 'webrtc:peers' && x.ok === true), 'the direct route shows, with no relay of the space');
});

test('1b. the control: the same two devices with no Nostr route and no relay do not connect, so it was the Nostr relay that did it', async () => {
  const { n, A, G } = await pair({ routes: (r) => [`relay:${r.url}`] });
  for (let i = 0; i < 12; i++) { await A.syncOnce(); await G.syncOnce(); await sleep(60); }
  assert.ok(!linked(A, G) && !linked(G, A), 'nothing to meet through'); assert.equal(n.accepted(), 0, 'and the Nostr relay was never used');
});

test('2. what the relay holds is sealed, signed by throwaway keys, and named by a hash: it can read nothing and cannot tell the notes come from one space', async () => {
  const { n, A, G } = await pair(); await until(() => linked(A, G), [A, G], 'connected');
  const held = n.stored(); assert.ok(held.length >= 2);
  const keys = new Set(held.map((e) => e.pubkey)); assert.equal(keys.size, held.length, 'every note has its own throwaway key');
  for (const e of held) {
    assert.equal(e.kind, Nostr.INTRO_KIND); assert.equal(Nostr.verifyEvent(e), true);
    assert.match(Nostr.tagValue(e, 'd'), /^[0-9a-f]{32}$/, 'named by a hash, not by a device or a space'); assert.ok(Nostr.expiresAt(e) > e.created_at, 'with an expiry');
    const plain = Buffer.from(e.content, 'base64url').toString('latin1');
    for (const word of ['ice-ufrag', 'candidate', 'a=group', 'sha-256', 'v=0', id(A), id(G)]) assert.ok(!plain.includes(word) && !e.content.includes(word), `${word} is not readable in a note`);
  }
  assert.equal(new Set(held.map((e) => Nostr.tagValue(e, 'd'))).size, held.length, 'an offer and an answer are named differently');
});

test('3. every kind of introducer the space has gets the note: with an ordinary relay up as well, the Nostr relay still receives it', async () => {
  const { n, A, G } = await pair({ keepRelay: true });
  await until(() => linked(A, G) && linked(G, A), [A, G], 'connected'); assert.ok(n.accepted() >= 2, 'the two devices may not reach the same relay, so both are written to');
});

test('4. a Nostr relay that is away holds nothing up: syncing and meeting go on through the ordinary relay', async () => {
  const { n, A, G } = await pair({ keepRelay: true }); n.away();
  await until(() => linked(A, G) && linked(G, A), [A, G], 'connected through the ordinary relay'); add(A, 'while the Nostr relay is away'); await until(() => names(G).includes('while the Nostr relay is away'), [A, G], 'sync');
});

test('5. and with only a Nostr relay that is away, nothing connects and nothing breaks: the device just tries again later', async () => {
  const { n, A, G } = await pair(); n.away(); await sleep(400);
  for (let i = 0; i < 4; i++) { await A.syncOnce(); await G.syncOnce(); await sleep(80); }
  assert.ok(!linked(A, G) && !linked(G, A)); n.back();
  await until(() => linked(A, G) && linked(G, A), [A, G], 'connected once the relay is back', 15000);
});

test('6. a note is used only while it is fresh, and the Nostr route cannot be the only route left', async () => {
  const e = (ttl, at) => Nostr.makeEvent({ sk: Nostr.newKey(), kind: Nostr.INTRO_KIND, tags: [['d', 'x'], ['expiration', String(at + ttl)]], content: 'c', created_at: at });
  assert.equal(Nostr.fresh(e(600, 1000), 1100, 600), true); assert.equal(Nostr.fresh(e(600, 1000), 1700, 600), false, 'past its expiry');
  assert.equal(Nostr.fresh(e(6000, 1000), 1700, 600), false, 'older than the wait, whatever its expiry says'); assert.equal(Nostr.fresh({ ...e(600, 1000), tags: [['d', 'x']] }, 1100, 600), false, 'no expiry at all is not used');
  const { r, A } = await pair({ keepRelay: true });
  await assert.rejects(A.removeRoute(`relay:${r.url}`), /only route/, 'an introducer is not a place to keep the space');
});

test('7. a Nostr route named in the log must be a public wss relay: not ws, not an address on this network, not with a password; a share link may name anything', () => {
  assert.equal(vetRoute('nostr:wss://relay.example.com', { origin: 'log' }).ok, true);
  for (const bad of ['nostr:ws://relay.example.com', 'nostr:wss://127.0.0.1:7777', 'nostr:wss://192.168.1.5', 'nostr:wss://user:pw@relay.example.com', 'nostr:nothing']) assert.equal(vetRoute(bad, { origin: 'log' }).ok, false, bad);
  assert.equal(vetRoute('nostr:ws://127.0.0.1:7777', { origin: 'link' }).ok, true);
});
