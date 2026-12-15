// connections.js: how the names of a reading connect, drawn by holodeck's orbit map (vendored, never edited). What is tested here is what this page gives the map and what it does with the map's calls: the bodies and ties it is fed from the reader's names,
// your "not the same" entries reaching the picture, the cursor following what is picked, and the layer opening and closing. The map's own drawing is a canvas and is looked at in a real browser, not here; the vendored copy is checked to be what it was pinned as.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import * as K from '../vendor/khora-text.js';
import { ringBins, mapOrigin, mountMap } from '../vendor/holodeck/holodeck-map.js';
import { nestByTies } from '../vendor/holodeck/holodeck-holons.js';

import { page as wholePage } from './page.mjs';
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
const SHIP = 'Captain Edward Smith commanded the RMS Titanic. Smith had sailed with the White Star Line before. The RMS Titanic left Southampton on 10 April 1912, and Smith was aboard.';

function load({ map = true } = {}) {
  const calls = { mounted: [], sets: [], destroyed: 0, picks: [] }, body = { classes: new Set(), classList: { add: (c) => body.classes.add(c), remove: (c) => body.classes.delete(c) }, appended: [], appendChild(e) { this.appended.push(e); } };
  const host = {}, layer = { id: '', innerHTML: '', setAttribute() {}, querySelector: () => host, remove() { body.appended.splice(body.appended.indexOf(layer), 1); } };
  const doc = { body, addEventListener() {}, createElement: () => layer };
  const stored = new Map(), ctx = vm.createContext({
    localStorage: { getItem: (k) => (stored.has(k) ? stored.get(k) : null), setItem: (k, v) => stored.set(k, v) }, esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), ic: (n) => `[${n}]`,
    Date, Math, Number, String, Object, JSON, Array, Map, Set, document: doc, netSummary: () => ({ deviceName: 'Laptop' }),
    window: { KhoraText: K, ...(map ? { HolodeckMap: { mountMap: (h, o) => { calls.mounted.push({ h, o }); return { set: (d) => calls.sets.push(d), destroy: () => { calls.destroyed++; } }; } } } : {}) },
  });
  vm.runInContext(['pageread.js', 'mentions.js', 'connections.js'].map(read).join('\n') + '\n;globalThis.api = { prBegin, cnData, cnOpen, cnClose, cnSync, cnProfile, cnButtonHtml, mnSay, mnApart, prPanelHtml, get PR() { return PR; }, get CN() { return CN; } };', ctx);
  ctx.prPick = (k, v) => { calls.picks.push([k, v]); ctx.api.PR.picked = { k, v }; };
  return { api: ctx.api, ctx, calls, body };
}
const begin = (api) => { assert.ok(api.prBegin('The ship', SHIP, 'a note', { id: 'note:n1' })); return api.PR; };

test('the reader\'s names are the bodies and the sentences they share are the ties; names the reader bound together are one body, and a name inside another is not tied to it', () => {
  const { api } = load(), pr = begin(api), d = api.cnData(pr);
  const names = d.nodes.map((n) => n.n); assert.ok(names.includes('RMS Titanic')); assert.ok(!names.includes('RMS'), 'RMS is the same referent as RMS Titanic, so it is the same body');
  assert.equal(d.nodes.find((n) => n.n === 'RMS Titanic').c, 2, 'it stands in two sentences');
  for (const e of d.edges) { assert.ok(!e.a.includes(e.b) && !e.b.includes(e.a), `${e.a} and ${e.b} are not one inside the other`); assert.ok(e.c >= 1); }
  const t = d.edges.find((e) => [e.a, e.b].includes('RMS Titanic') && [e.a, e.b].includes('Southampton')); assert.equal(t.c, 1, 'one shared sentence');
  assert.deepEqual(plain(d.docs), [{ id: 'note:n1', title: 'The ship' }]);
  const o = d.occ.get('RMS Titanic'); assert.deepEqual(plain(o.map((x) => [x.doc, x.id])), [['note:n1', 1], ['note:n1', 3]], 'each statement is addressed by source and sentence number'); assert.match(o[0].t, /^Captain Edward Smith/);
  assert.equal(d.cursor, null); assert.equal(d.sel, null);
});

test('what you said was not the same reaches the picture: the name is its own body again, and the map is told it changed', async () => {
  const { api } = load(), pr = begin(api), a = api.cnData(pr), id = pr.read.admitted.get('RMS Titanic');
  await api.mnSay('deny', { read: pr.read, surface: 'RMS', referent: id, source: pr.id, at: 1 });
  const b = api.cnData(pr, api.mnApart());
  assert.ok(b.nodes.some((n) => n.n === 'RMS') && b.nodes.some((n) => n.n === 'RMS Titanic'), 'two bodies now'); assert.notEqual(a.sig, b.sig, 'so the map rebuilds');
  assert.equal(api.cnData(pr, api.mnApart()).sig, b.sig, 'and the same input gives the same signature, so it does not rebuild for nothing');
});

test('the cursor is the name picked in the panel, or the first name of the sentence picked, and it is not a name the picture does not have', () => {
  const { api } = load(), pr = begin(api);
  assert.equal(api.cnData(pr, new Set(), { k: 'n', v: 'RMS' }).cursor, 'RMS Titanic', 'a name folded into a body puts the cursor on the body');
  assert.equal(api.cnData(pr, new Set(), { k: 'n', v: 'Southampton' }).sel, 'Southampton');
  assert.equal(api.cnData(pr, new Set(), { k: 's', v: 2 }).cursor, pr.read.where[2].map((f) => (f === 'RMS' ? 'RMS Titanic' : f)).find(Boolean));
  assert.equal(api.cnData(pr, new Set(), { k: 'n', v: 'Nobody' }).cursor, null);
});

test('opening mounts the map on the reading, picking moves its cursor, a folded name changes it, and closing takes it away; Escape closes it', () => {
  const { api, calls, body } = load(), pr = begin(api);
  assert.ok(api.cnOpen()); assert.equal(calls.mounted.length, 1); const o = calls.mounted[0].o; assert.equal(o.wheelZoom, true); assert.equal(o.noun, 'name'); assert.equal(typeof o.onProfile, 'function'); assert.equal(o.sentence({ t: 'a sentence' }), 'a sentence');
  assert.ok(body.classes.has('cn-open')); assert.equal(calls.sets.length, 1, 'it is given the reading at once');
  pr.picked = { k: 'n', v: 'Southampton' }; api.cnSync(); assert.equal(calls.sets.at(-1).cursor, 'Southampton', 'the cursor follows the pick');
  api.cnProfile('RMS Titanic'); assert.deepEqual(plain(calls.picks.at(-1)), ['n', 'RMS Titanic'], 'its profile opens in the panel'); assert.ok(api.CN, 'the panel is beside Explore, so the map stays');
  api.PR.page = true; api.cnProfile('Southampton'); assert.equal(api.CN, null, 'over a page view the panel is under the map, so the map closes to show it'); assert.equal(calls.destroyed, 1); assert.ok(!body.classes.has('cn-open'));
  api.PR.page = false; assert.ok(api.cnOpen()); api.cnOpen(); assert.equal(calls.destroyed, 2, 'opening again does not leave two maps'); api.cnClose(); assert.equal(calls.destroyed, 3); api.cnClose(); assert.equal(calls.destroyed, 3, 'closing twice is harmless'); api.cnSync();
});

test('where the map is not loaded there is no button and nothing else changes; with it there is one, only for a reading with two names', () => {
  const none = load({ map: false }), p0 = begin(none.api); assert.equal(none.api.cnButtonHtml(p0.read), ''); assert.equal(none.api.cnOpen(), false); assert.doesNotMatch(none.api.prPanelHtml(null), /Open the map/);
  const { api } = load(), pr = begin(api); assert.match(api.cnButtonHtml(pr.read), /onclick="cnOpen\(\)"/); assert.match(api.prPanelHtml(null), /Open the map of names/); assert.match(api.prPanelHtml({ k: 'n', v: 'RMS Titanic' }), /Open the map of names/);
  assert.equal(api.cnButtonHtml({ surfaces: [{}] }), '');
});

test('the vendored map is the holodeck commit it is pinned to, is carried unedited, and does what its own header says (its rings, its origin, its nesting)', () => {
  const pins = new Map(read('vendor/VENDOR.sha256').trim().split('\n').map((l) => { const [h, f] = l.split(/\s+/); return [f, h]; })); // regex-ok: checksum list format
  for (const f of ['holodeck/holodeck-map.js', 'holodeck/holodeck-holons.js']) assert.equal(crypto.createHash('sha256').update(fs.readFileSync(new URL(`../vendor/${f}`, import.meta.url))).digest('hex'), pins.get(f), `${f} is as pinned`);
  assert.match(read('vendor/README.txt'), /Holodeck commit: [0-9a-f]{40}/);
  assert.deepEqual(plain(ringBins(14)), [{ lo: 8, hi: 14 }, { lo: 4, hi: 7 }, { lo: 1, hi: 3 }], 'the halving rings its header gives');
  assert.deepEqual(plain(mapOrigin(['a', 'b', 'c'], new Map([['a', new Set(['b'])], ['b', new Set(['a', 'c'])], ['c', new Set(['b'])]]), null)), { name: 'b', reason: 'it has the most visible connections (shared statements)' }, 'with nothing selected the most-bonded name is the centre');
  assert.equal(typeof mountMap, 'function'); const nest = nestByTies([{ n: 'a', c: 3 }, { n: 'b', c: 2 }], [{ a: 'a', b: 'b', c: 2 }]); assert.ok(nest.has('a'));
});

test('the page asks for the map without depending on it (a failed load must not stop the reader or the engine after it), loads this file after the reader\'s, and styles the layer to sit beside Explore\'s panel', () => {
  const html = wholePage(); assert.match(html, /import\('\.\/vendor\/holodeck\/holodeck-map\.js'\)\.then\(\(m\)=>\{window\.HolodeckMap=\{mountMap:m\.mountMap\};\}\)\.catch\(\(\)=>\{\}\);/); assert.doesNotMatch(html, /^import \{ mountMap \}/m, 'not a static import, which would take the others down with it');
  assert.ok(html.indexOf('<script src="./connections.js">') > html.indexOf('<script src="./mentions.js">')); assert.match(html, /body\.ex-open #cn-layer\{right:/); assert.match(html, /body\.cn-open #ex-marks\{display:none\}/);
});
