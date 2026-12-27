// older-foldbase.mjs: Foldbases made by an earlier version of the app, opened by this one on the same storage: nothing may be missing, and talks, codes and devices go on.
//
//   node app/e2e/older-foldbase.mjs [commit]     (c19f636 when none is named: the last published before connect, then merge; what a talk or a code from before it does is only shown against such a one)
//
// Real engines and a real relay in this process; made-up data; nothing leaves the computer.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import assert from 'node:assert/strict'; import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const NEW = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fbo-')), OLD = path.join(tmp, 'app'), at = (d, f) => import(`${d}/${f}`);
{ const cut = process.argv[2] || 'c19f636', tar = path.join(tmp, 'old.tar'); execFileSync('git', ['archive', '-o', tar, cut, 'app', 'package.json'], { cwd: path.join(NEW, '..') }); execFileSync('tar', ['xf', tar, '-C', tmp]); }
const Oe = await at(OLD, 'engine.mjs'), Ne = await at(NEW, 'engine.mjs'), Op = await at(OLD, 'pairs.mjs'), Np = await at(NEW, 'pairs.mjs'), OB = await at(OLD, 'vendor/pharos/browser-store.mjs'), { startRelay } = await at(NEW, 'relay.mjs'), One = await at(NEW, 'google-one.mjs');
const cellsOf = (d) => JSON.parse(fs.readFileSync(`${d}/vendor/pharos/cells.json`, 'utf8'));
const relay = await startRelay({ port: 0 }), R = [`relay:${relay.url}`]; const live = new Set();
const mk = () => ({ backend: OB.memoryBackend(), blobBackend: OB.memoryBackend() });
const open = async (E, dir, back, o = {}) => { const s = await E.openSpace({ name: 'home', ...back, cells: cellsOf(dir), autosync: false, ...o }); live.add(s); s.back = back; return s; };
const shut = (s) => { live.delete(s); s.close(); };
const talk = (P, s) => P.pairs(s, { routes: () => R, base: () => 'https://foldbase.org/', WS: null });
const sync = async (...a) => { for (let i = 0; i < 3; i++) for (const s of a) await s.syncOnce(); };
const canon = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : Array.isArray(v) ? v.map(canon) : v);
const facts = (s) => s.viewAll().map((e) => JSON.stringify([e.id, e.op, canon(e.body)])).sort();
let n = 0; const ok = (name, f) => { f(); n++; console.log('ok ', name); };

// --- the old app
const desk = await open(Oe, OLD, mk()); const link = await desk.share({ routes: R }); desk.append('ws+', { id: 'w1', name: 'db' });
desk.append('doc+', { id: 'd1', ws: 'w1', name: 'Plan', at: 'now' }); const bytes = crypto.getRandomValues(new Uint8Array(60000)), hash = Oe.sha(bytes); desk.blobs.put(hash, bytes, 'application/octet-stream'); desk.append('file+', { ws: 'w1', hash, name: 'a.bin', size: bytes.length, type: 'application/octet-stream' }); await desk.settle(); await desk.syncOnce();
const phone = await open(Oe, OLD, mk(), { join: await desk.deviceLink({ routes: R, name: 'My phone' }) }); await phone.settle(); await sync(phone, desk);
const friend = await open(Oe, OLD, mk(), { join: link }); await friend.settle(); friend.append('doc+', { id: 'd2', ws: 'w1', name: 'From a friend', at: 'now' }); await friend.settle(); await sync(friend, desk, phone);
const A = await open(Oe, OLD, mk()), Z = await open(Oe, OLD, mk()), pa = talk(Op, A), pz = talk(Op, Z);
const inv = await pa.invite({ name: 'Zed', me: 'Ann' }), id = await pz.accept(await pz.look(inv.link), { me: 'Zed' }); await pa.tick(); await pa.send(id, 'before'); await pa.tick(); await pz.tick(); await pz.send(id, 'answer'); await pz.tick(); await pa.tick();
const out = await pa.invite({ name: 'Later', me: 'Ann' }); await A.settle(); await Z.settle(); await pa.close?.(); await pz.close?.();
const was = new Map(); for (const [k, s] of Object.entries({ desk, phone, friend, A, Z })) { await s.settle(); was.set(k, { f: facts(s), dev: s.devices().length, own: s.ownDevices ? s.ownDevices() : null, back: s.back }); shut(s); }

// --- this app, on the same storage
const now = {}; for (const [k, w] of was) { now[k] = await open(Ne, NEW, w.back); await now[k].settle(); const have = new Set(facts(now[k])); ok(`${k}: every entry is there, word for word`, () => { const miss = w.f.filter((x) => !have.has(x)); if (miss.length) { const ids = miss.map((m) => JSON.parse(m)[0]); throw new Error('missing ' + ids); } }); ok(`${k}: the same devices`, () => assert.equal(now[k].devices().length, w.dev)); }
await sync(now.desk, now.phone, now.friend, now.desk, now.phone);
ok('the phone is still the person\'s, the friend is not', () => { const d = now.desk.ownDevices(); assert.ok(d.own.includes(now.phone.devicePub)); assert.ok(d.others.includes(now.friend.devicePub)); });
ok('the phone is on the sealed list now; the friend cannot open it', () => { assert.equal(now.phone.onOwnList(), true); assert.equal(now.friend.onOwnList(), false); });
now.phone.append('doc+', { id: 'd3', ws: 'w1', name: 'New', at: 'now' }); await now.phone.settle(); await sync(now.phone, now.desk, now.friend);
ok('and they still share', () => { for (const s of [now.desk, now.friend]) assert.ok(s.view().some((e) => e.op === 'doc+' && e.body.id === 'd3')); });
const qa = talk(Np, now.A), qz = talk(Np, now.Z), told = (q) => q.list().pairs.find((p) => p.id === id).messages.map((m) => m.x);
ok('the talk is there', () => { assert.deepEqual(told(qa), ['before', 'answer']); assert.deepEqual(told(qz), ['before', 'answer']); });
for (let i = 0; i < 3; i++) { await qa.tick(); await qz.tick(); } await qa.send(id, 'after'); await qa.tick(); await qz.tick();
ok('and goes on', () => assert.deepEqual(told(qz), ['before', 'answer', 'after']));
const late = await open(Ne, NEW, mk()), ql = talk(Np, late); await ql.accept(await ql.look(out.link), { me: 'Lee' }); await qa.tick(); ok('an invite that was out still works', () => assert.equal(qa.list().pairs.length, 2));
// both now have keys of their own: a device taken out ends its reading
const due0 = await qa.renew(); ok('somebody who has not written since they updated is named', () => assert.deepEqual(due0, ['Zed'])); await qz.send(id, 'I am back'); await qz.tick(); const due = []; for (let i = 0; i < 3; i++) { await qa.tick(); await qz.tick(); await ql.tick(); } await qa.send(id, 'new secret'); await qa.tick(); await qz.tick();
ok('a talk from before gets a new secret too', () => { assert.deepEqual(due, []); assert.equal(told(qz).at(-1), 'new secret'); });
// one side still on the old app
const Y = await open(Oe, OLD, mk()), py = talk(Op, Y), iy = await qa.invite({ name: 'Yes', me: 'Ann' }), yid = await py.accept(await py.look(iy.link), { me: 'Yes' }); await qa.tick(); await qa.send(yid, 'hello old'); await qa.tick(); await py.tick(); await py.send(yid, 'hello new'); await py.tick(); await qa.tick();
ok('this app and the published one talk', () => { assert.deepEqual(py.list().pairs[0].messages.map((m) => m.x), ['hello old', 'hello new']); assert.ok(qa.list().pairs.find((p) => p.id === yid).messages.some((m) => m.x === 'hello new')); });
const due2 = await qa.renew(); ok('and the person is told whose talk could not be renewed', () => assert.deepEqual(due2, ['Yes'])); await qa.send(yid, 'still here'); await qa.tick(); await py.tick(); ok('which goes on as before', () => assert.equal(py.list().pairs[0].messages.at(-1).x, 'still here'));
// merged into another Foldbase: everything goes along
const T = await open(Ne, NEW, mk()); await One.bringIn(T, now.A, { uid: () => crypto.randomUUID().slice(0, 8) }); await T.settle(); const qt = talk(Np, T);
ok('merged: the talks come along', () => { assert.equal(qt.list().pairs.length, 3); assert.deepEqual(qt.list().pairs.find((p) => p.id === id).messages.map((m) => m.x), qa.list().pairs.find((p) => p.id === id).messages.map((m) => m.x)); });
await qz.send(id, 'to the merged one'); await qz.tick(); await qt.tick(); ok('and go on there', () => assert.ok(qt.list().pairs.find((p) => p.id === id).messages.some((m) => m.x === 'to the merged one')));
console.log(`${n} ok`); for (const s of live) s.close(); await relay.close(); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(0);
