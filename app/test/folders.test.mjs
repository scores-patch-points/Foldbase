// SHARED FOLDERS (folders.mjs, FOLDER-KEYS-2026-12-30.md F1, F3 and the attacks of its second note). Real engines over a real relay. "A changed app" is this app's own engine with the lines that obey a removal taken out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { openSpace, parseJoin } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { makeFolders, isFolder } from '../folders.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), opened = [], made = [];
const relay = await startRelay({ port: 0 }), routes = [`relay:${relay.url}`];
const open = async (o = {}, how = openSpace) => { const s = await how({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...o }); opened.push(s); return s; };
test.afterEach(() => { for (const F of made.splice(0)) F.close(); for (const s of opened.splice(0)) try { s.close(); } catch (e) { /* closed */ } });
test.after(() => relay.close());
async function person(name, main = null) {
  main ||= await open(); const stores = new Map(), dropped = []; let state = null;
  const openLink = async (n, { pass, ...o } = {}) => { if (!stores.has(n)) stores.set(n, { backend: B.memoryBackend(), blobBackend: B.memoryBackend() }); return open({ name: n, ...stores.get(n), ...o }); };
  const F = makeFolders({ main, openLink, dropLink: async (n) => { dropped.push(n); }, routes, me: () => name, keep: { get: async () => state, set: async (v) => { state = JSON.parse(JSON.stringify(v)); } } }); made.push(F); await F.load();
  return { main, F, stores, dropped, state: () => state };
}
const round = async (...all) => { for (let i = 0; i < 3; i++) for (const p of all) await p.F.tend(); };
const note = async (s, title, id = 'd' + Math.random().toString(16).slice(2, 14)) => { s.append('doc+', { id, ws: 'w1', title, kind: 'note' }); s.append('blk+', { doc: id, id: 'b' + id, after: null, t: 'p', x: `${title} says this` }); await s.settle(); return id; };
const titles = async (p, id) => (await p.F.things(id)).map((x) => x.title).sort();
const add = async (p, id, title) => { const E = await p.F.engine(id); await note(E, title); await E.syncOnce().catch(() => {}); };
async function trio() { const m = await person('Mo'), a = await person('Ana'), b = await person('Bo'), f = await m.F.make('Trip'); await a.F.join(await m.F.invite(f.id)); await b.F.join(await m.F.invite(f.id)); await round(m, a, b); return { m, a, b, id: f.id }; }
const pubOf = async (p, id) => (await p.F.engine(id)).devicePub;
const allText = (E) => JSON.stringify(E.view()) + JSON.stringify(E.raw());

test('three people each write in one folder and read all of it; each is named, and one of them is its maker', async () => {
  const { m, a, b, id } = await trio(); await add(m, id, 'from Mo'); await add(a, id, 'from Ana'); await add(b, id, 'from Bo'); await round(m, a, b);
  for (const p of [m, a, b]) { assert.deepEqual(await titles(p, id), ['from Ana', 'from Bo', 'from Mo']); const who = await p.F.people(id); assert.deepEqual(who.map((x) => x.name).sort(), ['Ana', 'Bo', 'Mo']); assert.deepEqual(who.filter((x) => x.maker).map((x) => x.name), ['Mo']); }
  assert.equal(a.F.list()[0].title, 'Trip'); assert.ok(isFolder(a.F.list()[0].name));
});
test('one is taken out: nothing written after reaches them, and the two who stay lose nothing', async () => {
  const { m, a, b, id } = await trio(); await add(m, id, 'before'); await round(m, a, b); await m.F.takeOut(id, await pubOf(a, id)); await add(m, id, 'after Mo'); await round(m, b); await add(b, id, 'after Bo'); await round(m, b, a);
  assert.deepEqual(await titles(a, id), ['before']); assert.equal(a.F.list()[0].out, true); for (const p of [m, b]) assert.deepEqual(await titles(p, id), ['after Bo', 'after Mo', 'before']);
});
test('a CHANGED app that will not hear it was taken out reads nothing after, and gets nothing in', async () => {
  const from = 'if (!w) { share.removed = true; await saveShare(); clearInterval(syncState.timer); hangUp(); return false; }', hold = 'const keyMoved = () => {'; let cut = 0;   // the line that obeys a removal, and the one that sends nothing once the key has moved
  registerHooks({ load(url, ctx, next) { const r = next(url, ctx); if (!url.endsWith('engine.mjs?changed')) return r; const s = String(r.source instanceof Uint8Array ? new TextDecoder().decode(r.source) : r.source); cut = s.split(from).length + s.split(hold).length - 2; return { ...r, source: s.replace(from, 'if (!w) return false;').replace(hold, hold + ' return false;') }; } });
  const changed = (await import('../engine.mjs?changed')).openSpace; assert.equal(cut, 2, 'both lines were found and taken out');
  const { m, a, b, id } = await trio(); await add(m, id, 'before'); await round(m, a, b);
  const thief = await open({ name: 'thief', eras: { everyMs: Infinity }, rotation: { everyMs: 0 }, holdEverything: true, adopt: await (await a.F.engine(id)).exportIdentity() }, changed); await thief.syncOnce(); assert.ok(allText(thief).includes('before says this'), 'it reads while Ana may');
  await m.F.takeOut(id, await pubOf(a, id)); await add(m, id, 'secret after'); await round(m, b);
  let sent = 0; for (let i = 0; i < 4; i++) { await note(thief, 'forged ' + i); sent += ((await thief.syncOnce().catch(() => null)) || {}).published || 0; await round(m, b); }
  assert.ok(!thief.linkMap().removed, 'the changed app does go on'); assert.ok(!allText(thief).includes('secret after')); assert.ok(allText(thief).includes('forged 0'), 'and it did write'); assert.ok(sent > 0, 'and send');
  for (const p of [m, b]) { assert.deepEqual(await titles(p, id), ['before', 'secret after']); }
});
test('a way in shuts once the people asked are in: a stranger with the old invite reads nothing after', async () => {
  const m = await person('Mo'), a = await person('Ana'), f = await m.F.make('Trip'), link = await m.F.invite(f.id); await a.F.join(link); await round(m, a); await add(m, f.id, 'secret'); await round(m, a); assert.deepEqual(await titles(a, f.id), ['secret']);
  const c = await person('Stranger'); await c.F.join(link).catch(() => {}); await round(c, m, a, c); if (c.F.list().length) assert.deepEqual(await titles(c, f.id), []); assert.deepEqual((await m.F.people(f.id)).map((x) => x.name).sort(), ['Ana', 'Mo']);
});
test('look only: reads all, writes nothing', async () => {
  const m = await person('Mo'), a = await person('Ana'), f = await m.F.make('Trip'); await a.F.join(await m.F.invite(f.id, { edit: false })); await round(m, a); await add(m, f.id, 'to read'); await round(m, a);
  assert.deepEqual(await titles(a, f.id), ['to read']); await assert.rejects(a.F.copyIn(f.id, { doc: await note(a.main, 'mine') }), { code: 'VIEW' });
  try { await add(a, f.id, 'sneaked'); } catch (e) { /* refused here already */ } await round(a, m); assert.deepEqual(await titles(m, f.id), ['to read']); assert.equal((await m.F.people(f.id)).find((x) => !x.maker).edit, false);
});
test('a copy goes in and the original is not touched: later changes to either stay where they are, and deleting the original takes nothing back', async () => {
  const { m, a, b, id } = await trio(), d = await note(m.main, 'plan'), before = JSON.stringify(m.main.view()); assert.deepEqual(await m.F.copyIn(id, { doc: d }), { title: 'plan', left: [] }); assert.equal(JSON.stringify(m.main.view()), before);
  await round(m, a, b); assert.deepEqual(await titles(a, id), ['plan']);
  m.main.append('blk=', { doc: d, id: 'b' + d, x: 'changed at home' }); m.main.append('retract', { of: m.main.view().find((e) => e.op === 'doc+').id }); await m.main.settle(); await round(m, a, b); await m.F.copyIn(id, { doc: d }).catch(() => {}); await round(m, a, b);
  for (const p of [m, a, b]) { assert.deepEqual(await titles(p, id), ['plan']); assert.ok(!allText(await p.F.engine(id)).includes('changed at home')); }
});
test('the same thing again is refused, and what stopped half way is finished without doubling', async () => {
  const m = await person('Mo'), f = await m.F.make('Trip'), d = await note(m.main, 'plan'); m.main.append('blk+', { doc: d, id: 'b2', after: 'b' + d, t: 'p', x: 'second line' }); await m.main.settle();
  const E = await m.F.engine(f.id), real = E.append; let n = 0; E.append = (...x) => { if (x[0] !== 'step+' && ++n > 2) throw new Error('stopped'); return real.apply(E, x); }; await assert.rejects(m.F.copyIn(f.id, { doc: d }), /stopped/); E.append = real;
  await m.F.copyIn(f.id, { doc: d }); assert.equal(E.view().filter((e) => e.op === 'doc+').length, 1); assert.deepEqual(E.view().filter((e) => e.op === 'blk+').map((e) => e.body.x), ['plan says this', 'second line']);
  await assert.rejects(m.F.copyIn(f.id, { doc: d }), { code: 'THERE' });
});
test('a document takes its picture along; what a copy does not carry is said; a file not on this device is refused before anything is written', async () => {
  const m = await person('Mo'), f = await m.F.make('Trip'), S = m.main, d = await note(S, 'album'), h = 'ab'.repeat(32), bytes = new Uint8Array([1, 2, 3]);
  await S.blobs.put(h, bytes, 'image/png'); S.append('file+', { hash: h, name: 'sea.png', size: 3, type: 'image/png', ws: 'w1' }); S.append('blk+', { doc: d, id: 'pic', after: null, t: 'img', h }); S.append('cmt+', { doc: d, id: 'c1', x: 'between us' }); S.append('file+', { hash: 'cd'.repeat(32), name: 'far.pdf', size: 9, ws: 'w1' }); await S.settle();
  assert.deepEqual((await m.F.copyIn(f.id, { doc: d })).left, ['comments']); const E = await m.F.engine(f.id); assert.deepEqual([...E.blobs.get(h).bytes], [1, 2, 3]); assert.ok(!allText(E).includes('between us'));
  const was = E.view().length; await assert.rejects(m.F.copyIn(f.id, { file: S.view().find((e) => e.body.name === 'far.pdf').id }), { code: 'NOT_HERE' }); assert.equal(E.view().length, was);
});
test('F3: everything a person in the folder holds, searched for what was not shared: nothing. The same search on a Foldbase shared whole finds it', async () => {
  const { m, a, b, id } = await trio(), d = await note(m.main, 'shared one'), hid = await note(m.main, 'hidden one'); m.main.append('blk+', { doc: d, id: 'ref', after: null, t: 'p', x: `see ${hid} and ${m.main.rootPub}` }); await m.main.settle();
  const g = await m.F.make('Other'); await m.F.copyIn(g.id, { doc: hid }); await m.F.copyIn(id, { doc: d }); await round(m, a, b);
  const E = await a.F.engine(id), held = allText(E) + JSON.stringify(await E.exportIdentity()) + Buffer.from((await E.exportIdentity()).secrets.share, 'base64url'); assert.ok(held.includes('shared one says this'));
  const secrets = ['hidden one', hid, d, m.main.rootPub, m.main.devicePub, m.main.devicePub.slice(0, 8), g.id, 'Other']; for (const x of secrets) assert.ok(!held.includes(x), x);
  const whole = await open({ name: 'w', join: await m.main.share({ routes }) }); await whole.syncOnce(); const all = allText(whole); for (const x of ['hidden one', hid, d]) assert.ok(all.includes(x), `the search does find ${x}`);
});
test('my own devices are one person in a folder: each has it, and one goes on after the other took somebody out', async () => {
  const main = await open(), m = await person('Mo', main), two = await open({ name: 'home', join: await main.ownLink({ routes }) }); for (let i = 0; i < 3; i++) for (const s of [main, two]) { await s.settle(); await s.syncOnce(); }
  const m2 = await person('Mo', two), a = await person('Ana'), f = await m.F.make('Trip'); await main.syncOnce(); await two.syncOnce(); await round(m, m2); assert.deepEqual(m2.F.list().map((x) => [x.id, x.title, x.mine]), [[f.id, 'Trip', false]]);
  await a.F.join(await m.F.invite(f.id)); await round(m, a, m2); await add(m2, f.id, 'from the phone'); await round(m, a, m2); assert.deepEqual(await titles(a, f.id), ['from the phone']); for (const p of [a, m, m2]) assert.deepEqual((await p.F.people(f.id)).map((x) => [x.name, x.maker, x.self]).sort(), [['Ana', false, p === a], ['Mo', true, p !== a]]); await assert.rejects(m2.F.takeOut(f.id, await pubOf(a, f.id)), /device that made/); await assert.rejects(m2.F.leave(f.id), /device that made/);
  await m.F.takeOut(f.id, await pubOf(a, f.id)); await round(m2, m); await add(m2, f.id, 'phone after'); await add(m, f.id, 'desk after'); await round(m, m2, m);
  for (const p of [m, m2]) assert.deepEqual(await titles(p, f.id), ['desk after', 'from the phone', 'phone after']);
});
test('one of my devices is taken out of my Foldbase: it reads nothing after in a folder I made, my other device goes on, and a folder somebody else made is named', async () => {
  const main = await open(), link = await main.ownLink({ routes }), m = await person('Mo', main), two = await open({ name: 'home', join: link }); const both = async () => { for (let i = 0; i < 3; i++) for (const s of [main, two]) { await s.settle(); await s.syncOnce(); } }; await both();
  const m2 = await person('Mo', two), a = await person('Ana'), f = await m.F.make('Trip'), g = await a.F.make('Hers'); await m.F.join(await a.F.invite(g.id)); await both(); await round(m, m2, a); await add(m, f.id, 'before'); await round(m, m2);
  assert.deepEqual(m2.F.list().map((x) => x.title).sort(), ['Hers', 'Trip']); const stolen = await open({ name: 'stolen', eras: { everyMs: Infinity }, rotation: { everyMs: 0 }, adopt: await (await m2.F.engine(f.id)).exportIdentity() }); await stolen.syncOnce(); assert.ok(allText(stolen).includes('before says this'));
  assert.deepEqual(await m.F.renew(), ['Hers']); await add(m, f.id, 'after'); await both(); await round(m, m2); await stolen.syncOnce().catch(() => {}); assert.ok(!allText(stolen).includes('after says this')); assert.deepEqual(await titles(m2, f.id), ['after', 'before']);
});
test('only the maker adds or takes out; leaving takes the folder off this device; the maker ending it leaves the relay only the word that it ended', async () => {
  const old = new Set(relay.boxes.keys()), { m, a, b, id } = await trio(); await add(m, id, 'x'); await round(m, a, b); await assert.rejects(a.F.invite(id), { code: 'NOT_MAKER' }); await assert.rejects(a.F.takeOut(id, await pubOf(b, id)), { code: 'NOT_MAKER' });
  await b.F.leave(id); assert.deepEqual(b.F.list(), []); assert.equal(b.dropped.length, 1); const way = await (await a.F.engine(id)).exportIdentity(), look = async (name) => { const E = await open({ name, eras: { everyMs: Infinity }, rotation: { everyMs: 0 }, adopt: way }); await E.syncOnce().catch(() => {}); return E; };
  const held = () => [...relay.boxes].filter(([k]) => !old.has(k)).reduce((n, [, x]) => n + x.size, 0), had = held(); assert.ok(allText(await look('before')).includes('x says this'), 'control: a member\u2019s keys read it at the relay until then');
  await m.F.leave(id); assert.deepEqual(m.F.list(), []); const E = await look('after'); assert.ok(!allText(E).includes('x says this'), 'nothing written in it is left at the relay, for a member\u2019s keys either'); assert.equal(E.linkMap().removed, true, 'only the word that it ended is'); assert.ok(held() < had, `${held()} of ${had}`);
  await round(a); assert.deepEqual(await titles(a, id), ['x'], 'what a person has, they keep');
});
test('a copy of all of it can be kept, what others wrote included', async () => { const { m, a, id } = await trio(); await add(m, id, 'one'); await add(a, id, 'two'); await round(m, a); await a.F.keepCopy(id); assert.deepEqual(a.main.view().filter((e) => e.op === 'doc+').map((e) => e.body.title).sort(), ['one', 'two']); });
