// spacetint.js: each space has a tint of its own, set automatically from its name and changeable, kept on this device only. The choosing is run without a page; the sheet and the page's use of it are read from the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

import { page as wholePage } from './page.mjs';
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
function load({ stored = new Map(), broken = false, space = 'Work', theme = null, extra = {} } = {}) {
  const props = {}, meta = { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } }, sheets = [], renders = [];
  const attrs = {}, root = { style: { setProperty: (k, v) => { props[k] = v; } }, getAttribute: (k) => (k === 'data-theme' ? theme : k in attrs ? attrs[k] : null), setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: (k) => { delete attrs[k]; } };
  const document = { documentElement: root, head: { appendChild: (m) => m }, querySelector: () => meta, createElement: () => meta };
  const ctx = vm.createContext({
    localStorage: broken ? { getItem() { throw new Error('no storage'); }, setItem() { throw new Error('no storage'); } } : { getItem: (k) => (stored.has(k) ? stored.get(k) : null), setItem: (k, v) => stored.set(k, v) },
    document, currentSpace: () => space, spaceLabel: (s) => (s === 'Work' ? 'Work' : `Label of ${s}`), esc: (s) => String(s).replace(/'/g, '&#39;'), bottomSheet: (t, b) => sheets.push({ t, b }),
    Math, Number, String, Object, JSON, Array, Map, ...extra,
  });
  vm.runInContext(read('spacetint.js') + '\n;globalThis.api = { stHash, stAuto, stClean, stLook, stBarColour, stHsl, spaceLook, setSpaceLook, applySpaceTint, spaceDot, spaceLookSheet, spaceLookName, spaceLookCard, ST_HUES, ST_STRENGTH };', ctx);
  return { api: ctx.api, props, meta, sheets, stored, renders };
}

test('a space\'s automatic colour comes from its name alone: the same on every device, spread over the palette, never outside it', () => {
  const { api } = load();
  assert.equal(api.stAuto('Work'), api.stAuto('Work')); assert.equal(api.stHash('Work'), api.stHash('Work'));
  assert.ok(api.ST_HUES.includes(api.stAuto('Work')));
  const names = ['Work', 'Home', 'Family', 'Research', 'Taxes', 'Garden', 'Band', 'School', 'Trips', 'Notes', 'Recipes', 'Clients', 'Legal', 'Music', 'Reading'];
  const used = new Set(names.map((n) => api.stAuto(n, 'Work')));
  assert.equal(api.stAuto('Work', 'Work'), null, 'the space you start with is the original look: no tint at all');
  assert.ok(names.filter((n) => n !== 'Work').every((n) => api.ST_HUES.includes(api.stAuto(n, 'Work'))), 'every other space gets one of the colours');
  assert.ok([...used].filter((x) => x !== null).length >= 4, `fourteen other spaces land on ${used.size - 1} of the five colours`);
  assert.notEqual(api.stHash('Work'), api.stHash('work'), 'a different name is a different number');
  assert.ok(api.stHash('é世') >= 0, 'any characters can be named');
});

test('the palette is the purple and colours that contrast with it: from each other by 45 degrees or more, and from the purple by 75 or more, one from each family, so a second space is never mistaken for the first', () => {
  const { api } = load(), H = plain(api.ST_HUES), gap = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
  assert.equal(H[0], 255);
  for (let i = 0; i < H.length; i++) for (let j = i + 1; j < H.length; j++) assert.ok(gap(H[i], H[j]) >= (i === 0 ? 75 : 45), `${H[i]} and ${H[j]} are ${gap(H[i], H[j])} apart`);
  const mk = (first) => load({ extra: { listSpaces: () => first } }).api;   // the space this device starts with is the first it knows
  assert.deepEqual([mk(['Family', 'Work']).spaceLook('Family').hue, mk(['Family', 'Work']).spaceLook('Family').none], [null, true], 'the space this device starts with is the original look: no tint'); assert.notEqual(mk(['Family', 'Work']).spaceLook('Work').hue, null);
  assert.equal(mk([]).spaceLook('Work').none, true, 'with no list, the app\'s default name is the one that starts');
  assert.equal(mk(['Family']).stLook('Work', { Work: { h: 10 } }, 'Work').hue, 10, 'a choice made by the person beats the original look');
  assert.deepEqual(plain(mk([]).stLook('Garden', { Garden: { h: 'none' } }, 'Work')), { hue: null, none: true, strength: 'subtle', amount: 0, auto: false }, 'the original look can be chosen for any space, and it tints nothing');
});

test('a saved choice is read strictly, and a space with none looks automatic and subtle', () => {
  const { api } = load();
  assert.deepEqual(plain(api.stClean({ h: 200.4, s: 'bold' })), { h: 200, s: 'bold' });
  for (const bad of [null, undefined, 5, 'x', {}, { h: -1 }, { h: 360 }, { h: NaN }, { h: '200' }, { s: 'loud' }, { s: '__proto__' }, { s: 'toString' }]) assert.deepEqual(plain(api.stClean(bad)), {}, JSON.stringify(bad));
  const L = api.stLook('Work', {}); assert.deepEqual([L.auto, L.strength, L.amount, L.hue === api.stAuto('Work')], [true, 'subtle', 0.07, true]);
  const M = api.stLook('Work', { Work: { h: 10, s: 'medium' }, Other: { h: 99 } }); assert.deepEqual([M.auto, M.hue, M.strength, M.amount], [false, 10, 'medium', 0.14], 'another space\'s choice does not touch this one');
});

test('changing a look keeps it per space on this device, puts a part back to automatic with null, drops the entry when nothing is left, and survives a browser that will not keep it', () => {
  const t = load(); const a = t.api;
  assert.equal(a.setSpaceLook('Work', { h: 212 }).auto, false); assert.deepEqual(JSON.parse(t.stored.get('eodb-space-look')), { Work: { h: 212 } });
  a.setSpaceLook('Work', { s: 'bold' }); assert.deepEqual(JSON.parse(t.stored.get('eodb-space-look')), { Work: { h: 212, s: 'bold' } });
  a.setSpaceLook('Home', { h: 18 }); assert.deepEqual(Object.keys(JSON.parse(t.stored.get('eodb-space-look'))).sort(), ['Home', 'Work']);
  assert.equal(a.setSpaceLook('Work', { h: null }).auto, true, 'back to the colour from the name'); assert.equal(JSON.parse(t.stored.get('eodb-space-look')).Work.s, 'bold', 'and the strength it had stays');
  a.setSpaceLook('Work', { s: null }); assert.equal('Work' in JSON.parse(t.stored.get('eodb-space-look')), false, 'nothing left: no entry');
  assert.equal(a.setSpaceLook('Work', { h: 999 }).auto, true, 'a hue off the wheel is refused');
  const b = load({ broken: true }); b.api.setSpaceLook('Work', { h: 262 }); assert.equal(b.api.spaceLook('Work').hue, 262, 'kept for the page when storage refuses');
});

test('the page gets the current space\'s hue and strength, and the browser\'s own bar is that colour mixed into the page\'s background', () => {
  const t = load({ space: 'Garden' }); t.api.applySpaceTint();
  assert.equal(t.props['--th'], String(t.api.stAuto('Garden'))); assert.equal(t.props['--ts'], '0.07');
  t.api.setSpaceLook('Garden', { h: 0 + 18, s: 'bold' }); assert.equal(t.props['--th'], '18'); assert.equal(t.props['--ts'], '0.24', 'applied at once, with no redraw');
  assert.match(t.meta.attrs.content, /^#[0-9a-f]{6}$/); assert.notEqual(t.meta.attrs.content, '#17171a', 'it is not the plain background');
  const dark = t.api.stBarColour(212, 0, true), light = t.api.stBarColour(212, 0, false); assert.equal(dark, '#17171a'); assert.equal(light, '#ffffff', 'no tint, no change');
  const lt = load({ space: 'Garden', theme: 'light' }); lt.api.applySpaceTint(); assert.ok(parseInt(lt.meta.attrs.content.slice(1, 3), 16) > 200, 'on the light theme the bar stays light');
  assert.deepEqual(plain(t.api.stHsl(0, 100, 50)), [255, 0, 0]); assert.deepEqual(plain(t.api.stHsl(120, 100, 50)), [0, 255, 0]);
});

test('every space in a list can show a dot in its own colour, and the sheet offers the palette, any colour, the three strengths, and a way back to automatic', () => {
  const t = load({ space: 'Work' });
  assert.match(t.api.spaceDot('Family'), new RegExp(`^<i class="sdot" aria-hidden="true" style="--th:${t.api.stAuto('Family')}"></i>$`));
  t.api.spaceLookSheet(); const auto = t.sheets.at(-1); assert.equal(auto.t, 'Look of Work');
  assert.equal([...auto.b.matchAll(/<button type="button" class="swatch/g)].length, t.api.ST_HUES.length + 1, 'the original look, then one swatch for each colour'); assert.match(auto.b, /class="swatch none on" title="Original"/, 'the first space is on the original look'); assert.match(auto.b, /type="range" min="0" max="359"/);
  assert.match(auto.b, /This is the original look/); assert.doesNotMatch(auto.b, /Use the automatic color/, 'nothing to go back to'); assert.ok(!auto.b.includes('>Subtle<'), 'no strength for no tint');
  assert.match(auto.b, /Kept on this device only/, 'it says whose screen it changes');
  t.api.setSpaceLook('Work', { h: t.api.ST_HUES[3] }); t.api.spaceLookSheet(); const chosen = t.sheets.at(-1);
  assert.match(chosen.b, /Use the automatic color/); assert.equal([...chosen.b.matchAll(/aria-pressed="true"/g)].length, 2, 'the colour chosen and the strength are marked');
});

test('the page uses it: the script is loaded, the tint is applied on every drawing, each space in the menus has its dot and a way to change it, and the style sheet draws it', () => {
  const page = wholePage();
  assert.match(page, /<script src="\.\/spacetint\.js"><\/script>/);
  assert.ok(page.includes("if(typeof applySpaceTint==='function')applySpaceTint();"), 'applied when the page is drawn, and a page without the script (a test harness) is not broken by it');
  assert.ok(page.includes("'+spaceDot(x)+'") || page.includes('spaceDot(x)'), 'each space in the list has its dot');
  assert.ok(page.includes('spaceLookSheet()') && page.includes('Color and look'), 'the menu has a way to change it');
  for (const rule of ['aside#side{', '--th', '--ts', 'body::before', '#tabbar', '.sdot', '.swatch']) assert.ok(page.includes(rule), `the style sheet has ${rule}`);
  assert.ok(read('installs.mjs').includes("'app/spacetint.js'"));
});

test('Settings > Appearance says what colour this space is, in words, and opens the same sheet as the space\'s menu to change it', () => {
  const auto = load({ space: 'Work' }); assert.equal(auto.api.spaceLookName('Work'), 'Original'); assert.equal(auto.api.spaceLookName('Garden').endsWith('(automatic)'), true);
  const chosen = load({ space: 'Work' }); chosen.api.setSpaceLook('Work', { h: 135 }); assert.equal(chosen.api.spaceLookName('Work'), 'Green'); chosen.api.setSpaceLook('Work', { h: 200 }); assert.equal(chosen.api.spaceLookName('Work'), 'Custom');
  const card = auto.api.spaceLookCard(); assert.match(card, /THIS SPACE’S COLOUR/); assert.match(card, /<i class="sdot none"/); assert.match(card, /<b>Original<\/b>/); assert.match(card, /onclick="spaceLookSheet\(currentSpace\(\)\)">Change<\/button>/); assert.match(card, /kept on this device only/);
});
