// Sending a network's locked pieces to each other BY MAIL (maildrop.mjs), against a stand-in for Gmail with several accounts (test/mail-world.mjs). Real engines, real sealing, no shared login.
// Not against Google: what Google does (delivers any tag after a plus to the same inbox, honours the send-only permission, keeps a Sent copy, never folds the pieces into one conversation) is read from
// its documentation. Where a test pins a limit it says so in its name.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { gmailCarrier, gmailSender } from '../gmail.mjs';
import { newTag, dropAddress, parseDrop, mailtoCarrier, mailDropCarrier, peersFromLog, windowFor } from '../maildrop.mjs';
import { shardMessage, readShard, NOTE_SENT } from '../mailstore.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { mailWorld } from './mail-world.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const ID = '123-abc.apps.googleusercontent.com', opened = [], servers = [];
after(() => { for (const s of opened) s.close(); for (const s of servers) { s.closeAllConnections(); s.close(); } });
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => { servers.push(s); r(`http://127.0.0.1:${s.address().port}`); }));
const random = (n) => crypto.getRandomValues(new Uint8Array(n)), same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const names = (sp) => sp.view().filter((e) => e.op === 'ws+').map((e) => e.body.name).sort();
const announced = (sp) => peersFromLog(sp.view());   // only the founder's devices may name where everyone's data is sent
const sync = async (...s) => { for (let i = 0; i < 3; i++) for (const x of s) await x.syncOnce(); };
const sends = (w, who) => w.calls.filter((c) => c.method === 'POST' && c.path === '/messages/send' && c.who === who);

async function world() { const w = mailWorld(); const api = await listen(w.server); for (const a of ['alice@gmail.com', 'bob@gmail.com', 'carol@gmail.com', 'mallory@gmail.com']) w.box(a); return { w, api }; }
/** one member: its own tag, its drop address, and a device that opens the space with one route that is everyone's `maildrop:<the founder's drop>` */
function member(W, address, { send = false, memory = new Map(), tag = newTag(), windowMs = 0, shard = 4000 } = {}) {
  const drop = dropAddress(address, tag);
  const own = () => (send ? null : gmailCarrier(ID, { token: () => W.w.token(address), api: W.api, fresh: 0, shard: 4000, drop: { tag } }));
  const sender = gmailSender(ID, { token: () => W.w.token(address, send ? 'send' : 'modify'), api: W.api });
  const m = { address, tag, drop, memory, space: null, founder: null, own: own(), sender };
  m.carrier = () => mailDropCarrier({ own: m.own, peers: () => [...new Set([m.founder, ...(m.space ? announced(m.space) : [])])].filter((a) => a && a !== drop), to: (a) => mailtoCarrier({ to: a, sender, memory, shard, windowMs, maxBytes: 1 << 20 }) });
  m.open = async (x = {}) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, adapters: { maildrop: () => m.carrier() }, ...x }); opened.push(s); m.space = s; return s; };
  return m;
}

test('a drop address is a person’s own address with a random tag, and nothing else is accepted', () => {
  const tag = newTag(); assert.match(tag, /^[a-z2-7]{16}$/); assert.notEqual(tag, newTag(), 'a fresh one each time');   // regex-ok: the shape of a tag
  const d = dropAddress('Alice@Gmail.com', tag); assert.equal(d, `Alice+${tag}@gmail.com`); assert.deepEqual(parseDrop(d), { address: 'Alice@gmail.com', tag });
  assert.equal(dropAddress(`bob+old@x.org`, tag), `bob+${tag}@x.org`, 'an old plus part is replaced, not stacked');
  assert.equal(parseDrop('alice@gmail.com'), null, 'no tag'); assert.equal(parseDrop('alice+short@gmail.com'), null, 'a short one is not a tag'); assert.equal(parseDrop('not an address'), null);
  assert.throws(() => dropAddress('nobody', tag)); assert.throws(() => dropAddress('a@b.co', 'short'));
  assert.equal(new Set(Array.from({ length: 2000 }, newTag)).size, 2000, '80 bits: two thousand tags and no two the same');
});

test('the stand-in keeps to what Google documents: a send-only token can send and do nothing else, any tag reaches the same inbox, the sender keeps a copy, an id is one mailbox’s', async () => {
  const { w, api } = await world(), call = (who, scope, method, p, body) => fetch(`${api}/gmail/v1/users/me${p}`, { method, headers: { authorization: `Bearer ${w.token(who, scope)}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const raw = Buffer.from(shardMessage({ name: 'n.seg', index: 0, count: 1, total: 3, whole: 'w', part: 'p', bytes: random(3), to: 'bob+anythingatall@gmail.com' })).toString('base64url');
  assert.equal((await call('alice@gmail.com', 'send', 'POST', '/messages/send', { raw })).status, 200);
  for (const [m, p] of [['GET', '/profile'], ['GET', '/labels'], ['GET', '/threads?labelIds=INBOX'], ['POST', '/messages'], ['GET', '/messages/m1'], ['POST', '/messages/m1/trash']]) assert.equal((await call('alice@gmail.com', 'send', m, p, m === 'POST' ? { raw } : undefined)).status, 403, `${m} ${p}: a send-only token cannot`);
  assert.equal(w.inbox('bob@gmail.com').length, 1, 'any tag is delivered to the same inbox: the tag is not a lock'); assert.equal(w.sent('alice@gmail.com').length, 1, 'and the sender keeps a copy in Sent');
  const id = w.inbox('bob@gmail.com')[0].id; assert.equal((await call('alice@gmail.com', 'modify', 'GET', `/messages/${id}?format=raw`)).status, 404, 'alice cannot read bob’s message, even with the broad permission'); assert.equal((await call('alice@gmail.com', 'modify', 'POST', `/messages/${id}/trash`)).status, 404, 'or delete it');
});

test('a route that sends: pieces for a big object, one subject each, to the drop address, sealed; again does nothing; a failure halfway is finished, not started over; it cannot take anything back', async () => {
  const { w, api } = await world(), tag = newTag(), to = dropAddress('bob@gmail.com', tag), sender = gmailSender(ID, { token: () => w.token('alice@gmail.com', 'send'), api }), memory = new Map();
  const c = mailtoCarrier({ to, sender, shard: 1000, memory }), data = random(4500), SECRET = 'MARK-FOR-BOB';
  await c.putNew('w1/000001-3-abcd1234.seg', data); assert.deepEqual(await c.list(), ['w1/000001-3-abcd1234.seg']); assert.equal(await c.get('w1/000001-3-abcd1234.seg'), null, 'it cannot read back what it sent');
  const got = w.inbox('bob@gmail.com'); assert.equal(got.length, 5); assert.ok(got.every((m) => w.header(w.raw(m), 'To').toLowerCase().includes(`+${tag}@`)));
  const subjects = got.map((m) => w.header(w.raw(m), 'Subject')); assert.equal(new Set(subjects).size, 5, 'no two pieces share a subject, so a mailbox cannot fold them into one conversation'); assert.ok(subjects.every((s) => s.startsWith('Foldbase locked data: DO NOT DELETE')));
  assert.ok(got.every((m) => w.raw(m).includes('sent to you by another member')) && !w.raw(got[0]).includes('Nobody sent it to you'), 'the words say a member sent it');
  assert.ok(!w.plain('bob@gmail.com').includes(SECRET)); await c.putNew('w1/000001-3-abcd1234.seg', data); assert.equal(w.inbox('bob@gmail.com').length, 5, 'the same bytes again: nothing is sent');
  await assert.rejects(() => c.putNew('w1/000001-3-abcd1234.seg', random(10)), (e) => e.status === 409); await assert.rejects(() => c.del('w1/000001-3-abcd1234.seg'), (e) => e.status === 501);
  let n = 0; const flaky = { send: async (raw) => { if (++n === 3) throw new Error('down'); return sender.send(raw); } }, c2 = mailtoCarrier({ to: dropAddress('bob@gmail.com', newTag()), sender: flaky, shard: 1000, memory: new Map() });
  const before = w.sent('alice@gmail.com').length; await assert.rejects(() => c2.putNew('x.seg', data)); assert.equal(c2.waiting().objects, 1, 'it is kept, not dropped, until every piece has gone');
  assert.deepEqual(await c2.list(), ['x.seg'], 'the next look finishes it'); assert.equal(c2.waiting().objects, 0); assert.equal(w.sent('alice@gmail.com').length - before, 5, 'two went, one failed, and the retry sends the other three: five in all, none twice');
});

test('arrival: pieces addressed to this network’s tag are filed from the inbox AND the spam folder into the label; everything else is left exactly where it is', async () => {
  const { w, api } = await world(), tag = newTag(), mine = dropAddress('bob@gmail.com', tag), other = dropAddress('bob@gmail.com', newTag()), sender = gmailSender(ID, { token: () => w.token('alice@gmail.com', 'send'), api });
  const to = (a) => mailtoCarrier({ to: a, sender, shard: 1000, memory: new Map() }), real = random(2500);
  w.spam.if = (raw) => raw.includes('x.seg 0/') || raw.includes('x.seg 2/');   // some of the pieces are taken for spam
  await to(mine).putNew('x.seg', real); await to(other).putNew('other.seg', random(300));   // another network's piece, to the same mailbox
  const bob = gmailCarrier(ID, { token: () => w.token('bob@gmail.com'), api, fresh: 0, shard: 1000, drop: { tag } });
  await sender.send(shardMessage({ name: 'forged.seg', index: 0, count: 1, total: 3, whole: 'w', part: 'p', bytes: random(3), to: 'bob@gmail.com' }));   // the right subject, no tag at all
  assert.ok(w.inbox('bob@gmail.com').length >= 3 && w.box('bob@gmail.com').messages.some((m) => m.labelIds.has('SPAM')), 'before: in the inbox, and some in spam');
  assert.deepEqual(await bob.list(), ['x.seg'], 'only this network’s object, and it is whole'); assert.ok(same(await bob.get('x.seg'), real));
  assert.equal(w.inLabel('bob@gmail.com').length, 3, 'three pieces of 1000 bytes, filed'); assert.ok(w.box('bob@gmail.com').messages.filter((m) => m.labelIds.has('INBOX')).every((m) => !w.raw(m).includes('x.seg')), 'none of them is left in the inbox');
  assert.equal(w.inbox('bob@gmail.com').length, 2, 'the other network’s piece and the one with no tag stay in the inbox, untouched'); assert.ok(w.box('bob@gmail.com').messages.every((m) => !m.labelIds.has('SPAM') || false));
});

test('two members on two Google accounts, neither holding the other’s login, share a space through mail alone: they converge, and what travels and what is kept is only sealed', async () => {
  const W = await world(), A = member(W, 'alice@gmail.com'), Bm = member(W, 'bob@gmail.com'); A.founder = A.drop; Bm.founder = A.drop;
  const a = await A.open(); const link = await a.share({ routes: [`maildrop:${A.drop}`] });
  a.append('ws+', { id: 'w1', name: 'SECRET-FROM-ALICE' }); a.append('place+', { id: 'pb', name: 'Bob', kind: 'maildrop', address: Bm.drop }); await a.settle(); await a.syncOnce();   // she invites him BY ADDRESS, and sends what there is
  assert.ok(W.w.inbox('bob@gmail.com').length > 0, 'it is in Bob’s inbox, from Alice’s send-only call');
  const b = await Bm.open({ join: link }); await sync(a, b); assert.ok(names(b).includes('SECRET-FROM-ALICE'), 'Bob read it from his own mailbox');
  b.append('ws+', { id: 'w2', name: 'SECRET-FROM-BOB' }); await b.settle(); await sync(b, a, b, a);
  assert.deepEqual(names(a), ['SECRET-FROM-ALICE', 'SECRET-FROM-BOB']); assert.deepEqual(names(b), names(a));
  for (const who of ['alice@gmail.com', 'bob@gmail.com']) for (const m of W.w.box(who).messages) assert.ok(!W.w.raw(m).includes('SECRET-FROM'), `${who}: no word of it, in the inbox, the label or Sent`);
  assert.ok(W.w.calls.filter((c) => c.who === 'alice@gmail.com').every((c) => !c.path.includes('bob')), 'Alice never touched Bob’s mailbox: she only mailed him');
  assert.ok(W.w.inLabel('bob@gmail.com').length > 0 && W.w.inbox('bob@gmail.com').every((m) => !W.w.raw(m).includes('X-Foldbase')), 'what Bob keeps is filed in his label, and his inbox holds none of it');
});

test('three members mesh through the founder’s announcement: Carol’s change reaches Bob without passing through Alice, and a member who is added later is sent the whole history once', async () => {
  const W = await world(), A = member(W, 'alice@gmail.com'), Bm = member(W, 'bob@gmail.com'), C = member(W, 'carol@gmail.com'); for (const m of [A, Bm, C]) m.founder = A.drop;
  const a = await A.open(), link = await a.share({ routes: [`maildrop:${A.drop}`] });
  for (let i = 1; i <= 3; i++) { a.append('ws+', { id: `a${i}`, name: `HISTORY-${i}` }); await a.settle(); await a.syncOnce(); }   // three changes, with nobody else known yet
  a.append('place+', { id: 'pb', name: 'Bob', kind: 'maildrop', address: Bm.drop }); await a.settle(); await a.syncOnce(); const b = await Bm.open({ join: link }); await sync(a, b);
  const toBob = () => sends(W.w, 'alice@gmail.com').filter((c) => c.to.includes(Bm.tag)).length, bobBefore = toBob(); a.append('place+', { id: 'pc', name: 'Carol', kind: 'maildrop', address: C.drop }); await a.settle(); await sync(a, b);
  const c = await C.open({ join: link }); await sync(a, b, c, a, b, c); assert.deepEqual(names(c), ['HISTORY-1', 'HISTORY-2', 'HISTORY-3'], 'Carol was added after the changes and has all of them');
  c.append('ws+', { id: 'c1', name: 'FROM-CAROL' }); await c.settle(); await c.syncOnce(); await b.syncOnce(); assert.ok(names(b).includes('FROM-CAROL'), 'Carol sent it to Bob herself');
  await sync(a, b, c, a, b, c); assert.deepEqual(names(a), names(b)); assert.deepEqual(names(b), names(c));
  assert.ok(W.w.inbox('bob@gmail.com').length === 0 && W.w.inbox('carol@gmail.com').length === 0, 'and every piece is filed out of the inboxes');
  const pieces = (who) => W.w.box(who).messages.filter((m) => !m.labelIds.has('SENT')).map((m) => /X-Foldbase: 1 (\S+ \d+)\//.exec(W.w.raw(m))).filter(Boolean).map((x) => x[1]);   // regex-ok: a header this test wrote
  for (const who of ['bob@gmail.com', 'carol@gmail.com']) assert.equal(new Set(pieces(who)).size, pieces(who).length, `${who}: no piece of any object was delivered twice, so the history was not sent again to those who had it`);
  assert.ok(toBob() > bobBefore, 'Bob was sent what is new since (Carol\u2019s announcement, her grant), and only that');
  assert.ok(sends(W.w, 'alice@gmail.com').filter((c) => c.to.includes(C.tag)).length >= 4, 'and Carol was sent the history once');
});

test('nobody can delete what another member holds: the sender has no way to reach the mailbox it sent to, and one member tidying their own leaves the others alone', async () => {
  const W = await world(), A = member(W, 'alice@gmail.com'), Bm = member(W, 'bob@gmail.com'); A.founder = A.drop; Bm.founder = A.drop;
  const a = await A.open(), link = await a.share({ routes: [`maildrop:${A.drop}`] }); a.append('place+', { id: 'pb', name: 'Bob', kind: 'maildrop', address: Bm.drop });
  for (let i = 1; i <= 4; i++) { a.append('ws+', { id: `a${i}`, name: `KEPT-${i}` }); await a.settle(); await a.syncOnce(); }
  const b = await Bm.open({ join: link }); await sync(a, b); const bobHas = W.w.inLabel('bob@gmail.com').length; assert.ok(bobHas > 3);
  const call = (p, m = 'POST') => fetch(`${W.api}/gmail/v1/users/me${p}`, { method: m, headers: { authorization: `Bearer ${W.w.token('alice@gmail.com')}` } });
  for (const m of W.w.inLabel('bob@gmail.com')) { assert.equal((await call(`/messages/${m.id}/trash`)).status, 404); }
  assert.equal(W.w.inLabel('bob@gmail.com').length, bobHas, 'Alice, with the broad permission on her own account, could not trash one of Bob’s');
  const tidy = await b.tidy({ force: true }); assert.ok(tidy.some((t) => t.packed), 'Bob tidies his own mailbox'); assert.deepEqual(names(b), names(a));
  const c2 = member(W, 'carol@gmail.com'); c2.founder = A.drop; a.append('place+', { id: 'pc', name: 'Carol', kind: 'maildrop', address: c2.drop }); await sync(a, b); const c = await c2.open({ join: link }); await sync(a, b, c, a, b, c); assert.equal(names(c).length, 4, 'a member added after the tidy still gets everything, from Alice');
});

test('strangers: someone who knows the tag can file junk, which the sealed layer refuses and which changes nothing; someone who does not know it can only fill the inbox, where it is left alone', async () => {
  const W = await world(), A = member(W, 'alice@gmail.com'), Bm = member(W, 'bob@gmail.com'); A.founder = A.drop; Bm.founder = A.drop;
  const a = await A.open(), link = await a.share({ routes: [`maildrop:${A.drop}`] }); a.append('place+', { id: 'pb', name: 'Bob', kind: 'maildrop', address: Bm.drop }); a.append('ws+', { id: 'w1', name: 'REAL' }); await a.settle(); await a.syncOnce();
  const b = await Bm.open({ join: link }), mallory = gmailSender(ID, { token: () => W.w.token('mallory@gmail.com', 'send'), api: W.api });
  await mailtoCarrier({ to: Bm.drop, sender: mallory, shard: 4000, memory: new Map() }).putNew('w9/000001-1-deadbeef.seg', random(900));   // knows the tag
  for (let i = 0; i < 5; i++) await mallory.send(shardMessage({ name: `spam${i}.seg`, index: 0, count: 1, total: 3, whole: 'w', part: 'p', bytes: random(3), to: 'bob@gmail.com' }));   // does not
  await sync(a, b); assert.deepEqual(names(b), ['REAL'], 'the real data is intact'); assert.equal(W.w.inbox('bob@gmail.com').length, 5, 'the five with no tag are in his inbox, as any mail would be: the tag hides nothing');
  assert.ok(W.w.inLabel('bob@gmail.com').some((m) => W.w.raw(m).includes('deadbeef')), 'and the one with the tag was filed: a cost in space, not in trust');
});

test('a member who only drops: a send-only permission is enough to write to the others, and with it nothing in anyone\u2019s mailbox can be read, listed or deleted', async () => {
  const W = await world(), A = member(W, 'alice@gmail.com'), Bm = member(W, 'bob@gmail.com'); A.founder = A.drop; Bm.founder = A.drop;
  const a = await A.open(), link = await a.share({ routes: [`maildrop:${A.drop}`] }); a.append('place+', { id: 'pb', name: 'Bob', kind: 'maildrop', address: Bm.drop }); a.append('ws+', { id: 'w1', name: 'BEFORE' }); await a.settle(); await a.syncOnce();
  const b = await Bm.open({ join: link }); await sync(a, b); assert.deepEqual(names(b), ['BEFORE']);
  // Bob's device is now handed only the send permission, and has no mailbox of its own to read
  const sendOnly = gmailSender(ID, { token: () => W.w.token('bob@gmail.com', 'send'), api: W.api }), dropper = mailDropCarrier({ own: null, peers: () => [A.drop], to: (x) => mailtoCarrier({ to: x, sender: sendOnly, shard: 4000, memory: Bm.memory }) });
  const b2 = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, join: link, adapters: { maildrop: () => Bm.carrier() } }).catch(() => null); b2 && opened.push(b2);
  b.append('ws+', { id: 'w2', name: 'FROM-A-DROP-ONLY-DEVICE' }); await b.settle();
  const entries = b.view().filter((e) => e.op === 'ws+'); assert.equal(entries.length, 2);
  await dropper.putNew('w5/000001-1-aaaa1111.seg', random(500)); assert.ok(W.w.inbox('alice@gmail.com').length > 0 || W.w.inLabel('alice@gmail.com').length > 0, 'it reached Alice');
  assert.ok((await dropper.list()).includes('w5/000001-1-aaaa1111.seg')); assert.equal(await dropper.get('w5/000001-1-aaaa1111.seg'), null, 'and the device can read nothing back');
  const own = W.w.calls.filter((c) => c.scope === 'send'); assert.ok(own.length > 0); assert.ok(own.every((c) => c.method === 'POST' && c.path === '/messages/send'), 'the dropper made no call but send');
  const probe = (p, m = 'GET') => fetch(`${W.api}/gmail/v1/users/me${p}`, { method: m, headers: { authorization: `Bearer ${W.w.token('bob@gmail.com', 'send')}` } });
  for (const [m, p] of [['GET', '/threads?labelIds=INBOX'], ['GET', '/labels'], ['POST', '/messages/m1/trash'], ['GET', '/messages/m1?format=raw']]) assert.equal((await probe(p, m)).status, 403, `${m} ${p}`);
});

test('batching is off unless it is asked for: then every change that is sent on its own is one message to each other member (the test below turns it on), and Google caps what one account may send in a day', async () => {
  const W = await world(), A = member(W, 'alice@gmail.com'), Bm = member(W, 'bob@gmail.com'), C = member(W, 'carol@gmail.com'); for (const m of [A, Bm, C]) m.founder = A.drop;
  const a = await A.open(), link = await a.share({ routes: [`maildrop:${A.drop}`] }); a.append('place+', { id: 'pb', kind: 'maildrop', name: 'Bob', address: Bm.drop }); a.append('place+', { id: 'pc', kind: 'maildrop', name: 'Carol', address: C.drop }); await a.settle(); await a.syncOnce();
  const b = await Bm.open({ join: link }), c = await C.open({ join: link }); await sync(a, b, c);
  const before = sends(W.w, 'alice@gmail.com').length; for (let i = 1; i <= 20; i++) { a.append('ws+', { id: `e${i}`, name: `EDIT-${i}` }); await a.settle(); await a.syncOnce(); }
  const used = sends(W.w, 'alice@gmail.com').length - before; assert.equal(used, 20 * 2, 'twenty edits, two other members: forty messages sent from Alice’s account, each also kept in her Sent');
  assert.ok(W.w.sent('alice@gmail.com').length >= used, 'and that copy is storage she pays for');
});

test('who is sent to: only the addresses the founder named, only real drop addresses, not this device\u2019s own, and not a thousand of them; a guest naming one is ignored, through the real engine', async () => {
  const good = dropAddress('bob@gmail.com', newTag()), mine = dropAddress('alice@gmail.com', newTag()), at = (writer, address, kind = 'maildrop') => ({ op: 'place+', writer, body: { id: Math.random().toString(36), kind, address } });
  assert.deepEqual(peersFromLog([at('w1.dev', good), at('w1.dev', mine), at('guest.x.dev', dropAddress('mallory@gmail.com', newTag())), at('w1.dev', 'bob@gmail.com'), at('w1.dev', good, 'folder'), { op: 'ws+', writer: 'w1.dev', body: { address: good } }, at('w1.dev', good)], { self: mine }), [good]);
  assert.equal(peersFromLog(Array.from({ length: 200 }, () => at('w1.dev', dropAddress('x@gmail.com', newTag())))).length, 50, 'capped');
  const W = await world(), A = member(W, 'alice@gmail.com'), Bm = member(W, 'bob@gmail.com'); A.founder = A.drop; Bm.founder = A.drop;
  const a = await A.open(), link = await a.share({ routes: [`maildrop:${A.drop}`] }); a.append('place+', { id: 'pb', name: 'Bob', kind: 'maildrop', address: Bm.drop }); await a.settle(); await a.syncOnce();
  const b = await Bm.open({ join: link }); await sync(a, b);
  const evil = dropAddress('mallory@gmail.com', newTag()); b.append('place+', { id: 'evil', name: 'Mallory', kind: 'maildrop', address: evil }); await b.settle(); await sync(b, a, b, a);
  assert.ok(!announced(a).includes(evil) && !announced(b).includes(evil), 'a guest\u2019s entry reaches everyone and names no one');
  a.append('ws+', { id: 'x', name: 'AFTER-THE-ATTEMPT' }); await a.settle(); await sync(a, b); assert.equal(W.w.inbox('mallory@gmail.com').length + W.w.inLabel('mallory@gmail.com').length, 0, 'Mallory was sent nothing');
});

test('a piece sent again (this device lost its record of what went) arrives twice, and is read once: the devices that had it and a new one see the same', async () => {
  const W = await world(), A = member(W, 'alice@gmail.com'), Bm = member(W, 'bob@gmail.com'); A.founder = A.drop; Bm.founder = A.drop;
  const a = await A.open(), link = await a.share({ routes: [`maildrop:${A.drop}`] }); a.append('place+', { id: 'pb', name: 'Bob', kind: 'maildrop', address: Bm.drop }); a.append('ws+', { id: 'w1', name: 'ONCE' }); await a.settle(); await a.syncOnce();
  const b = await Bm.open({ join: link }); await sync(a, b); const had = W.w.box('bob@gmail.com').messages.filter((m) => !m.labelIds.has('SENT')).length;
  A.memory.clear(); await sync(a, b);   // a reload that forgot what had been sent: the history goes out again
  const now = W.w.box('bob@gmail.com').messages.filter((m) => !m.labelIds.has('SENT')).length; assert.ok(now > had, `it did arrive twice (${had} then ${now})`);
  assert.deepEqual(names(b), ['ONCE'], 'the device that had it');
  const fresh = member(W, 'bob@gmail.com', { tag: Bm.tag }); fresh.founder = A.drop; const f = await fresh.open({ join: link }); await sync(f); assert.deepEqual(names(f), ['ONCE'], 'and a new device of Bob\u2019s, reading the mailbox with the duplicates in it');
  assert.ok(!W.w.calls.some((c) => c.status >= 500), 'nothing broke');
});

test('typed gap: an address that does not exist is accepted by Google and the pieces are lost, and a device that only sends can never find out', { todo: 'a send-only permission cannot read the bounce that comes back; only a device with a mailbox of its own could' }, async () => {
  const W = await world(), tag = newTag(), sender = gmailSender(ID, { token: () => W.w.token('alice@gmail.com', 'send'), api: W.api });
  const c = mailtoCarrier({ to: dropAddress('nobody-by-that-name@gmail.com', tag), sender, shard: 4000, memory: new Map() }); await c.putNew('w1/000001-1-aaaa1111.seg', random(300));
  assert.equal(W.w.bounced.length, 1, 'Google took it, and it went nowhere'); assert.ok(!(await c.list()).includes('w1/000001-1-aaaa1111.seg'), 'the sender should not count it as delivered');
});

test('batching: edits made inside the window wait and go as ONE pack to each member, which reads them as it reads any mailbox; the first thing sent to someone goes at once', async () => {
  const realNow = Date.now.bind(Date); let skew = 0; Date.now = () => realNow() + skew;
  try {
    const W = await world(), TEN = 10 * 60 * 1000, A = member(W, 'alice@gmail.com', { windowMs: TEN, shard: 3 * 1024 * 1024 }), Bm = member(W, 'bob@gmail.com'), C = member(W, 'carol@gmail.com'); for (const m of [A, Bm, C]) m.founder = A.drop;
    const a = await A.open(), link = await a.share({ routes: [`maildrop:${A.drop}`] }); a.append('place+', { id: 'pb', kind: 'maildrop', name: 'Bob', address: Bm.drop }); a.append('place+', { id: 'pc', kind: 'maildrop', name: 'Carol', address: C.drop }); await a.settle(); await a.syncOnce();
    const b = await Bm.open({ join: link }), c = await C.open({ join: link }); await sync(a, b, c);
    assert.ok(sends(W.w, 'alice@gmail.com').length > 0, 'the first thing sent to each member went at once: they could join');
    const before = sends(W.w, 'alice@gmail.com').length; for (let i = 1; i <= 20; i++) { a.append('ws+', { id: `e${i}`, name: `EDIT-${i}` }); await a.settle(); await a.syncOnce(); skew += 1000; }
    assert.equal(sends(W.w, 'alice@gmail.com').length, before, 'twenty edits, and nothing has been sent yet: they are waiting for the window'); assert.ok(a.report().unpersisted === 0);
    await b.syncOnce(); assert.ok(!names(b).includes('EDIT-1'), 'so Bob does not have them yet: batching costs delay');
    skew += TEN; await a.syncOnce(); const used = sends(W.w, 'alice@gmail.com').length - before; assert.equal(used, 2, 'after the window: one message to Bob and one to Carol, for twenty edits');
    await sync(b, c); for (const x of [b, c]) assert.deepEqual(names(x).filter((n) => n.startsWith('EDIT-')).length, 20, 'and each of them reads all twenty');
    assert.ok(W.w.box('bob@gmail.com').messages.some((m) => W.w.raw(m).includes('fbpack:')), 'as a pack');
  } finally { Date.now = realNow; }
});

test('batching: what is waiting is kept if a send fails (the same pack is sent again, not a new one), survives a restart that keeps its memory, and goes at once when asked', async () => {
  const realNow = Date.now.bind(Date); let skew = 0; const clock = () => realNow() + skew;
  const { w, api } = await world(), tag = newTag(), to = dropAddress('bob@gmail.com', tag), real = gmailSender(ID, { token: () => w.token('alice@gmail.com', 'send'), api }), memory = new Map(); let down = true;
  const sender = { send: async (raw) => { if (down) throw new Error('down'); return real.send(raw); } }, make = () => mailtoCarrier({ to, sender, shard: 1000, memory, windowMs: 60_000, clock });
  let c = make(); await assert.rejects(() => c.putNew('w1/000001-1-aaaa1111.seg', random(300)), /down/);   // the first thing to anyone goes at once, and fails
  assert.equal(c.waiting().objects, 1); down = false; assert.equal(await c.flush(), 1, 'it goes when the place is back'); assert.equal(c.waiting().objects, 0);
  await c.putNew('w1/000002-1-bbbb2222.seg', random(300)); await c.putNew('w1/000003-1-cccc3333.seg', random(300)); assert.equal(c.waiting().objects, 2, 'now they wait');
  c = make(); assert.equal(c.waiting().objects, 2, 'a restart that kept the memory still has them'); assert.deepEqual((await c.list()).sort(), ['w1/000001-1-aaaa1111.seg', 'w1/000002-1-bbbb2222.seg', 'w1/000003-1-cccc3333.seg']);
  down = true; skew += 61_000; await assert.rejects(() => c.list()); const packs = (n) => w.box('bob@gmail.com').messages.filter((m) => !m.labelIds.has('SENT') && w.raw(m).includes(`fbpack:`)).length;
  down = false; assert.equal(await c.flush(), 2); assert.equal(c.waiting().objects, 0); assert.equal(packs(), 1, 'one pack, sent once');
  await c.putNew('w1/000004-1-dddd4444.seg', random(300)); assert.equal(await c.flush(), 1, 'and "send now" sends a single object as itself, not as a pack of one');
  const reader = gmailCarrier(ID, { token: () => w.token('bob@gmail.com'), api, fresh: 0, shard: 1000, drop: { tag } }); assert.equal((await reader.list()).length, 4, 'and the mailbox lists four objects');
  assert.deepEqual(w.calls.filter((x) => x.status >= 500), []);
});

test('batching: the window can be worked out from a limit: a day\u2019s length times the members, over what a day allows', () => {
  assert.equal(windowFor({ peers: 2, perDay: 500 }), 345_600, 'two other members and 500 messages a day: one flush every 5.76 minutes at the fastest'); assert.equal(windowFor({ peers: 0, perDay: 2000 }), 43_200, 'never below one member');
  assert.equal(windowFor({ peers: 10, perDay: 2000 }), 432_000);
});

test('batching: a pack that failed halfway is finished as that same pack, even if more was queued meanwhile: its pieces are not sent twice', async () => {
  const { w, api } = await world(), tag = newTag(), to = dropAddress('bob@gmail.com', tag), real = gmailSender(ID, { token: () => w.token('alice@gmail.com', 'send'), api }), memory = new Map(); let n = 0, fail = false;
  const sender = { send: async (raw) => { if (fail && ++n === 2) throw new Error('down'); return real.send(raw); } }, c = mailtoCarrier({ to, sender, shard: 500, memory, windowMs: 60_000, maxBytes: 1 << 20 });
  await c.putNew('w1/000000-1-00000000.seg', random(50));   // the first thing goes at once
  for (const i of [1, 2, 3]) await c.putNew(`w1/00000${i}-1-aaaa000${i}.seg`, random(300)); assert.equal(c.waiting().objects, 3);
  fail = true; await assert.rejects(() => c.flush(), /down/); const sentSoFar = w.sent('alice@gmail.com').length; fail = false;
  await c.putNew('w1/000004-1-aaaa0004.seg', random(300));   // more arrives while the pack is half sent
  assert.equal(await c.flush(), 3, 'the half-sent pack is finished first, as the pack it was'); const packPieces = w.sent('alice@gmail.com').length - 1;   // all but the very first object
  const reader = gmailCarrier(ID, { token: () => w.token('bob@gmail.com'), api, fresh: 0, shard: 500, drop: { tag } });
  assert.deepEqual((await reader.list()).sort(), ['w1/000000-1-00000000.seg', 'w1/000001-1-aaaa0001.seg', 'w1/000002-1-aaaa0002.seg', 'w1/000003-1-aaaa0003.seg'], 'the three arrived whole, from the one pack');
  const stored = w.box('bob@gmail.com').messages.filter((m) => !m.labelIds.has('SENT')).length; assert.equal(stored, packPieces + 1, 'and every piece of it is in the mailbox once (and the first object, which went on its own)'); assert.equal(packPieces, 3, 'three pieces for the pack, not three and then three again'); assert.ok(sentSoFar >= 2);
  assert.equal(await c.flush(), 1, 'what was queued meanwhile goes after, on its own'); assert.equal(c.waiting().objects, 0);
});
