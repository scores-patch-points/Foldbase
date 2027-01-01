// Live presence: who else has a document open, told device to device over the direct connection or a relay's socket (live-note.test.mjs); what each worked on is also an entry (`at=`).
// The picture (presence.js) is run without a page; the note's carriage is run on a real in-process channel and then between two real engines linked
// directly (the browser's peer connection stood in for, as in webrtc.test.mjs); the wiring into the page is read from the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { install, wire } from './rtc-standin.mjs';
import { openSpace } from '../engine.mjs';
import { bothWays, directCarrier, directServer, memoryChannelPair, LIVE_MAX } from '../direct.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

install();
const here = path.dirname(fileURLToPath(import.meta.url));
const read = (f) => fs.readFileSync(path.join(here, '..', f), 'utf8');
const cells = JSON.parse(read('vendor/pharos/cells.json'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function core() {
  const ctx = vm.createContext({ Date, String, Number, Math, Map, Set, Object, localStorage: { getItem: () => null } });
  vm.runInContext(read('presence.js') + '\n;globalThis.api = { makePresence, PRES_BEAT, PRES_MISSED, PRES_MAX };', ctx);
  return ctx.api;
}
const plain = (x) => JSON.parse(JSON.stringify(x));   // the script runs in its own context, whose arrays are not this one's
const inDoc = (peer, doc, extra = {}, tab = 't1') => ({ peer, tab, note: { k: 'doc', doc, s: 'in', ...extra } });

test('a note that a device is in a document shows that device there, once however many windows it has, and only in that document', () => {
  let t = 1000; const P = core().makePresence(() => t);
  assert.equal(P.heard(inDoc('aaaa1111', 'd1', { name: 'Dana' })), true);
  assert.equal(P.heard(inDoc('aaaa1111', 'd1', { name: 'Dana' }, 't2')), true, 'a second window of the same device');
  P.heard(inDoc('bbbb2222', 'd1', { name: 'Ali' })); P.heard(inDoc('cccc3333', 'd2', { name: 'Zed' }));
  assert.deepEqual(plain(P.here('d1').map((x) => x.name)), ['Ali', 'Dana'], 'each device once, by name');
  assert.deepEqual(plain(P.here('d2').map((x) => x.peer)), ['cccc3333']); assert.deepEqual(plain(P.here('d3')), []);
  assert.equal(P.heard(inDoc('aaaa1111', 'd1', { name: 'Dana' })), false, 'the same word again changes nothing to show');
});

test('"out" and moving to another document take a device out of the first; a device that goes quiet is gone after three of its own beats, and not before', () => {
  let t = 0; const A = core(), P = A.makePresence(() => t);
  P.heard(inDoc('aaaa1111', 'd1', { beat: 4000 })); P.heard(inDoc('bbbb2222', 'd1', { beat: 4000 }));
  assert.equal(P.heard({ peer: 'aaaa1111', tab: 't1', note: { k: 'doc', doc: 'd1', s: 'out' } }), true); assert.deepEqual(plain(P.here('d1').map((x) => x.peer)), ['bbbb2222']);
  P.heard(inDoc('bbbb2222', 'd2', { beat: 4000 })); assert.deepEqual(plain(P.here('d1')), [], 'it is in the other document now, not both');
  t = 11_999; assert.equal(P.here('d2').length, 1, 'three beats of 4 s have not passed'); t = 12_001; assert.equal(P.here('d2').length, 0, 'and now they have'); assert.equal(P.sweep(), true); assert.equal(P.size, 0);
});

test('a device sets its own beat but cannot stay for ever or vanish at once, and a note that is not well formed shows nothing', () => {
  let t = 0; const A = core(), P = A.makePresence(() => t);
  P.heard(inDoc('aaaa1111', 'd1', { beat: 1e12 })); t = 60_000 * 3 + 1; assert.equal(P.here('d1').length, 0, 'a day-long beat is cut to a minute');
  t = 0; P.heard(inDoc('bbbb2222', 'd2', { beat: 1 })); t = 5_000; assert.equal(P.here('d2').length, 1, 'a beat of one millisecond is raised to two seconds, so a busy page is not shown leaving');
  for (const bad of [null, {}, { k: 'cursor', doc: 'd1', s: 'in' }, { k: 'doc', doc: 'd1', s: 'maybe' }, { k: 'doc', doc: '<img src=x>', s: 'in' }, { k: 'doc', doc: 'x'.repeat(65), s: 'in' }, { k: 'doc', doc: 7, s: 'in' }]) assert.equal(P.heard({ peer: 'cccc3333', tab: 't', note: bad }), false, JSON.stringify(bad));
  assert.equal(P.heard({ peer: '', tab: 't', note: { k: 'doc', doc: 'd1', s: 'in' } }), false, 'a note with no device behind it is nothing');
  assert.deepEqual(plain(P.here('d2').map((x) => x.peer)), ['bbbb2222']); assert.deepEqual(plain(P.here('d1').map((x) => x.peer)), ['aaaa1111'], 'and none of the bad ones got in (only the first device, still within its capped beat)');
});

test('what a note calls its device is only a label: cleaned and cut, and the device is the one the connection is with, never one the note names', () => {
  const P = core().makePresence(() => 0);
  P.heard({ peer: 'aaaa1111', tab: 't', note: { k: 'doc', doc: 'd1', s: 'in', name: '  Da\u0000na\n' + 'x'.repeat(80), peer: 'bbbb2222' } });
  const [who] = P.here('d1'); assert.equal(who.peer, 'aaaa1111', 'a note cannot speak as another device'); assert.ok(who.name.startsWith('Dana') && who.name.length === 40 && !/[\u0000-\u001f]/.test(who.name));   // regex-ok: control characters in a test label
});

test('what is remembered has a cap, so a noisy device cannot grow it', () => {
  const A = core(); let t = 0; const P = A.makePresence(() => t);
  for (let i = 0; i < A.PRES_MAX + 50; i++) { t = i; P.heard(inDoc('peer' + String(i).padStart(4, '0'), 'd1')); }
  assert.equal(P.size, A.PRES_MAX);
  assert.ok(P.here('d1').some((x) => x.peer === 'peer' + String(A.PRES_MAX + 49).padStart(4, '0')), 'the newest are kept');
});

test('this device\'s side: it says "in" while it has a document open and the page is shown, "out" once when it leaves, hides the page or turns presence off', () => {
  const P = core().makePresence(() => 0), sent = [], send = (n) => sent.push(n);
  P.tick({ doc: null, send }); assert.deepEqual(plain(sent), [], 'nothing is said when no document is open');
  P.tick({ doc: 'd1', name: 'Dana', send }); P.tick({ doc: 'd1', name: 'Dana', send });
  assert.deepEqual(sent.map((n) => n.s), ['in', 'in'], 'the beat is the same note again'); assert.equal(sent[0].name, 'Dana'); assert.ok(sent[0].beat >= 2000);
  sent.length = 0; P.tick({ doc: 'd2', send }); assert.deepEqual(sent.map((n) => `${n.s}:${n.doc}`), ['out:d1', 'in:d2'], 'moving says out of the first and in to the second');
  sent.length = 0; P.tick({ doc: 'd2', visible: false, send }); assert.deepEqual(sent.map((n) => `${n.s}:${n.doc}`), ['out:d2'], 'a hidden page is not in a document');
  sent.length = 0; P.tick({ doc: 'd2', send }); P.tick({ doc: 'd2', on: false, send }); assert.deepEqual(sent.map((n) => `${n.s}:${n.doc}`), ['in:d2', 'out:d2'], 'turned off, it leaves and says nothing more');
  sent.length = 0; P.tick({ doc: 'd2', on: false, send }); assert.deepEqual(sent, []);
  sent.length = 0; P.tick({ doc: 'a b', send }); assert.deepEqual(sent, [], 'an id that is not an id is not announced');
});

test('a live note crosses the same channel as requests, does not disturb them, is dropped when too long, and an end that does not listen for it loses it quietly', async () => {
  const [a, b] = memoryChannelPair(), ea = bothWays(a), eb = bothWays(b), heard = [];
  directServer(eb.serving, new Map([['x', Uint8Array.of(1, 2, 3)]])); const carrier = directCarrier(ea.calling);
  eb.live.onMessage((m) => heard.push(m));
  ea.live.send({ k: 'doc', doc: 'd1', s: 'in' });
  assert.deepEqual(heard, [{ k: 'doc', doc: 'd1', s: 'in' }], 'heard whole, without the marker that told it from a request');
  assert.deepEqual(await carrier.list(), ['x'], 'requests still work on the same channel'); assert.deepEqual([...await carrier.get('x')], [1, 2, 3]);
  assert.throws(() => ea.live.send({ pad: 'x'.repeat(LIVE_MAX) }), /too long/, 'refused when sent');
  b.send(JSON.stringify({ t: 'live', pad: 'x'.repeat(LIVE_MAX) })); assert.equal(heard.length, 1, 'and dropped when received');
  eb.live.send({ k: 'doc', doc: 'd2', s: 'in' }); assert.equal(heard.length, 1, 'an end with no listener loses it without an error, and without answering');
});

// ---- two real engines, directly linked ----
const FAST = { pollMs: 30, listenMs: 0, answerMs: 3000, callMs: 1500, waits: [0, 100, 300] };
const opened = [], relays = [];
const open = async (extra = {}) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, rtc: FAST, ...extra }); opened.push(sp); return sp; };
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });
const id = (s) => s.devicePub.slice(0, 8);
async function linkedPair() {
  const r = await startRelay(); relays.push(r); const A = await open(); A.append('ws+', { id: 'w1', name: 'start' }); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const G = await open({ join: link }); await A.setDirect(true); await G.setDirect(true);
  for (const t = Date.now(); !(A.directPeers().includes(id(G)) && G.directPeers().includes(id(A)));) { if (Date.now() - t > 15000) assert.fail('the two devices did not connect'); await A.syncOnce(); await G.syncOnce(); await sleep(40); }
  return { r, A, G };
}

test('between two devices connected directly a live note arrives from the device the link is with, and it is written nowhere: not the log, not the relay', async () => {
  const { r, A, G } = await linkedPair(); await A.settle(); await G.settle();
  const heard = []; const off = G.live.on((m) => heard.push(m));
  const logA = A.view().length, logG = G.view().length, before = (await (await fetch(`${r.url}/`).catch(() => ({ text: async () => '' }))).text()).length;
  const n = A.live.send({ k: 'doc', doc: 'd1', s: 'in', beat: 8000, name: 'Ana', peer: id(G) });
  assert.equal(n, 1, 'put on the one link'); for (let i = 0; i < 50 && !heard.length; i++) await sleep(20);
  assert.equal(heard.length, 1); assert.equal(heard[0].peer, id(A), 'the device is the one the link is signed by, whatever the note says'); assert.equal(heard[0].note.doc, 'd1'); assert.equal(heard[0].note.t, undefined, 'the marker is not part of the note');
  await A.settle(); await G.settle(); await A.syncOnce(); await G.syncOnce();
  assert.equal(A.view().length, logA); assert.equal(G.view().length, logG, 'no entry was made on either side');
  assert.equal((await (await fetch(`${r.url}/`).catch(() => ({ text: async () => '' }))).text()).length, before, 'and the relay holds nothing new');
  off(); A.live.send({ k: 'doc', doc: 'd1', s: 'out' }); await sleep(150); assert.equal(heard.length, 1, 'a stopped listener hears nothing more');
});

test('between two real engines the live note crosses SEALED: it still arrives, and no frame on the wire holds its words', async () => {
  const { A, G } = await linkedPair(); await A.settle(); await G.settle();
  const heard = []; const off = G.live.on((m) => heard.push(m)), from = wire.length;
  A.live.send({ k: 'doc', doc: 'sealed-probe-doc', s: 'in', name: 'Probe Person', peer: id(G) });
  for (let i = 0; i < 50 && !heard.length; i++) await sleep(20);
  assert.equal(heard.length, 1, 'it still arrives'); assert.equal(heard[0].note.doc, 'sealed-probe-doc');
  const frames = wire.slice(from).filter((t) => String(t).includes('"t":"live"'));
  assert.ok(frames.length >= 1, 'a live frame crossed the wire (control: the check below looks at something)');
  for (const f of wire.slice(from)) { assert.ok(!String(f).includes('sealed-probe-doc'), 'a frame holds the document id'); assert.ok(!String(f).includes('Probe Person'), 'a frame holds the name'); }
  for (const f of frames) assert.ok(JSON.parse(String(f).slice(1)).s, 'a live frame (after the one-character chunk marker) carries a sealed body, not fields');
  off();
});

test('a device with direct connections off sends to no one and hears no one: presence does not travel by any other way', async () => {
  const r = await startRelay(); relays.push(r); const A = await open(); A.append('ws+', { id: 'w1', name: 'start' }); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const G = await open({ join: link }); const heard = []; G.live.on((m) => heard.push(m));
  assert.equal(A.live.send({ k: 'doc', doc: 'd1', s: 'in' }), 0, 'nothing to send to when direct is off'); assert.equal(G.live.send({ k: 'doc', doc: 'd1', s: 'in' }), 0);
  for (let i = 0; i < 6; i++) { await A.syncOnce(); await G.syncOnce(); await sleep(40); } assert.deepEqual(heard, []);
});

test('the page draws the strip in the document\'s top row, repaints only that strip, and carries the setting that says what presence is and turns it off', () => {
  const page = read('index.html'), pres = read('presence.js');
  assert.match(page, /<script src="\.\/presence\.js"><\/script>/);
  assert.ok(page.includes(`'<span id="pres" class="pres">'+(ro?'':presenceHtml(d.id))+'</span>'`), 'the strip sits beside the title, and a version being read from history shows none');
  assert.ok(page.includes("if(typeof presenceTick==='function'&&(PRES_BOUND!==ENGINE||presenceDoc()!==PRES.mine()))presenceTick();"), 'the page says where it is when it moves, not on every redraw');
  assert.ok(page.slice(page.indexOf("if(typeof presenceTick==='function')presenceTick();"), page.indexOf('ENGINE.onChange(()=>{refreshLog()')).startsWith("if(typeof presenceTick==='function')presenceTick();"), 'bound to the engine when it is up, before anything is listened for, and a page without the script (a test harness) is not broken by it');
  assert.ok(page.includes('setPresence(') && page.includes('is also kept in this Foldbase, where everyone in it can read it') && page.includes('Nobody showing does not mean nobody is there'), 'the setting says what it is and what an empty strip does not mean');
  assert.ok(pres.includes("for (const el of document.querySelectorAll('#pres, .pres'))"), 'only the strip is repainted');
  assert.ok(read('installs.mjs').includes("'app/presence.js'"));
  assert.doesNotMatch(pres, /appendQ|act\(|localStorage\.setItem\('eodb-(?!presence)/); assert.deepEqual([...pres.matchAll(/ENGINE\.append\('([^']+)'/g)].map((m) => m[1]), ['at='], 'the only entry it writes is this device\'s own activity');
});

test('with straight connections off, the relay\'s socket stays open through the quiet looks, and turning them off does not close it', async () => {
  const r = await startRelay({ port: 0 }), A = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, syncMs: 100 });
  try {
    A.append('ws+', { id: 'w', name: 'W' }); await A.share({ routes: [`relay:${r.url}`] }); for (let i = 0; i < 200 && !A.live.relays(); i++) await sleep(50); assert.equal(A.live.relays(), 1);
    await A.setDirect(true); await A.setDirect(false); let shut = 0; for (let i = 0; i < 120; i++) { if (!A.live.relays()) shut++; await sleep(25); } assert.equal(shut, 0, `closed at ${shut} of 120 looks`);
  } finally { A.close(); await r.close(); }
});

test('a caret in words not sent yet is said where it is in the words the others have', () => {
  const ctx = vm.createContext({}); vm.runInContext(/function presenceCaretIn\([\s\S]*?\n/.exec(read('presence.js'))[0], ctx); const at = ctx.presenceCaretIn;   // regex-ok: our own source
  assert.equal(at('hyphae AT, while', 9, 'hyphae, while'), 6, 'typed and not sent: before the comma, not after it'); assert.equal(at('hyphae AT, while', 9, 'hyphae AT, while'), 9);
  assert.equal(at('hyph, while', 4, 'hyphae, while'), 6, 'letters taken out and not sent'); assert.equal(at('abc', 3, 'abc'), 3); assert.equal(at('abcd', 4, 'abc'), 3); assert.equal(at('new', 1, ''), 0);
});
