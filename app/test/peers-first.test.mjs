// Peers first (peers-first.mjs): a change goes to the pocket's own devices, through a member that passes it on, and only then to transit (a relay). Real engines, a real relay, and the browser's peer
// connection stood in for (rtc-standin.mjs). "Transit" is counted at the relay itself: every PUT it is asked for, with its bytes, so nothing the engine says about itself is believed.
// What would show it wrong: a byte put on the relay for a change that every device has; a change that never arrives because nobody is reachable; a change held for a device that is away; a member's word
// covering another device; who is in or what was taken back waiting for anybody.
// Every negative assertion has a positive control: the same counter sees puts when there is something to put.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { install } from './rtc-standin.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { makePeersFirst, receiptText } from '../peers-first.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

install();
const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const FAST = { pollMs: 30, listenMs: 0, answerMs: 3000, callMs: 1500, waits: [0, 100, 300] };
const GRACE = 1500;
const opened = [], relays = [];
const open = async (extra = {}) => { const sp = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, rtc: FAST, peersFirst: { graceMs: GRACE }, ...extra }); opened.push(sp); return sp; };
/** a relay, and what was put on it: transit as the relay sees it */
const relay = async () => {
  const r = await startRelay(); relays.push(r);
  r.puts = [];
  r.server.prependListener('request', (req) => { if (req.method === 'PUT') r.puts.push({ path: req.url, bytes: Number(req.headers['content-length'] || 0) }); });   // the header: reading the body here would take it from the relay
  return r;
};
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });
test.afterEach(async () => { for (const sp of opened.splice(0)) sp.close(); for (const r of relays.splice(0)) await r.close(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const add = (s, name) => s.append('ws+', { id: name.split(' ').join('-'), name });
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const id = (s) => s.devicePub.slice(0, 8);
const linked = (a, b) => a.directPeers().includes(id(b));
const round = async (spaces) => { for (const s of spaces) { await s.settle(); await s.syncOnce(); } await sleep(40); };
const until = async (what, spaces, label, ms = 30000) => {
  const t = Date.now();
  for (;;) { if (what()) return; if (Date.now() - t > ms) assert.fail(`did not happen: ${label}`); await round(spaces); }
};
/** let them go on for longer than anything waits */
const linger = async (spaces, ms = GRACE + 1500) => { const t = Date.now(); while (Date.now() - t < ms) await round(spaces); };
/** until the relay has been asked for nothing for a while: everything from before (grants, box keys, the first history) is done */
const quiet = async (r, spaces) => {
  let n = -1, at = Date.now();
  const t = Date.now(), kept = () => r.puts.filter((p) => p.path.startsWith('/o/')).length;   // not the notes a device leaves for one that is away, which go on for as long as it is
  while (Date.now() - at < GRACE + 800) { if (Date.now() - t > 60000) assert.fail('the devices never went quiet'); if (kept() !== n) { n = kept(); at = Date.now(); } await round(spaces); }
  r.puts.length = 0;
};
const bytesPut = (r) => r.puts.reduce((n, p) => n + p.bytes, 0);
const on = async (s) => { await s.setDirect(true); return s; };

async function pair(extra = {}) {
  const r = await relay(); const A = await open(extra); add(A, 'start'); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const G = await open({ join: link, ...extra });
  await on(A); await on(G);
  await until(() => linked(A, G) && linked(G, A), [A, G], 'the two devices connect directly');
  await quiet(r, [A, G]);
  return { r, A, G, link };
}

test('1. a member is reachable: the change arrives, both ways, and not one byte goes to transit', async () => {
  const { r, A, G } = await pair();
  add(A, 'from the first'); await until(() => names(G).includes('from the first'), [A, G], 'A to G');
  await linger([A, G]);
  assert.deepEqual(r.puts, [], `nothing was put on the relay for the first device's change (${bytesPut(r)} bytes)`);
  add(G, 'from the second'); await until(() => names(A).includes('from the second'), [G, A], 'G to A');
  await linger([G, A]);
  assert.deepEqual(r.puts, [], `nor for the second's (${bytesPut(r)} bytes)`);
  assert.ok(A.view().every((e) => e.ok) && G.view().every((e) => e.ok), 'and what arrived verifies on both');
  assert.equal(A.report().share.pending, 0); assert.equal(G.report().share.pending, 0);
});

test('2. control: the same two devices without peers first put the same change on the relay', async () => {
  const { r, A, G } = await pair({ peersFirst: false });
  add(A, 'from the first'); await until(() => names(G).includes('from the first') && r.puts.length > 0, [A, G], 'it arrives, and the relay is given it');
  assert.ok(bytesPut(r) > 0);
});

test('3. no member is reachable: the change goes to transit at once and still arrives', async () => {
  const r = await relay(); const A = await open(); add(A, 'start'); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const keep = { backend: B.memoryBackend(), blobBackend: B.memoryBackend() };
  let G = await open({ join: link, ...keep });
  await on(A); await on(G);
  await until(() => linked(A, G) && linked(G, A), [A, G], 'connected first');
  await quiet(r, [A, G]);
  await G.settle(); G.close();
  await until(() => !linked(A, G), [A], 'the other device has gone');
  r.puts.length = 0;
  add(A, 'while it was away');
  const t = Date.now(); await A.settle(); await A.syncOnce();
  assert.ok(r.puts.some((p) => p.path.startsWith('/o/')), 'the first pass after the change put it on the relay');
  assert.ok(Date.now() - t < GRACE + 4000, 'without waiting out a grace for a device that is not there');
  A.close();   // and the one that wrote it goes too: nothing but the relay can deliver it
  G = await open({ ...keep, rtc: undefined });
  await until(() => names(G).includes('while it was away'), [G], 'it arrives from the relay alone');
});

test('4. a member passes it on: two devices that are not connected to each other get it through a third, and nothing goes to transit', async () => {
  const apart = new Set();   // pairs of device ids that never meet
  const keyOf = (a, b) => [a, b].sort().join('+');
  const rtcFor = (self) => ({ ...FAST, meet: (m) => !apart.has(keyOf(self(), m.id)) });
  const r = await relay(); const slow = { peersFirst: { graceMs: 15000 } };
  let A, Bm, C;
  A = await open({ ...slow, rtc: rtcFor(() => id(A)) }); add(A, 'start'); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  Bm = await open({ ...slow, join: link, rtc: rtcFor(() => id(Bm)) });
  C = await open({ ...slow, join: link, rtc: rtcFor(() => id(C)) });
  apart.add(keyOf(id(A), id(C)));
  const all = [A, Bm, C];
  await until(() => names(C).includes('start') && names(Bm).includes('start'), all, 'both joined');
  for (const s of all) await on(s);
  await until(() => linked(A, Bm) && linked(Bm, A) && linked(Bm, C) && linked(C, Bm), all, 'a line: A and B, B and C');
  assert.ok(!linked(A, C) && !linked(C, A), 'control: the two ends are not connected');
  await quiet(r, all);
  add(A, 'down the line');
  await until(() => names(C).includes('down the line'), all, 'it reaches the far end');
  await linger(all);
  assert.deepEqual(r.puts, [], `through the member and not through the relay (${bytesPut(r)} bytes)`);
  assert.ok(!linked(A, C), 'and the two ends never connected');
});

test('5. one device of three is away: the change does not wait for it, and it finds the change on the relay', async () => {
  const { r, A, G, link } = await pair();
  const keep = { backend: B.memoryBackend(), blobBackend: B.memoryBackend() };
  let L = await open({ join: link, rtc: undefined, ...keep });
  await until(() => names(L).includes('start') && A.devices().length === 2, [A, G, L], 'the third joined');
  await L.settle(); L.close();
  await quiet(r, [A, G]);
  add(A, 'one of you is away');
  await until(() => names(G).includes('one of you is away') && r.puts.some((p) => p.path.startsWith('/o/')), [A, G], 'the connected one has it and so does the relay');
  A.close(); G.close();
  L = await open({ ...keep, rtc: undefined });
  await until(() => names(L).includes('one of you is away'), [L], 'the third finds it there');
});

test('6. a device that joins later is sent what was held back', async () => {
  const { r, A, G, link } = await pair();
  add(A, 'kept among the two'); await until(() => names(G).includes('kept among the two'), [A, G], 'it arrives');
  await linger([A, G]);
  assert.deepEqual(r.puts, [], 'control: it was held back');
  const L = await open({ join: link, rtc: undefined });
  await until(() => names(L).includes('kept among the two'), [A, G, L], 'the newcomer has it');
});

test('7. making a link sends what was held back, before anybody has opened it', async () => {
  const { r, A, G } = await pair();
  add(A, 'held until a link is made'); await until(() => names(G).includes('held until a link is made'), [A, G], 'it arrives');
  await linger([A, G]);
  assert.deepEqual(r.puts, [], 'control: it was held back');
  await A.share();
  assert.ok(r.puts.some((p) => p.path.startsWith('/o/')), 'the link was made and what had waited was put on the relay');
});

test('8. taking something back never waits: a retraction goes to transit although everyone is connected', async () => {
  const { r, A, G } = await pair();
  const e = add(A, 'to be taken back'); await until(() => names(G).includes('to be taken back'), [A, G], 'it arrives');
  await linger([A, G]);
  assert.deepEqual(r.puts, [], 'control: the change itself was held back');
  A.append('retract', { of: e.id, why: 'no' }); await A.settle(); await A.syncOnce();
  assert.ok(r.puts.some((p) => p.path.startsWith('/o/')), 'the retraction was put on the relay in the first pass');
});

test('9. removing a device never waits, and what is written under the new key is held back again only once the rest have it', async () => {
  const { r, A, G, link } = await pair();
  const L = await on(await open({ join: link }));
  await until(() => linked(A, L) && linked(L, A) && A.devices().length === 2 && A.devices().every((d) => d.ready), [A, G, L], 'a third, ready for a new key');
  await quiet(r, [A, G, L]);
  await A.removeDevices([L.devicePub]);
  assert.ok(r.puts.some((p) => p.path.startsWith('/o/')), 'the key change was put on the relay by the removal itself');
  await until(() => L.report().share.removed, [A, G, L], 'the removed device hears of it');
  add(A, 'after the removal');
  await until(() => names(G).includes('after the removal'), [A, G], 'and the one that stayed reads on');
  assert.ok(!names(L).includes('after the removal'));
});

// ---- what counts as a device having it -----------------------------------------------------------------------------------------------------------------------------------------------------------
const device = () => { I.usePure(); const k = I.generateKey(); return { pub: k.pub, sign: (text) => I.signBytes(k.priv, new TextEncoder().encode(text)) }; };
const verify = (pub, text, sig) => I.verifyBytes(pub, new TextEncoder().encode(text), sig);
const receipt = (by, ids, log = 'Home') => ({ by: by.pub, ids, sig: by.sign(receiptText(log, by.pub, ids)) });

test('10. only a device\'s own signature says that it has a change: not a member\'s word, not one for other entries, not one for another pocket, not one from outside', async () => {
  const me = device(), b = device(), c = device(), outsider = device(), ids = ['e1', 'e2'];
  let t = 1000;
  const pf = await makePeersFirst({ log: () => 'Home', self: me, verify, members: () => [b.pub, c.pub], has: () => true, graceMs: 100, now: () => t });
  const near = new Set([b.pub, c.pub]);
  assert.equal(pf.take([receipt(b, ids)]), 2, 'control: b signs for both');
  const tries = {
    'b signing in c\'s name': [{ ...receipt(b, ids), by: c.pub }],
    'c\'s signature moved to other entries': [{ ...receipt(c, ['e9']), ids }],
    'c\'s signature for another pocket': [receipt(c, ids, 'Work')],
    'a device that holds no grant': [receipt(outsider, ids)],
    'no signature at all': [{ by: c.pub, ids }],
    'not a list': 'c has it',
  };
  for (const [what, list] of Object.entries(tries)) assert.equal(pf.take(list), 0, what);
  assert.equal(pf.plan(ids, near).hold.size, 2, 'it waits: c is connected and has not signed');
  t += 101;
  assert.equal(pf.plan(ids, near).hold.size, 0, 'and goes to transit when the grace is over, whatever anyone said');
  assert.equal(pf.take([receipt(c, ids)]), 2);
  t += 10_000;
  assert.deepEqual([...pf.plan(ids, near).hold].sort(), ids, 'with c\'s own signature it stays out, however long it has been');
});

test('11. what waits and for whom', async () => {
  const me = device(), b = device(), c = device();
  let t = 0, who = [b.pub, c.pub];
  const pf = await makePeersFirst({ log: () => 'Home', self: me, verify, members: () => who, has: () => true, graceMs: 100, now: () => t });
  assert.equal(pf.plan(['x'], new Set()).hold.size, 0, 'nobody is connected: nothing waits');
  assert.equal(pf.plan(['x'], new Set([b.pub])).hold.size, 0, 'one of the two cannot be reached: nothing waits');
  assert.equal(pf.plan(['x'], new Set([b.pub, c.pub])).hold.size, 1, 'control: both can be: it waits');
  pf.take([receipt(c, ['x'])]);
  assert.equal(pf.plan(['x'], new Set([b.pub])).hold.size, 1, 'c has signed, so only b is waited for');
  who = [];
  assert.equal(pf.plan(['x'], new Set([b.pub])).hold.size, 0, 'a pocket with nobody else in it waits for nobody');
  who = [b.pub, c.pub];
  pf.take([receipt(b, ['x'])]);
  assert.equal(pf.plan(['x'], new Set()).hold.size, 1, 'everyone has signed: it stays out with nobody connected');
  who = [b.pub, c.pub, device().pub];
  assert.equal(pf.plan(['x'], new Set()).hold.size, 0, 'a device joins that has not: it goes');
});

test('12. what this device signs for, and what it passes on', async () => {
  const me = device(), b = device();
  const pf = await makePeersFirst({ log: () => 'Home', self: me, verify, members: () => [b.pub], has: (x) => x === 'mine' });
  const out = pf.answer(['mine', 'not-here']);
  assert.equal(out.length, 1); assert.deepEqual(out[0].ids, ['mine'], 'only what it has');
  assert.ok(verify(me.pub, receiptText('Home', me.pub, ['mine']), out[0].sig));
  pf.take([receipt(b, ['theirs'])]);
  assert.deepEqual(pf.answer(['theirs']).map((r) => r.by), [b.pub], 'and another device\'s own signature, as it was given');
  assert.deepEqual(pf.answer(['unrelated']), []);
});

test('13. a restart remembers who signed, and a new key forgets to wait', async () => {
  const me = device(), b = device();
  let saved = null;
  const keep = { get: async () => saved, put: async (v) => { saved = v; } }, make = () => makePeersFirst({ log: () => 'Home', self: me, verify, members: () => [b.pub], has: () => true, keep });
  const one = await make();
  one.key('k1'); one.take([receipt(b, ['x'])]); await one.save();
  const two = await make();
  two.key('k1');
  assert.equal(two.plan(['x'], new Set()).hold.size, 1, 'after a restart under the same key it is still held back');
  two.key('k2');
  assert.equal(two.plan(['x'], new Set()).hold.size, 0, 'under a new key the box is new, and it goes in');
});
