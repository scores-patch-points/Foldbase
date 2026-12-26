// What a device let in by a link can do to a space, and cannot: a changed program holding an ordinary link sends whatever it likes, and the maker's device goes on working.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as I from '../vendor/pharos/identity.mjs';
import * as A from '../vendor/pharos/access.mjs';
import { takesWrap, newBox } from '../keys/con-figure/pq-wrap.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
const RealDate = Date; let offset = 0;
globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])); } static now() { return RealDate.now() + offset; } };
beforeEach(() => { offset = 0; });
const opened = [], relays = [], enc = new TextEncoder();
after(async () => { for (const s of opened) { try { s.close(); } catch (e) { /* closed */ } } for (const r of relays) await r.close().catch(() => {}); globalThis.Date = RealDate; });
const relay = async () => { const r = await startRelay({ port: 0 }); relays.push(r); return `relay:${r.url}`; };
const store = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const open = async (extra = {}) => { const s = await openSpace({ name: 'limits', ...store(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
const sync = async (...all) => { for (let r = 0; r < 3; r++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
const say = (s, name) => s.append('ws+', { id: name.replaceAll(' ', '-'), name });
const counts = (s, name) => s.view().some((e) => e.op === 'ws+' && e.body.name === name && e.ok);
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const keyOf = async (S) => I.keyFromSeed(hex(await S._store.getSecret('device-seed')));
const cellOf = (S, kind) => core.entries(S._handle).find((e) => e.kind === 'kind' && e.body?.name === kind)?.body.cell || core.entries(S._handle).find((e) => e.kind === kind).cell;
/** an entry with any fields, signed by S's own key */
async function craft(S, f) {
  const h = S._handle, k = await keyOf(S), make = (x) => { const e = { v: 1, of: [], seen: [], basis: {}, at: new Date().toISOString(), by: S.writer, ...x }; e.id = core.entryId(e); return e; };
  const e = make({ cell: cellOf(S, f.kind), ...f });
  const s = make({ cell: cellOf(S, 'signature'), kind: 'signature', addr: `sig:${e.id.slice(0, 12)}`, body: { key: k.pub, ids: [e.id], sig: I.signBytes(k.priv, enc.encode(`pharos-sig/1\n${h.name}\n${e.id}`)) } });
  core.appendTo(h, S.writer + '.phr', [e, s]); return e;
}
const takeBack = (S, id) => craft(S, { kind: 'retract', cell: 'NUL·Figure', addr: `retract:${id}`, of: [id], body: { why: 'x' } });
const BAD_BOX = 'xw1.' + 'ff'.repeat(1216);
async function badBox(S) {
  const k = await keyOf(S), body = { device: k.pub, box: BAD_BOX }; body.sig = I.signBytes(k.priv, enc.encode(`eodb-box/1|${S.logName}|${body.device}|${body.box}`));
  return core.weave(S._handle, { cell: 'DEF·Figure', kind: 'box-key', addr: 'box-key:x', body });
}
async function family(extra = {}, at = store()) {
  const route = await relay(), F = await open({ ...at, ...extra }); say(F, 'start');
  const link = await F.share({ routes: [route], edit: true }), look = await F.mirrorLink(); await F.settle(); await F.syncOnce();
  return { route, F, link, look, at };
}

test('a box key nothing can be sealed to is not a box key, and is tried once', () => {
  assert.equal(takesWrap(newBox().pub), true);
  assert.equal(takesWrap(BAD_BOX), false); assert.equal(takesWrap(BAD_BOX), false);
});

test('a device that publishes a bad key stops nobody else being removed', async () => {
  const { F, link, look } = await family(), P = await open({ join: link }), V = await open({ join: look });
  await badBox(V); await sync(V, P, F);
  await F.removeDevices([P.devicePub]); say(F, 'afterwards'); await sync(F, P, V);
  assert.equal(P.report().share.removed, true); assert.equal(counts(P, 'afterwards'), false);
  assert.equal(F.devices().some((d) => d.pub === P.devicePub), false);
  assert.equal((await F.rotateKeys({ allowStranding: true })).rotated, true);
});

test('nor a link from ending, nor the maker from syncing', async () => {
  const { F, link, look } = await family({ autosync: true }), P = await open({ join: link }), V = await open({ join: look });
  await badBox(V); await sync(V, P, F);
  offset = 8 * 86400e3; say(F, 'day eight'); await F.settle();
  assert.equal((await F.syncOnce()).error, undefined);
  await sync(F, P); assert.equal(counts(P, 'day eight'), true);
});

test('a log that already holds a bad key opens, and a removal that stopped on it is finished', async () => {
  const { F, link, look, at } = await family(), P = await open({ join: link }), V = await open({ join: look }); await sync(P, V, F);
  await badBox(V); core.appendTo(F._handle, 'old.phr', core.entries(V._handle).filter((e) => e.kind === 'box-key' && e.body.box === BAD_BOX));
  // what the stopped removal left: every link and the removed device's grants taken back, no new key told of
  for (const c of core.entries(F._handle).filter((e) => e.kind === 'capability' && (e.body.subject === P.devicePub || e.body.writer === 'guest.*'))) A.revoke(F._handle, I.keyFromSeed(hex(await F._store.getSecret('root-seed'))), c.id, 'device removed');
  await F.settle(); F.close();
  const again = await open({ ...at, autosync: true }); await sync(again); say(again, 'afterwards'); await sync(again, P);
  assert.equal(counts(P, 'afterwards'), false); assert.equal(P.report().share.removed, true);
  assert.ok(await open({ join: await again.share({ edit: true }) }), 'and a new link lets people in');
});

test('an entry of any kind with no proper body is refused, and one already held is passed over', async () => {
  const { F, link, at } = await family(), G = await open({ join: link }); await sync(G, F);
  const kinds = [...new Set(core.entries(F._handle).filter((e) => e.kind === 'kind').map((e) => e.body.name))].filter((k) => !['frame', 'kind'].includes(k)), sent = [];
  for (const kind of kinds) for (const body of [null, 'x']) sent.push(await craft(G, { kind, addr: `zz:${kind}:${body}`, body }));
  const works = async (S, how) => {
    for (const [n, f] of Object.entries({ owner: () => S.owner(), ice: () => S.iceServers(), holdings: () => S.holdings(), files: () => S.fileStates(), relock: () => S.planRelock(), devices: () => S.devices(), members: () => S.members(), view: () => S.view() })) await assert.doesNotReject(async () => f(), `${n}, ${how}`);
    assert.equal((await S.syncOnce()).error, undefined, how);
  };
  await sync(G, F); await works(F, 'refused');
  const ids = new Set(sent.map((e) => e.id)); assert.equal(core.entries(F._handle).filter((e) => ids.has(e.id)).length, 0);
  core.appendTo(F._handle, 'old.phr', core.entries(G._handle).filter((e) => ids.has(e.id) || (e.kind === 'signature' && plainIds(e).some((id) => ids.has(id)))));
  await F.settle(); F.close();
  await works(await open(at), 'held');
});
const plainIds = (e) => (e.body && Array.isArray(e.body.ids) ? e.body.ids : []);

test('false grants and device keys are not taken in, however many', async () => {
  const { F, look } = await family(), V = await open({ join: look }); await sync(V, F);
  const n = core.entries(F._handle).length, g = I.generateKey(), rnd = () => hex(crypto.getRandomValues(new Uint8Array(32)));
  core.weave(V._handle, { cell: 'DEF·Pattern', kind: 'device-key', addr: 'x', body: { junk: 'J'.repeat(50_000) } });
  for (let i = 0; i < 40; i++) core.weave(V._handle, { cell: 'DEF·Pattern', kind: 'capability', addr: `c:${i}`, body: { subject: rnd(), writer: 'guest.*', scope: ['*'], rights: ['read'], from: null, until: null, grantedBy: g.pub, sig: I.signBytes(g.priv, enc.encode(`no${i}`)) } });
  for (let i = 0; i < 10; i++) core.weave(V._handle, { cell: 'DEF·Pattern', kind: 'capability', addr: 'as the maker', body: { subject: rnd(), writer: 'guest.*', scope: ['*'], rights: ['read'], from: null, until: null, grantedBy: F.rootPub, sig: rnd() + rnd() } });   // in the maker's name
  for (let i = 0; i < 10; i++) A.grantCap(V._handle, g, { subject: rnd(), writer: 'guest.*', scope: '*', rights: ['read'] });   // truly signed, by a key that holds nothing here
  const s = core.weave(V._handle, { cell: cellOf(V, 'signature'), kind: 'signature', addr: 's', body: { key: g.pub, ids: ['a'], sig: I.signBytes(g.priv, enc.encode(`pharos-sig/1\n${V.logName}\na`)) } });
  await sync(V, F);
  const bad = core.entries(F._handle).filter((e) => e.kind === 'device-key' || (e.kind === 'capability' && e.body.grantedBy === g.pub) || e.addr === 'as the maker' || e.id === s.id);
  assert.equal(bad.length, 0); assert.ok(core.entries(F._handle).length <= n + 3, 'only what the device truly signed');
});

test('what arrives before the grant it depends on waits, and is taken in when the grant comes', async () => {
  const { admission } = await import('../engine.mjs'), { gate } = await import('../vendor/pharos/gate.mjs'), { intake, quarantined } = await import('../vendor/pharos/intake.mjs');
  const { F, link } = await family(), G = await open({ join: link }); say(G, 'early'); await sync(G, F);
  const all = core.entries(G._handle), roots = { [F.rootPub]: true }, h = core.open('limits', { writer: 'new', store: core.memoryStore(), frame: false }), policy = admission(gate(h, { roots }), h, undefined, roots);
  const grants = all.filter((e) => e.kind === 'capability'), rest = all.filter((e) => e.kind !== 'capability');
  intake(h, rest, { policy }); assert.ok(quarantined(h).length > 0);
  intake(h, grants.reverse(), { policy });
  assert.deepEqual(quarantined(h), []); assert.equal(core.entries(h).length, all.length);
});

test('a guest cannot take back what the maker set, even when that has not arrived yet', async () => {
  const { F, link } = await family(), G = await open({ join: link }), P = await open({ join: link }); await sync(G, P, F);
  const places = ['wss://one.example', 'wss://two.example'].map((x) => `nostrbox:${x}#${'a'.repeat(64)}`);
  for (const uri of places) core.weave(F._handle, { cell: cellOf(F, 'locator'), kind: 'locator', addr: `locator:space:${uri}`, body: { scope: 'space', uri, caps: { added: 'shelf' } } });
  F.append('rule=', { rule: 'newDevice', value: 'read' }); F.setProfile?.({ name: 'Maker' }); F.markAdmin(P.devicePub, true); await sync(F, G, P);
  const mine = core.entries(F._handle).filter((e) => ['locator', 'rule-set', 'profile', 'device-set'].includes(e.kind) && !e.by.startsWith('guest.'));
  assert.ok(new Set(mine.map((e) => e.kind)).size >= 3);
  for (const e of mine) await takeBack(G, e.id);
  await sync(G, F, P);
  const Q = await open({ join: await F.share({ edit: true }) }); await sync(Q);   // it meets the guest's entries and the maker's in whatever order they lie
  for (const S of [F, P, Q]) {
    const gone = new Set(core.entries(S._handle).filter((e) => e.kind === 'retract').flatMap((e) => e.of));
    assert.equal(mine.some((e) => gone.has(e.id)), false); assert.equal(S.shelves().on.length, 2);
    assert.equal(S.members().find((m) => m.pub === P.devicePub).admin, true);
  }
});

test('a guest\'s word about a place moves none of the maker\'s', async () => {
  const { F, link, route } = await family(), G = await open({ join: link }); await sync(G, F);
  const tell = (uri, added) => craft(G, { kind: 'locator', addr: `locator:space:${uri}`, body: { scope: 'space', uri, caps: { added } } });
  await tell(route, 'reach'); await tell(`nostrbox:wss://not-ours.example#${'b'.repeat(64)}`, 'shelf'); await sync(G, F);
  await F.setReach('relay:https://abc.example.com');
  assert.ok(F.shareRoutes().includes(route)); assert.deepEqual(F.shelves(), { on: [], ever: false });
});

test('a link for one database writes to that one and to no other, whatever address it gives', async () => {
  const route = await relay(), F = await open();
  F.append('ws+', { id: 'open', name: 'Open' }); F.append('ws+', { id: 'pay', name: 'Payroll' }); const salaries = F.append('tb+', { id: 't-pay', ws: 'pay', name: 'Salaries' }); F.append('tb+', { id: 't-open', ws: 'open', name: 'Rota' });
  const G = await open({ join: await F.share({ routes: [route], scope: { dbs: ['open'] }, readsAll: true }) }); await sync(G, F);
  await craft(G, { kind: 'tb', addr: 'ws:open', body: { id: 't-evil', ws: 'pay', name: 'Planted' } });
  await craft(G, { kind: 'retract', cell: 'NUL·Figure', addr: 'ws:open', of: [salaries.id], body: { why: 'gone' } });
  G.append('ws=', { id: 'open', name: 'Renamed' }); G.append('rows+', { tb: 't-open', rows: [] });
  await sync(G, F);
  const v = F.view(), ok = (f) => v.some((e) => f(e) && e.ok);
  assert.equal(ok((e) => e.body.id === 't-evil'), false); assert.equal(ok((e) => e.id === salaries.id), true);
  assert.equal(ok((e) => e.op === 'ws=' && e.body.name === 'Renamed'), true, 'its own database'); assert.equal(ok((e) => e.op === 'rows+'), true, 'an address with a part made fresh');
});

test('the devices that came in by the same link are known, also after it ended', async () => {
  const { F, link } = await family({ autosync: true }), P = await open({ join: link }), Q = await open({ join: link }), other = await open({ join: await F.mirrorLink() }); await sync(P, Q, other, F);
  const same = () => F.sameLink(P.devicePub).map((d) => d.pub);
  assert.deepEqual(same(), [Q.devicePub]);
  offset = 8 * 86400e3; await sync(F, P, Q, other);
  assert.deepEqual(same(), [Q.devicePub]); assert.deepEqual(F.sameLink(other.devicePub), []);
});

test('a place whose address is no text stops nothing: refused, and passed over where a log already holds it', async () => {
  const { F, link, at } = await family(), G = await open({ join: link }); await sync(G, F);
  const sent = []; for (const uri of [7, null, {}, []]) sent.push(await craft(G, { kind: 'locator', addr: `locator:space:${JSON.stringify(uri)}`, body: { scope: 'space', uri, caps: {} } }));
  await sync(G, F);
  const ids = new Set(sent.map((e) => e.id)); assert.equal(core.entries(F._handle).some((e) => ids.has(e.id)), false);
  core.appendTo(F._handle, 'old.phr', core.entries(G._handle).filter((e) => ids.has(e.id) || (e.kind === 'signature' && plainIds(e).some((id) => ids.has(id)))));
  await F.settle(); F.close(); const again = await open(at);
  assert.equal((await again.syncOnce()).error, undefined); assert.equal(again.routeList().length, 1); again.networkSummary(); again.historyMap();
});

test('a guest cannot put back what the maker took back, and can still undo its own', async () => {
  const { F, link } = await family(), G = await open({ join: link }), P = await open({ join: link }); await sync(G, P, F);
  const put = (x) => { const uri = `nostrbox:wss://${x}.example#${'a'.repeat(64)}`; core.weave(F._handle, { cell: cellOf(F, 'locator'), kind: 'locator', addr: `locator:space:${uri}`, body: { scope: 'space', uri, caps: { added: 'shelf' } } }); };
  put('one'); put('two'); await sync(F, G, P); await F.setShelves(['wss://one.example']); await sync(F, G, P); assert.equal(P.shelves().on.length, 1);
  for (const e of core.entries(F._handle).filter((x) => x.kind === 'retract')) await takeBack(G, (await takeBack(G, (await takeBack(G, e.id)).id)).id);
  const own = say(G, 'own'); await takeBack(G, (await takeBack(G, own.id)).id);
  await sync(G, F, P);
  for (const S of [F, P]) { assert.equal(S.shelves().on.length, 1); assert.equal(counts(S, 'own'), true); }
});

test('nothing rides along with a signature, a grant or a device\'s key', async () => {
  const { F, look } = await family(), V = await open({ join: look }); await sync(V, F);
  const k = await keyOf(V), junk = 'J'.repeat(50_000), of = (kind, f) => core.entries(V._handle).find((e) => e.kind === kind && f(e.body)), had = [of('box-key', (b) => b.device === k.pub), of('capability', (b) => b.subject === k.pub), of('signature', (b) => b.key === k.pub)];
  for (const e of had) { core.weave(V._handle, { cell: e.cell, kind: e.kind, addr: 'junk', body: { ...e.body, junk } }); core.weave(V._handle, { cell: e.cell, kind: e.kind, addr: 'junk', body: e.body, basis: { junk } }); }
  await sync(V, F); assert.equal(core.entries(F._handle).some((e) => e.addr === 'junk'), false);
  const ids = Array.from({ length: 4000 }, (_, i) => i.toString(16).padStart(64, '0'));   // as many as a removal signs for at once
  const many = core.weave(V._handle, { cell: had[2].cell, kind: 'signature', addr: 'many', body: { key: k.pub, ids, sig: I.signBytes(k.priv, enc.encode(`pharos-sig/1\n${V.logName}\n${ids.join('\n')}`)) } });
  await sync(V, F); assert.ok(core.entries(F._handle).some((e) => e.id === many.id), 'a long honest signature is taken in');
});

test('the page still opens on a log that holds entries made wrong: they are passed over', async () => {
  const { default: vm } = await import('node:vm'), page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const good = [['ws+', { id: 'w', name: 'Home' }], ['tb+', { id: 't', ws: 'w', name: 'T' }]], bad = [['rows+', { tb: 't' }], ['rows+', { tb: 't', rows: 5 }], ['ws+', { id: 'x', name: { toString: 1 } }], ['cmt+', { doc: 'd', x: [{ valueOf: 1 }] }], ['blk+', { doc: 'd', h: { toString: 1 } }], ['shs=', { doc: 'd', tabs: 7 }]];
  const last = ['row+', { tb: 't', id: 'r', v: {} }], view = [...good, ['doc+', { id: 'd', ws: 'w', title: 'D' }], ...bad, last].map(([op, body], i) => ({ id: `e${i}`, seq: i, op, body, writer: 'guest.a', ok: true }));
  const cx = vm.createContext({ window: {}, ENGINE: { view: () => view }, console });
  vm.runInContext(`const LOG=[];const FONTS={};const safeBlock=(x)=>x;\n${page.slice(page.indexOf('const IDISH='), page.indexOf('/* ================= SEED'))}`, cx);
  const S = JSON.parse(vm.runInContext('refreshLog();JSON.stringify(fold())', cx));
  assert.deepEqual([S.ws.map((x) => x.name), S.docs.length, S.tb[0].r.map((r) => r.id)], [['Home', ''], 1, ['r']]);
});
