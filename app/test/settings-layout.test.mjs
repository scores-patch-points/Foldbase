// Settings: where each piece sits, held to the page's own source so that the screen cannot quietly become a pile again. Six tabs, each with a line saying what it is for, one card for this device, the rarely wanted ways of
// connecting folded under one line, Foldbase as an app as one row, and nothing drawn twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { page as wholePage } from './page.mjs';
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const page = wholePage();
const vp = page.slice(page.indexOf('function vProfile(){'), page.indexOf("return '<h1>Settings</h1>'"));
const body = vp.slice(vp.indexOf('const body={'), vp.indexOf('}[sec]||'));
const tab = (k) => { const m = new RegExp(`\\b${k}:([^]*?)(?=,(?:conn|devices|recovery|security|look|backup|ai|tools|more|who):|$)`).exec(body.replace(/^const body=\{/, '').replace(/^profile:/, 'profile:')); return m ? m[1] : ''; };   // regex-ok: our own source, not language

test('six of the sections, each with a line saying what it is for, and Advanced no longer wears Appearance\'s icon', () => {
  const secs = [...vp.matchAll(/\['(\w+)','([^']+)','([\w-]+)'\]/g)].map((m) => m.slice(1)).filter((x) => ['profile', 'devices', 'security', 'look', 'backup', 'more'].includes(x[0]));
  assert.deepEqual(secs.map((x) => x[0]), ['profile', 'devices', 'security', 'look', 'backup', 'more']);
  assert.notEqual(secs.find((x) => x[0] === 'more')[2], secs.find((x) => x[0] === 'look')[2], 'two tabs with one icon cannot be told apart at a glance');
  const lead = /const LEAD=\{([^}]*)\}\[sec\]/.exec(vp); assert.ok(lead, 'a line for each tab'); for (const k of ['profile', 'devices', 'security', 'look', 'backup', 'more']) assert.ok(new RegExp(`\\b${k}:'[^']{12,}'`).test(lead[1]), `${k} says what it is for`);   // regex-ok: our own source
  assert.ok(page.includes("</h2>'+(LEAD?'<p class=\"note setlead\">'+LEAD+'</p>':'')+body+'</section></div>';}"), 'the line is drawn under the section\'s title');
});

test('Devices: one card for this device first, then adding one, Foldbase as an app (one row), the devices that are linked, and the other ways of connecting folded under a line; the assistant is not here', () => {
  const d = tab('devices'); assert.ok(d.startsWith('P.state+P.device+P.link+'), d.slice(0, 80));
  for (const piece of ['setupHtml()', 'P.devices', 'P.people', 'More ways devices connect', 'P.nearby+P.direct+P.video']) assert.ok(d.includes(piece) || vp.includes(piece), piece);
  assert.ok(!d.includes('P.assistant') && !d.includes('thisDeviceCard()'), 'no second card for this device, and the assistant is not a device');
  assert.ok(vp.includes('const conn=P.nearby+P.direct+P.video;') && vp.includes("<details class=\"setmore\"><summary>More ways devices connect</summary>'+conn+'</details>"), 'folded, and not drawn at all when there is nothing in it');
});

test('there is ONE card for this device: the network card carries how it signs, and the older card is only the fallback where there is no network card', () => {
  assert.ok(page.includes("function thisDeviceCard(extra){") && page.includes("+(extra||'')+'</div>';}"), 'the card takes the signing line and puts it inside');
  assert.ok(vp.includes("h+=thisDeviceCard(sign)||'<div class=\"gt\">THIS DEVICE</div>"), 'one or the other, never both');
  assert.equal((vp.match(/<div class="gt">THIS DEVICE<\/div>/g) || []).length, 1, 'one fallback heading in Settings');   // regex-ok: our own source
});

test('every piece is in exactly one tab, the assistants have their own, and the colour of the space is in Appearance beside the theme', () => {
  const pieces = ['P.name', 'P.you', 'P.access', 'P.passkey', 'P.device', 'P.link', 'P.devices', 'P.people', 'P.routes', 'P.byfile', 'P.security', 'P.moreSecurity', 'P.menu', 'P.assistant', 'P.voice', 'P.cover', 'P.version', 'P.ext'];
  for (const p of pieces) { const where = ['profile', 'devices', 'security', 'look', 'backup', 'ai', 'more'].filter((k) => tab(k).includes(p + '+') || tab(k).endsWith(p) || new RegExp(`${p.replace('.', '\\.')}(?![\\w])`).test(tab(k))); assert.equal(where.length, 1, `${p} is in ${where.join(' and ') || 'no tab'}`); }   // regex-ok: our own source
  assert.equal(tab('ai'), 'P.assistant'); assert.ok(tab('more').startsWith('P.voice+P.cover+P.version'));
  assert.ok(tab('look').startsWith("vLook()+(typeof spaceLookCard==='function'?spaceLookCard():'')+P.menu"), 'theme, this space\'s colour, then the menus');
});

test('the way to put Foldbase on a device is one row, not a list; the browser\'s version has its own plain name; the menu note is about the bottom bar as it is now', () => {
  const su = read('setuppaths.js'); assert.ok(su.includes("<div class=\"gt\">FOLDBASE AS AN APP</div>") && !su.includes('<details'), 'one row, nothing folded');
  assert.ok(read('enginepin.js').includes('BROWSER VERSION') && !read('enginepin.js').includes('BROWSER ENGINE'));
  assert.ok(page.includes('Mail shows once an email is connected.') && !page.includes('The first two that are on sit in the bottom bar'));
  for (const rule of ['.setmore>summary{', '.setlead{']) assert.ok(page.includes(rule), rule);
});
