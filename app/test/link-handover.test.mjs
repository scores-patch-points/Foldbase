// Two devices that call each other at once make two links, and one is let go. What was on its way over that one must still arrive, once (found as a presence test failing 3 of 42 on a busy machine, 1 Jan 2027).
// The order is forced here, not waited for: sealing is slow, so the second link always opens while a note is on the first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { install, mute } from './rtc-standin.mjs';
import { peerLinks } from '../peers.mjs';
install();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), pub = { a: 'a'.repeat(64), b: 'b'.repeat(64) }, id = { a: pub.a.slice(0, 8), b: pub.b.slice(0, 8) };
const verify = (p, t, sig) => sig === `${p.slice(0, 4)}.${t.length}`;
const slowSealer = (ms) => ({ seal: async (b) => { await sleep(ms); return b; }, open: async (b) => { await sleep(ms); return b; } });
function pair({ seal = null, tabs = ['tab1', 'tab2'], limits = {} } = {}) {
  const heard = { a: [], b: [] }, members = { a: [{ id: id.b, pub: pub.b }], b: [{ id: id.a, pub: pub.a }] };
  const make = (me, tab) => peerLinks({ self: { pub: pub[me], tab, sign: (t) => `${pub[me].slice(0, 4)}.${t.length}` }, members: () => members[me], verify, holds: async () => [], pollMs: 5, limits, liveSealer: seal === null ? null : () => slowSealer(seal), live: (peer, tab2, n) => heard[me].push(n.n) });
  return { a: make('a', tabs[0]), b: make('b', tabs[1]), heard, members };
}
/** both call; `first`'s call opens, `between` happens, then the other's call opens */
async function bothCall(p, first, between) {
  const other = first === 'a' ? 'b' : 'a', x = p[first].pairByHand(id[other]), y = p[other].pairByHand(id[first]);
  const ansY = await p[other].answerByHand(await x.offer), ansX = await p[first].answerByHand(await y.offer);
  const bytesY = await ansY.answer, bytesX = await ansX.answer;
  x.reply(bytesY); await x.done; await ansY.done; await between(); y.reply(bytesX); await y.done; await ansX.done;
}
const until = async (f, ms = 1500) => { for (const t = Date.now(); Date.now() - t < ms && !f();) await sleep(5); };
for (const seal of [null, 0, 25]) for (const first of ['a', 'b']) test(`${seal === null ? 'plain' : `sealed (${seal} ms)`}, ${first} gets through first: notes on the link that is let go arrive, once, both ways`, async () => {
  const p = pair({ seal }); let n = 0, going = true;
  const talk = async () => { while (going) { n++; p.a.live({ n }); p.b.live({ n }); await sleep(seal ? 12 : 3); } };
  let talking; await bothCall(p, first, async () => { talking = talk(); });
  await sleep(40); going = false; await talking; const all = Array.from({ length: n }, (_, i) => i + 1), sorted = (l) => [...l].sort((x, y) => x - y);
  // the ninth note waiting for the other end's hello is refused (direct.mjs PENDING_MAX): with slow sealing they are spaced so that no more than eight wait, and every one is asked for
  await until(() => p.heard.a.includes(n) && p.heard.b.includes(n)); await sleep(150);
  for (const me of ['a', 'b']) { assert.equal(new Set(p.heard[me]).size, p.heard[me].length, `${me} heard one twice`); assert.deepEqual(sorted(p.heard[me]), all, `${me} missed one`); }
  await until(() => p.a.links().length === 1 && p.b.links().length === 1); assert.equal(p.a.links().length, 1); assert.equal(p.b.links().length, 1); assert.equal(p.a.links()[0].dialer, id.a, 'the one the lower id made is kept'); assert.equal(p.b.links()[0].dialer, id.a);
  p.a.close(); p.b.close();
});
test('one note, sent as the other call opens: it arrives (the order in the trace)', async () => {
  for (const first of ['a', 'b']) for (const from of ['a', 'b']) { const p = pair({ seal: 25 }); await bothCall(p, first, async () => { p[from].live({ n: 1 }); }); const to = from === 'a' ? 'b' : 'a'; await until(() => p.heard[to].length); await sleep(80); assert.deepEqual(p.heard[to], [1], `${first} first, from ${from}`); p.a.close(); p.b.close(); }
});
test('a device whose grant is gone is heard no more, on the link being let go too; and closing ends both', async () => {
  const p = pair({ seal: 25 }); await bothCall(p, 'b', async () => { p.b.live({ n: 1 }); p.members.a = []; }); p.a.tick(false); assert.equal(p.a.links().length, 0); await sleep(200); assert.deepEqual(p.heard.a, []);
  p.a.close(); p.b.close();
  const q = pair({ seal: 25 }); await bothCall(q, 'b', async () => { q.b.live({ n: 1 }); }); q.a.close(); await sleep(200); assert.deepEqual(q.heard.a, [], 'direct connections turned off: nothing more is taken');
  q.b.close();
});
test('an end that never answers does not hold the old link open', async () => {
  const p = pair({ seal: 0 }); let old; await bothCall(p, 'b', async () => { old = p.a.links()[0]; mute(true); }); assert.notEqual(p.a.links()[0], old);
  try { await sleep(3300); assert.equal(p.a.leaving(), 0); } finally { mute(false); p.a.close(); p.b.close(); }
});
test('only so many links are kept finishing at once: past that, one is closed on the spot', async () => {
  for (const parting of [1, 0]) { const p = pair({ seal: 0, limits: { parting } }); try { await bothCall(p, 'b', async () => { mute(true); }); assert.equal(p.a.leaving(), parting); assert.equal(p.a.links().length, 1); } finally { mute(false); p.a.close(); p.b.close(); } }
});
