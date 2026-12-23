// the Browser's home page and default search: chosen by the person in its Settings panel (and reachable from its start page and the search box), kept in the space like its other settings, used by the Home button, by "On start",
// and by the app's own search box, which no longer ignores the choice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const ui = read('browser-ui.mjs'), page = read('index.html');

test('the Browser has a Home button, a home page row in its Settings with Save and Enter, "On start" can open the home page, and the first tab honours it', () => {
  assert.ok(ui.includes("homeBtn = btn('Home page', '⌂', () => command('home'))") && ui.includes("reload, homeBtn, el('div', { class: 'bz-addr' }"), 'next to Reload');
  assert.ok(ui.includes("case 'home': return settings().home ? (t ? go(settings().home) : newTab({ url: settings().home })) : newTab();"), 'the home page, or the new tab page where none is set');
  assert.ok(ui.includes("homeRow(),") && ui.includes("el('div', { text: 'Home page' })") && ui.includes("btn('Save home page', 'Save', saveHome)") && ui.includes("if (e.key === 'Enter')"), 'a field, Save, and Enter');
  assert.ok(ui.includes("c.kind !== 'web'") && ui.includes("msg.textContent = 'That is not a web address.'"), 'only a web address is kept, and it says so');
  assert.ok(ui.includes("['home', 'Open my home page']") && ui.includes("settings().startup === 'home' ? settings().home : ''"), 'on start');
  assert.ok(ui.includes("'Used by the address bar and by the search box in the app.'"), 'it says where the search engine is used');
});

test('the start page says what it searches with and what its home page is, with one way to change both; the exit button has its own sign, so the Home button is the house', () => {
  assert.ok(ui.includes("`Search with ${settings().search[0].toUpperCase() + settings().search.slice(1)} \\u00b7 Home page: ${settings().home ? host_of(settings().home) : 'this page'} \\u00b7 `") && ui.includes("btn('Change the search engine or the home page', 'Change', () => command('panel', 'settings'))"));
  assert.ok(ui.includes("btn('Back to Foldbase', '←', onExit)") && !ui.includes("btn('Back to Foldbase', '⌂', onExit)"));
  assert.ok(!page.includes('onExit:closeBrowser'), 'Browse is a place in the sidebar: the page gives the Browser no exit button of its own');
});

test('the app\'s own search box, its rows and its Enter use the engine that was picked, and the search box can open the Browser\'s settings', () => {
  assert.ok(page.includes('function bzSetting(k){') && page.includes('const bzOpts=()=>{const s=bzSetting(\'search\');return s?{search:s}:{};};'));
  assert.equal((page.match(/BZC\.classify\([^)]*bzOpts\(\)\)/g) || []).length, 3, 'readRow, webRow and webGo');   // regex-ok: our own source
  assert.ok(!/BZC\.classify\((?:t|text)\)/.test(page), 'no call that ignores the choice');   // regex-ok: our own source
  assert.ok(page.includes("add('globe','Browser settings: home page and search engine','Browser',async()=>{await openBrowser();if(BZ)BZ.command('panel','settings');});"));
});
