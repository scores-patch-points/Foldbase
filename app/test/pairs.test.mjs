// Talks between two people (pairs.mjs) over a real relay. What is attacked: a second person taking an invite, one that is over, somebody who carried the
// link reading the talk, a relay reading or following it, one side writing as the other, and a contact who was blocked.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { pairs, readInvite, inviteLink, cleanCard, INVITE_MS, PERIOD_MS } from '../pairs.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const stops = []; after(async () => { for (const s of stops.reverse()) await s(); });
const open = async (x = {}) => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...x }); stops.push(async () => s.close()); return s; };
let clock = Date.now(); const now = () => clock;
const relay = await startRelay({ port: 0 }); stops.push(() => relay.close());
const person = async (space) => { const s = space || await open(), P = pairs(s, { routes: () => [`relay:${relay.url}`], base: () => 'https://foldbase.org/', now, WS: null }); stops.push(async () => P.close()); return { s, P }; };
const met = async (card) => { const a = await person(), b = await person(), { link } = await a.P.invite({ name: 'Bo', me: 'Al', card }); const id = await b.P.accept(await b.P.look(link), { me: 'Bo B' }); await a.P.tick(); return { a, b, id, link }; };
const said = (x, id) => x.P.list().pairs.find((p) => p.id === id).messages.map((m) => (m.mine ? '>' : '<') + m.x);
const DOC = { k: 'doc', title: 'Plan', url: 'https://foldbase.org/view.html#l=abc' };

test('an invite makes a talk both can write in, and each sees what arrived', async () => {
  const { a, b, id } = await met();
  assert.equal(a.P.list().pairs[0].name, 'Bo'); assert.equal(b.P.list().pairs[0].name, 'Al'); assert.equal(a.P.list().invites.length, 0);
  await b.P.send(id, 'hello'); await b.P.tick(); await a.P.tick(); await b.P.tick();
  await a.P.send(id, 'hi yourself'); await a.P.tick(); await b.P.tick(); await a.P.tick();
  assert.deepEqual(said(a, id), ['<hello', '>hi yourself']); assert.deepEqual(said(b, id), ['>hello', '<hi yourself']);
  assert.ok(a.P.list().pairs[0].messages[1].got); assert.ok(b.P.list().pairs[0].messages[0].got);
});

test('what a talk shares for another use is the same for both, differs by use, and is not the talk\'s own secret', async () => {
  const { a, b, id } = await met(), x = await a.P.sharedBits(id, 'mesh'); assert.equal(x.length, 64); assert.equal(await b.P.sharedBits(id, 'mesh'), x); assert.notEqual(await a.P.sharedBits(id, 'other'), x); assert.notEqual(a.P.list().pairs[0].s, x); assert.notEqual(a.P.list().pairs[0].side, b.P.list().pairs[0].side);
});
test('the thing an invite is for is there for both, and only as something this app opens', async () => {
  const { a, b, id } = await met(DOC);
  const c = b.P.list().pairs[0].messages[0]; assert.deepEqual([c.mine, c.card.title, c.card.url], [false, 'Plan', 'view.html#l=abc']);
  assert.equal(a.P.list().pairs[0].messages[0].mine, true); assert.equal(said(b, id).length, 1);
  assert.equal(cleanCard({ k: 'doc', title: 'x', url: 'https://evil.example/?a' }), null);
  assert.equal(cleanCard({ k: 'doc', title: 'x', url: 'https://evil.example/#l=q' }).url, 'view.html#l=q');
  assert.equal(cleanCard({ k: 'html', x: '<b>' }), null);
});

test('one person takes an invite; the next is told, and its offer is gone', async () => {
  const a = await person(), b = await person(), c = await person(), { link } = await a.P.invite({ name: 'Bo', me: 'Al', card: DOC });
  const seenB = await b.P.look(link), seenC = await c.P.look(link);
  await b.P.accept(seenB, { me: 'Bo' });
  await assert.rejects(() => c.P.accept(seenC, { me: 'Cy' }), { code: 'used' }); assert.equal(c.P.list().pairs.length, 0);
  await assert.rejects(() => c.P.look(link), { code: 'used' });
  await assert.rejects(() => a.P.look(link), { code: 'own' });
});

test('an answer sent twice after a broken connection is still that person', async () => {
  const a = await person(), b = await person(), { link } = await a.P.invite({ name: 'Bo', me: 'Al' }), seen = await b.P.look(link);
  const one = await b.P.accept(seen, { me: 'Bo' }), two = await b.P.accept(seen, { me: 'Bo' }); assert.equal(one, two); await a.P.tick(); assert.equal(a.P.list().pairs[0].id, one);
});

test('an invite ends after a week, or when it is taken back', async () => {
  const a = await person(), b = await person(), was = clock, { link } = await a.P.invite({ name: 'Bo', me: 'Al' });
  clock += INVITE_MS + 1; await assert.rejects(() => b.P.look(link), { code: 'ended' }); await a.P.tick(); assert.equal(a.P.list().invites.length, 0); clock = was;
  const again = await a.P.invite({ name: 'Bo', me: 'Al' }); await a.P.endInvite(again.id); await assert.rejects(() => b.P.look(again.link), { code: 'ended' });
  await assert.rejects(() => b.P.look('https://foldbase.org/link.html#i=AAAA'), { code: 'bad' });
  await assert.rejects(() => b.P.look(inviteLink({ relays: ['http://127.0.0.1:1'], secret: 'ab'.repeat(32) }, 'https://foldbase.org/')), { code: 'bad' }, 'nobody else names a place on this computer');
});

test('the relay holds no word, name or title, and who carried the link has not the secret', async () => {
  const { b, id, link } = await met(DOC); await b.P.send(id, 'a very private word'); await b.P.tick();
  const all = [...relay.store].map(([n, v]) => n + Buffer.from(v).toString('latin1')).join('\n');
  for (const w of ['private', 'Al', 'Bo B', 'Plan', id].filter((x) => x.length > 3)) assert.ok(!all.includes(w), w);
  const s = b.P.list().pairs[0].s; assert.equal(s.length, 64); assert.notEqual(s, readInvite(link).secret);
  const raw = JSON.stringify(b.s.trail ? b.s.trail() : b.s.view().map((e) => e.sealed || null)); assert.ok(!raw.includes(s));
});

/* what a relay holds of messages and receipts now: everything but the invites' own boxes, counted by what is in the talk's boxes */
const held = () => [...relay.store.keys()].filter((n) => !n.endsWith('offer') && !n.endsWith('accept')).length;
test('a message is taken off the relay once it has arrived, and its receipt after it; unsent, it is off at once', async () => {
  const { a, b, id } = await met(), was = held(); await b.P.send(id, 'for your eyes'); await b.P.tick(); assert.equal(held(), was + 1, 'it waits there, sealed');
  await a.P.tick(); assert.deepEqual(said(a, id), ['<for your eyes']); await b.P.tick(); assert.ok(b.P.list().pairs[0].messages[0].got); await a.P.tick(); await b.P.tick(); assert.equal(held(), was, 'nothing of it is left');
  await a.P.send(id, 'said too soon'); await a.P.tick(); const m = a.P.list().pairs[0].messages.at(-1); assert.equal(held(), was + 1); await a.P.takeBack(id, m.id); await a.P.tick(); await b.P.tick(); await a.P.tick(); await b.P.tick(); await a.P.tick(); assert.ok(!said(b, id).includes('<said too soon')); assert.equal(held(), was);
});
test('it is kept here before it is taken off there: a device stopped between the two loses nothing', async () => {
  const { a, b, id } = await met(); await b.P.send(id, 'hold on to this'); await b.P.tick(); const order = [], settle = a.s.settle.bind(a.s), put = globalThis.fetch; let kept = false; a.s.settle = async (...x) => { const r = await settle(...x); kept = a.s.view().some((e) => e.op === 'dm-in+' && e.body.x === 'hold on to this' && e.ok !== false); return r; };
  globalThis.fetch = async (u, o = {}) => { if (o.method === 'PUT' && String(u).includes('/o/')) order.push(kept); return put(u, o); }; try { await a.P.tick(); for (let i = 0; i < 40 && !order.length; i++) await new Promise((r) => setTimeout(r, 25)); } finally { globalThis.fetch = put; a.s.settle = settle; } assert.ok(order.length >= 1); assert.ok(order.every(Boolean), 'no receipt before it was kept');
});
test('a blocked person reaches nothing, and can be let back', async () => {
  const { a, b, id } = await met(); await a.P.block(id); await b.P.send(id, 'still there?'); await b.P.tick(); await a.P.tick();
  assert.deepEqual(said(a, id), []); await assert.rejects(() => a.P.send(id, 'x'), { code: 'blocked' });
  await a.P.block(id, false); await a.P.tick(); assert.deepEqual(said(a, id), ['<still there?']);
});

test('the place moves on with the months, and what was not collected is left again', async () => {
  const { a, b, id } = await met(), was = clock; await b.P.send(id, 'one'); await b.P.tick();
  clock += PERIOD_MS; await a.P.tick(); assert.deepEqual(said(a, id), ['<one'], 'last month is still looked in');
  await b.P.tick(); assert.ok(b.P.list().pairs[0].messages[0].got);
  await b.P.send(id, 'two'); await b.P.tick(); clock += 5 * PERIOD_MS; await a.P.tick(); assert.equal(said(a, id).length, 1);
  await b.P.tick(); await a.P.tick(); assert.deepEqual(said(a, id), ['<one', '<two']); clock = was;
});

test('another device of the same person has the whole talk and can answer; nothing is doubled', async () => {
  const { a, b, id } = await met(); await b.P.send(id, 'first'); await b.P.tick(); await a.P.tick();
  const link = await a.s.ownLink({ routes: [`relay:${relay.url}`] }), s2 = await open({ join: link });
  const sync = async () => { for (let i = 0; i < 5; i++) for (const x of [a.s, s2]) { await x.syncOnce(); await x.settle(); } }; await sync();
await a.s.verifyMember(s2.devicePub, await s2.myCode()); a.s.markMine(s2.devicePub); await sync();
  const two = await person(s2); assert.deepEqual(said(two, id), ['<first']);
  await two.P.send(id, 'from my phone'); await two.P.tick(); await sync(); await a.P.tick(); await b.P.tick(); await sync();
  assert.deepEqual(said(b, id), ['>first', '<from my phone']); assert.deepEqual(said(a, id), ['<first', '>from my phone']);
});

test('two people are introduced: both say yes, and the one between is not in it', async () => {
  const x = await met(), a = x.a, b = x.b, c = await person(), { link } = await a.P.invite({ name: 'Cy', me: 'Al' });
  const cid = await c.P.accept(await c.P.look(link), { me: 'Cy' }); await a.P.tick();
  await a.P.introduce(x.id, cid); await a.P.tick(); await b.P.tick();
  const ask = b.P.list().pairs[0].messages.find((m) => m.card && m.card.k === 'intro'); assert.equal(ask.card.name, 'Cy');
  await b.P.meet(x.id, ask.card, 'Bo'); await b.P.tick(); await a.P.tick(); await a.P.tick(); await c.P.tick();
  const got = c.P.list().pairs[0].messages.find((m) => m.card && m.card.k === 'invite'); assert.equal(got.card.name, 'Bo');
  await c.P.accept(await c.P.look(got.card.link), { me: 'Cy' }); await b.P.tick();
  assert.deepEqual(b.P.list().pairs.map((p) => p.name).sort(), ['Al', 'Cy']); assert.equal(a.P.list().pairs.length, 2);
});

test('a link nobody asked for is not passed on', async () => {
  const x = await met(), c = await person(), { link } = await x.a.P.invite({ name: 'Cy', me: 'Al' }); const cid = await c.P.accept(await c.P.look(link), { me: 'Cy' }); await x.a.P.tick();
  await x.b.P.meet(x.id, { id: 'ab'.repeat(12), name: 'Cy' }, 'Bo'); await x.b.P.tick(); await x.a.P.tick(); await c.P.tick(); assert.deepEqual(said(c, cid), []);
});

test('a space other people can read keeps no talks, and one with talks is not opened to them', async () => {
  const { a } = await met(); await assert.rejects(() => a.s.setAudience('others'), { code: 'HOLDS_MAIL' });
  const s = await open(); await s.setAudience('others'); const p = await person(s); await assert.rejects(() => p.P.invite({ name: 'x', me: 'y' }), { code: 'shared' });
});

test('one relay that lies or is down does not stop a talk that has another', async () => {
  const bad = await startRelay({ port: 0 }), routes = () => [`relay:${relay.url}`, `relay:${bad.url}`], mk = async () => { const s = await open(), P = pairs(s, { routes, base: () => 'https://foldbase.org/', now, WS: null }); stops.push(async () => P.close()); return { s, P }; };
  const a = await mk(), b = await mk(), { link } = await a.P.invite({ name: 'Bo', me: 'Al' }), id = await b.P.accept(await b.P.look(link), { me: 'Bo' }); await a.P.tick();
  await b.P.send(id, 'through'); await b.P.tick(); await new Promise((r) => setTimeout(r, 300));
  for (const m of bad.store.values()) m.fill(7); await a.P.tick(); assert.deepEqual(said(a, id), ['<through']);
  await bad.close(); await a.P.send(id, 'still'); await a.P.tick(); await b.P.tick(); assert.deepEqual(said(b, id), ['>through', '<still']);
});

test('one failed look at the only relay is not a minute of silence', async () => {
  const { a, b, id } = await met(); await b.P.send(id, 'hello'); await b.P.tick();
  const real = globalThis.fetch; globalThis.fetch = async () => { throw new Error('no line'); }; try { await a.P.tick(); } finally { globalThis.fetch = real; }
  assert.deepEqual(said(a, id), []); await a.P.tick(); assert.deepEqual(said(a, id), ['<hello']);
});

test('the first message goes inside the invite: the one who opens it reads it first, and both keep it, above the reply', async () => {
  const a = await person(), b = await person(), { link } = await a.P.invite({ name: 'Bo', me: 'Al', x: 'lunch friday?' });
  assert.equal(a.P.list().invites[0].x, 'lunch friday?');
  const seen = await b.P.look(link); assert.equal(seen.x, 'lunch friday?');
  const id = await b.P.accept(seen, { me: 'Bo' }); await b.P.send(id, 'yes! noon'); await b.P.tick(); await a.P.tick(); await b.P.tick(); await a.P.tick();
  const words = (p) => p.P.list().pairs[0].messages.map((m) => `${m.mine ? '>' : '<'}${m.x}`);
  assert.deepEqual(words(b), ['<lunch friday?', '>yes! noon']); assert.deepEqual(words(a), ['>lunch friday?', '<yes! noon']);
});

test('a link tapped again leads to the talk it made, on both sides, and a stranger is still told it was used', async () => {
  const { a, b, id, link } = await met(), c = await person();
  for (const x of [a, b]) await assert.rejects(() => x.P.look(link), { code: 'have', pair: id });
  await assert.rejects(() => c.P.look(link), { code: 'used' });
});

test('what a chat app puts after a link is dropped', async () => {
  const a = await person(), { link } = await a.P.invite({ name: 'Bo', me: 'Al' }), secret = readInvite(link).secret;
  for (const tail of ['.', ').', ',', '>', '。', ' thanks']) assert.equal(readInvite(link + tail).secret, secret, tail);
  assert.equal(readInvite(link.slice(0, -6)), null);
});
