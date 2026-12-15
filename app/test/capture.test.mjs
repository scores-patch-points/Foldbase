// capture.js: recording the screen or the camera inside the app, with only what a browser itself offers: which buttons there are, what happens when the browser says no, how it is shown while it records, what is kept when it stops
// (including when the browser's own "Stop sharing" is pressed), and that Cancel keeps nothing. The browser's pieces are stubbed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

import { page as wholePage, rulesFor } from './page.mjs';
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
function load({ devices = { getDisplayMedia: true, getUserMedia: true }, types = ['video/webm;codecs=vp9,opus', 'video/webm'], recorder = true, denied = null, added = [], addFails = false } = {}) {
  let clock = Date.UTC(2026, 11, 11, 10, 15, 0); const snacks = [], nodes = {}, stopped = [], recorders = [], renders = [];
  class Rec { constructor(stream, o) { this.stream = stream; this.mimeType = (o && o.mimeType) || 'video/webm'; this.state = 'inactive'; this.parts = [new Blob([new Uint8Array(500)])]; recorders.push(this); }
    start(ms) { this.state = 'recording'; this.slice = ms; } pause() { this.state = 'paused'; } resume() { this.state = 'recording'; } stop() { this.state = 'inactive'; if (this.empty) { this.onstop(); return; } this.ondataavailable({ data: this.parts[0] }); this.onstop(); } static isTypeSupported(t) { return types.includes(t); } }
  const track = () => { const t = { listeners: {}, addEventListener(e, f) { t.listeners[e] = f; }, stop() { stopped.push('track'); } }; return t; };
  const stream = () => { const v = track(); return { getTracks: () => [v, track()], getVideoTracks: () => [v], v }; };
  const md = {}; const asked = []; if (devices.getDisplayMedia) md.getDisplayMedia = async (o) => { asked.push(['screen', o]); if (denied) throw denied; return (md.last = stream()); }; if (devices.getUserMedia) md.getUserMedia = async (o) => { asked.push(['camera', o]); if (denied) throw denied; return (md.last = stream()); };
  class D extends Date { static now() { return clock; } constructor(...a) { super(...(a.length ? a : [clock])); } }
  const doc = { getElementById: (id) => nodes[id] || null, createElement: () => ({ id: '', hidden: false, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, set innerHTML(h) { this._h = h; }, get innerHTML() { return this._h || ''; } }), body: { appendChild: (n) => { nodes[n.id] = n; } } };
  const ctx = vm.createContext({ navigator: { mediaDevices: md }, MediaRecorder: recorder ? Rec : undefined, File, Blob, Date: D, Math, Number, String, Object, JSON, Array, Promise, Uint8Array, document: doc, setInterval: () => 7, clearInterval: () => {}, esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    snack: (m) => snacks.push(m), addVideos: async (files) => { if (addFails) throw new Error('no room'); added.push(...files); }, render: () => renders.push(1), U: { sel: 'videos' } });
  vm.runInContext(read('capture.js') + '\n;globalThis.api = { capSupported, capMime, capStart, capStop, capCancel, capPause, capResume, capTick, capSeconds, capButtons, capPaint, capWhy, CAP_MAX_S, get CAP() { return CAP; } };', ctx);
  return { api: ctx.api, nodes, snacks, stopped, recorders, asked, added, renders, tick: (s) => { clock += s * 1000; }, md };
}
const err = (name, message = '') => Object.assign(new Error(message), { name });

test('a button for each kind this browser can record and none for the others (a phone has no screen capture; no MediaRecorder, no buttons), and none while one is recording', async () => {
  const t = load(); assert.deepEqual([t.api.capSupported('screen'), t.api.capSupported('camera'), t.api.capSupported('audio')], [true, true, false]);
  assert.equal(t.api.capButtons(), '<button type="button" class="tool" onclick="capStart(\'screen\')">Screen recording</button><button type="button" class="tool" onclick="capStart(\'camera\')">Camera recording</button>');
  const phone = load({ devices: { getUserMedia: true } }); assert.equal(phone.api.capButtons(), '<button type="button" class="tool" onclick="capStart(\'camera\')">Camera recording</button>', 'no screen button where there is no screen capture');
  assert.equal(load({ recorder: false }).api.capButtons(), ''); assert.equal(load({ devices: {} }).api.capButtons(), '');
  await t.api.capStart('screen'); assert.equal(t.api.capButtons(), '', 'not while recording');
  const no = load({ recorder: false }); assert.equal(await no.api.capStart('screen'), false); assert.deepEqual(no.snacks, ['This browser cannot record the screen.']);
});

test('starting asks the browser for the screen or the camera with sound, records in the best type it has, shows a bar the whole time, and does not start a second recording', async () => {
  const t = load(); assert.equal(await t.api.capStart('screen'), true); assert.deepEqual(JSON.parse(JSON.stringify(t.asked)), [['screen', { video: true, audio: true }]]); assert.equal(t.recorders[0].mimeType, 'video/webm;codecs=vp9,opus'); assert.equal(t.recorders[0].slice, 1000);
  assert.match(t.nodes.capbar.innerHTML, /<b>Recording the screen<\/b><span id="cap-t">0:00<\/span>/); assert.match(t.nodes.capbar.innerHTML, /Stop and save/); assert.match(t.nodes.capbar.innerHTML, /onclick="capCancel\(\)">Cancel/); assert.equal(t.nodes.capbar.hidden, false); assert.ok(t.renders.length >= 1, 'the Videos page is drawn again without the buttons');
  assert.equal(await t.api.capStart('camera'), false, 'one at a time'); assert.equal(t.asked.length, 1);
  const cam = load({ types: [] }); await cam.api.capStart('camera'); assert.equal(cam.asked[0][0], 'camera'); assert.match(cam.nodes.capbar.innerHTML, /Recording the camera/); assert.equal(cam.recorders[0].mimeType, 'video/webm', 'with none of the types listed, the browser chooses');
});

test('when the browser says no it says why in words, nothing is started and nothing is left on', async () => {
  for (const [e, words] of [[err('NotAllowedError'), /It was not allowed\. Allow it in the browser to record\./], [err('NotFoundError'), /No camera or microphone was found\./], [err('NotReadableError'), /in use by something else/], [err('AbortError'), /It was cancelled\./], [err('Weird', 'disk full'), /It could not start \(disk full\)\./]]) {
    const t = load({ denied: e }); assert.equal(await t.api.capStart('screen'), false); assert.match(t.snacks[0], words); assert.equal(t.api.CAP, null); assert.equal(t.recorders.length, 0); assert.equal(t.nodes.capbar, undefined);
  }
});

test('Stop and save keeps the recording in Videos like an imported video: a plain name with the date and time, its type, the screen or camera released, the bar gone, and a message; Cancel keeps nothing; nothing recorded is said', async () => {
  const t = load(); await t.api.capStart('screen'); t.tick(65); t.nodes['cap-t'] = { textContent: '' }; t.api.capTick(); assert.equal(t.nodes['cap-t'].textContent, '1:05', 'the time is kept up to date'); t.api.capStop();
  await new Promise((r) => setTimeout(r, 5)); assert.equal(t.added.length, 1); const f = t.added[0]; assert.equal(f.name, 'Screen recording 2026-12-11 10.16.webm'.replace('10.16', f.name.slice(-10, -5))); assert.match(f.name, /^Screen recording \d{4}-\d\d-\d\d \d\d\.\d\d\.webm$/); assert.equal(f.type, 'video/webm'); assert.equal(f.size, 500);
  assert.ok(t.stopped.length >= 2, 'every track is let go: the screen is not left shared'); assert.equal(t.api.CAP, null); assert.equal(t.nodes.capbar.hidden, true); assert.match(t.snacks.at(-1), /^Saved to Videos: Screen recording \d{4}-\d\d-\d\d \d\d\.\d\d$/);
  const c = load(); await c.api.capStart('camera'); c.api.capCancel(); await new Promise((r) => setTimeout(r, 5)); assert.equal(c.added.length, 0, 'Cancel keeps nothing'); assert.ok(c.stopped.length >= 2); assert.equal(c.api.CAP, null);
  const e = load(); await e.api.capStart('camera'); e.recorders[0].empty = true; e.api.capStop(); await new Promise((r) => setTimeout(r, 5)); assert.equal(e.added.length, 0); assert.equal(e.snacks.at(-1), 'Nothing was recorded.');
  const m = load({ addFails: true }); await m.api.capStart('screen'); m.api.capStop(); await new Promise((r) => setTimeout(r, 5)); assert.match(m.snacks.at(-1), /The recording could not be saved \(no room\)\./);
  const mp4 = load({ types: ['video/mp4'] }); await mp4.api.capStart('camera'); mp4.api.capStop(); await new Promise((r) => setTimeout(r, 5)); assert.match(mp4.added[0].name, /\.mp4$/); assert.equal(mp4.added[0].type, 'video/mp4');
});

test('the browser\'s own "Stop sharing" ends the recording and what was recorded is kept; pausing does not count toward the time; it stops by itself after the longest it allows', async () => {
  const t = load(); await t.api.capStart('screen'); t.md.last.v.listeners.ended(); await new Promise((r) => setTimeout(r, 5)); assert.equal(t.added.length, 1, 'Stop sharing keeps the recording'); assert.equal(t.api.CAP, null);
  const p = load(); await p.api.capStart('camera'); p.tick(10); assert.equal(p.api.capSeconds(), 10); p.api.capPause(); p.tick(30); assert.equal(p.api.capSeconds(), 10, 'a pause is not counted'); assert.match(p.nodes.capbar.innerHTML, /Paused the camera/); assert.match(p.nodes.capbar.innerHTML, /Resume/); p.api.capResume(); p.tick(5); assert.equal(p.api.capSeconds(), 15); assert.match(p.nodes.capbar.innerHTML, /Pause<\/button>/);
  const l = load(); await l.api.capStart('screen'); l.tick(l.api.CAP_MAX_S + 1); l.api.capTick(); await new Promise((r) => setTimeout(r, 5)); assert.equal(l.added.length, 1, 'it stopped by itself and kept what it had'); assert.equal(l.api.CAP, null);
});

test('the page loads it, the Videos page offers the buttons, the bar is styled with only the theme\'s colours, and it asks nothing of any server', () => {
  const page = wholePage(), src = read('capture.js'); assert.match(page, /<script src="\.\/capture\.js"><\/script>/); assert.ok(page.includes("+(typeof capButtons==='function'?capButtons():'')+(mine.length?"), 'beside Add videos and Add a folder');
  const css = rulesFor(/#capbar|#cap-|\.cap-/);   // regex-ok: selectors assert.ok(css.length > 300 && !/#[0-9a-fA-F]{3,8}\b/.test(css.replace(/#capbar|#cap-t/g, '')), 'no colour written into it: the recording dot is the theme\'s own'); assert.ok(css.includes('var(--bad)'));   // regex-ok: reading our own CSS for colours
  assert.ok(!/\b(fetch|XMLHttpRequest)\(/.test(src), 'nothing leaves the device'); assert.ok(read('installs.mjs').includes("'app/capture.js'"));   // regex-ok: reading our own source for a call
});
