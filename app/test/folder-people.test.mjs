// folder-people.test.mjs: who the people in a shared folder are to the one looking (folders.mjs `claim`, `people`; pairs.mjs `vouched`). It is said in a talk and proved by the folder's own key, never written in the folder.
// Attacked: an invite passed on, somebody else's key claimed, a claim replayed from another talk or for another folder, and what the folder or the log tells whoever reads it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { makeFolders } from '../folders.mjs';
import { pairs, cleanCard } from '../pairs.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), stops = []; after(async () => { for (const s of stops.reverse()) await s(); });
const open = async (o = {}) => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...o }); stops.push(async () => s.close()); return s; };
const relay = await startRelay({ port: 0 }), routes = [`relay:${relay.url}`]; stops.push(() => relay.close());
async function person(name, main = null) {
  main ||= await open(); let kept = null; const disks = new Map(), disk = (n) => disks.get(n) || disks.set(n, { backend: B.memoryBackend(), blobBackend: B.memoryBackend() }).get(n);
  const F = makeFolders({ main, routes, me: () => name, keep: { get: async () => kept, set: async (v) => { kept = structuredClone(v); } }, openLink: async (n, { pass, ...o }) => openSpace({ name: n, cells, autosync: false, ...disk(n), ...o, passphrase: pass }), dropLink: async (n) => { disks.delete(n); } });
  const P = pairs(main, { routes: () => routes, base: () => 'https://foldbase.org/', WS: null }); stops.push(async () => { P.close(); F.close(); }); await F.load(); return { name, main, F, P };
}
const round = async (...ps) => { for (let i = 0; i < 3; i++) for (const p of ps) { await p.F.tend(); await p.P.tick(); } };
/** `a` and `b` talk; `as`: what a calls b, `ct`: a's contact for them */
async function met(a, b, as, ct) { const { link } = await a.P.invite({ name: as, me: a.name, ct }); const id = await b.P.accept(await b.P.look(link), { me: b.name }); await a.P.tick(); return id; }
/** as the screens do it (folders-ui.js fdSend, fdCome) */
async function add(m, f, talk) { const link = await m.F.invite(f), { key, g } = await m.F.claim(f, talk); await m.P.send(talk, 'a folder', { k: 'folder', link, t: 'Trip', f, by: { key, g } }); await m.P.tick(); return link; }
async function come(a, talk) { await a.P.tick(); const c = a.P.list().pairs.find((p) => p.id === talk).messages.findLast((x) => !x.mine && x.card && x.card.k === 'folder').card, r = await a.F.join(c.link); await a.P.send(talk, '', { k: 'member', ...(await a.F.claim(r.id, talk)) }); await a.P.tick(); return r.id; }
const seen = async (p, f) => (await p.F.people(f, p.P.vouched(f))).filter((x) => !x.self);
const rawOf = (S) => JSON.stringify(S.raw ? S.raw() : S.view());

const mo = await person('Mo'), ana = await person('Ana'), bo = await person('Bo'), moAna = await met(mo, ana, 'Ana from the choir', 'contact-77'), moBo = await met(mo, bo, 'Bo next door', 'contact-88');
const trip = (await mo.F.make('Trip')).id; await add(mo, trip, moAna); await come(ana, moAna); await add(mo, trip, moBo); await come(bo, moBo); await round(mo, ana, bo);

test('each person is shown as the contact they are, to the one who added them, and the maker to those who came', async () => {
  assert.deepEqual((await seen(mo, trip)).map((x) => [x.name, x.who && x.who.name, x.who && x.who.ct, x.who && x.who.asked]).sort(), [['Ana', 'Ana from the choir', 'contact-77', true], ['Bo', 'Bo next door', 'contact-88', true]]);
  const forAna = await seen(ana, trip); assert.equal(forAna.find((x) => x.maker).who.pair, moAna); assert.equal(forAna.find((x) => x.name === 'Bo').who, null, 'who Bo is to Mo is not told to Ana');
  assert.ok(!mo.P.list().pairs.some((p) => p.messages.some((m) => m.card && m.card.k === 'member')), 'the word itself is not shown as a message');
});

test('an invite passed on: whoever came in by it is not taken for the person it was for, whatever they call themselves', async () => {
  const eve = await person('Ana'), f = (await mo.F.make('Passed on')).id, link = await add(mo, f, moAna); await eve.F.join(link); await round(mo, eve);
  const L = await seen(mo, f); assert.equal(L.length, 1); assert.equal(L[0].name, 'Ana', 'it is what they call themselves'); assert.equal(L[0].who, null);
});

test('nobody can be taken for somebody else: another\u2019s key, another\u2019s word, another folder\u2019s, another talk\u2019s', async () => {
  const anaIn = await ana.F.claim(trip, moAna), boIn = await bo.F.claim(trip, moBo), other = (await bo.F.make('Other')).id, elsewhere = await bo.F.claim(other, moBo), known = (c, pair = moBo) => [{ pair, name: 'Bo', ct: '', asked: true, key: c.key, g: c.g }];
  const got = async (k) => (await mo.F.people(trip, k)).filter((x) => x.who).length;
  assert.equal(await got(known(boIn)), 1, 'control: the true one counts');
  assert.equal(await got(known(anaIn)), 0, 'Ana\u2019s word, said again by Bo'); assert.equal(await got(known({ key: anaIn.key, g: boIn.g })), 0, 'Ana\u2019s key with Bo\u2019s signature'); assert.equal(await got(known(elsewhere)), 0); assert.equal(await got(known({ key: boIn.key, g: elsewhere.g })), 0); assert.equal(await got(known(boIn, moAna)), 0);
  assert.equal(cleanCard({ k: 'member', f: trip, key: 'x', g: boIn.g }), null);
  // over the talk itself: Bo says he is Ana, after he said he is Bo
  await bo.P.send(moBo, '', { k: 'member', f: trip, key: anaIn.key, g: anaIn.g }); await round(mo, bo); const L = await seen(mo, trip); assert.equal(L.find((x) => x.name === 'Ana').who.name, 'Ana from the choir'); assert.equal(L.find((x) => x.name === 'Bo').who, null, 'he only lost his own');
  await bo.P.send(moBo, '', { k: 'member', ...boIn }); await round(mo, bo); assert.equal((await seen(mo, trip)).find((x) => x.name === 'Bo').who.name, 'Bo next door');
});

test('nothing in the folder says who anybody is to anybody, and one person has nothing in common in two folders', async () => {
  for (const p of [mo, ana, bo]) { const all = rawOf(await p.F.engine(trip)); assert.ok(all.includes('Ana'), 'control: the name she chose is there'); for (const no of ['from the choir', 'next door', 'contact-77', 'contact-88', moAna, moBo, mo.main.rootPub, ana.main.rootPub, ana.main.devicePub]) assert.ok(!all.includes(no), no); }
  const f = (await mo.F.make('Second')).id; await add(mo, f, moAna); await come(ana, moAna); await round(mo, ana);
  const one = (await seen(mo, trip)).find((x) => x.name === 'Ana'), two = (await seen(mo, f)).find((x) => x.name === 'Ana'); assert.equal(two.who.pair, one.who.pair); assert.notEqual(one.pub, two.pub); assert.ok(!rawOf(await mo.F.engine(f)).includes(one.pub));
});

test('one\u2019s other device reads the names, the contacts and the folder keys of a talk, and they outlast a change of the talk\u2019s secret', async () => {
  const two = await open({ join: await mo.main.ownLink({ routes }) }), sync = async () => { for (let i = 0; i < 4; i++) for (const s of [mo.main, two]) { await s.settle(); await s.syncOnce(); } }; await sync();
  const names = () => { const P = pairs(two, { routes: () => routes, base: () => 'https://foldbase.org/', WS: null }); stops.push(async () => P.close()); return P.list().pairs.map((p) => p.name); }; assert.deepEqual(names(), ['Someone', 'Someone'], 'not before this person says the device is theirs');
  await mo.main.verifyMember(two.devicePub, await two.myCode()); await mo.main.markMine(two.devicePub); await sync();
  const P2 = pairs(two, { routes: () => routes, base: () => 'https://foldbase.org/', WS: null }); stops.push(async () => P2.close());
  assert.deepEqual(P2.list().pairs.map((p) => [p.name, p.ct]).sort(), [['Ana from the choir', 'contact-77'], ['Bo next door', 'contact-88']]); assert.equal(P2.vouched(trip).filter((x) => x.pair === moAna).length, 1);
  await mo.P.renew(); await round(mo, ana, bo); await round(mo, ana, bo); assert.equal((await seen(mo, trip)).find((x) => x.name === 'Ana').who.name, 'Ana from the choir');
  await mo.P.contact(moAna, 'contact-99'); await mo.P.block(moAna); await mo.P.block(moAna, false); const p = mo.P.list().pairs.find((x) => x.id === moAna); assert.deepEqual([p.name, p.ct, p.blocked], ['Ana from the choir', 'contact-99', false]);
  await mo.P.rename(moAna, 'Ana'); assert.deepEqual((({ name, ct }) => [name, ct])(mo.P.list().pairs.find((x) => x.id === moAna)), ['Ana', 'contact-99']);
});

test('somebody the whole Foldbase was let into reads no name, contact or folder key of a talk', async () => {
  const m = await person('Mo'), a = await person('Ana'), id = await met(m, a, 'Ana from the choir', 'contact-77'); await m.P.contact(id, 'contact-78'); const f = (await m.F.make('T')).id; await add(m, f, id); await come(a, id); await round(m, a); const { key } = await a.F.claim(f, id);
  const held = []; const put = m.main.view().filter((e) => e.op.startsWith('dm-')); assert.ok(JSON.stringify(put).includes('from the choir') && JSON.stringify(put).includes(key), 'control: the owner reads them');
  const guest = await open({ join: await m.main.mirrorLink({ routes }) }); for (let i = 0; i < 3; i++) for (const s of [m.main, guest]) { await s.settle(); await s.syncOnce(); }
  assert.equal(guest.owner().here, false, 'control: not one of the owner\u2019s'); held.push(...guest.view().filter((e) => e.op.startsWith('dm-'))); const all = JSON.stringify(held); assert.ok(held.length >= 2, 'control: it holds the entries');
  for (const no of ['from the choir', 'contact-77', 'contact-78', key]) assert.ok(!all.includes(no), no);
});

test('a copy of the app from before this says a talk again without its name: the name stays', async () => {
  const m = await person('Mo'), a = await person('Ana'), id = await met(m, a, 'Ana from the choir', 'contact-77'), old = m.main.view().filter((e) => e.op === 'dm-pair+').at(-1).body, { who, ...rest } = old; assert.equal(old.name, 'Someone'); assert.ok(who);
  await m.main.appendSealed('dm-pair+', rest); await m.main.settle(); const p = m.P.list().pairs.find((x) => x.id === id); assert.deepEqual([p.name, p.ct], ['Ana from the choir', 'contact-77']);
});
