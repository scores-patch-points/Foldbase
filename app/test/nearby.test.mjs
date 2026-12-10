// nearby.mjs: two phones beside each other, no relay, no internet. The radio is a stand-in (air.mjs); everything above it is the real engine and carrier.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { air, until, found, join, settle, rows, addRow, addFile, TIMES, BASE } from './air.mjs';
import { parseJoin } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { nearbyHub } from '../nearby.mjs';

const kinds = (list) => list.map((h) => JSON.parse(h.text).t);

test('1. a phone joins a space from the phone beside it, and rows and files then cross both ways', async (t) => {
  const w = air(); t.after(w.close);
  const a = w.phone(), b = w.phone();
  const { A, link } = await found(a);
  const hash = addFile(A, 'a file made on the first phone'); await A.settle();
  const { space: G } = await join(w, b, a, link);
  assert.equal(G.role, 'guest');
  await settle(G, A, G);
  assert.deepEqual(rows(G), ['start']);
  assert.ok(G.blobs.has(hash), 'the file crossed');
  addRow(G, 'r2', 'written on the second'); const other = addFile(G, 'and a file back'); await settle(G, A);
  assert.deepEqual(rows(A), ['start', 'written on the second']);
  assert.ok(A.blobs.has(other));
  addRow(A, 'r3', 'and from the first again'); await settle(A, G);
  assert.deepEqual(rows(G), rows(A));
  assert.equal(A.report().share.routesUp, 1);
});

test('2. nearby routes are never saved in the link or the log', async (t) => {
  const w = air(); t.after(w.close);
  const a = w.phone(), b = w.phone();
  const { A, link } = await found(a);
  const { space: G } = await join(w, b, a, link); await settle(G, A);
  assert.deepEqual(parseJoin(await A.share()).routes, ['nearby:']);
  for (const s of [A, G]) assert.deepEqual(s.routeList().map((r) => r.uri), ['nearby:']);
});

test('3. a phone that does not hold the space is refused before anything is sent to it', async (t) => {
  const w = air(); t.after(w.close);
  const a = w.phone(), stranger = w.phone();
  const { A } = await found(a);
  await stranger.hub.live('eodb', '11'.repeat(32));
  w.meet(a, stranger);
  await until(() => w.wires.size === 0, 'the link to be dropped');
  await A.syncOnce();
  assert.ok(a.commands.includes('refuse 1') || stranger.commands.includes('refuse 1'), 'the shell is told to leave that phone alone');
  assert.deepEqual([...new Set(kinds(w.heard))].sort(), ['hi', 'proof'], 'no name, no list, no object: only the numbers and the proofs');
  assert.equal(A.report().share.routesUp, 0);
  assert.equal(a.hub.status().phones, 0);
});

test('4. repeating a phone\'s own words back to it does not get past the check', async (t) => {
  const w = air(); t.after(w.close);
  const a = w.phone(); await found(a);
  const said = [];
  a.hub.attach((m) => said.push(m));
  a.hub.heard('open 9');
  await until(() => said.some((m) => m.startsWith('send 9\n')), 'its hello');
  a.hub.heard('data 9\n' + said.find((m) => m.startsWith('send 9\n')).slice('send 9\n'.length));
  await until(() => said.includes('refuse 9'), 'a refusal');
  assert.ok(!said.some((m) => m.includes('"t":"proof"') || m.includes('"t":"me"')), 'and nothing was proved to it');
});

test('5. a made-up proof is refused', async (t) => {
  const w = air(); t.after(w.close);
  const a = w.phone(); await found(a);
  const said = [];
  a.hub.attach((m) => said.push(m));
  a.hub.heard('open 9');
  a.hub.heard('data 9\n' + JSON.stringify({ t: 'hi', n: 'ab'.repeat(32) }));
  a.hub.heard('data 9\n' + JSON.stringify({ t: 'proof', p: ['cd'.repeat(32)] }));
  a.hub.heard('data 9\n' + JSON.stringify({ t: 'me', id: 'ef'.repeat(16) }));
  a.hub.heard('data 9\n' + JSON.stringify({ i: 1, t: 'list' }));
  await until(() => said.includes('refuse 9'), 'a refusal');
  assert.ok(!said.some((m) => m.includes('"names"') || m.includes('"t":"me"')));
});

test('6. what goes over the air is sealed: no text written in the space can be read there', async (t) => {
  const w = air(); t.after(w.close);
  const a = w.phone(), b = w.phone();
  const { A, link } = await found(a);
  addRow(A, 'r9', 'VERY-SECRET-ROW'); addFile(A, 'VERY-SECRET-FILE', 'VERY-SECRET-NAME.txt'); await A.settle();
  const { space: G } = await join(w, b, a, link); await settle(G, A, G);
  assert.ok(rows(G).includes('VERY-SECRET-ROW'));
  const puts = w.heard.map((h) => JSON.parse(h.text)).filter((m) => m.t === 'put');
  assert.ok(puts.length >= 2);
  const everything = w.heard.map((h) => h.text).join('') + puts.map((m) => Buffer.from(m.b, 'base64').toString('latin1')).join('');
  assert.ok(!everything.includes('VERY-SECRET'));
  assert.ok(!everything.includes(parseJoin(link).key), 'nor the space key');
});

test('7. what a phone has been sent is not sent again: not on a new link, and not after the app is opened again', async (t) => {
  const w = air(); t.after(w.close);
  const a = w.phone(), b = w.phone();
  const { A, link } = await found(a);
  addFile(A, 'sent once'); await A.settle();
  const { space: G, wire } = await join(w, b, a, link);
  addRow(G, 'r2', 'two'); await settle(G, A, G);
  wire.end(); await until(() => a.hub.status().phones === 0);
  const sent = () => w.heard.filter((h) => JSON.parse(h.text).t === 'put').length;
  const before = sent();
  w.meet(a, b); await until(() => a.hub.status().phones === 1 && b.hub.status().phones === 1);
  await settle(A, G, A);
  assert.equal(sent(), before, 'nothing crossed again');
  G.close();
  const G2 = await b.open();
  await settle(G2, A, G2);
  const resent = w.heard.slice().map((h) => JSON.parse(h.text)).filter((m) => m.t === 'put').slice(before);
  assert.ok(resent.every((m) => !m.n.startsWith('blob/')), 'no file crossed again');
  assert.deepEqual(rows(G2), ['start', 'two']);
  const gets = w.heard.map((h) => JSON.parse(h.text)).filter((m) => m.t === 'get');
  assert.deepEqual(gets, [], 'and nothing a phone had sent was read back across the air');
});

test('8. out of range: nothing counts as connected or delivered, and it catches up when the phones meet again', async (t) => {
  const w = air(); t.after(w.close);
  const a = w.phone(), b = w.phone();
  const { A, link } = await found(a);
  const { space: G, wire } = await join(w, b, a, link); await settle(G, A);
  wire.end(); await until(() => a.hub.status().phones === 0);
  addRow(A, 'r2', 'while apart'); await settle(A);
  assert.equal(A.report().share.routesUp, 0, 'a phone that left is not still counted');
  assert.ok(A.report().share.pending > 0, 'the new row is still waiting');
  assert.deepEqual(rows(G), ['start']);
  w.meet(a, b); await until(() => a.hub.status().phones === 1 && b.hub.status().phones === 1);
  await settle(A, G);
  assert.deepEqual(rows(G), ['start', 'while apart']);
  assert.equal(A.report().share.pending, 0);
});

test('9. a phone that goes silent without closing is let go, and a pass does not hang on it', { timeout: 60_000 }, async (t) => {
  const w = air(); t.after(w.close);
  const a = w.phone({ times: { ...TIMES, stallMs: 600 } }), b = w.phone();
  const { A, link } = await found(a);
  const { space: G, wire } = await join(w, b, a, link); await settle(G, A);
  wire.deafen(b);
  addRow(A, 'r2', 'never answered'); await A.settle();
  await A.syncOnce();   // would never return if nothing gave up on the link
  assert.equal(wire.up(), false, 'and the link was dropped');
  assert.ok(A.report().share.pending > 0);
});

test('10. two phones that both joined bring each other up to date, including what the founder wrote that one of them missed', async (t) => {
  const w = air(); t.after(w.close);
  const a = w.phone(), b = w.phone(), c = w.phone();
  const { A, link } = await found(a);
  const jb = await join(w, b, a, link); await settle(jb.space, A);
  const jc = await join(w, c, a, link); await settle(jc.space, A);
  jc.wire.end(); await until(() => a.hub.status().phones === 1);
  addRow(A, 'r2', 'the founder, after C left'); await settle(A, jb.space);
  jb.wire.end(); await until(() => a.hub.status().phones === 0);
  assert.deepEqual(rows(jc.space), ['start']);
  w.meet(b, c); await until(() => b.hub.status().phones === 1 && c.hub.status().phones === 1);
  await settle(jb.space, jc.space);
  assert.deepEqual(rows(jc.space), ['start', 'the founder, after C left']);
  assert.equal(jc.space.view().every((e) => e.ok), true, 'verified as the founder\'s, though a guest passed it on');
});

test('11. a space that is not shared never starts the radio', async (t) => {
  const w = air(); t.after(w.close);
  const a = w.phone(), A = await a.open();
  addRow(A, 'r1', 'mine alone'); await A.settle(); await A.syncOnce();
  assert.equal(a.started, 0);
  assert.equal(a.hub.status().wanted, false);
});

test('12. a removal made while the relay is down still reaches those who stay, even if a newly linked phone is beside the founder meanwhile', async (t) => {
  const w = air(); let relay = await startRelay({ port: 0 }); const port = Number(new URL(relay.url).port);
  t.after(async () => { w.close(); await relay.close(); });
  const a = w.phone(), b = w.phone(), c = w.phone(), d = w.phone();
  const A = await a.open(); a.hub.onPeer(() => { A.syncOnce(); });
  for (const [op, body] of BASE) A.append(op, body);
  const first = await A.share({ routes: [`relay:${relay.url}`] }); await A.settle();
  const B = await b.open({ join: first }), C = await c.open({ join: first });
  await settle(B, C, A, B, C);
  await relay.close();
  await A.removeDevices([A.devices().find((x) => x.id === B.writer.split('.')[1]).pub]);
  // a phone linked after the removal holds the new key, so it is let in nearby: the old key's news must not be handed to it and counted as delivered
  const second = await A.share();
  const ready = d.hub.whenReady(d.name, parseJoin(second).key);
  await until(() => d.started);
  w.meet(a, d);
  assert.equal(await ready, true);
  const D = await d.open({ join: second });
  await settle(A, D, A);
  relay = await startRelay({ port });
  await Promise.all([A.networkBack(), C.networkBack()]);   // the relay is back: a route that did not answer is tried again at once, not after its wait (route-memory.mjs). A fixed sleep here was flaky: the wait doubles with each miss
  await settle(A, C, A);
  addRow(A, 'r9', 'after the removal'); await settle(A, C, B);
  assert.ok(rows(C).includes('after the removal'), 'the phone that stayed moved to the new key');
  assert.ok(!rows(B).includes('after the removal'), 'the removed one gets nothing new');
});

test('13. a connection that never says anything is let go', async (t) => {
  const w = air(); t.after(w.close);
  const a = w.phone({ times: { ...TIMES, helloMs: 150 } }); await found(a);
  const said = [];
  a.hub.attach((m) => said.push(m));
  a.hub.heard('open 9');
  await until(() => said.includes('drop 9'), 'the silent link to be dropped');
});

test('14. a name the other phone already has with other bytes is refused the way the engine expects (409)', async (t) => {
  const w = air(); t.after(w.close);
  const a = w.phone(), b = w.phone(), key = '22'.repeat(32);
  await a.hub.live('eodb', key); await b.hub.live('eodb', key);
  w.meet(a, b); await until(() => a.hub.status().phones === 1 && b.hub.status().phones === 1);
  const [route] = await a.hub.live('eodb', key);
  await route.carrier.putNew('x/000001-1-00000000.seg', new Uint8Array([1]));
  await route.carrier.putNew('x/000001-1-00000000.seg', new Uint8Array([1]));
  await assert.rejects(route.carrier.putNew('x/000001-1-00000000.seg', new Uint8Array([2])), (e) => e.status === 409);
});

test('15. a route held across the end of its link stops answering, so a pass under way cannot count it as there', async (t) => {
  const w = air(); t.after(w.close);
  const a = w.phone(), b = w.phone(), key = '33'.repeat(32);
  await a.hub.live('eodb', key); await b.hub.live('eodb', key);
  const wire = w.meet(a, b); await until(() => a.hub.status().phones === 1 && b.hub.status().phones === 1);
  const [route] = await a.hub.live('eodb', key);
  await route.carrier.putNew('n', new Uint8Array([1]));
  assert.deepEqual(await route.carrier.list(), ['n']);
  wire.end(); await until(() => a.hub.status().phones === 0);
  await assert.rejects(route.carrier.list(), /no longer in range/);
  await assert.rejects(route.carrier.putNew('m', new Uint8Array([1])), /no longer in range/);
});

test('16. a member that has nothing from the founder is not enough to join by', async (t) => {
  const w = air(); t.after(w.close);
  const a = w.phone(), b = w.phone(), key = '44'.repeat(32);
  await a.hub.live('eodb', key);
  const ready = b.hub.whenReady('eodb', key, { timeoutMs: 5000 });
  await until(() => b.started);
  w.meet(a, b); await until(() => a.hub.status().phones === 1);
  const [route] = await a.hub.live('eodb', key);
  await route.carrier.putNew('guest.abcd.ef01/000001-1-00000000.seg', new Uint8Array([1]));
  assert.equal(await ready, false);
});

test('17. with no relay at all, a removal reaches a phone that stays when it is next beside the founder, and the removed phone gets only that news', async (t) => {
  const w = air(); t.after(w.close);
  const a = w.phone(), b = w.phone(), c = w.phone();
  const { A, link } = await found(a);
  const jb = await join(w, b, a, link); await settle(jb.space, A);
  const jc = await join(w, c, a, link); await settle(jc.space, A);
  const B = jb.space, C = jc.space;
  jb.wire.end(); jc.wire.end(); await until(() => a.hub.status().phones === 0);
  await A.removeDevices([A.devices().find((x) => x.id === B.writer.split('.')[1]).pub]);
  addRow(A, 'r2', 'after the removal'); await A.settle();

  const first = w.meet(a, c);
  await until(async () => { await A.syncOnce(); await C.syncOnce(); return !first.up(); }, 'the phone that stayed to hear, and to leave the old key\'s link', 15_000);
  assert.deepEqual(rows(C), ['start'], 'nothing but the news crossed on the old key');
  // the radio finds them again, now on the same key
  const ac = w.meet(a, c);
  await until(async () => { await A.syncOnce(); await C.syncOnce(); return rows(C).includes('after the removal'); }, 'it to catch up', 15_000);
  assert.ok(!C.report().share.removed);
  ac.end(); await until(() => a.hub.status().phones === 0 && c.hub.status().phones === 0);

  await A.syncOnce();
  const before = w.heard.length;
  w.meet(a, b);
  await until(async () => { await A.syncOnce(); await B.syncOnce(); return B.report().share.removed; }, 'the removed phone to learn that it is', 15_000);
  assert.deepEqual(rows(B), ['start'], 'nothing written since reaches it');
  assert.equal(a.hub.status().phones, 0, 'and it is not counted as a connected phone');
  addRow(A, 'r3', 'later still'); await settle(A);
  const puts = w.heard.slice(before).filter((h) => h.from === a && JSON.parse(h.text).t === 'put').length;
  assert.equal(puts, 1, 'the founder sent it one thing: the news');

  // two phones on different keys with no founder between them do not talk
  const heard = w.heard.length;
  const bc = w.meet(b, c);
  await until(() => !bc.up(), 'the removed phone to be refused by the one that moved on');
  assert.ok(!w.heard.slice(heard).some((h) => ['list', 'put', 'me'].includes(JSON.parse(h.text).t)));
});

test('18. when the keys change the radio starts over, so a phone refused under the old ones is not left alone any longer', async () => {
  const hub = nearbyHub(), said = [];
  hub.attach((m) => said.push(m));
  await hub.live('eodb', '55'.repeat(32));
  await hub.live('eodb', '55'.repeat(32));
  assert.deepEqual(said, ['start'], 'asking again changes nothing');
  await hub.live('eodb', '66'.repeat(32));
  assert.deepEqual(said, ['start', 'stop', 'start']);
});
