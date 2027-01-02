// every icon the new screens ask for is in the icon set the page really ships (vendor/phosphor.js, 110 of them): an icon that is not there draws nothing, and nobody is told. Today 'gear', 'desktop' and 'compass'
// were asked for and drew blank. The pages written today are held to the set, and so are the names in the section list that the menu and the tabs draw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

import { page as wholePage } from './page.mjs';
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const w = {}; new vm.Script(read('vendor/phosphor.js')).runInNewContext({ window: w }); const have = new Set(Object.keys(w.PHOSPHOR));

test('the icon set is read, and the pages written for the new screens only ask for icons in it', () => {
  assert.ok(have.size > 100 && have.has('globe') && have.has('list'), 'the real set was read');
  const files = ['viewmode.js', 'presence.js', 'apps.js', 'stores-ui.js', 'apprun-ui.js', 'design-ui.js', 'maker-ui.js', 'crm.js', 'contextmenu.js', 'spacetint.js', 'sidehide.js', 'enginepin.js', 'pageread.js', 'wikiprofile.js', 'bookmarks.js', 'panini.js', 'searchpage.js', 'setuppaths.js', 'explore.js'];
  for (const f of files) for (const m of read(f).matchAll(/\b(?:ic|exIcon|suIc)\(\s*['"]([a-z0-9-]+)['"]\s*\)/g)) assert.ok(have.has(m[1]), `${f} asks for the icon "${m[1]}", which is not in the set`);   // regex-ok: our own source
});

test('the sections the menu and the tabs draw, the search box\'s own items and the sidebar rows I added use icons that exist', () => {
  const page = wholePage();
  const secs = /const SECTIONS=\[(.*?)\];/s.exec(page); assert.ok(secs); for (const m of secs[1].matchAll(/\['(\w+)','([a-z0-9-]+)','([^']+)'\]/g)) assert.ok(have.has(m[2]), `section ${m[1]}: "${m[2]}"`);   // regex-ok: our own source
  const tabs = /SECS=\[(.*?)\];/s.exec(page); assert.ok(tabs); for (const m of tabs[1].matchAll(/\['(\w+)','([^']+)','([a-z0-9-]+)'\]/g)) assert.ok(have.has(m[3]), `settings tab ${m[1]}: "${m[3]}"`);   // regex-ok: our own source
  for (const m of page.matchAll(/add\('([a-z0-9-]+)','(?:Chat|Browse|Explore: click into anything)'/g)) assert.ok(have.has(m[1]), `search item: "${m[1]}"`);   // regex-ok: our own source
  for (const name of ['arrow-left', 'globe', 'chat-circle-text', 'cpu', 'eye', 'download-simple']) assert.ok(have.has(name), name);
  assert.ok(page.includes("'arrow-left','Hide sidebar'") && page.includes('sidehide-row'), 'the plain row at the foot of the sidebar');
});

test('collapsing the left panel: a plain row at the foot (computers only), the « at the top, and the buttons that bring it back stay reachable over Browse, whose tabs leave room for them', () => {
  const page = wholePage(), side = read('sidehide.js');
  assert.ok(page.includes(".sidehide-row{display:none!important}") && page.includes(".sidehide-row{display:flex!important}"), 'shown only where the panel can be hidden (a computer)');
  assert.ok(page.includes('body.in-browse #sidebtns{z-index:66}') && page.includes('body.sidehide.in-browse #bz-layer .bz-tabs{padding-left:54px}') && page.includes('body.in-browse #sideedge{z-index:67}'), 'over the Browser, which is at 60');
  assert.ok(page.includes("document.body.classList.toggle('in-browse',U.sel==='browser'&&!NAVOPEN);"));
  assert.ok(side.includes("if (typeof browserPlace === 'function') browserPlace();"), 'the Browser takes the room the panel leaves');
});
