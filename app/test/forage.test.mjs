// Foraging: a space gains the app's trusted default places by itself, every device learns them, nothing taken off comes back, nobody else can add one, and notes still cross when places are lost in turn.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { httpCarrier } from '../net.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { install } from './rtc-standin.mjs';
import { iceFor, nodeTurn } from '../turn.mjs';
import { deviceMap, mapHtml } from '../devmap.mjs';

install();
const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const cells = JSON.parse(fs.readFileSync(path.join(app, 'vendor', 'pharos', 'cells.json'), 'utf8'));
const page = fs.readFileSync(path.join(app, 'index.html'), 'utf8');
const spaces = [], relays = [];
after(async () => { for (const s of spaces) { try { s.close(); } catch (e) { /* closed */ } } for (const r of relays) await r.close().catch(() => {}); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'Foldbase', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, passphrase: 'pw', iterations: 1000, syncMs: 50, retryMs: 50, adapters, ...extra }); spaces.push(s); return s; };
const relay = async (port = 0) => { const r = await startRelay({ port }); relays.push(r); return r; };
// The relays are real and local; devices know them by public-looking names (a loopback address announced in the log is rightly refused: route-policy.mjs), and this adapter is the only thing that knows where they are.
const at = new Map();
const adapters = { relay: (uri, key) => httpCarrier(at.get(uri), { spaceKey: key }) };
const uriOf = (r) => { const uri = `relay:https://r${at.size}.host${at.size}.test`; at.set(uri, r.url); return uri; };
const uris = (s) => s.routeList().map((r) => r.uri).filter((u) => u !== 'webrtc:peers').sort();
const sync = async (...all) => { for (let i = 0; i < 3; i++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
const note = (s, id) => s.append('ws+', { id, name: id });
const has = (s, id) => s.viewAll().some((e) => e.body && e.body.id === id);
async function pair() {
  const a = await relay(), b = await relay(), c = await relay();
  const routes = [uriOf(a), uriOf(b), uriOf(c)];
  const F = await open(), link = await F.share({ routes: [routes[0]] }); await F.settle();
  const G = await open({ join: link }); await sync(F, G);
  return { F, G, routes, relays: [a, b, c] };
}

test('an existing space with one place gains every default, and the other device learns them', async () => {
  const { F, G, routes } = await pair();
  assert.deepEqual(uris(F), [routes[0]]);
  const out = await F.forage({ routes });
  assert.equal(out.added.length, 2);
  await sync(F, G);
  assert.deepEqual(uris(F), [...routes].sort());
  assert.deepEqual(uris(G), [...routes].sort(), 'learned from the log');
  assert.deepEqual(G.routeList().filter((r) => r.ok !== true).map((r) => r.error), [], 'and dialled, not refused');
  assert.equal(G.linkMap().routes.find((r) => r.uri === routes[1]).added, true, 'and is told the app added it');
  assert.deepEqual((await G.forage({ routes: [...routes, 'relay:https://only.the.guest.test'] })).added, [], 'a device that did not make the space adds nothing');
});

test('a place the person took off never comes back, not by foraging and not by making a link', async () => {
  const { F, routes } = await pair();
  await F.forage({ routes }); await F.removeRoute(routes[1]);
  await F.forage({ routes }); await F.share({ routes });
  assert.ok(!uris(F).includes(routes[1]), uris(F).join());
});

test('only the app\u2019s own list is foraged: a place another device or the log names is not taken up', async () => {
  const { F, G, routes } = await pair();
  G.announceRoute('relay:https://evil.example'); await sync(G, F);
  await F.forage({ routes: [routes[0]] });
  assert.ok(!F.linkMap().routes.some((r) => r.uri.includes('evil') && !String(r.error).startsWith('refused:')));
});

test('straight connections are turned on for your own devices, never over an explicit off, and not when not allowed or with other people', async () => {
  const r = await relay(), make = async () => { const F = await open({ rtc: {} }); await F.share({ routes: [uriOf(r)] }); return F; };
  const a = await make(); await a.forage({ direct: false }); assert.equal(a.directOn, false, 'not when the person asked for no outside services');
  await a.forage({ direct: true }); assert.equal(a.directOn, true); assert.equal(a.linkMap().directAuto, true);
  await a.forage({ direct: false }); assert.equal(a.directOn, false, 'what the app turned on it turns off again');
  const b = await make(); await b.setDirect(true); await b.setDirect(false); await b.forage({ direct: true }); assert.equal(b.directOn, false, 'off stays off');
  const c = await make(); await c.setAudience('others'); await c.forage({ direct: true }); assert.equal(c.directOn, false, 'other people would see this address');
});

test('notes still cross as places are lost one after another', async () => {
  const { F, G, routes, relays: rs } = await pair();
  await F.forage({ routes }); await sync(F, G);
  for (let i = 0; i < 2; i++) {
    await rs[i].close();
    note(F, `f${i}`); note(G, `g${i}`); await sync(F, G, F);
    assert.ok(has(G, `f${i}`) && has(F, `g${i}`), `after losing ${i + 1}`);
  }
  await relay(Number(new URL(rs[0].url).port)); F.networkBack(); await F.forage({ routes }); await F.syncOnce();
  assert.equal(F.routeList().find((x) => x.uri === routes[0]).ok, true, 'and one that comes back is used again');
});

test('a relay under a path can be added from Settings', async () => {
  const src = page.slice(page.indexOf('async function addRelay('), page.indexOf('async function relayKey('));
  const asked = [], added = [];
  const run = vm.runInNewContext(`${src};addRelay`, { document: { getElementById: () => ({ value: 'https://hyphae.social/relay/?x=1#y' }) }, URL, AbortSignal, alert: () => {}, fetch: async (u) => { asked.push(u); return { ok: true }; },
    ENGINE: { addRoute: async (u) => added.push(u) }, DEFAULT_ROUTES: [], refreshLog: () => {}, fold: () => ({}), render: () => {}, D: null });
  await run();
  assert.deepEqual([asked, added], [['https://hyphae.social/relay/health'], ['relay:https://hyphae.social/relay']]);
});

test('an instance under foldbase.org starts with more than its own relay', () => {
  const src = page.slice(page.indexOf('const FILES_ONLY='), page.indexOf('/* FORAGING'));
  const at = (origin, priv) => vm.runInNewContext(`${src};DEFAULT_ROUTES`, { window: {}, location: { origin }, onThisComputer: () => false, localStorage: { getItem: () => (priv ? 'on' : null) } });
  const got = [...at('https://matrix.foldbase.org')];
  assert.ok(got.includes('relay:https://matrix.foldbase.org') && got.includes('relay:https://hyphae.social/relay') && got.some((u) => u.startsWith('nostr:')), got.join());
  assert.ok(![...at('https://matrix.foldbase.org', true)].some((u) => u.startsWith('nostr:')));
  assert.deepEqual([...at('https://foldbase.org.evil.test')], ['relay:https://foldbase.org.evil.test']);
});

test('the node\u2019s TURN server is used with STUN when the space has none of its own, not with no outside services, and not once it has expired', () => {
  const t = { urls: ['turn:turn.example.org:3478?transport=udp'], username: '2000000000:u', credential: 'fake-secret' }, NOW = 1_900_000_000_000;
  const got = iceFor({ node: t, now: NOW });
  assert.deepEqual(got.map((s) => [].concat(s.urls)[0]), ['stun:stun.cloudflare.com:3478', t.urls[0]]);
  assert.deepEqual(iceFor({ node: t, outside: false, now: NOW }), []);
  const own = [{ urls: ['turn:mine.test:3478'] }];
  assert.equal(iceFor({ node: t, set: own, now: NOW }), own);
  assert.equal(iceFor({ node: t, now: 2_100_000_000_000 }).length, 1, 'expired: STUN alone');
  assert.equal(nodeTurn(t, NOW).expires, 2_000_000_000_000);
  assert.equal(nodeTurn({ ...t, username: 'u', expires: '2027-01-01' }, NOW).expired, true);
  assert.equal(nodeTurn({ urls: ['https://nope'] }), null);
  assert.ok(page.includes('window.EODB_ICE=(set)=>window.EODB_TURNLIB.iceFor(') && page.includes('node:window.EODB_TURN'), 'the page gives it to connections');
});

test('the map shows TURN as its own route with its host\u2019s provider, says when it has expired, and is never told the password', () => {
  const n = nodeTurn({ urls: ['turn:turn.example.org:3478'], username: '1000000000:u', credential: 'fake-secret' });
  const snap = { shared: true, canDirect: true, directOn: true, routes: [], turn: { host: n.host, expires: n.expires, expired: n.expired } };
  const m = deviceMap(snap, null), row = m.nodes.find((x) => x.k === 'turn:turn.example.org');
  assert.equal(row.providerName, 'example.org'); assert.equal(row.state, 'failing'); assert.match(row.why, /ran out on 2001-09-09/);   // regex-ok: our own words
  assert.doesNotMatch(mapHtml(m, { esc: String, ic: () => '' }), /fake-secret|1000000000:u/);   // regex-ok: the fake password
  assert.equal(deviceMap({ ...snap, turn: { ...snap.turn, expired: false, private: true } }, null).nodes.find((x) => x.k.startsWith('turn:')).state, 'off');
});

test('nothing made for others carries the TURN password: the link, the log and the engine never have it', async () => {
  globalThis.EODB_TURN = { urls: ['turn:turn.example.org:3478'], username: '2000000000:u', credential: 'fake-secret' };
  const r = await relay(), F = await open({ rtc: { ice: () => iceFor({ node: globalThis.EODB_TURN }) } }), link = await F.share({ routes: [uriOf(r)] });
  await F.forage({ routes: [uriOf(r)], direct: true }); await F.settle();
  assert.ok(!JSON.stringify([link, F.raw(), F.linkMap(), F.routeList()]).includes('fake-secret') && !String(link).includes('fake-secret'));
  delete globalThis.EODB_TURN;
});
