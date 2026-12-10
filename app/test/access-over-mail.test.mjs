// Adding people, taking them out, and mixing ways of connecting, when part of a network travels by mail. Real engines, a real relay, a stand-in for Gmail with several accounts (test/mail-world.mjs).
// What is tested is what we can decide here; what Google itself does is read from its documentation. See ACCESS.md for the design these tests pin and the prior art it leans on.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { gmailCarrier, gmailSender } from '../gmail.mjs';
import { newTag, dropAddress, mailtoCarrier, mailDropCarrier, peersFromLog } from '../maildrop.mjs';
import { request, invite, accept, codeOf } from '../welcome.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { mailWorld } from './mail-world.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const ID = '123-abc.apps.googleusercontent.com', opened = [], servers = [], relays = [];
after(async () => { for (const s of opened) s.close(); for (const s of servers) { s.closeAllConnections(); s.close(); } for (const r of relays) await r.close(); });
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => { servers.push(s); r(`http://127.0.0.1:${s.address().port}`); }));
const names = (sp) => sp.view().filter((e) => e.op === 'ws+').map((e) => e.body.name).sort();
const sync = async (...s) => { for (let i = 0; i < 3; i++) for (const x of s) await x.syncOnce(); };
async function world() { const w = mailWorld(), api = await listen(w.server); for (const a of ['alice@gmail.com', 'bob@gmail.com', 'carol@gmail.com', 'mallory@gmail.com']) w.box(a); return { w, api }; }
/** a device with a mailbox of its own and (unless `mail` is false) the mail route. `routesDown` names route kinds this device cannot use at all. */
function device(W, address, { founder, routesDown = [] } = {}) {
  const tag = newTag(), drop = dropAddress(address, tag), own = gmailCarrier(ID, { token: () => W.w.token(address), api: W.api, fresh: 0, shard: 4000, drop: { tag } }), sender = gmailSender(ID, { token: () => W.w.token(address), api: W.api });
  const d = { address, tag, drop, founder, space: null, memory: new Map() };
  const down = (kind) => () => { throw new Error(`this device cannot use ${kind} routes`); };
  d.carrier = () => mailDropCarrier({ own, peers: () => [...new Set([d.founder, ...(d.space ? peersFromLog(d.space.view()) : [])])].filter((a) => a && a !== drop), to: (a) => mailtoCarrier({ to: a, sender, memory: d.memory, shard: 4000 }) });
  d.open = async (x = {}) => { const adapters = { maildrop: routesDown.includes('mail') ? down('mail') : () => d.carrier(), ...(routesDown.includes('relay') ? { relay: down('relay'), http: down('relay') } : {}) }; const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, adapters, ...x }); opened.push(s); d.space = s; return s; };
  return d;
}
const mail = (to, subject, body) => `From: someone@example.invalid\r\nTo: ${to}\r\nSubject: ${subject}\r\nMessage-ID: <${Math.random().toString(36).slice(2)}@example.invalid>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${body}\r\n`;

test('an invitation sent by mail IN THE CLEAR hands the network’s key to whoever can read that mailbox: they join, and read everything', async () => {
  const W = await world(), A = device(W, 'alice@gmail.com'), Bm = device(W, 'bob@gmail.com'); A.founder = A.drop; Bm.founder = A.drop;
  const a = await A.open(), link = await a.share({ routes: [`maildrop:${A.drop}`] }); a.append('place+', { id: 'pb', kind: 'maildrop', name: 'Bob', address: Bm.drop }); a.append('ws+', { id: 'w1', name: 'PRIVATE-TO-THE-NETWORK' }); await a.settle(); await a.syncOnce();
  await gmailSender(ID, { token: () => W.w.token('alice@gmail.com'), api: W.api }).send(mail('bob@gmail.com', 'join my network', `Open this to join: ${link}`));   // the obvious way
  const seen = W.w.inbox('bob@gmail.com').map((m) => W.w.raw(m)).find((r) => r.includes('join my network')); const stolen = /Open this to join: (\S+)/.exec(seen)[1];   // regex-ok: finding a link in a test mail
  const insider = device(W, 'bob@gmail.com'); insider.drop = Bm.drop; insider.founder = A.drop;   // someone with Bob's login, at Google or not
  const own = gmailCarrier(ID, { token: () => W.w.token('bob@gmail.com'), api: W.api, fresh: 0, shard: 4000, drop: { tag: Bm.tag } });
  const spy = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, join: stolen, adapters: { maildrop: () => mailDropCarrier({ own, peers: () => [], to: () => { throw new Error('reads only'); } }) } }); opened.push(spy);
  await sync(spy); assert.ok(names(spy).includes('PRIVATE-TO-THE-NETWORK'), 'the key was in the mail, so the mailbox could be read by a device that was never invited');
});

test('the same invitation sealed to the person’s own device key is useless to the mailbox holder, and works for the person', async () => {
  const W = await world(), A = device(W, 'alice@gmail.com'), Bm = device(W, 'bob@gmail.com'); A.founder = A.drop; Bm.founder = A.drop;
  const a = await A.open(), link = await a.share({ routes: [`maildrop:${A.drop}`] }); a.append('place+', { id: 'pb', kind: 'maildrop', name: 'Bob', address: Bm.drop }); a.append('ws+', { id: 'w1', name: 'PRIVATE-TO-THE-NETWORK' }); await a.settle(); await a.syncOnce();
  const bobsDevice = await openSpace({ name: 'bob-account', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); opened.push(bobsDevice);
  const req = await request(bobsDevice, Bm.drop); assert.match(req.code, /^[a-z2-7]{4}(-[a-z2-7]{4}){3}$/, 'sixteen letters in four groups');   // regex-ok: the shape of a code
  const sealed = await invite(a, req, { link, code: req.code.toUpperCase().replaceAll('-', ' ') });   // read aloud, typed back in any case and with any gaps
  await gmailSender(ID, { token: () => W.w.token('alice@gmail.com'), api: W.api }).send(mail('bob@gmail.com', 'your invitation', sealed));
  const inBox = W.w.inbox('bob@gmail.com').map((m) => W.w.raw(m)).find((r) => r.includes('your invitation')); assert.ok(inBox && !inBox.includes(link) && !inBox.includes(link.slice(-30)), 'the mail has no part of the link in it');
  const stranger = await openSpace({ name: 'mallory', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); opened.push(stranger);
  await assert.rejects(() => accept(stranger, sealed), 'a device that was not the one asked cannot open it');
  const got = await accept(bobsDevice, sealed); assert.equal(got, link); const b = await Bm.open({ join: got }); await sync(a, b); assert.ok(names(b).includes('PRIVATE-TO-THE-NETWORK'), 'and Bob joins and reads');
});

test('a request that travelled by mail can be swapped on the way: sealing to "the key in the request" seals to whoever touched it; the code read aloud catches a swapped key and a swapped address', async () => {
  const W = await world(), A = device(W, 'alice@gmail.com'), Bm = device(W, 'bob@gmail.com'); A.founder = A.drop;
  const a = await A.open(), link = await a.share({ routes: [`maildrop:${A.drop}`] });
  const bobsDevice = await openSpace({ name: 'bob-account', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }), mallory = await openSpace({ name: 'mallory', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); opened.push(bobsDevice, mallory);
  const real = await request(bobsDevice, Bm.drop), swappedKey = { ...real, box: mallory.boxPublic }, swappedAddress = { ...real, drop: dropAddress('mallory@gmail.com', newTag()) };
  const trusting = await invite(a, swappedKey, { link, code: await codeOf(swappedKey) });   // asked only what the request says about itself: the code that matches the swapped request
  assert.equal(await accept(mallory, trusting), link, 'so Mallory has the link');
  for (const bad of [swappedKey, swappedAddress]) await assert.rejects(() => invite(a, bad, { link, code: real.code }), (e) => e.code === 'CODE_MISMATCH', 'the code Bob read aloud does not match what arrived');
  assert.notEqual(await codeOf(swappedKey), real.code); assert.notEqual(await codeOf(swappedAddress), real.code); assert.equal(await codeOf(real), real.code, 'and the real one does');
});

test('taking someone out: what they hold stays theirs, what comes after cannot be read by them even though mail still reaches them, those who stay carry on through mail, and retracting the address stops it reaching them at all', async () => {
  const W = await world(), A = device(W, 'alice@gmail.com'), Bm = device(W, 'bob@gmail.com'), C = device(W, 'carol@gmail.com'); for (const m of [A, Bm, C]) m.founder = A.drop;
  const a = await A.open(), link = await a.share({ routes: [`maildrop:${A.drop}`] }); a.append('place+', { id: 'pb', kind: 'maildrop', name: 'Bob', address: Bm.drop }); a.append('place+', { id: 'pc', kind: 'maildrop', name: 'Carol', address: C.drop });
  a.append('ws+', { id: 'w1', name: 'BEFORE' }); await a.settle(); await a.syncOnce(); const b = await Bm.open({ join: link }), c = await C.open({ join: link }); await sync(a, b, c, a, b, c);
  assert.deepEqual(names(b), ['BEFORE']); assert.deepEqual(names(c), ['BEFORE']);
  const bPub = a.devices().find((d) => d.id === b.writer.split('.')[1]).pub; await a.removeDevices([bPub]);
  a.append('ws+', { id: 'w2', name: 'AFTER-REMOVAL' }); await a.settle(); await sync(a, c, a, c); await b.syncOnce().catch(() => {});
  assert.ok(names(c).includes('AFTER-REMOVAL'), 'Carol, who stayed, has it: the new key reached her through mail'); assert.deepEqual(names(b), ['BEFORE'], 'Bob keeps what he had and cannot read what came after');
  const toBob = () => W.w.box('bob@gmail.com').messages.filter((m) => !m.labelIds.has('SENT')).length, before = toBob(); assert.ok(before > 0);
  a.append('ws+', { id: 'w3', name: 'STILL-SENT-TO-BOB' }); await a.settle(); await sync(a, c); assert.ok(toBob() > before, 'while his address is still named, pieces still go to his mailbox (sealed under a key he does not have): he can count them');
  const entry = a.view().find((e) => e.op === 'place+' && e.body.id === 'pb'); a.append('retract', { of: entry.id }); await a.settle(); await sync(a, c); const after = toBob();
  a.append('ws+', { id: 'w4', name: 'NOT-SENT-TO-BOB' }); await a.settle(); await sync(a, c); assert.equal(toBob(), after, 'once the founder has retracted his address nothing more is sent to it');
  assert.ok(names(c).includes('NOT-SENT-TO-BOB')); assert.ok(!names(b).includes('STILL-SENT-TO-BOB'));
  assert.deepEqual(peersFromLog(a.view()), [C.drop], 'the people to send to are now Carol alone');
});

test('a network whose members connect in different ways: Alice by mail only, Bob by a relay only, and Carol, who has both, carries everything between them without being asked', async () => {
  const W = await world(), relay = await startRelay({ port: 0 }); relays.push(relay);
  const C = device(W, 'carol@gmail.com'), A = device(W, 'alice@gmail.com', { routesDown: ['relay'] }), Bm = device(W, 'bob@gmail.com', { routesDown: ['mail'] }); for (const m of [A, Bm, C]) m.founder = C.drop;
  const c = await C.open(), link = await c.share({ routes: [`relay:${relay.url}`, `maildrop:${C.drop}`] }); c.append('place+', { id: 'pa', kind: 'maildrop', name: 'Alice', address: A.drop }); c.append('ws+', { id: 'w0', name: 'FROM-CAROL' }); await c.settle(); await c.syncOnce();
  const a = await A.open({ join: link }), b = await Bm.open({ join: link }); await sync(c, a, b, c, a, b);
  assert.deepEqual(names(a), ['FROM-CAROL'], 'Alice, who cannot reach the relay, has it by mail'); assert.deepEqual(names(b), ['FROM-CAROL'], 'Bob, who cannot use mail, has it by the relay');
  a.append('ws+', { id: 'w1', name: 'FROM-ALICE' }); await a.settle(); b.append('ws+', { id: 'w2', name: 'FROM-BOB' }); await b.settle(); await sync(a, b, c, a, b, c, a, b, c);
  const all = ['FROM-ALICE', 'FROM-BOB', 'FROM-CAROL']; for (const x of [a, b, c]) assert.deepEqual(names(x), all, 'each of the three has all three');
  const piece = (m) => { const x = /X-Foldbase: 1 (\S+ \d+)\//.exec(W.w.raw(m)); return x && x[1]; };   // regex-ok: a header this test wrote: the object's name and which piece of it
  const arrived = W.w.box('alice@gmail.com').messages.filter((m) => !m.labelIds.has('SENT')).map(piece).filter(Boolean), wrote = new Set(W.w.sent('alice@gmail.com').map(piece));
  assert.ok(arrived.length > 5 && wrote.size > 0); assert.ok(!arrived.some((p) => wrote.has(p)), 'nothing Alice wrote came back to her mailbox'); assert.equal(new Set(arrived).size, arrived.length, 'and no piece reached her twice, though Carol carried between two routes');
});

test('typed gap: a network with NO member who can use both ways is two networks: Alice by mail and Bob by a relay never meet, whatever they write', async () => {
  const W = await world(), relay = await startRelay({ port: 0 }); relays.push(relay);
  const A = device(W, 'alice@gmail.com', { routesDown: ['relay'] }), Bm = device(W, 'bob@gmail.com', { routesDown: ['mail'] }); A.founder = A.drop; Bm.founder = A.drop;
  const a = await A.open(), link = await a.share({ routes: [`relay:${relay.url}`, `maildrop:${A.drop}`] }); a.append('ws+', { id: 'w0', name: 'ONLY-ALICE-HAS-THIS' }); await a.settle(); await a.syncOnce();
  await assert.rejects(() => Bm.open({ join: link }), (e) => e.code === 'NOT_PUBLISHED' || e.code === 'NO_ROUTE', 'Bob cannot even join: what he can reach holds nothing');
});
