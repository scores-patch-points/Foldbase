// "What this page is doing": the sentences claim what was seen and no more (app/page-doing.mjs), and the watcher (desktop/page-watch.cjs) is there only while asked, and takes names, not contents
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { tell, ownerOf } from '../page-doing.mjs';
const require = createRequire(import.meta.url), { createWatch, PROBE, STORED } = require('../../desktop/page-watch.cjs');
const page = 'https://shop.test/x', key = (script, o = {}) => ({ type: 'keydown', on: 'the whole page', script, line: 1, frame: page, top: true, n: 1, ...o });
const said = (raw) => tell({ url: page, deep: true, ...raw }), line = (r, id) => (r.lines.find((l) => l.id === id) || {}).text;

test('who an address belongs to: the site itself, a company on the short list, or an unknown owner, said as such', () => {
  assert.equal(ownerOf('https://cdn.shop.test/a.js', page).first, true); assert.equal(ownerOf('', page).first, true);
  assert.equal(ownerOf('https://www.googletagmanager.com/gtm.js', page).name, 'Google'); assert.equal(ownerOf('https://static.fbcdn.net/x', 'https://www.facebook.com/').first, true, 'one company\'s two domains');
  assert.deepEqual(ownerOf('https://a.nobody.test/x', page), { name: 'Unknown owner (nobody.test)', known: false, first: false });
  assert.equal(ownerOf('https://notgoogle.com/x', page).known, false, 'the end of a name is not the name');
});

test('typing: counted by company, named, first in the list; the detail says it was not seen to be kept or sent', () => {
  const r = said({ listeners: [key('https://static.hotjar.com/a.js'), key('https://connect.facebook.net/b.js', { type: 'input' }), key('https://www.google.com/c.js'), key('https://www.gstatic.com/d.js')] });
  assert.equal(r.lines[0].text, '3 companies can see what you type here: Hotjar, Meta and Google.'); assert.match(r.lines[0].detail, /not whether they keep it or send it/);
  assert.equal(said({ listeners: [key('https://a.nobody.test/x')] }).lines[0].text, 'An unknown owner (nobody.test) can see what you type here.');
  assert.match(said({ listeners: [key('https://a.nobody.test/x'), key('https://static.hotjar.com/a.js')] }).lines[0].text, /^2 others can see/, 'someone unknown is not called a company');
});

test('a site\'s own second address is not called somebody else\'s; where it is not known, that is said; names come before addresses', () => {
  assert.equal(ownerOf('https://static.files.bbci.co.uk/a.js', 'https://www.bbc.com/news').first, true);
  const r = said({ listeners: [key('https://a.nobody.test/x'), key('https://static.hotjar.com/a.js')] });
  assert.equal(r.lines[0].text, '2 others can see what you type here: Hotjar and an unknown owner (nobody.test).'); assert.match(r.lines[0].detail, /may be the site itself/);
  assert.doesNotMatch(said({ listeners: [key('https://static.hotjar.com/a.js')] }).lines[0].detail, /may be the site itself/);
});

test('what is not said: a frame\'s own listening, the site\'s own, a mouse listener, or anything that could not be looked at', () => {
  const quiet = said({ listeners: [key('https://ad.doubleclick.net/f', { top: false, frame: 'https://ad.doubleclick.net/f' }), key('https://shop.test/own.js'), key('https://static.hotjar.com/a.js', { type: 'mousemove' })] });
  assert.match(line(quiet, 'keys'), /^No other company/);
  const blind = tell({ url: page, deep: false, gaps: ['closed'] }); assert.equal(line(blind, 'keys'), undefined, 'no "none" without looking'); assert.equal(line(blind, 'print'), undefined); assert.deepEqual(blind.gaps, ['closed']);
  assert.match(line(said({ fromStart: false }), 'print'), /^Not checked/); assert.match(line(said({ fromStart: true }), 'print'), /^None of the fingerprinting checked for/);
});

test('the flagged come first, grouped by who owns the script; a recorder is named as one because the page contacted it', () => {
  const r = said({ fromStart: true, listeners: [key('https://a.nobody.test/x')], talk: [{ host: 'www.google.com', n: 9, sent: 0, by: [] }, { host: 'www.clarity.ms', n: 1, sent: 12, by: ['https://shop.test/x'] }], prints: [{ kind: 'canvas', script: 'https://a.nobody.test/x' }], cookies: [{ name: 'sid', domain: '.shop.test', until: 0 }] });
  assert.deepEqual(r.groups.map((g) => g.name), ['Unknown owner (nobody.test)', 'Microsoft', 'Google', 'This site']); assert.deepEqual(r.groups[1].flags, ['session recorder']);
  assert.equal(line(r, 'recorder'), 'A session recorder is on this page: Microsoft Clarity.'); assert.equal(line(r, 'print'), 'An unknown owner (nobody.test) took readings that can tell this computer from others.');
  assert.equal(line(r, 'keep'), 'This tab holds 1 cookie, from this site.');
});

test('it is attached only between start and stop, says so when something else has the page, and never asks the protocol for contents', async () => {
  const sent = []; let attached = 0; const heard = new Map();
  const dbg = { attach() { attached++; }, detach() { attached--; }, on: (n, f) => heard.set(n, f), off: (n) => heard.delete(n), sendCommand: async (m) => { sent.push(m); return m === 'Page.getFrameTree' ? { frameTree: { frame: { id: 'F', url: page, securityOrigin: 'https://shop.test' } } } : {}; } };
  const w = createWatch({ debugger: dbg }); assert.equal(await w.look(), null); assert.equal(sent.length, 0, 'nothing before it is asked');
  assert.equal(await w.start(), true); assert.equal(attached, 1); assert.ok(await w.look()); assert.equal(sent.filter((m) => m === 'Debugger.enable').length, sent.filter((m) => m === 'Debugger.disable').length, 'the script debugger is off again');
  w.stop(); assert.equal(attached, 0); assert.equal(heard.size, 0); assert.equal(await w.look(), null);
  const busy = createWatch({ debugger: { attach() { throw new Error('already attached'); } } }); assert.equal(await busy.start(), false); assert.equal(await busy.look(), null);
  const src = fs.readFileSync(new URL('../../desktop/page-watch.cjs', import.meta.url), 'utf8');
  for (const no of ['getResponseBody', 'getRequestPostData', 'getDOMStorageItems', 'getOuterHTML', 'getCookies', 'Input.', 'captureScreenshot', 'postData']) assert.ok(!src.includes(no), no);
  assert.ok(!/addEventListener|\.value\b(?! :)/.test(PROBE('x')) && !/getItem/.test(STORED), 'the script in the page listens to nothing and reads no field');   // regex-ok: our own source
});
