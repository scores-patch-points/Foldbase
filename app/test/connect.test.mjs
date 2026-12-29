// CONNECT, THEN MERGE (connect.mjs): a code gives an empty link and nothing else; "This is mine too" needs a yes on the other device and the Foldbase password. Real engines over a real relay; browsers' direct connections stood in for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { install } from './rtc-standin.mjs';
import { openSpace, parseJoin } from '../engine.mjs';
import { readInvite } from '../keys/ins-figure/beside.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { ask } from '../keys/ins-figure/merge-auth.mjs';
import { makeConnect, GUESSES, GUESSES_DAY } from '../connect.mjs';

install();
const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), opened = [], relays = [], PW = 'made up words here';
const open = async (o = {}) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, rtc: { pollMs: 30, listenMs: 0, answerMs: 3000, callMs: 1500, waits: [0, 100, 300] }, ...o }); opened.push(s); return s; };
const made = []; test.afterEach(() => { for (const C of made.splice(0)) C.close(); for (const s of opened.splice(0)) s.close(); });   // what one test leaves looking slows the next
test.after(async () => { for (const r of relays) await r.close(); });
const relay = await startRelay({ port: 0 }); relays.push(relay); const routes = [`relay:${relay.url}`];
const sync = async (...all) => { for (let i = 0; i < 3; i++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
/** a device: its own Foldbase, and its links, each in a store of its own */
async function device(o = {}, now = () => Date.now()) {
  const main = await open(o), kept = new Map(), stores = new Map(); let state = null;
  const openLink = async (name, more = {}) => { if (!stores.has(name)) stores.set(name, { backend: B.memoryBackend(), blobBackend: B.memoryBackend() }); const { pass, ...rest } = more; return open({ name, ...stores.get(name), ...rest }); };
  const C = makeConnect({ main, openLink, routes, now, waitMs: 120_000, lookMs: 60, keep: { get: async () => state, set: async (v) => { state = JSON.parse(JSON.stringify(v)); } } });
  made.push(C); return { main, C, kept, stores };
}
async function linked(a, b, o = {}) { const shown = await a.C.show(o), took = b.C.take(shown.code, { shown: (t) => shown.reply(t).catch(() => {}) }); const [mine, theirs] = await Promise.all([shown.done, took]); return { a: mine, b: theirs, shown }; }
const titles = (s) => s.view().filter((e) => e.op === 'doc+' && e.ok).map((e) => e.body.title);
const note = async (s, title, id = 'd' + Math.random().toString(16).slice(2, 14)) => { s.append('doc+', { id, ws: 'w1', title, kind: 'note' }); s.append('blk+', { doc: id, id: 'b' + id, after: null, t: 'p', x: title + ' says this' }); await s.settle(); return id; };
/** the asked device says yes, and types a password if it has none yet */
const yes = (d, id, pw) => d.C.onAsk(id, async (q) => { d.number = q.number; if (pw && q.needsPassword) await d.C.setPassword(pw); await q.yes(); });

test('a code holds the key of an empty link: not this Foldbase\'s key, name, or any of its devices', async () => {
  const a = await device(); await note(a.main, 'private'); await a.main.share({ routes }); const shown = await a.C.show(), inv = readInvite(shown.code), j = parseJoin(inv.link);
  const mine = parseJoin(await a.main.ownLink({ routes })); assert.notEqual(j.key, mine.key); assert.notEqual(j.root, a.main.rootPub);
  const all = atob(shown.code.slice(5).replaceAll('-', '+').replaceAll('_', '/')) + JSON.stringify(j); for (const x of [a.main.rootPub, a.main.devicePub, mine.key, a.main.deviceName]) assert.ok(!all.includes(x), x);
  const thief = await open({ name: 't', join: inv.link }); assert.deepEqual(titles(thief), []); assert.equal(thief.rootPub, j.root); shown.cancel();
});
test('two devices connect, and nothing of either is shared', async () => {
  const a = await device(), b = await device(); await note(a.main, 'a private'); await note(b.main, 'b private'); const l = await linked(a, b);
  assert.equal(a.C.list().length, 1); assert.equal(b.C.list().length, 1);
  for (const [d, x] of [[a, l.a], [b, l.b]]) { const E = await d.C.engine(x.id); assert.deepEqual(titles(E), []); assert.ok(E.devicePub !== d.main.devicePub); }
  assert.notEqual(b.main.rootPub, a.main.rootPub);
});
test('a code is good once: the second device is refused, and one that kept the code cannot read the link later', async () => {
  const a = await device(), b = await device(), c = await device(), l = await linked(a, b); const link = readInvite(l.shown.code).link;
  await assert.rejects(c.C.take(l.shown.code, { shown: () => {} , waitMs: 2500 })); assert.equal(c.C.list().length, 0);
  await a.C.share(l.a.id, { doc: await note(a.main, 'for b') }); const E = await a.C.engine(l.a.id); await sync(E); assert.notEqual(JSON.parse(Buffer.from((await E.exportIdentity()).secrets.share, 'base64url').toString()).key, parseJoin(link).key, 'the link goes on under a key the code never held'); const late = await open({ name: 'late', join: link }).catch(() => null); if (late) { await sync(late); assert.ok(!titles(late).includes('for b')); }
});
test('one thing shared goes to that person only, changes with it, and can be taken back', async () => {
  const a = await device(), b = await device(), l = await linked(a, b), d = await note(a.main, 'the plan'); await note(a.main, 'not this');
  await a.C.share(l.a.id, { doc: d }); await a.C.tend(); await b.C.tend(); assert.deepEqual((await b.C.given(l.b.id)).map((x) => x.title), ['the plan']);
  await b.C.keepCopy(l.b.id); assert.deepEqual(titles(b.main), ['the plan']);
  a.main.append('blk=', { doc: d, id: 'b' + d, x: 'changed' }); await a.main.settle(); await a.C.tend(); await b.C.tend(); assert.ok((await b.C.engine(l.b.id)).view().some((e) => e.op === 'blk=' && e.body.x === 'changed'));
  await a.C.unshare(l.a.id, { doc: d }); await a.C.tend(); await b.C.tend(); assert.deepEqual(await b.C.given(l.b.id), []); assert.deepEqual(titles(b.main), ['the plan'], 'a copy kept stays');
});
test('two people given the same thing can match nothing but its words', async () => {
  const a = await device(), b = await device(), c = await device(), lb = await linked(a, b), lc = await linked(a, c), d = await note(a.main, 'same');
  for (const l of [lb, lc]) await a.C.share(l.a.id, { doc: d }); await a.C.tend(); await b.C.tend(); await c.C.tend();
  const ids = async (x, l) => { const E = await x.C.engine(l.b.id), t = JSON.stringify(E.raw().filter((e) => !['kind', 'frame'].includes(e.kind))); return { t, set: new Set(t.match(/[0-9a-f]{8,}/g)) }; };
  const one = await ids(b, lb), two = await ids(c, lc), both = [...one.set].filter((x) => two.set.has(x)); assert.deepEqual(both, []);
  for (const x of [a.main.rootPub, a.main.devicePub, a.main.devicePub.slice(0, 8), a.main.deviceName, d]) for (const o of [one, two]) assert.ok(!o.t.includes(x), x);
});
test('"This is mine too": the right password, once the other device says yes, brings the whole Foldbase; the numbers match', async () => {
  const a = await device(), b = await device(); await note(a.main, 'mine'); const l = await linked(a, b); await a.C.setPassword(PW); yes(a, l.a.id);
  let said; const r = await b.C.merge(l.b.id, { number: (n) => { said = n; }, password: async () => PW }); assert.match(said, /^\d{6}$/); assert.equal(said, a.number);
  const in_ = await open({ name: 'in', join: r.link }); await sync(in_, a.main); assert.deepEqual(titles(in_), ['mine']); assert.ok(a.main.ownNodes().includes(in_.devicePub));
  await b.C.merged(l.b.id, r, in_); await a.C.tend(); await sync(a.main, in_); assert.ok(in_.members().find((m) => m.self).mine, 'and the first device knows it by its own key');
  const later = await open({ name: 'in2', join: await in_.ownLink({ refreshable: true }) }); assert.deepEqual(titles(later), ['mine']);
});
test('no password yet: it is made when the first device says yes', async () => {
  const a = await device(), b = await device(), l = await linked(a, b); assert.equal(a.C.hasPassword(), false); yes(a, l.a.id, PW); const r = await b.C.merge(l.b.id, { password: async () => PW }); assert.ok(r.link); assert.equal(a.C.hasPassword(), true);
});
test('a wrong password brings nothing, and only so many can be tried; a no is a no', async () => {
  const a = await device(), b = await device(), l = await linked(a, b); await a.C.setPassword(PW); let tries = 0; yes(a, l.a.id);
  await assert.rejects(b.C.merge(l.b.id, { password: async () => { tries++; return 'made up words ' + tries; } }), (e) => e.code === 'TOO_MANY'); assert.equal(tries, GUESSES);
  await assert.rejects(b.C.merge(l.b.id, { password: async () => PW }), (e) => e.code === 'TOO_MANY', 'asking again does not start the count again');
  const E = await b.C.engine(l.b.id); assert.ok(!E.raw().some((e) => e.kind === 'step' && e.body.t === 'way'));
  const c = await device(), l2 = await linked(a, c); a.C.onAsk(l2.a.id, (q) => q.no()); await assert.rejects(c.C.merge(l2.b.id, { password: async () => PW }), (e) => e.code === 'NO');
});
test('the day\'s limit holds over every link', async () => {
  let t = Date.now(); const a = await device({}, () => t); await a.C.setPassword(PW); let n = 0;
  for (let i = 0; i < 3 && n <= GUESSES_DAY; i++) { const b = await device(), l = await linked(a, b); yes(a, l.a.id); await b.C.merge(l.b.id, { password: async () => { n++; return 'made up words ' + n; } }).catch(() => {}); }
  assert.equal(n, GUESSES_DAY, 'after that nobody is asked for a password');
  t += 86400e3 + 1; const b = await device(), l = await linked(a, b); yes(a, l.a.id); assert.ok((await b.C.merge(l.b.id, { password: async () => PW })).link);
});
test('nobody is asked twice for one request, and an old request played again brings nothing', async () => {
  const a = await device(), b = await device(), l = await linked(a, b); await a.C.setPassword(PW); let asked = 0; a.C.onAsk(l.a.id, async (q) => { asked++; await q.yes(); }); await b.C.merge(l.b.id, { password: async () => PW });
  const E = await b.C.engine(l.b.id), ways = () => E.raw().filter((e) => e.kind === 'step' && e.body.t === 'way').length, before = ways();
  for (const e of E.raw().filter((x) => x.kind === 'step' && ['ask', 'proof', 'want'].includes(x.body.t))) E.append('step+', { ...e.body }); await sync(E); await a.C.tend(); await sync(E); await new Promise((r) => setTimeout(r, 400)); await sync(E);
  assert.equal(ways(), before); assert.equal(asked, 1);
});
test('all of a person\'s devices are one to the person they connect with, and any of them can go on with it', async () => {
  const a = await device(), pal = await device(), lp = await linked(a, pal), b = await device(), l = await linked(a, b); await a.C.setPassword(PW); yes(a, l.a.id);
  const r = await b.C.merge(l.b.id, { password: async () => PW }), b2 = await device({ name: 'in', join: r.link }); await sync(b2.main, a.main, b2.main); await a.C.tend(); await sync(a.main, b2.main); await b2.C.tend();
  const same = b2.C.list().find((x) => x.id === lp.a.id); assert.ok(same, 'the link is there on the merged device'); const E = await b2.C.engine(same.id); assert.equal(E.devicePub, (await a.C.engine(lp.a.id)).devicePub);
  const d = await note(b2.main, 'from the second'); await b2.C.share(same.id, { doc: d }); await b2.C.tend(); await pal.C.tend(); assert.deepEqual((await pal.C.given(lp.b.id)).map((x) => x.title), ['from the second']);
  const P = await pal.C.engine(lp.b.id); assert.equal(P.members().length, 2); assert.ok(!JSON.stringify(P.raw()).includes(b2.main.devicePub.slice(0, 8)));
});
test('taking a device out moves the links to new keys, and the people at the other end go along', async () => {
  const a = await device(), pal = await device(), lp = await linked(a, pal); const was = await a.C.engine(lp.a.id), taken = await was.exportIdentity();
  await a.C.renew(); await pal.C.tend(); await a.C.tend(); await pal.C.tend(); const now = a.C.list(); assert.equal(now.length, 1); assert.notEqual(now[0].id, lp.a.id); assert.equal(pal.C.list()[0].id, now[0].id);
  await a.C.share(now[0].id, { doc: await note(a.main, 'after') }); await a.C.tend(); await pal.C.tend(); assert.deepEqual((await pal.C.given(now[0].id)).map((x) => x.title), ['after']);
  const thief = await open({ name: 'thief', adopt: taken }); await sync(thief); assert.ok(!titles(thief).includes('after'));
});
test('a device taken out cannot come back in with what it kept: not by the way it came, nor over the old link', async () => {
  const a = await device(), b = await device(); const l = await linked(a, b); await a.C.setPassword(PW); yes(a, l.a.id);
  const r = await b.C.merge(l.b.id, { password: async () => PW }), in_ = await open({ name: 'in', join: r.link }); await sync(in_, a.main); await b.C.merged(l.b.id, r, in_); await a.C.tend(); await sync(a.main, in_);
  const kept = await in_.ownLink({ refreshable: true }); await a.main.removeDevices([in_.devicePub]); await a.main.settle(); await a.C.renew(); await sync(a.main);
  await note(a.main, 'after it was lost'); await sync(a.main);
  for (const link of [r.link, kept]) { const back = await open({ name: 'back' + Math.random(), join: link }).catch(() => null); if (!back) continue; await sync(back, a.main, back, a.main); assert.ok(!titles(back).includes('after it was lost')); assert.ok(!a.main.devices().some((d) => d.pub === back.devicePub), 'and it is not let in'); }
  await sync(in_); assert.ok(!titles(in_).includes('after it was lost')); assert.ok(!a.main.ownDevices().own.includes(in_.devicePub));
});
test('a device let in by one that did not make the Foldbase is listed as the person\'s on all three', async () => {
  const a = await device(), b = await device(), l = await linked(a, b); await a.C.setPassword(PW); yes(a, l.a.id); await note(a.main, 'mine');
  const r = await b.C.merge(l.b.id, { password: async () => PW }), b2 = await device({ name: 'in', join: r.link }); await sync(b2.main, a.main); await b.C.merged(l.b.id, r, b2.main); await a.C.tend(); await sync(a.main, b2.main);
  const c = await device(), l2 = await linked(b2, c); yes(b2, l2.a.id); const r2 = await c.C.merge(l2.b.id, { password: async () => PW }), c2 = await open({ name: 'third', join: r2.link }); await sync(c2, a.main, b2.main);
  await c.C.merged(l2.b.id, r2, c2); await b2.C.tend(); await sync(b2.main, a.main);
  await a.C.tend(); await sync(a.main, b2.main, c2); assert.ok(a.main.ownDevices().own.includes(c2.devicePub)); assert.deepEqual(a.main.ownDevices().others, []); assert.deepEqual(b2.main.ownDevices().others, []);
});
test('a code scanned by two at once connects one of them at most, and gives the other nothing', async () => {
  const a = await device(), b = await device(), c = await device(); await note(a.main, 'private'); const shown = await a.C.show(), took = [b, c].map((d) => d.C.take(shown.code, { waitMs: 20_000, shown: (t) => shown.reply(t).catch(() => {}) }).then(() => true, () => false));
  const mine = await shown.done.then((r) => r, () => null), got = await Promise.all(took); assert.ok(got.filter(Boolean).length <= 1, JSON.stringify(got)); if (!mine) { assert.equal(a.C.list().length, 0); return; }
  await a.C.share(mine.id, { doc: await note(a.main, 'after') }); await a.C.tend(); for (const [i, d] of [b, c].entries()) if (!got[i]) assert.equal(d.C.list().length, 0);
});
test('a password check asked for before the person said yes is not answered', async () => {
  const a = await device(), b = await device(), l = await linked(a, b); await a.C.setPassword(PW); let asked = false; a.C.onAsk(l.a.id, () => { asked = true; });
  const E = await b.C.engine(l.b.id), A = await a.C.engine(l.a.id), at = { link: E.rootPub, asker: E.devicePub, keeper: A.devicePub }, q = await ask(PW, at), id = 'ab'.repeat(16);
  E.append('step+', { t: 'want', id, n: 'cd'.repeat(16) }); await E.settle(); await E.syncOnce(); for (let i = 0; i < 300 && !asked; i++) await new Promise((r) => setTimeout(r, 100)); assert.ok(asked);
  E.append('step+', { t: 'ask', id, i: 0, m: q.msg }); await E.settle(); await E.syncOnce(); await a.C.tend(); await a.C.tend();
  const said = A.view().filter((e) => e.op === 'step+' && A.authors(e).includes(A.devicePub)).map((e) => e.body.t); assert.ok(A.view().some((e) => e.op === 'step+' && e.body.t === 'ask'), 'it came'); assert.ok(!said.includes('answer') && !said.includes('way'), said.join());
});
test('a number the other device did not promise beforehand is refused', async () => {
  const a = await device(), b = await device(), l = await linked(a, b), A = await a.C.engine(l.a.id); let shown = null;
  const going = b.C.merge(l.b.id, { number: (n) => { shown = n; }, password: async () => PW }).then(() => 'in', (e) => e.code), want = () => A.view().find((e) => e.op === 'step+' && e.body.t === 'want');
  for (let i = 0; i < 300 && !want(); i++) { await A.syncOnce(); await new Promise((r) => setTimeout(r, 100)); }
  A.append('step+', { t: 'open', id: want().body.id, r: 'ab'.repeat(32), h: 'cd'.repeat(32), c: 'ef'.repeat(16) }); A.append('step+', { t: 'ready', id: want().body.id }); await A.settle(); await A.syncOnce(); assert.equal(await going, 'CANT'); assert.equal(shown, null);
});

/** the asked device says yes and keeps how it ended */
const yesAndHear = (d, id) => new Promise((heard) => d.C.onAsk(id, async (q) => { if (q.needsPassword) await d.C.setPassword(PW); q.outcome.then(heard); await q.yes(); }));
/** B says "This is mine too" and joins A's Foldbase. `as`: what B reports holding */
async function moved(a, b, l, as = (J) => J) {
  const r = await b.C.merge(l.b.id, { password: async () => PW });
  const J = await open({ name: 'joined-' + Math.random().toString(16).slice(2), join: r.link }); await J.settle(); await J.syncOnce();
  await b.C.merged(l.b.id, r, as(J)); return J;
}
test('the device that showed the code hears that it worked, with every record there', async () => {
  const a = await device(), b = await device(); await note(a.main, 'kept'); const l = await linked(a, b), heard = yesAndHear(a, l.a.id);
  const J = await moved(a, b, l), v = await heard;
  assert.equal(v.ok, true, JSON.stringify(v)); assert.equal(v.missing, 0); assert.ok(v.records > 0); assert.ok(titles(J).includes('kept'));
});
test('it hears "not complete" when the other device does not hold every record', async () => {
  const a = await device(), b = await device(); await note(a.main, 'kept'); const l = await linked(a, b), heard = yesAndHear(a, l.a.id);
  await moved(a, b, l, (J) => ({ syncOnce: () => J.syncOnce(), myCode: () => J.myCode(), devicePub: J.devicePub, viewAll: () => J.viewAll().slice(0, 1) })); const v = await heard;
  assert.equal(v.ok, false, JSON.stringify(v)); assert.ok(v.missing > 0);
});
test('it hears why when the other device stops', async () => {
  const a = await device(), b = await device(); const l = await linked(a, b), heard = yesAndHear(a, l.a.id);
  await assert.rejects(b.C.merge(l.b.id, { password: async () => null })); await b.C.failed(l.b.id, 'Stopped on the other device.'); const v = await heard;
  assert.deepEqual(v, { ok: false, why: 'Stopped on the other device.' });
});
test('a file is listed on the new device, not downloaded, and comes when asked for', async () => {
  const { createHash } = await import('node:crypto'), bytes = new TextEncoder().encode('made-up words '.repeat(500)), hash = createHash('sha256').update(bytes).digest('hex');
  const a = await device(), b = await device(); await a.main.share({ routes }); a.main.blobs.put(hash, bytes, 'text/plain'); a.main.append('file+', { ws: 'w1', hash, name: 'made-up.txt', size: bytes.length, type: 'text/plain', at: 'now' }); await a.main.settle(); await a.main.syncOnce();
  const l = await linked(a, b), heard = yesAndHear(a, l.a.id), J = await moved(a, b, l), v = await heard;
  assert.equal(v.ok, true, JSON.stringify(v)); assert.equal(v.unsent, 0);
  assert.equal(J.blobs.has(hash), false, 'its bytes did not come with the join'); assert.equal((J.fileStates()[hash] || {}).state, 'listed');
  assert.equal(await J.fetchFile(hash), true, 'and they come when it is opened');
});
