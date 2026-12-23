// What connects two devices, said from what was seen: which way another device's changes arrived, and why there is no straight link. And the straight link itself forms when the two list their relays in a different order.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin, joinLink } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { deviceMap, mapHtml } from '../devmap.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { install } from './rtc-standin.mjs';

install();
const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const cells = JSON.parse(fs.readFileSync(path.join(app, 'vendor', 'pharos', 'cells.json'), 'utf8'));
const spaces = [], relays = [];
after(async () => { for (const s of spaces) { try { s.close(); } catch (e) { /* closed */ } } for (const r of relays) await r.close().catch(() => {}); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'Foldbase', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, passphrase: 'pw', iterations: 1000, syncMs: 50, retryMs: 50, ...extra }); spaces.push(s); return s; };
const relay = async () => { const r = await startRelay({ port: 0 }); relays.push(r); return `relay:${r.url.replace(/\/$/, '')}`; };
const sync = async (...all) => { for (let i = 0; i < 3; i++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
const note = (s, id) => s.append('ws+', { id, name: id });
const h = { esc: (x) => String(x), ic: () => '' };

test('what arrived from another device is noted with the way it came, and the map says only that', async () => {
  const one = await relay(), F = await open(), link = await F.share({ routes: [one] }); await F.settle();
  const G = await open({ join: link }); await sync(F, G);
  note(G, 'from-g'); await sync(G, F);
  const linked = F.linkMap().linked;
  assert.equal(linked.length, 1);
  assert.deepEqual(Object.keys(linked[0].arrived), [one], 'by that relay');
  const m = deviceMap(F.linkMap(), F.syncMap(), Date.now());
  assert.equal(m.links[0].from[0].uri, one);
  const html = mapHtml(m, h);
  assert.match(html, /Last new from it <span data-since="\d+"><\/span>, through 127\.0\.0\.1/);   // regex-ok: our own markup
  assert.match(html, /Which route it reads them by is not visible from here/);   // regex-ok: our own words
  assert.match(html, /No direct link: this browser cannot make straight connections/);   // regex-ok: our own words
  assert.doesNotMatch(html, /1f1720c2|Keeps a copy/);   // regex-ok: our own words, a relay is not said to keep it
});

test('nothing is drawn as carrying for a device nothing has arrived from, however many relays answer', () => {
  const now = Date.now(), m = deviceMap({ shared: true, canDirect: true, directOn: true, linked: [{ id: 'abcd1234', name: 'Phone', arrived: {} }], routes: [{ uri: 'relay:https://a.test', act: { okAt: now, keptAt: now } }], peers: [], dialing: { trying: [], waiting: [{ id: 'abcd1234', kind: 'quiet', calls: true, next: now + 1000 }] } }, null, now);
  assert.deepEqual(m.links[0].from, []);
  assert.match(mapHtml(m, h), /nothing seen yet.*it did not answer the last call/s);   // regex-ok: our own words
});

test('a straight link forms when the two devices list their relays in a different order', async () => {
  const one = await relay(), two = await relay();
  const F = await open({ rtc: {} }), first = await F.share({ routes: [one] }); await F.addRoute(two); await F.settle();
  const G = await open({ rtc: {}, join: joinLink({ ...parseJoin(first), routes: [two, one] }) }); await sync(F, G);
  await F.setDirect(true); await G.setDirect(true);
  for (let i = 0; i < 60 && !(F.directPeers().length && G.directPeers().length); i++) { await sync(F, G); await new Promise((r) => setTimeout(r, 200)); }
  assert.equal(F.directPeers().length, 1, F.directLog().map((e) => e.text).join('; '));
});

test('a device that comes in by a named link is called that', async () => {
  const one = await relay(), F = await open(); await F.share({ routes: [one] });
  const G = await open({ join: await F.deviceLink({ routes: [one], name: 'Kitchen phone' }) }); await sync(F, G); await sync(G, F);
  assert.deepEqual(F.linkMap().linked.map((l) => l.name), ['Kitchen phone']);
});
