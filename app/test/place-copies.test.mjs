// Copies kept up by themselves, as the app uses it: redundancy.test.mjs holds what the organ decides. Here: that it runs in the real engine with nobody asking, that a person can see which files have one owner or
// none, and that the place picker says when two places have one owner. The places are in-process stand-ins; nothing real is called.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { openSpace, sha } from '../engine.mjs';
import { makeRedundancy } from '../redundancy.mjs';
import { detailsHtml } from '../network-ui.mjs';
import { operatorOf, hostOf } from '../repack.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [];
test.after(() => { for (const sp of opened) sp.close(); });

function place() {
  const store = new Map();
  return { store, carrier: {
    async list() { return [...store.keys()]; },
    async get(n) { return store.has(n) ? store.get(n).slice() : null; },
    async putNew(n, b) { if (store.has(n)) throw Object.assign(new Error('exists'), { status: 409 }); store.set(n, b.slice()); },
  } };
}
const MAIL = 'mailbox:https://mail.google.com#a', DRIVE = 'gdrive:me', OTHER = 'mailbox:https://box.other.example#b';
async function space() {
  const places = new Map([MAIL, DRIVE, OTHER].map((u) => [u, place()]));
  const adapters = { mailbox: (uri) => places.get(uri).carrier, gdrive: (uri) => places.get(uri).carrier };
  const sp = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, adapters, redundancy: true });
  opened.push(sp); return sp;
}
const addFile = (sp, seed, name) => { const bytes = new Uint8Array(2000).map((_, i) => (i * 7 + seed) & 255), hash = sha(bytes); sp.blobs.put(hash, bytes, 'application/octet-stream'); sp.append('file+', { ws: 'w1', hash, name, size: bytes.length, type: 'application/octet-stream' }); return hash; };
const run = async (sp) => { await sp.settle(); await sp.syncOnce(); await sp.redundancy.settled(); };

test('1. a file held by Gmail and Drive is held by one owner, and is listed; adding a place of another owner copies it there with nobody asking, and the list empties', async () => {
  const sp = await space();
  sp.append('ws+', { id: 'w1', name: 'S' });
  await sp.share({ routes: [MAIL, DRIVE] });
  const hash = addFile(sp, 1, 'lease.pdf');
  await run(sp); await run(sp);
  assert.equal((await sp.locations())[hash].length, 2, 'it is at both places');
  let s = sp.networkSummary();
  assert.deepEqual(s.redundancy.single.map((f) => [f.name, f.operators]), [['lease.pdf', ['google']]]);
  const html = detailsHtml(s, {});
  assert.ok(html.includes('1 file is kept in only one place') && html.includes('lease.pdf') && html.includes('Only at Google'), 'and a person can see it');
  await sp.addRoute(OTHER); await run(sp);
  s = sp.networkSummary();
  assert.ok((await sp.locations())[hash].includes(OTHER), 'it was copied to the other owner');
  assert.deepEqual(s.redundancy.single, []);
  assert.ok(!detailsHtml(s, {}).includes('kept in only one place'), 'with nothing to say, nothing is shown');
});

test('2. a file that is at no place yet says it is only on this device; a deleted file leaves the list at once', async () => {
  const files = new Map([['h1', 'here.txt'], ['h2', 'gone.txt']]);
  const entries = [...files].map(([hash, name], i) => ({ id: `e${i}`, op: 'file+', body: { hash, name, size: 5, type: 'x' }, at: '2026-12-01T00:00:00.000Z' }));
  const uri = 'relay:http://p1.alpha.test';
  const fake = { viewAll: () => entries, keyRing: () => ({ depth: 1 }), blobs: { has: () => true }, locations: async () => ({}), nodes: () => [], keptAt: () => null, witness: () => ({ healed: [] }), commons: () => null,
    routeList: () => [{ uri, ok: true }], copyFileTo: async () => ({ ok: false, why: 'the place refused it' }) };
  const org = makeRedundancy(fake); await org.check();
  assert.deepEqual(org.summary().single.map((f) => [f.name, f.operators, f.local]), [['here.txt', [], true], ['gone.txt', [], true]]);
  entries.pop();
  assert.deepEqual(org.summary().single.map((f) => f.name), ['here.txt']);
  const html = detailsHtml({ ids: { network: 'A', node: 'B' }, plan: { places: [], dot: 'ok', next: [], state: 'ready' }, nodes: [], deviceName: 'fox', redundancy: org.summary() }, {});
  assert.ok(html.includes('Only on this device'));
});

test('3. a place that was not answering and answers again is a reason to look again, once', async () => {
  let ok = false; const uri = 'relay:http://p3.beta.test', home = 'relay:http://p1.alpha.test', held = new Set();
  const entries = [{ id: 'e1', op: 'file+', body: { hash: 'h1', name: 'a.bin', size: 5, type: 'x' }, at: '2026-12-01T00:00:00.000Z' }];
  const fake = { viewAll: () => entries, keyRing: () => ({ depth: 1 }), blobs: { has: () => true }, nodes: () => [], keptAt: () => null, witness: () => ({ healed: [] }), commons: () => [],
    locations: async () => ({ h1: held.has(uri) ? [home, uri] : [home] }), routeList: () => [{ uri: home, ok: true }, { uri, ok }],
    copyFileTo: async (u) => { if (!ok) return { ok: false, why: 'down' }; held.add(u); return { ok: true }; } };
  const org = makeRedundancy(fake);
  org.nudge({}); await org.settled();
  assert.equal(org.summary().atRisk, 1); assert.deepEqual(org.summary().why.map((w) => w.cause), ['place-down']);
  org.nudge({}); await org.settled(); assert.equal(org.report().recent.length, 1, 'still down: nothing new');
  ok = true; org.nudge({}); await org.settled();
  assert.deepEqual(org.report().recent.at(-1).trigger, ['place-answers-again']); assert.equal(org.summary().atRisk, 0); assert.ok(held.has(uri));
  org.nudge({}); await org.settled(); assert.equal(org.report().recent.length, 2);
});

test('4. the standings are not computed on every pass: only while a place is not answering, and once to learn whether there is a trace', () => {
  let asked = 0, ok = true;
  const fake = { viewAll: () => [], keyRing: () => ({ depth: 1 }), blobs: { has: () => false }, nodes: () => [], keptAt: () => null, witness: () => ({ healed: [] }), locations: async () => ({}), routeList: () => [{ uri: 'relay:http://p1.alpha.test', ok }] };
  const org = makeRedundancy(fake, { standing: () => { asked++; return []; } });
  for (let i = 0; i < 20; i++) org.nudge({});
  assert.equal(asked, 1);
  ok = false; org.nudge({}); org.nudge({}); assert.equal(asked, 3);
  org.close();
});

test('5. the place picker says when two places have one owner, on both of them, and nothing about the others', () => {
  const src = fs.readFileSync(path.join(here, '..', 'drive.js'), 'utf8');
  const body = src.slice(src.indexOf('const PLACE_KIND ='), src.indexOf('function whereWire'));
  const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  const whereBoxes = vm.runInNewContext(`${body};whereBoxes`, { esc, personName: (p) => p.device });
  const P = (id, name, operator) => ({ id, kind: 'place', type: 'x', name, operator });
  const html = whereBoxes([P('r:1', 'Microsoft 365', 'microsoft'), P('r:2', 'OneDrive', 'microsoft'), P('r:3', 'Gmail', 'google'), P('r:4', 'Google Drive', 'google'), P('r:5', 'relay.example', 'relay.example'), { id: 'd:1', kind: 'device', dev: 'aa', device: 'phone' }], new Set(), true);
  const row = (id) => html.split('<label').find((x) => x.includes(`value="${id}"`));
  assert.ok(row('r:1').includes('Same owner as OneDrive. They count as one copy.'));
  assert.ok(row('r:2').includes('Same owner as Microsoft 365. They count as one copy.'));
  assert.ok(row('r:3').includes('Same owner as Google Drive.') && row('r:4').includes('Same owner as Gmail.'));
  assert.ok(!row('r:5').includes('Same owner') && !row('d:1').includes('Same owner'));
  assert.equal(html.split('Same owner').length - 1, 4);
});

test('5b. an owner is read from the host alone: a query or a token after the address is no part of it', () => {
  assert.equal(operatorOf('mailbox:https://mail.google.com#secret-token'), 'google');
  assert.equal(operatorOf('lora:https://gw.example.org?mtu=200'), 'example.org');
  assert.equal(operatorOf('mailbox:https://box.other.example#t/with/slashes'), 'other.example');
  assert.equal(hostOf('mailbox:http://127.0.0.1:8854#tok'), '127.0.0.1');
});

test('6. the engine tells the picker who owns a place', async () => {
  const sp = await space();
  await sp.share({ routes: [MAIL, DRIVE, OTHER] });
  assert.deepEqual(sp.nodes().filter((n) => n.kind === 'place').map((n) => [n.uri, n.operator]).sort(), [[DRIVE, 'google'], [MAIL, 'google'], [OTHER, 'other.example']].sort());
});

test('7. it is on in the app', () => {
  assert.ok(fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8').includes('redundancy:true'));
});
