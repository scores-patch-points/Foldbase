// The map on the Devices page: what each route's state is worked out from, the one-line answer, and that the engine's snapshot comes from real attempts (two real relays, one killed and brought back).
import { protocolOf } from '../devmap.mjs';
import { pathOf } from '../direct.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { routeState, verdict, deviceMap, mapHtml, topHtml, bodyHtml, countWords, plainWhy, timeWords, FRESH_MS } from '../devmap.mjs';
import { routeActivity } from '../route-activity.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const NOW = 10_000_000, h = { esc: (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`), ic: () => '' };   // regex-ok: escaping our own markup
const good = (uri, at = NOW - 3000) => ({ uri, ok: true, act: { flying: 0, moving: 0, okAt: at, keptAt: at, failAt: null } });
const snap = (routes, extra = {}) => ({ shared: true, canDirect: true, directOn: false, routes, ...extra });

test('a state is only what the attempts showed', () => {
  const s = (r) => routeState(r, NOW).state;
  assert.equal(s({ uri: 'relay:https://a.test' }), 'idle');
  assert.equal(s({ uri: 'x', act: { flying: 1 } }), 'trying');
  assert.equal(s({ uri: 'x', act: { flying: 1, moving: 1 } }), 'carrying');
  assert.equal(s(good('x', NOW - 60_000)), 'ok');
  assert.equal(s(good('x', NOW - FRESH_MS - 1)), 'quiet');
  assert.equal(s({ uri: 'x', act: { okAt: NOW - 9000, failAt: NOW - 100, error: 'fetch failed' } }), 'failing');
  assert.equal(s({ uri: 'x', act: { flying: 1, okAt: NOW - 9000, failAt: NOW - 100 } }), 'failing', 'asking a dead one again does not make it look alive');
  assert.equal(s({ uri: 'x', retryIn: 7, act: { failAt: NOW } }), 'waiting');
  assert.equal(routeState({ uri: 'x', retryIn: 7 }, NOW).retryAt, NOW + 7000);
  assert.deepEqual([s({ uri: 'x', error: 'refused: Tor only' }), s({ uri: 'x', off: 'turned off' })], ['off', 'off']);
  assert.equal(plainWhy('TypeError: Failed to fetch'), 'no answer from it');
  assert.match(plainWhy('list failed: 503'), /503/);   // regex-ok: our own words
});

test('the answer counts separate providers that keep a copy and answered lately, and alarms only when nothing gets through', () => {
  const v = (routes, extra) => deviceMap(snap(routes, extra), null, NOW).verdict, n = (routes, extra) => v(routes, extra).paths;
  assert.equal(n([good('relay:https://a.one.test'), good('relay:https://b.two.test')]), 2);
  assert.equal(n([good('relay:https://a.one.test'), good('relay:https://b.one.test')]), 1, 'one provider is one thing that can fail');
  assert.equal(n([good('gdrive:abc'), good('jmap:api.fastmail.com')]), 2);
  assert.equal(n([good('relay:https://one.test'), good('nostr:wss://two.test')]), 1, 'an introducer keeps nothing');
  assert.equal(n([good('relay:https://one.test'), { ...good('mailbox:http://127.0.0.1:9'), local: true }]), 1, 'a bridge on this computer goes with it');
  assert.equal(n([good('relay:https://one.test', NOW - FRESH_MS - 1)]), 0, 'an old success does not count');
  assert.equal(n([{ uri: 'relay:https://one.test', act: { okAt: NOW - 100, keptAt: null } }]), 0, 'answering an introduction is not keeping anything');
  const dead = { uri: 'relay:https://hyphae.two.test', act: { keptAt: NOW - 5000, okAt: NOW - 5000, failAt: NOW - 100 } };
  const one = v([good('relay:https://matrix.foldbase.org'), dead]);
  assert.deepEqual([one.tone, one.paths, one.title], ['ok', 1, 'Connected through matrix.foldbase.org'], 'named by its full host, and calm');
  assert.match(one.detail, /One path so far\. Looking for another: trying hyphae\.two\.test\./);   // regex-ok: our own words
  assert.match(v([good('relay:https://one.test')]).detail, /no other place to try yet/);   // regex-ok: our own words
  assert.equal(v([dead]).tone, 'bad', 'only when nothing gets through');
  assert.equal(v([{ uri: 'relay:https://one.test' }]).title, 'Connecting\u2026');
  assert.doesNotMatch(v([dead]).title, /^No:/);   // regex-ok: our own words
  assert.equal(verdict([], { shared: false }, NOW).tone, 'off');
  assert.equal(v([dead], { directOn: true, peers: [{ id: 'abcd1234' }] }).title, 'Connected straight to Device abcd');
});

test('the McCauley rule is said from what is true: where it goes next and whether that place has it, or that there is no next yet', () => {
  const e = (routes, extra) => deviceMap(snap(routes, extra), null, NOW).escape.lines;
  const a = { ...good('relay:https://matrix.foldbase.org'), ms: 20, holds: true }, b = { ...good('relay:https://hyphae.social/relay'), ms: 90, holds: true };
  assert.deepEqual(e([b, a]), ['If matrix.foldbase.org goes quiet, next is hyphae.social, which was holding your changes when last looked.']);
  assert.match(e([a, { ...b, holds: false }])[0], /still being given/);   // regex-ok: our own words
  assert.match(e([a])[0], /no next place yet/);   // regex-ok: our own words
  assert.match(e([a, { ...good('relay:https://two.foldbase.org'), ms: 30 }])[0], /no next place yet/, 'the same provider is not a next');   // regex-ok: our own words
  assert.match(e([a, b], { filesAtRisk: 2 })[1], /2 files are still with only one provider/);   // regex-ok: our own words
  assert.equal(deviceMap({ shared: false, routes: [] }, null, NOW).escape, null);
});

test('no line to another device unless a connection to it is open', () => {
  const sync = { devices: [{ device: 'me', self: true }, { device: 'guest.abcd1234', name: 'Phone', heardAt: NOW - 1000 }] };
  const of = (extra) => deviceMap(snap([good('relay:https://a.test')], extra), sync, NOW).devices;
  assert.equal(of({})[0].link, null, 'a relay that works says nothing about a link to a device');
  assert.equal(of({ directOn: true, peers: [{ id: 'abcd1234' }] })[0].link, 'open');
  assert.equal(of({ directOn: true, dialing: { trying: ['abcd1234'], waiting: [] } })[0].link, 'trying');
  const w = of({ directOn: true, dialing: { trying: [], waiting: [{ id: 'abcd1234', next: NOW + 5000, calls: true }] } })[0];
  assert.deepEqual([w.link, w.retryAt], ['waiting', NOW + 5000]);
  const html = mapHtml(deviceMap(snap([good('relay:https://a.test')]), sync, NOW), h);
  assert.match(html, /dm-g l-none" data-k="g:devices"/);   // regex-ok: our own markup, no line to devices nothing was observed to
  assert.match(mapHtml(deviceMap(snap([], { directOn: true, peers: [{ id: 'abcd1234' }] }), sync, NOW), h), /dm-g l-ok" data-k="g:devices"/);   // regex-ok: our own markup
});

test('the map says what each route can see, groups one provider, escapes names and keeps times out of its structure', () => {
  const routes = [good('relay:https://a.one.test'), good('relay:https://b.one.test'), { uri: 'nostr:wss://<x>.test' }];
  const html = mapHtml(deviceMap(snap(routes), null, NOW), h);
  assert.match(html, /2 routes, one provider: they can fail together/);   // regex-ok: our own words
  assert.match(html, /your network address, and when and how much/);   // regex-ok: our own words
  assert.ok(!html.includes('<x>'));
  assert.equal(mapHtml(deviceMap(snap(routes), null, NOW + 1000), h), html, 'a second later nothing is redrawn');
  assert.equal(timeWords(NOW - 5000, NOW), '5 s ago'); assert.equal(timeWords(NOW + 90_000, NOW, true), 'in 2 min');
});

test('sixty nodes: a few groups, one quiet line on top, search and filter, and rows that do not move when states change', () => {
  const dead = { flying: 0, moving: 0, okAt: NOW - 60_000, keptAt: NOW - 60_000, failAt: NOW - 10, error: 'fetch failed' };
  const routes = (bad) => Array.from({ length: 30 }, (_, i) => { const uri = `relay:https://r${String(i).padStart(2, '0')}.host${i}.test`; return bad.includes(i) ? { uri, act: dead } : good(uri); });
  const sync = { devices: Array.from({ length: 30 }, (_, i) => ({ device: `${String(i).padStart(8, '0')}`, name: `Node ${String(i).padStart(2, '0')}` })) };
  const m = deviceMap(snap(routes([3, 7, 11, 19, 23])), sync, NOW);
  assert.deepEqual(m.groups.map((g) => [g.key, g.nodes.length]), [['devices', 30], ['places', 30], ['ways', 2]]);
  assert.equal(m.problems.length, 5);
  const top = topHtml(m, h);
  assert.match(top, /^<details class="dm-status ok" data-k="st"><summary>[^<]*<b>Connected \u00b7 25 routes<\/b><\/summary>/, 'one quiet line, closed');   // regex-ok: our own markup
  assert.doesNotMatch(top, /nstat|dm-attn|dm-escape|Still trying/);   // regex-ok: our own markup, no banner and no cards while routes carry
  assert.match(top, /2 more are not answering/);   // regex-ok: our own words, the reasons are behind the tap
  assert.match(countWords(m.groups[1]), /^5 failing .* 25 answering$/);   // regex-ok: our own words
  assert.match(bodyHtml(m, h, { q: 'node 07' }), /1 match</);   // regex-ok: our own words
  assert.equal(bodyHtml(m, h, { f: 'bad' }).match(/class="dm-row/g).length, 5);   // regex-ok: our own markup
  assert.equal(bodyHtml(m, h, { f: 'live' }).match(/class="dm-row/g).length, 25);   // regex-ok: our own markup
  assert.deepEqual(deviceMap(snap(routes([0, 29])), sync, NOW).groups[1].nodes.map((n) => n.k), m.groups[1].nodes.map((n) => n.k), 'the same order whatever fails');
});

test('activity: in flight, succeeded, failed, and bytes moved', async () => {
  let t = 100; const a = routeActivity({ now: () => t });
  const done = a.begin('r', 'list'); assert.deepEqual([a.of('r').flying, a.of('r').moving], [1, 0]); done(null);
  assert.deepEqual([a.of('r').flying, a.of('r').okAt, a.of('r').movedAt], [0, 100, null]);
  a.begin('r', 'list')(null, true); assert.equal(a.of('r').movedAt, null, 'asking is not carrying');
  t = 200; await a.run('r', 'putNew', async () => {}); assert.equal(a.of('r').movedAt, 200);
  t = 300; await assert.rejects(a.run('r', 'list', async () => { throw new TypeError('fetch failed'); })); assert.deepEqual([a.of('r').failAt, a.of('r').okAt], [300, 200]);
  t = 400; await a.run('r', 'drop', async () => null, { intro: true }); assert.deepEqual([a.of('r').okAt, a.of('r').keptAt], [400, 200]);
});

test('with two real relays: both answer, one is killed and shows failing, and comes back', async (t) => {
  const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
  const a = await startRelay({ port: 0 }); let b = await startRelay({ port: 0 });
  const port = Number(new URL(b.url).port), bUri = `relay:${b.url.replace('127.0.0.1', 'localhost')}`;
  const s = await openSpace({ name: 'Foldbase', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, passphrase: 'pw', iterations: 1000, syncMs: 50, retryMs: 50 });
  t.after(async () => { s.close(); await a.close(); await b.close().catch(() => {}); });
  await s.share({ routes: [`relay:${a.url}`, bUri] }); await s.settle();
  const map = () => deviceMap(s.linkMap(), s.syncMap());
  const relayB = () => map().routes.find((r) => r.uri === bUri);
  await s.syncOnce();
  assert.ok(['ok', 'carrying'].includes(relayB().state), relayB().state);
  assert.equal(map().verdict.paths, 2, 'two different host names are two providers');
  await b.close();
  for (let i = 0; i < 3; i++) { await s.syncOnce(); await new Promise((r) => setTimeout(r, 20)); }
  assert.ok(['failing', 'waiting'].includes(relayB().state), relayB().state);
  assert.ok(relayB().okAt, 'and still says when it last worked');
  assert.equal(map().verdict.paths, 1); assert.match(map().escape.lines[0], /no next place yet/);
  b = await startRelay({ port }); s.networkBack(); await s.syncOnce(); await s.syncOnce();
  assert.ok(['ok', 'carrying'].includes(relayB().state), `${relayB().state} ${relayB().why}`);
  assert.equal(map().verdict.paths, 2);
  s.append('ws+', { id: 'x', name: 'x' }); await s.settle(); await s.syncOnce(); await s.syncOnce();
  assert.match(map().escape.lines[0], /next is .* which was holding your changes/);
});

test('every route and device line says its protocol, read from the address, not from what the host is called', () => {
  assert.equal(protocolOf('relay:https://matrix.foldbase.org'), 'HTTPS relay');
  assert.equal(protocolOf('relay:http://127.0.0.1:8787'), 'HTTP relay');
  assert.equal(protocolOf('matrix:matrix.org'), 'Matrix (over HTTPS)');
  assert.equal(protocolOf('nostr:wss://nos.lol'), 'Nostr over WebSocket');
  assert.equal(protocolOf('nearby:'), 'Bluetooth');
  const m = deviceMap({ shared: true, canDirect: true, directOn: true, stun: { host: 'stun.example.test' }, routes: [{ uri: 'relay:https://matrix.foldbase.org' }], peers: [{ id: 'aaaa', path: 'turn' }], dialing: { trying: [], waiting: [] } }, { devices: [] }, Date.now());
  assert.deepEqual(m.nodes.filter((n) => !n.proto), [], 'none without one');
  assert.equal(m.nodes.find((n) => n.k === 'relay:https://matrix.foldbase.org').proto, 'HTTPS relay');
  assert.equal(m.nodes.find((n) => n.k === 'd:aaaa').proto, 'WebRTC via TURN');
  assert.equal(m.nodes.find((n) => n.k === 'stun:stun.example.test').proto, 'STUN');
  const h = { esc: (x) => String(x), ic: () => '' };
  assert.equal((mapHtml(m, h).match(/class="dm-row /g) || []).length, (mapHtml(m, h).match(/<small><span class="dm-proto">/g) || []).length, 'on every row');
});

test('what a straight link goes over comes from the connection\u2019s own report', () => {
  const stats = (a, b) => new Map([['t', { id: 't', type: 'transport', selectedCandidatePairId: 'p' }], ['p', { id: 'p', type: 'candidate-pair', localCandidateId: 'l', remoteCandidateId: 'r' }], ['l', { id: 'l', type: 'local-candidate', candidateType: a }], ['r', { id: 'r', type: 'remote-candidate', candidateType: b }]]);
  assert.equal(pathOf(stats('host', 'host')), 'local');
  assert.equal(pathOf(stats('srflx', 'host')), 'direct');
  assert.equal(pathOf(stats('host', 'relay')), 'turn');
  assert.equal(pathOf(new Map()), null);
});

test('only a real loss of sync is said aloud at the top', () => {
  const dead = { uri: 'relay:https://a.test', act: { flying: 0, moving: 0, okAt: null, keptAt: null, failAt: NOW - 10, error: 'fetch failed' } };
  assert.match(topHtml(deviceMap(snap([dead]), null, NOW), h), /^<div class="nstat bad">.*Nothing is getting through/);   // regex-ok: our own markup
});
