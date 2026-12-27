// ONE WAY TO CONNECT WITH A PERSON: a talk in Messages (pairs.mjs) and a link things are shared over (connect.mjs) are two halves of one connection, whichever came first. What is attacked: two contacts comparing what they hold, a device that
// was taken out reading or following a talk, both sides changing the secret at once, two devices of one person coming in as two.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { install } from './rtc-standin.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { httpCarrier } from '../net.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { makeConnect } from '../connect.mjs';
import { pairs, talks } from '../pairs.mjs';
import { bringIn, leavesBehind } from '../google-one.mjs';

install();
const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), opened = [], relays = [], made = [];
const open = async (o = {}) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, rtc: { pollMs: 30, listenMs: 0, answerMs: 3000, callMs: 1500, waits: [0, 100, 300] }, ...o }); opened.push(s); return s; };
test.afterEach(() => { for (const C of made.splice(0)) C.close(); for (const s of opened.splice(0)) s.close(); }); test.after(async () => { for (const r of relays) await r.close(); });
const relay = await startRelay({ port: 0 }); relays.push(relay); const routes = [`relay:${relay.url}`];
const sync = async (...all) => { for (let i = 0; i < 3; i++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
async function person(me, o = {}) {
  const main = await open(o), stores = new Map(); let state = null;
  const P = pairs(main, { routes: () => routes, base: () => 'https://foldbase.org/', WS: null }); made.push(P);
  const openLink = async (name, more = {}) => { if (!stores.has(name)) stores.set(name, { backend: B.memoryBackend(), blobBackend: B.memoryBackend() }); const { pass, ...rest } = more; return open({ name, ...stores.get(name), ...rest }); };
  const C = makeConnect({ main, openLink, routes, waitMs: 20_000, lookMs: 60, keep: { get: async () => state, set: async (v) => { state = JSON.parse(JSON.stringify(v)); } },
    people: { propose: (x) => P.propose({ ...x, me }), join: (t, x) => P.join(t, { ...x, me }), learn: P.learn, drop: P.drop } }); made.push(C);
  /** what the page does every so often */
  const round = async () => { await main.syncOnce(); await P.tick(); await C.load(); for (const p of P.list().pairs) if (p.links.length) await C.fromPair(p.id, p.links, await P.ownBits(p.id, 'link')); await C.tend(); await main.settle(); };
  const share = async (pair, item) => { const p = P.list().pairs.find((x) => x.id === pair), r = await C.forPair(pair, { send: (card) => P.send(pair, 'Shared', card), after: Math.max(0, ...p.links.map((m) => m.card.n)) }); await C.share(r.id, item); await P.tick(); return r; };
  return { me, main, P, C, round, share };
}
const rounds = async (...all) => { for (let i = 0; i < 3; i++) for (const x of all) await x.round(); };
const invited = async (a, b) => { const { link } = await a.P.invite({ name: b.me, me: a.me }); const id = await b.P.accept(await b.P.look(link), { me: b.me }); await a.P.tick(); return id; };
const coded = async (a, b) => { const shown = await a.C.show(), took = b.C.take(shown.code, { shown: (t) => shown.reply(t).catch(() => {}) }); const [x, y] = await Promise.all([shown.done, took]); return { a: x.id, b: y.id }; };
const note = async (s, title) => { const id = 'd' + Math.random().toString(16).slice(2, 14); s.append('doc+', { id, ws: 'w1', title, kind: 'note' }); s.append('blk+', { doc: id, id: 'b' + id, after: null, t: 'p', x: title }); await s.settle(); return id; };
const said = (x, id) => x.P.list().pairs.find((p) => p.id === id).messages.map((m) => (m.mine ? '>' : '<') + m.x);
const given = async (x, pair) => (await x.C.given(x.C.ofPair(pair).id)).map((g) => g.title);
/** another device of the same person, on the sealed list */
const alsoMine = async (a) => { const b = await person(a.me, { join: await a.main.ownLink({ routes, refreshable: true }) }); await sync(b.main, a.main); await a.main.verifyMember(b.main.devicePub, await b.main.myCode()); await a.main.markMine(b.main.devicePub); await sync(a.main, b.main); await a.round(); await sync(a.main, b.main); return b; };

test('somebody met by a code is in Messages too, once on each side, and under the name they gave', async () => {
  const a = await person('Al'), b = await person('Bo'), l = await coded(a, b), pair = await b.C.befriend(l.b); await rounds(a, b);
  assert.deepEqual(a.P.list().pairs.map((p) => [p.id, p.name]), [[pair, 'Bo']]); assert.deepEqual(b.P.list().pairs.map((p) => [p.id, p.name]), [[pair, 'Al']]);
  assert.equal(a.C.ofPair(pair).id, l.a); assert.equal(b.C.ofPair(pair).id, l.b); assert.equal(await b.C.befriend(l.b), pair, 'asked again it is the same one');
  await a.P.send(pair, 'hello'); await rounds(a, b); assert.deepEqual(said(b, pair), ['<hello']);
});
test('both ends begin the talk at once: one is left, the same on both', async () => {
  const a = await person('Al'), b = await person('Bo'), l = await coded(a, b); await Promise.all([a.C.befriend(l.a), b.C.befriend(l.b)]); await rounds(a, b, a, b);
  assert.equal(a.P.list().pairs.length, 1); assert.deepEqual(a.P.list().pairs.map((p) => p.id), b.P.list().pairs.map((p) => p.id)); const id = a.P.list().pairs[0].id;
  await b.P.send(id, 'hi'); await rounds(b, a); assert.deepEqual(said(a, id), ['<hi']);
});
test('somebody met by an invite can be given a thing, over one link made when it is needed; the talk does not show it', async () => {
  const a = await person('Al'), b = await person('Bo'), pair = await invited(a, b); assert.equal(a.C.list().length, 0);
  await a.share(pair, { doc: await note(a.main, 'the plan') }); await rounds(b, a, b); assert.deepEqual(await given(b, pair), ['the plan']); assert.deepEqual([said(a, pair), said(b, pair)], [[], []]);
  await b.share(pair, { doc: await note(b.main, 'my answer') }); await rounds(b, a); assert.deepEqual(await given(a, pair), ['my answer']); assert.deepEqual([a.C.list().length, b.C.list().length], [1, 1]);
});
test('both share for the first time at the same moment: one link is left and both things arrive', async () => {
  const a = await person('Al'), b = await person('Bo'), pair = await invited(a, b), x = await note(a.main, 'from a'), y = await note(b.main, 'from b');
  await a.share(pair, { doc: x }); await b.share(pair, { doc: y }); await rounds(a, b, a, b);
  assert.deepEqual([a.C.list().length, b.C.list().length], [1, 1]); assert.deepEqual([await given(b, pair), await given(a, pair)], [['from a'], ['from b']]);
});
test('disconnected, and shared with again: the other side follows to the new link', async () => {
  const a = await person('Al'), b = await person('Bo'), pair = await invited(a, b), r = await a.share(pair, { doc: await note(a.main, 'one') }); await rounds(b, a, b); await a.C.disconnect(r.id); await rounds(b, a);
  await a.share(pair, { doc: await note(a.main, 'two') }); await rounds(b, a, b); assert.deepEqual(await given(b, pair), ['two']); assert.deepEqual([a.C.list().length, b.C.list().length], [1, 1]);
});
test('two people compare all they hold of the same person: no key, name or id is in both', async () => {
  const a = await person('Al'), b = await person('Bo'), c = await person('Cy'), pb = await invited(a, b), pc = await invited(a, c), d = await note(a.main, 'same');
  for (const p of [pb, pc]) { await a.share(p, { doc: d }); await a.P.send(p, 'same words'); } await rounds(b, c, a, b, c);
  const held = async (x, pair) => { const E = await x.C.engine(x.C.ofPair(pair).id), p = x.P.list().pairs[0], t = JSON.stringify([E.raw().filter((e) => !['kind', 'frame'].includes(e.kind)), { ...p, relays: [] }]); return { t: t + String(p.k), ids: new Set((t + String(p.k)).match(/[0-9a-f]{8,}/g)) }; };
  const one = await held(b, pb), two = await held(c, pc); assert.ok(one.ids.size > 20); assert.deepEqual([...one.ids].filter((x) => two.ids.has(x)), []);
  for (const x of [a.main.rootPub, a.main.devicePub, a.main.devicePub.slice(0, 8), a.main.deviceName, d]) for (const o of [one, two]) assert.ok(!o.t.includes(x), x);
});
test('a device taken out reads nothing said after, and cannot follow; the talk goes on, and what was on its way arrives', async () => {
  const a = await person('Al'), out = await alsoMine(a), b = await person('Bo'), pair = await invited(a, b); await sync(a.main, out.main); assert.equal(out.P.list().pairs.length, 1);
  const was = out.P.list().pairs[0]; await a.main.removeDevices([out.main.devicePub]); await b.P.send(pair, 'on its way'); await a.P.send(pair, 'before');
  assert.deepEqual(await a.P.renew(), []); await rounds(b, a, b, a); await a.P.send(pair, 'only for you'); await b.P.send(pair, 'yes'); await rounds(a, b, a);
  assert.deepEqual(said(b, pair).sort(), ['<before', '<only for you', '>on its way', '>yes']); assert.deepEqual(said(a, pair).sort(), ['<on its way', '<yes', '>before', '>only for you']);
  const now = a.P.list().pairs[0], theirs = b.P.list().pairs[0]; assert.notEqual(now.s, was.s); assert.equal(now.s, theirs.s); assert.ok(!JSON.parse(now.k).was, 'the old secret is not kept');
  // everything that device has: its keys of the talk, and the old place
  await out.P.tick(); assert.ok(!said(out, pair).some((x) => x.includes('only for you') || x.includes('yes'))); assert.equal(out.P.list().pairs[0].s, was.s);
});
test('both take a device out at the same moment: they still find each other, under a secret neither device knows', async () => {
  const a = await person('Al'), b = await person('Bo'), pair = await invited(a, b), oldA = a.P.list().pairs[0], oldB = b.P.list().pairs[0]; await Promise.all([a.P.renew(), b.P.renew()]); await rounds(a, b, a, b, a, b);
  await a.P.send(pair, 'one'); await b.P.send(pair, 'two'); await rounds(a, b, a, b); assert.deepEqual([said(a, pair).sort(), said(b, pair).sort()], [['<two', '>one'], ['<one', '>two']]);
  const [x, y] = [a.P.list().pairs[0], b.P.list().pairs[0]]; assert.equal(x.s, y.s); assert.notEqual(x.s, oldA.s); const ones = (p) => JSON.parse(p.k).one; assert.notEqual(ones(x), ones(oldA)); assert.notEqual(ones(y), ones(oldB));
});
test('a word of a new secret counts only when the other side signed it', async () => {
  const a = await person('Al'), out = await alsoMine(a), b = await person('Bo'), pair = await invited(a, b); await sync(a.main, out.main); const s = a.P.list().pairs[0].s;
  // the device to be taken out holds a's side of the talk: it writes as b, to a
  const sneak = out.P.list().pairs[0], was = new Set(out.main.view().map((e) => e.id)), fake = pairs({ ...out.main, view: () => out.main.view().map((e) => (e.op === 'dm-pair+' && was.has(e.id) ? { ...e, body: { ...e.body, side: 'b', k: JSON.stringify({ ...JSON.parse(sneak.k), peer: { b: JSON.parse(b.P.list().pairs[0].k).peer.b, g: JSON.parse(sneak.k).peer.g } }) } } : e)) }, { routes: () => routes, WS: null }); made.push(fake);
  assert.deepEqual(await fake.renew(), []); assert.notEqual(fake.list().pairs[0].s, s); assert.ok(JSON.parse(fake.list().pairs[0].k).was, 'its word of a new secret is left in the talk'); a.main.syncOnce = async () => ({}); await rounds(a, a); assert.equal(a.P.list().pairs[0].s, s); await b.P.send(pair, 'still here'); await rounds(b, a); assert.deepEqual(said(a, pair), ['<still here']);
});
test('two devices of one person answer the same talk and take the same link: the other side sees one', async () => {
  const a = await person('Al'), b = await person('Bo'), pair = await invited(a, b), b2 = await alsoMine(b); await sync(b.main, b2.main); assert.equal(b2.P.list().pairs.length, 1);
  await a.share(pair, { doc: await note(a.main, 'the plan') }); await b.P.tick(); await sync(b.main, b2.main); await Promise.all([b.round(), b2.round()]); await rounds(a, b, b2, a, b, b2);
  const E = await a.C.engine(a.C.ofPair(pair).id); assert.equal(E.devices().length, 1); assert.deepEqual([await given(b, pair), await given(b2, pair)], [['the plan'], ['the plan']]); assert.equal(b.C.list().length, 1); assert.equal(b2.C.list().length, 1);
  await b2.P.send(pair, 'from the phone'); await rounds(b2, a); assert.deepEqual(said(a, pair), ['<from the phone']); assert.ok(!JSON.stringify(a.main.view().filter((e) => e.op === 'dm-in+')).includes(b2.main.devicePub.slice(0, 8)));
});
test('a talk from an older copy, whose sides never told their keys: they tell each other, and can then change the secret', async () => {
  const a = await person('Al'), b = await person('Bo'), pair = await invited(a, b);
  for (const x of [a, b]) { const { k, all, messages, links, blocked, ts, ...p } = x.P.list().pairs[0]; await x.main.appendSealed('dm-pair+', p); await x.main.settle(); } await a.P.tick(); await b.P.tick();
  assert.deepEqual(await a.P.renew(), ['Bo'], 'not yet, and it says whose'); const s = a.P.list().pairs[0].s; await a.P.send(pair, 'one'); await b.P.send(pair, 'two'); await rounds(a, b, a, b);
  await rounds(b, a, b); assert.notEqual(a.P.list().pairs[0].s, s); assert.equal(a.P.list().pairs[0].s, b.P.list().pairs[0].s); await b.P.send(pair, 'three'); await rounds(b, a); assert.ok(said(a, pair).includes('<three'));
});
test('it was one\'s own device after all: the talk goes with the link', async () => {
  const a = await person('Al'), b = await person('Al'), l = await coded(a, b); await b.C.befriend(l.b); await rounds(a, b); assert.equal(a.P.list().pairs.length, 1);
  await a.C.setPassword('made up words here'); a.C.onAsk(l.a, (q) => q.yes()); const r = await b.C.merge(l.b, { password: async () => 'made up words here' }); const J = await open({ name: 'in', join: r.link }); await sync(J, a.main); await b.C.merged(l.b, r, J); await a.C.tend();
  assert.equal(a.P.list().pairs.length, 0); assert.equal(a.C.list().length, 0);
});

test('this device becomes the person\'s own: its talks, contacts and links go along, and go on; what a link\'s other end wrote as a talk does not', async () => {
  const a = await person('Al'), b = await person('Bo'), pair = await invited(a, b); await a.P.send(pair, 'before'); await a.share(pair, { doc: await note(a.main, 'the plan') }); await rounds(a, b, a);
  a.main.append('ct+', { id: 'c1', name: 'Cy', uid: 'c1' }); await a.main.settle();
  const home = await person('Al'), uid = () => Math.random().toString(16).slice(2, 14); await bringIn(home.main, a.main, { uid }); await home.main.settle(); await home.C.takeOver(await a.C.carry()); a.P.close(); a.C.close();
  assert.ok(home.main.view().some((e) => e.op === 'ct+' && e.body.name === 'Cy')); assert.deepEqual(said(home, pair), ['>before']); assert.equal((await bringIn(home.main, a.main, { uid })).entries, 0, 'once');
  await b.P.send(pair, 'and now?'); await rounds(b, home, b); assert.deepEqual(said(home, pair), ['>before', '<and now?']);
  // someone who may write in a shared Foldbase plants a talk of theirs in it
  const maker = await open(), link = await maker.share({ routes }), guest = await open({ join: link }); await sync(guest, maker);
  await guest.appendSealed('dm-pair+', { id: 'f'.repeat(24), name: 'Bo', me: 'Al', side: 'a', relays: [relay.url], at: Date.now(), s: 'e'.repeat(64) }); guest.append('doc+', { id: 'dq', ws: 'w1', title: 'fine', kind: 'note' }); await sync(guest, maker);
  assert.ok(maker.view().some((e) => e.op === 'dm-pair+'), 'it is there'); const T = await open(); await bringIn(T, maker, { uid }); await T.settle();
  assert.ok(T.view().some((e) => e.op === 'doc+' && e.body.title === 'fine')); assert.ok(!T.view().some((e) => e.op === 'dm-pair+'), 'and stays behind'); assert.equal(leavesBehind(maker), true);
});
test('the old Foldbase is only let go when all of it went along', async () => {
  const s = await open(); s.append('doc+', { id: 'd1', ws: 'w1', title: 'x', kind: 'note' }); await s.settle(); assert.equal(leavesBehind(s), false);
  const e = s.append('chat+', { id: 'h1', title: 'kept' }); await s.settle(); assert.equal(leavesBehind(s), true); s.append('retract', { of: e.id }); await s.settle(); assert.equal(leavesBehind(s), false);
});
