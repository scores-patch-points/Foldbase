// The drill for "one pipeline breaks": real engines, real relays in this process, each failure made by closing the thing that fails.
// EXPLORATORY: one machine, loopback, invented data. It says nothing about two real devices or a real outage.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
after(async () => { for (const s of opened) { try { s.close(); } catch { /* closed */ } } for (const r of relays) await r.close().catch(() => {}); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'drill', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, holdEverything: true, ...extra }); opened.push(s); return s; };
const relay = async () => { const r = await startRelay({ port: 0 }); relays.push(r); return r; };
const say = (s, name) => s.append('ws+', { id: name, name });
const has = (s, name) => s.viewAll().some((e) => e.op === 'ws+' && e.body.id === name);
const sync = async (all, rounds = 4) => { for (let i = 0; i < rounds; i++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
async function pair() {
  const one = await relay(), two = await relay(), A = await open();
  say(A, 'start');
  const link = await A.share({ routes: [`relay:${one.url}`, `relay:${two.url}`] }); await A.settle(); await sync([A]);
  return { A, link, one, two };
}

test('one relay dies: changes still cross both ways by the other', async () => {
  const { A, link, one } = await pair(); const G = await open({ join: link }); await sync([A, G]);
  await one.close();
  say(A, 'from-a'); say(G, 'from-g'); await sync([A, G]);
  assert.ok(has(G, 'from-a')); assert.ok(has(A, 'from-g'));
});

test('a new device joins while the first relay in its link is already dead', async () => {
  const { A, link, one } = await pair(); await one.close();
  const G = await open({ join: link }); await sync([A, G]);
  assert.ok(has(G, 'start'));
});

test('a place added later is used by devices that joined before it, after every earlier place dies', async () => {
  // A place learned from the log is dialed only at a public address (the SSRF guard), so the three relays get public-looking names that
  // this test's adapter sends to loopback. The guard itself stays on: the case below it shows a loopback address is still refused.
  const real = new Map(), named = async (n) => { const r = await relay(); real.set(`http://${n}.example.org`, r.url); return { r, uri: `relay:http://${n}.example.org` }; };
  const adapters = { relay: (uri, spaceKey) => N.httpCarrier(real.get(uri.slice('relay:'.length)), { spaceKey }) };
  const one = await named('one'), two = await named('two'), A = await open({ adapters }); say(A, 'start');
  const link = await A.share({ routes: [one.uri, two.uri] }); await A.settle(); await sync([A]);
  const G = await open({ adapters, join: link }); await sync([A, G]);
  const three = await named('three'); await A.addRoute(three.uri); await sync([A, G]);
  await one.r.close(); await two.r.close();
  say(A, 'after-a'); say(G, 'after-g'); await sync([A, G]);
  assert.ok(has(G, 'after-a')); assert.ok(has(A, 'after-g'));
});

test('a LOOPBACK place added later is refused by a device that only heard of it from the log', async () => {
  const { A, link } = await pair(); const G = await open({ join: link }); await sync([A, G]);
  const three = await relay(); await A.addRoute(`relay:${three.url}`); await sync([A, G]);
  assert.match(G.routeList().find((x) => x.uri === `relay:${three.url}`)?.error || '', /^refused:/);
});

test('every relay dies: a file carried by hand brings the other device up to date', async () => {
  const { A, link, one, two } = await pair(); const G = await open({ join: link }); await sync([A, G]);
  await one.close(); await two.close();
  say(A, 'by-hand'); await A.settle();
  const { blob } = await A.exportFile();
  await G.importFile(blob);
  assert.ok(has(G, 'by-hand'));
});

// The page's own default: hosted copies get every path; a copy someone else hosts, or one on this computer, is not sent to ours.
test('default routes: every path on the hosted copies, its own only elsewhere, none on this computer', () => {
  const page = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.html'), 'utf8');
  const from = page.indexOf('const FILES_ONLY='), to = page.indexOf('\n', page.indexOf('const DEFAULT_ROUTES='));
  const routes = (origin, { local = false, priv = false, driven = false, win = {} } = {}) => new Function('window', 'location', 'globalThis', 'onThisComputer', 'localStorage', `${page.slice(from, to)}\nreturn DEFAULT_ROUTES;`)(win, { origin }, { navigator: { webdriver: driven } }, () => local, { getItem: (k) => (k === 'eodb-private' && priv ? 'on' : null) });
  const relays = ['relay:https://matrix.foldbase.org/relay', 'relay:https://hyphae.social/relay', 'mailbox:https://matrix.foldbase.org'];
  const all = routes('https://foldbase.org');
  assert.deepEqual(all.slice(0, relays.length), relays);
  assert.equal(all.filter((r) => r.startsWith('nostr:wss://')).length, 5);
  assert.deepEqual(routes('https://foldbase.org', { priv: true }), relays);
  assert.equal(new Set(all).size, all.length); assert.ok(!all.some((r) => r.includes('workers.dev')), 'none on Cloudflare');
  assert.deepEqual(routes('https://someone.example'), ['relay:https://someone.example']);
  assert.deepEqual(routes('http://localhost:8000', { local: true }), []);
  // a browser a program drives leaves nothing on our relays, wherever it opens the app; its own relay it may use, and a trial of the live ones says so
  assert.deepEqual(routes('https://foldbase.org', { driven: true }), []); assert.deepEqual(routes('http://localhost:8000', { local: true, driven: true, win: { EODB_ROUTES: [relays[1], 'relay:http://127.0.0.1:9'] } }), ['relay:http://127.0.0.1:9']);
  assert.deepEqual(routes('https://foldbase.org', { driven: true, win: { EODB_LIVE: true } }), all);
});
