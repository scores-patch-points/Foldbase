// An ActivityPub drop as an introducer (`ap:https://…`): two devices of a space that cannot reach one relay of the space's own find each other through it and connect straight, and what it holds
// is sealed and named by a hash. The browser's peer connection is stood in for (rtc-standin.mjs), the drop is a stand-in holding to the Foldbase AP drop profile (ap-standin.mjs).
// Unlike Nostr there are no throwaway keys here: the production server authenticates the poster as its long-lived actor, so it can link notes to an account (stated in ap.mjs, and shown below).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { install } from './rtc-standin.mjs';
import { startApDrop } from './ap-standin.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { vetRoute } from '../route-policy.mjs';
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
  const r = await startRelay(), n = await startApDrop(); closers.push(() => n.close(), () => r.close());
  const A = await open(); add(A, 'start'); const link = await A.share({ routes: typeof routes === 'function' ? routes(r, n) : [`relay:${r.url}`, `ap:${n.url}`] }); await A.settle();
  const G = await open({ join: link });
  for (let i = 0; i < 3; i++) for (const s of [A, G]) { await s.settle(); await s.syncOnce(); }
  if (!keepRelay) await r.close();
  await A.setDirect(true); await G.setDirect(true);
  return { r, n, A, G };
}

test('1. with no relay of the space\u2019s own, two devices connect through an ActivityPub drop alone, and then sync both ways with nothing between them', async () => {
  const { n, A, G } = await pair();
  await until(() => linked(A, G) && linked(G, A), [A, G], 'the two devices meet through the ActivityPub drop');
  assert.ok(n.accepted() >= 2, 'an offer and an answer went through it');
  add(A, 'from the first'); await until(() => names(G).includes('from the first'), [A, G], 'A to G');
  add(G, 'from the second'); await until(() => names(A).includes('from the second'), [G, A], 'G to A');
  assert.ok(A.routeList().some((x) => x.uri === 'webrtc:peers' && x.ok === true), 'the direct route shows, with no relay of the space');
});

test('1b. the control: the same two devices with no introducer and no relay do not connect, so it was the drop that did it', async () => {
  const { n, A, G } = await pair({ routes: (r) => [`relay:${r.url}`] });
  for (let i = 0; i < 12; i++) { await A.syncOnce(); await G.syncOnce(); await sleep(60); }
  assert.ok(!linked(A, G) && !linked(G, A), 'nothing to meet through'); assert.equal(n.accepted(), 0, 'and the drop was never used');
});

test('2. what the drop holds is sealed and named by a hash: it can read nothing', async () => {
  const { n, A, G } = await pair(); await until(() => linked(A, G), [A, G], 'connected');
  const held = n.stored(); assert.ok(held.length >= 2);
  for (const e of held) {
    assert.match(e.d, /^[0-9a-f]{32}$/, 'named by a hash, not by a device or a space'); assert.ok(e.exp > Math.floor(Date.now() / 1000), 'with an expiry');
    const raw = Buffer.from(e.ct.replaceAll('-', '+').replaceAll('_', '/'), 'base64').toString('latin1');
    for (const word of ['ice-ufrag', 'candidate', 'a=group', 'sha-256', 'v=0', id(A), id(G)]) assert.ok(!raw.includes(word) && !e.ct.includes(word), `${word} is not readable in a note`);
  }
  assert.equal(new Set(held.map((e) => e.d)).size, held.length, 'an offer and an answer are named differently');
});

test('4. a drop that is away holds nothing up: syncing and meeting go on through the ordinary relay', async () => {
  const { n, A, G } = await pair({ keepRelay: true }); n.away();
  await until(() => linked(A, G) && linked(G, A), [A, G], 'connected through the ordinary relay'); add(A, 'while the drop is away'); await until(() => names(G).includes('while the drop is away'), [A, G], 'sync');
});

test('5. the policy: an ap: route from the log must be https, credential-free and off this network', async () => {
  assert.equal(vetRoute('ap:https://ap.example/users/ana', { origin: 'log' }).ok, true);
  for (const u of ['ap:http://ap.example/users/ana', 'ap:https://user:pw@ap.example', 'ap:https://127.0.0.1/users/ana', 'ap:https://10.0.0.5/users/ana', 'ap:not a url']) assert.equal(vetRoute(u, { origin: 'log' }).ok, false, u);
  assert.equal(vetRoute('ap:http://127.0.0.1:8477/users/test', { origin: 'link' }).ok, true, 'the person chose a link route: dialed as given');
  assert.equal(vetRoute('ap:http://127.0.0.1:8477/users/test', { origin: 'log', trusted: ['127.0.0.1:8477'] }).ok, false, 'http is refused from the log even for a trusted host');
});
