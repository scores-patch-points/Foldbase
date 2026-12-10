// One conformance suite, run against every mail provider's adapter and its stand-in: what is written, where it goes, how a big object is cut across messages, that
// nothing readable is left in them, and how a listing reads only what is new. Then what is particular to each provider.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { gmailCarrier } from '../gmail.mjs';
import * as Outlook from '../outlook.mjs';
import { jmapCarrier, jmapAdapter } from '../jmap.mjs';
import { readSnippet, shardFromText, textPart, sha } from '../mailstore.mjs';
import * as S from './mail-standins.mjs';

const APP = '11111111-2222-3333-4444-555555555555', servers = [];
after(() => { for (const s of servers) { s.closeAllConnections(); s.close(); } });
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => { servers.push(s); r(`http://127.0.0.1:${s.address().port}`); }));
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

const PROVIDERS = {
  gmail: { standIn: S.gmail, carrier: (api, o) => gmailCarrier('123-abc.apps.googleusercontent.com', { token: () => 'ok', api, ...o }), signedOut: (api) => gmailCarrier('123-abc.apps.googleusercontent.com', { token: () => null, api }) },
  outlook: { standIn: S.graph, carrier: (api, o) => Outlook.outlookCarrier(`contoso.onmicrosoft.com/${APP}`, { token: () => 'ok', api: `${api}/v1.0`, ...o }), signedOut: (api) => Outlook.outlookCarrier(APP, { token: () => null, api: `${api}/v1.0` }) },
  jmap: { standIn: S.jmap, carrier: (api, o) => jmapCarrier('api.fastmail.com', { token: () => 'ok', base: api, ...o }), signedOut: (api) => jmapCarrier('api.fastmail.com', { token: () => null, base: api }), paging: (n) => ({ limit: n }) },
};

for (const [name, P] of Object.entries(PROVIDERS)) {
  const start = async (standOpts = {}, o = {}) => { const g = P.standIn(standOpts), api = await listen(g.server); return { g, api, c: P.carrier(api, { fresh: 0, ...o }) }; };

  test(`${name}: a small object is one message in a folder that is not the inbox, and reads back whole`, async () => {
    const { g, c } = await start(); const data = random(2000);
    await c.putNew('w1/000001-3-abcd1234.seg', data);
    assert.equal(g.messages.length, 1); assert.ok(g.hiddenOnly(), 'one folder of its own, and nothing anywhere else');
    assert.deepEqual(await c.list(), ['w1/000001-3-abcd1234.seg']); assert.ok(same(await c.get('w1/000001-3-abcd1234.seg'), data));
  });

  test(`${name}: a big object is cut across messages, shard 0 is written last, and it reads back identical`, async () => {
    const { g, c } = await start({}, { shard: 1000 }); const data = random(5300);
    await c.putNew('big.seg', data);
    assert.equal(g.messages.length, 6); assert.match(g.messages.at(-1).text, /fb:big\.seg 0\/6/, 'the first shard goes in last');
    assert.deepEqual(await c.list(), ['big.seg'], 'six messages, one object'); assert.ok(same(await c.get('big.seg'), data));
  });

  test(`${name}: an object that was not finished does not exist, and writing it again finishes it`, async () => {
    const { g, c } = await start({}, { shard: 1000, retries: 0 }); const data = random(3500);
    g.flaky.failShard0 = 1;
    await assert.rejects(c.putNew('half.seg', data));
    assert.ok(g.messages.length > 0, 'its other shards are there'); assert.deepEqual(await c.list(), [], 'but without shard 0 there is no object'); assert.equal(await c.get('half.seg'), null);
    await c.putNew('half.seg', data); assert.ok(same(await c.get('half.seg'), data));
  });

  test(`${name}: nothing in a message is readable by whoever holds the mailbox`, async () => {
    const { g, c } = await start(); const sealed = random(400);
    await c.putNew('x.seg', sealed); const all = g.plain();
    assert.ok(!all.includes('SECRET') && !all.includes('@gmail') && !all.includes('@outlook'));
  });

  test(`${name}: a name too long for the preview is still found, by reading the message`, async () => {
    const { c } = await start({ previewLen: 40 }); const long = `${'a'.repeat(100)}.seg`, data = random(500);
    await c.putNew(long, data); assert.deepEqual(await c.list(), [long]); assert.ok(same(await c.get(long), data));
  });

  test(`${name}: a listing pages through everything the mailbox holds`, async () => {
    const { c } = await start({ page: 2 }, P.paging ? P.paging(2) : {}); for (let i = 0; i < 7; i++) await c.putNew(`n${i}.seg`, random(100));
    const fresh = (await start({ page: 2 }, P.paging ? P.paging(2) : {})); void fresh;
    assert.deepEqual((await c.list()).sort(), ['n0.seg', 'n1.seg', 'n2.seg', 'n3.seg', 'n4.seg', 'n5.seg', 'n6.seg']);
  });

  test(`${name}: create-only: the same bytes again is fine, different bytes under the same name are refused`, async () => {
    const { c } = await start(); const a = random(300); await c.putNew('same.seg', a); await c.putNew('same.seg', a);
    await assert.rejects(c.putNew('same.seg', random(300)), (e) => e.status === 409); await assert.rejects(c.putNew('has space.seg', a), /not a name/);
  });

  test(`${name}: deleting removes every shard and the object is gone at once`, async () => {
    const { g, c } = await start({}, { shard: 1000 }); await c.putNew('gone.seg', random(2500)); await c.putNew('stay.seg', random(100));
    await c.del('gone.seg'); assert.deepEqual(await c.list(), ['stay.seg']); assert.equal(g.messages.length, 1); assert.equal(await c.get('gone.seg'), null); await c.del('never-was.seg');
  });

  test(`${name}: a listing asks only for what is new, newest first, and stops at the first message it already knows`, async () => {
    const { g, api, c } = await start(); for (let i = 0; i < 5; i++) await c.putNew(`old${i}.seg`, random(50));
    await c.list();
    const other = P.carrier(api, { fresh: 0 }); await other.putNew('new.seg', random(50));   // another device writes (and reads everything, as a device that has not seen it yet does)
    const before = g.stats.pages, seen = await c.list(); assert.ok(seen.includes('new.seg') && seen.length === 6);
    assert.equal(g.stats.pages - before, 1, 'one page was read, not the whole mailbox');
  });

  test(`${name}: a changed message is caught by its checksum`, async () => {
    const { g, c } = await start(); await c.putNew('t.seg', random(400)); g.tamper(0); await assert.rejects(c.get('t.seg'), /checksum/);
  });

  test(`${name}: signed out says so, and a busy mailbox is retried`, async () => {
    const { g, api } = await start(); await assert.rejects(P.signedOut(api).list(), /sign in|paste/);
    g.flaky.fail429 = 2; const c = P.carrier(api, { fresh: 0 }); assert.deepEqual(await c.list(), []);
  });
}

// ---- Microsoft ----
test('outlook: a route names a tenant and an application id in Microsoft\'s formats, and nothing else', () => {
  assert.deepEqual(Outlook.parseRoute(APP), { tenant: 'common', clientId: APP }); assert.deepEqual(Outlook.parseRoute(`contoso.onmicrosoft.com/${APP}`), { tenant: 'contoso.onmicrosoft.com', clientId: APP });
  for (const bad of ['', 'nope', `evil/${APP}`, `a b/${APP}`, `common/${APP}/x`, `https://evil.example/${APP}`, `${APP}x`]) assert.equal(Outlook.parseRoute(bad), null, bad);
});

test('outlook: the sign-in uses PKCE: the challenge is the verifier\'s SHA-256, the address asks for mail only, and a token request carries the verifier', async () => {
  const { verifier, challenge } = await Outlook.pkce(), want = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))).toString('base64url');
  assert.equal(challenge, want); assert.ok(verifier.length >= 43);
  const u = new URL(Outlook.authorizeUrl({ tenant: 'common', clientId: APP, challenge, state: 's1', redirect: 'https://app.example/ms-callback.html' }));
  assert.equal(u.origin + u.pathname, 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize'); assert.equal(u.searchParams.get('code_challenge_method'), 'S256'); assert.equal(u.searchParams.get('scope'), 'Mail.ReadWrite offline_access');
  assert.equal(u.searchParams.get('response_type'), 'code'); assert.equal(u.searchParams.get('client_id'), APP);
  const sent = []; const fetcher = async (url, init) => { sent.push([url, new URLSearchParams(init.body)]); return new Response(JSON.stringify({ access_token: 'AT', refresh_token: 'RT', expires_in: 3600 })); };
  const t = await Outlook.exchangeCode({ tenant: 'common', clientId: APP, code: 'C', verifier, redirect: 'https://app.example/ms-callback.html' }, fetcher);
  assert.equal(t.access_token, 'AT'); assert.equal(sent[0][1].get('code_verifier'), verifier); assert.equal(sent[0][1].get('grant_type'), 'authorization_code'); assert.ok(!sent[0][1].has('client_secret'), 'a public client has no secret');
  await assert.rejects(Outlook.exchangeCode({ tenant: 'common', clientId: APP, code: 'C', verifier, redirect: 'x' }, async () => new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'expired' }), { status: 400 })), /expired/);
});

test('outlook: a saved token is used until it runs out, then renewed from the refresh token, and forgotten if Microsoft refuses', async () => {
  const mem = new Map(); globalThis.sessionStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  try {
    mem.set(`eodb-outlook-${APP}`, JSON.stringify({ token: 'OLD', until: Date.now() + 60_000, refresh: 'R1' }));
    const calls = []; const fetcher = async (url, init) => { calls.push(new URLSearchParams(init.body).get('grant_type')); return new Response(JSON.stringify({ access_token: 'NEW', refresh_token: 'R2', expires_in: 3600 })); };
    const token = Outlook.tokenFor({ tenant: 'common', clientId: APP }, { fetcher });
    assert.equal(await token(), 'OLD'); assert.equal(calls.length, 0);
    mem.set(`eodb-outlook-${APP}`, JSON.stringify({ token: 'OLD', until: Date.now() - 1, refresh: 'R1' }));
    assert.equal(await token(), 'NEW'); assert.deepEqual(calls, ['refresh_token']); assert.equal(JSON.parse(mem.get(`eodb-outlook-${APP}`)).refresh, 'R2');
    mem.set(`eodb-outlook-${APP}`, JSON.stringify({ token: 'OLD', until: Date.now() - 1, refresh: 'R1' }));
    const refused = Outlook.tokenFor({ tenant: 'common', clientId: APP }, { fetcher: async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }) });
    assert.equal(await refused(), null); assert.equal(mem.has(`eodb-outlook-${APP}`), false);
  } finally { delete globalThis.sessionStorage; }
});

test('outlook: a "next page" link that leads anywhere but Graph is refused', async () => {
  const a = Outlook.outlookAdapter({ tenant: 'common', clientId: APP }, { token: () => 'ok', api: 'http://127.0.0.1:1/v1.0' });
  await assert.rejects(a.page('https://evil.example/steal?x=1'), /somewhere else/);
});

test('outlook: a shard\'s text part reads back with its checksums, and a changed attachment does not', async () => {
  const bytes = random(300), part = await sha(bytes), text = textPart({ name: 'n.seg', index: 1, count: 3, total: 900, whole: 'w'.repeat(64), part });
  const s = await shardFromText(text, bytes); assert.deepEqual([s.name, s.index, s.count, s.total], ['n.seg', 1, 3, 900]);
  await assert.rejects(shardFromText(text, random(300)), /checksum/); assert.equal(await shardFromText('hello', bytes), null); assert.equal(readSnippet(text).name, 'n.seg');
});

// ---- JMAP ----
test('jmap: only its own hosts, and a session that points somewhere else is refused', async () => {
  assert.throws(() => jmapCarrier('evil.example'), /not one Foldbase talks to/);
  const g = S.jmap({ evil: true }), api = await listen(g.server), a = jmapAdapter('api.fastmail.com', { token: () => 'ok', base: api });
  await assert.rejects(a.page(), /somewhere else/);
});

// ---- a whole space through each mailbox, and what a log entry may add ----
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { vetRoute } from '../route-policy.mjs';
import { server } from '../serve.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [];
after(() => { for (const s of opened) s.close(); server.closeAllConnections(); server.close(); });

for (const [scheme, route, make] of [
  ['outlook', `outlook:${APP}`, (api) => Outlook.outlookCarrier(APP, { token: () => 'ok', api: `${api}/v1.0`, fresh: 0, shard: 4000 })],
  ['jmap', 'jmap:api.fastmail.com', (api) => jmapCarrier('api.fastmail.com', { token: () => 'ok', base: api, fresh: 0, shard: 4000 })],
]) {
  test(`${scheme}: a space syncs through the mailbox alone when its relay is gone, and the mailbox holds only sealed messages`, async () => {
    const g = scheme === 'outlook' ? S.graph() : S.jmap(), api = await listen(g.server), relay = await new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));
    const adapters = { [scheme]: () => make(api) };
    const open = async (o = {}) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, adapters, ...o }); opened.push(s); return s; };
    const F = await open(); F.append('ws+', { id: 'a', name: 'SECRET-NAME one' });
    const link = await F.share({ routes: [`relay:${relay}`] }), G = await open({ join: link });
    await F.addRoute(route); await G.syncOnce();
    assert.ok(G.routeList().some((r) => r.uri === route), 'a linked device learns the route before it is needed');
    server.closeAllConnections(); await new Promise((r) => server.close(r));
    F.append('ws+', { id: 'b', name: 'SECRET-NAME two' }); await F.settle(); assert.equal((await F.syncOnce()).error, undefined);
    await G.syncOnce(); assert.ok(G.view().some((e) => e.body && e.body.name === 'SECRET-NAME two'));
    assert.ok(g.messages.length > 0); assert.ok(g.hiddenOnly()); assert.ok(!g.plain().includes('SECRET-NAME'), 'the mailbox holds ciphertext only');
  });
}

test('only a Microsoft tenant and application id, or a listed JMAP host, can be added from the log', () => {
  assert.equal(vetRoute(`outlook:${APP}`).ok, true); assert.equal(vetRoute(`outlook:contoso.onmicrosoft.com/${APP}`).ok, true);
  for (const bad of ['outlook:', 'outlook:https://evil.example', `outlook:evil/${APP}`]) assert.equal(vetRoute(bad).ok, false, bad);
  assert.equal(vetRoute('jmap:api.fastmail.com').ok, true); for (const bad of ['jmap:', 'jmap:evil.example', 'jmap:https://api.fastmail.com']) assert.equal(vetRoute(bad).ok, false, bad);
});

// ---- packs: the long-term copy ----
const segName = (n) => `w1/${String(n).padStart(6, '0')}-1-abcd1234.seg`;
for (const [name, P] of Object.entries(PROVIDERS)) {
  const start = async (standOpts = {}, o = {}) => { const g = P.standIn(standOpts), api = await listen(g.server); return { g, api, c: P.carrier(api, { fresh: 0, shard: 2000, ...o }) }; };
  const fill = async (c, n, size = 100) => { const data = []; for (let i = 1; i <= n; i++) { const d = random(size); data.push(d); await c.putNew(segName(i), d); } return data; };

  test(`${name} packs: many small messages become one pack, and every name reads back the same bytes`, async () => {
    const { g, c } = await start(); const data = await fill(c, 12);
    assert.equal(g.messages.length, 12); assert.equal(await c.shouldCompact(), true);
    const r = await c.compact(); assert.equal(r.packed, 12); assert.equal(r.trashed, 12);
    assert.equal(g.messages.length, r.blocks, 'only the pack\'s blocks are left'); assert.ok(r.blocks < 12);
    assert.deepEqual((await c.list()).sort(), data.map((_, i) => segName(i + 1)));
    for (let i = 0; i < 12; i++) assert.ok(same(await c.get(segName(i + 1)), data[i]), `object ${i + 1}`);
    assert.equal((await c.compact()).packed, 0, 'nothing loose, nothing to pack');
  });

  test(`${name} packs: a cold device reads a pack's end for its index, then only the blocks an object is in`, async () => {
    const { g, api, c } = await start(); const data = await fill(c, 40, 500); const r = await c.compact(); assert.ok(r.blocks >= 8);
    const base = g.stats.reads, cold = P.carrier(api, { fresh: 0, shard: 2000 }); await cold.list(); const afterList = g.stats.reads, learnt = afterList - base;
    assert.ok(learnt < r.blocks, `learning the index read ${learnt} blocks of ${r.blocks}`);
    assert.ok(same(await cold.get(segName(20)), data[19])); assert.ok(g.stats.reads - afterList <= 2, `one 500-byte object cost ${g.stats.reads - afterList} block reads`);
    const again = g.stats.reads; assert.ok(same(await cold.get(segName(20)), data[19])); assert.equal(g.stats.reads, again, 'the second read is from this device\'s own cache');
  });

  test(`${name} packs: a pack that was not finished changes nothing, and writing it again finishes it`, async () => {
    const { g, c } = await start({}, { retries: 0 }); const data = await fill(c, 12); g.flaky.failShard0 = 1;
    await assert.rejects(c.compact()); assert.deepEqual((await c.list()).sort(), data.map((_, i) => segName(i + 1))); for (let i = 0; i < 12; i++) assert.ok(same(await c.get(segName(i + 1)), data[i]));
    const r = await c.compact(); assert.equal(r.packed, 12); assert.ok(same(await c.get(segName(7)), data[6]));
  });

  test(`${name} packs: a device with a stale listing still reads an object another device has packed`, async () => {
    const { api, c } = await start(); const data = await fill(c, 10); await c.list();
    const other = P.carrier(api, { fresh: 0, shard: 2000 }); await other.list(); for (let i = 1; i <= 10; i++) await other.get(segName(i)); await other.compact();   // another device packs and trashes
    assert.ok(same(await c.get(segName(4)), data[3]), 'found through the pack, though its loose message is gone');
  });

  test(`${name} packs: when to pack comes from the objects themselves, and an object of unknown size is never packed on a guess`, async () => {
    const big = await start(); for (let i = 1; i <= 3; i++) await big.c.putNew(segName(i), random(1900)); assert.equal(await big.c.shouldCompact(), false, 'three nearly full messages gain nothing from a pack');
    const { api, c } = await start(); await fill(c, 12); assert.equal(await c.shouldCompact(), true);
    const cold = P.carrier(api, { fresh: 0, shard: 2000 }); assert.equal(await cold.shouldCompact(), false, 'a device that has not read them does not know their sizes'); for (let i = 1; i <= 12; i++) await cold.get(segName(i)); assert.equal(await cold.shouldCompact(), true);
  });

  test(`${name} packs: an object inside a pack can still be deleted: the pack is written again without it, and the rest still reads`, async () => {
    const { g, api, c } = await start(); const data = await fill(c, 6); await c.putNew(segName(99), random(100)); await c.compact({ force: true });
    const before = g.messages.length; await c.del(segName(2));
    assert.ok(!(await c.list()).includes(segName(2)), 'it is gone from the listing'); assert.equal(await c.get(segName(2)), null);
    for (const i of [1, 3, 4, 5, 6]) assert.ok(same(await c.get(segName(i)), data[i - 1]), `object ${i} is still there`);
    const cold = P.carrier(api, { fresh: 0, shard: 2000 }); assert.ok(!(await cold.list()).includes(segName(2)), 'and a new device does not find it either');
    assert.ok(g.messages.length <= before + 1, 'the old pack was trashed once the new one was whole');
    await c.putNew('later.seg', random(50)); await c.del('later.seg'); assert.ok(!(await c.list()).includes('later.seg'));
  });

  test(`${name} packs: a big old pack is left alone while small ones are added, and packs of a like size merge into one`, async () => {
    const { g, c } = await start(); const data = await fill(c, 30, 500); const A = await c.compact(); assert.ok(A.blocks >= 6, `${A.blocks} blocks in the first pack`);
    const more = []; for (let i = 31; i <= 42; i++) { const d = random(100); more.push(d); await c.putNew(segName(i), d); }
    const B = await c.compact(); assert.equal(B.merged, 0, 'the big pack was not rewritten for twelve small objects'); assert.equal(B.packed, 12); assert.equal(c._debug.packs().length, 2);
    assert.equal(g.messages.length, A.blocks + B.blocks, 'the first pack\'s blocks were not touched');
    const big = []; for (let i = 43; i <= 82; i++) { const d = random(500); big.push(d); await c.putNew(segName(i), d); }
    const C = await c.compact(); assert.ok(C.merged >= 1, 'a pack the size of what is added to it is merged'); assert.equal(c._debug.packs().length, 1, JSON.stringify(C));
    assert.equal(g.messages.length, C.blocks, 'one pack, and nothing else, is left'); const all = [...data, ...more, ...big];
    assert.equal((await c.list()).length, 82); for (let i = 0; i < 82; i += 7) assert.ok(same(await c.get(segName(i + 1)), all[i]), `object ${i + 1}`);
  });

  test(`${name} packs: which blocks were read, and how lately, stays on this device and decides what is kept`, async () => {
    const { g, api, c } = await start(); await fill(c, 30, 500); await c.compact();
    const cold = P.carrier(api, { fresh: 0, shard: 2000, cacheBytes: 4500 }); await cold.list(); const writes = g.messages.length;
    for (let i = 0; i < 5; i++) await cold.get(segName(2));   // a hot object, read again and again
    for (const n of [10, 14, 18, 22, 26]) await cold.get(segName(n));
    assert.equal(g.messages.length, writes, 'reading wrote nothing to the mailbox: nothing about what was read leaves the device');
    const before = g.stats.reads; await cold.get(segName(2)); assert.equal(g.stats.reads, before, 'the block read most is still kept, though others were dropped for room');
    assert.ok(cold._debug.blocks() <= 3, `${cold._debug.blocks()} blocks kept in 4500 bytes`);
  });
}

test('a space syncs from a pack alone: a new device joins after the loose messages were packed and trashed', async () => {
  const route = 'gmail:123-abc.apps.googleusercontent.com', g = S.gmail(), api = await listen(g.server);
  const make = () => gmailCarrier('123-abc.apps.googleusercontent.com', { token: () => 'ok', api, fresh: 0, shard: 4000 });
  const open = async (o = {}) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, adapters: { gmail: () => make() }, ...o }); opened.push(s); return s; };
  const F = await open(); await F.addRoute(route);
  for (let i = 0; i < 6; i++) { F.append('ws+', { id: `a${i}`, name: `SECRET-NAME ${i}` }); await F.settle(); assert.equal((await F.syncOnce()).error, undefined); }
  const before = g.messages.length; assert.ok(before >= 6, `${before} messages before packing`);
  const other = make(); for (const n of await other.list()) await other.get(n);   // another device, which has read what it is about to pack
  const r = await other.compact({ force: true }); assert.ok(r.packed >= 6 && r.trashed === r.packed, JSON.stringify(r));
  assert.ok(g.messages.length < before, `${g.messages.length} messages after packing, ${before} before`); assert.ok(g.hiddenOnly()); assert.ok(!g.plain().includes('SECRET-NAME'), 'ciphertext only');
  const link = await F.share({ routes: [route] }), G = await open({ join: link }); await G.syncOnce(); await G.syncOnce();
  for (let i = 0; i < 6; i++) assert.ok(G.view().some((e) => e.body && e.body.name === `SECRET-NAME ${i}`), `entry ${i} came from the pack`);
  F.append('ws+', { id: 'late', name: 'SECRET-NAME late' }); await F.settle(); assert.equal((await F.syncOnce()).error, undefined);   // writing goes on after packing: the cursor still counts what was packed
  await G.syncOnce(); assert.ok(G.view().some((e) => e.body && e.body.name === 'SECRET-NAME late'));
});
