// the layout of Home and the sidebar: one left edge and one right edge, one toolbar (what to show on the left, how to show it on the right), the folder path only inside a folder, an empty state as wide as everything else, and the three places pinned
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const home = page.slice(page.indexOf('function vHome(){'), page.indexOf('const homeShown=()=>HS;'));

test('Home has one toolbar with the kinds on the left and the view and New folder on the right, and the folder path only appears inside a folder', () => {
  assert.ok(home.includes('<div class="dbar dtools"><div class="chips">') && home.includes("'<span class=\"itools\">'+viewToggle('home')"), 'filters and view controls share a row');
  assert.ok(home.indexOf('class="dbar dtools"') < home.indexOf("class=\"itools\""), 'the controls are inside it'); assert.ok(!home.includes("'<b>Home</b>'"), 'at the top there is no second "Home"');
  assert.ok(home.includes("(cur?'<nav class=\"dpath dtrail\" aria-label=\"Folders\">'+crumb('','Home')"), 'the path is drawn only when there is a folder');
  assert.ok(home.indexOf('dtrail') < home.indexOf('dtools'), 'the path is above the toolbar');
  for (const rule of ['.dtrail{margin:0 0 4px -6px', '.dtools{justify-content:space-between', '.dtools .chips{flex:1;min-width:0']) assert.ok(page.includes(rule), rule);
});

test('the empty state is as wide as the search box and the toolbar, not a box that stops short', () => {
  const rule = /\.empty\{border:1px dashed[^}]*\}/.exec(page); assert.ok(rule);   // regex-ok: our own CSS
  assert.match(rule[0], /max-width:none/); assert.match(rule[0], /width:100%/); assert.match(rule[0], /box-sizing:border-box/); assert.ok(!/max-width:560px/.test(rule[0])); assert.ok(page.includes('.empty .acts{display:flex;justify-content:center;gap:8px}'));   // regex-ok: our own CSS
});

test('Home, Chat and Browse are pinned above the part of the menu that scrolls, so they cannot be scrolled out of sight, and they are hidden and shown with it on a phone', () => {
  const i = page.indexOf('<div class="navpin">'), j = page.indexOf('</div><div class="navscroll">'); assert.ok(i > 0 && j > i);
  const pinned = page.slice(i, j); for (const label of ["'house','Home'", "'chat-circle-text','Chat'", "'globe','Browse'"]) assert.ok(pinned.includes(label), label);
  assert.ok(!pinned.includes("'envelope','Mail'") && !pinned.includes("'note-pencil','Notes'"), 'only the three places');
  for (const rule of ['#side .navpin{flex:none;', '#side .navscroll .it,#side .navpin .it{min-height:32px', 'html body:not(.navopen) #side.nav>.navpin']) assert.ok(page.includes(rule), rule);
});
