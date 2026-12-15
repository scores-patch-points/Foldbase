// vlc.js: VLC as the player from inside the app, and what it does where there is no VLC or no server (the browser-only version: nothing changes). The page's own pieces are stubbed; the bridge is tested in vlc-bridge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

import { page as wholePage, rulesFor } from './page.mjs';
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
const reply = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

function load({ stored = new Map(), mine = 'me', media = {}, blobs = {}, items = [] } = {}) {
  const nodes = {}, snacks = [], sheets = [], progress = [], played = [], calls = []; let clockNow = 1000;
  const el = (id) => ({ id, hidden: false, set innerHTML(h) { this._h = h; }, get innerHTML() { return this._h || ''; }, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, querySelector: () => null });
  const document = { body: { appendChild: (n) => { nodes[n.id] = n; } }, getElementById: (id) => nodes[id] || null, createElement: () => el('') };
  const ctx = vm.createContext({
    document, localStorage: { getItem: (k) => (stored.has(k) ? stored.get(k) : null), setItem: (k, v) => stored.set(k, v), removeItem: (k) => stored.delete(k) },
    fetch: (...a) => globalThis.fetch(...a), performance: { now: () => clockNow }, setTimeout: () => 0, setInterval: () => 1, clearInterval: () => {}, Blob, URL, encodeURIComponent, Math, Number, String, Object, JSON, Array, Promise, Infinity, AbortSignal: undefined,
    esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), ic: (n) => `[${n}]`, clock: (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`,
    snack: (m) => snacks.push(m), bottomSheet: (t, b) => sheets.push({ t, b }), closeM: () => {}, myServer: () => mine, setProgress: (...a) => progress.push(a), play: (...a) => played.push(a), render: () => { ctx.renders = (ctx.renders || 0) + 1; },
    EODB_MEDIA: { fileFor: async (id) => media[id] || null }, BLOBS: { get: (h) => blobs[h] || null }, audioItems: () => items, U: { sel: 'home' },
  });
  vm.runInContext(read('vlc.js') + '\n;globalThis.api = { vlcPref, setVlcPref, vlcExt, vlcState, vlcKnown, vlcUsable, vlcSend, vlcTry, playApp, vlcPlayAudio, vlcAudioBtn, vlcInstallSheet, vlcRecheck, vlcStreamAddress, vlcStream, vlcBarOpen, vlcBarHtml, vlcPoll, vlcTime, vlcCmd, vlcToggle, vlcStop, vlcClose, playhead, vlcCardHtml, setState(s) { VLC_STATE = s; }, get bar() { return VLC_BAR; }, set bar(v) { VLC_BAR = v; } };', ctx);
  return { api: ctx.api, ctx, nodes, snacks, sheets, progress, played, calls, tick: (ms) => { clockNow += ms; }, stored };
}
const USABLE = { supported: true, installed: true, running: false }, VIDEO = { id: 'video-abcdef', title: 'Trip', server: 'me', mime: 'video/mp4', playable: true };
const file = (name = 'trip.mkv', n = 50) => Object.assign(new Blob([new Uint8Array(n)], { type: 'video/x-matroska' }), { name });

test('the state is asked for once: a server with the bridge says what VLC is; no server, or one that is not paired, makes it unavailable and the page carries on as before', async () => {
  const t = load(); assert.deepEqual(plain(await t.api.vlcState(async (u) => { t.calls.push(u); return reply(USABLE); })), USABLE); assert.equal(t.calls[0], './vlc/state'); assert.ok(t.api.vlcKnown() && t.api.vlcUsable());
  assert.deepEqual(plain(await t.api.vlcState(async () => reply({}, 401))), { unavailable: true, why: 'pair' }); assert.deepEqual(plain(await t.api.vlcState(async () => reply({}, 404))), { unavailable: true, why: 'none' }); assert.deepEqual(plain(await t.api.vlcState(async () => { throw new Error('offline'); })), { unavailable: true, why: 'none' });
  assert.ok(!t.api.vlcKnown() && !t.api.vlcUsable()); assert.ok(!t.api.vlcKnown({ supported: false, installed: false })); assert.ok(t.api.vlcKnown({ supported: true, installed: false }) && !t.api.vlcUsable({ supported: true, installed: false }));
  assert.deepEqual(['a.MKV', 'b.mp3', 'c'].map((n) => t.api.vlcExt(n, '')), ['mkv', 'mp3', '']); assert.equal(t.api.vlcExt('noext', 'video/webm'), 'webm'); assert.equal(t.api.vlcExt('', 'application/x-sh'), '');
});

test('sending: asked for without the file first, the file only when the server says it has not got it, the id and size in the address, and a refusal comes back with its code and words', async () => {
  const t = load(), seen = []; const f = (script) => async (u, o) => { seen.push([u, o]); return script.shift(); };
  assert.deepEqual(plain(await t.api.vlcSend({ id: 'video-abcdef', blob: file(), ext: 'mkv', from: 12.7 }, f([reply({}, 200)]))), { ok: true }); assert.equal(seen[0][0], './vlc/play?id=video-abcdef&ext=mkv&size=50&start=12'); assert.equal(seen[0][1].body, undefined, 'nothing sent when it is already there'); assert.equal(seen.length, 1);
  seen.length = 0; const b = file(); await t.api.vlcSend({ id: 'video-abcdef', blob: b, ext: 'mkv' }, f([reply({ code: 'NEED_BYTES' }, 409), reply({}, 200)])); assert.equal(seen.length, 2); assert.equal(seen[1][1].body, b); assert.equal(seen[1][1].headers['content-type'], 'application/octet-stream'); assert.equal(seen[1][1].credentials, 'same-origin'); assert.deepEqual(t.snacks, ['Sending it to VLC…']);
  assert.deepEqual(plain(await t.api.vlcSend({ id: 'x'.repeat(8), blob: b, ext: 'mkv' }, f([reply({ error: 'VLC was not found on this computer', code: 'NO_VLC' }, 501)]))), { ok: false, code: 'NO_VLC', why: 'VLC was not found on this computer' }); assert.deepEqual(plain(await t.api.vlcSend({ id: 'x'.repeat(8), blob: b, ext: 'mkv' }, f([reply(null, 500)]))).ok, false);
});

test('Play on a video: VLC takes it where it can, and everywhere else the app\'s own player does, untouched: no server, a choice of the app\'s player, a video on another device, VLC missing for a file the browser can play', async () => {
  const sent = []; const run = async (m, o = {}, state = USABLE, f) => { const t = load({ media: { [m.id]: file() }, ...o }); t.api.setState(state); globalThis.fetch = f || (async (u) => { sent.push(u); return reply({ playing: true }); }); return { t, took: await t.api.vlcTry(m, 30) }; };
  let r = await run(VIDEO); assert.equal(r.took, true); assert.match(sent.filter((u) => u.startsWith('./vlc/play')).at(-1), /^\.\/vlc\/play\?id=video-abcdef&ext=mkv&size=50&start=30$/); assert.equal(r.t.api.bar.title, 'Trip'); assert.equal(r.t.api.bar.kind, 'video');
  sent.length = 0; r = await run(VIDEO, {}, { unavailable: true, why: 'none' }); assert.equal(r.took, false); assert.equal(sent.length, 0, 'no server: nothing is sent, nothing changes');   // (a controller opening asks where VLC is once: that is /vlc/now, and only after VLC took it)
  r = await run(VIDEO, { stored: new Map([['eodb-player', 'app']]) }); assert.equal(r.took, false); assert.equal(sent.length, 0, 'the choice of the app\'s player');
  r = await run({ ...VIDEO, server: 'someone-else' }); assert.equal(r.took, false); assert.equal(sent.length, 0, 'on another device: the app\'s player streams it');
  r = await run(VIDEO, {}, { supported: true, installed: false }); assert.equal(r.took, false); assert.equal(r.t.sheets.length, 0, 'it plays here, and nobody is nagged');
  r = await run({ ...VIDEO, playable: false }, {}, { supported: true, installed: false }); assert.equal(r.took, true); assert.equal(r.t.sheets[0].t, 'This needs VLC'); assert.match(r.t.sheets[0].b, /href="https:\/\/www\.videolan\.org\/vlc\/" target="_blank" rel="noopener noreferrer">Get VLC/); assert.match(r.t.sheets[0].b, /vlcRecheck\('video-abcdef'\)/, 'a file the browser cannot play, and no VLC: it says how to get it');
  const t = load({ media: { [VIDEO.id]: file() } }); t.api.setState(USABLE); globalThis.fetch = async () => reply({ error: 'VLC did not answer in time', code: 'NOT_UP' }, 502); assert.equal(await t.api.vlcTry(VIDEO, 0), false); assert.match(t.snacks.at(-1), /VLC could not play it \(VLC did not answer in time\)\. Playing it here\./, 'a failure falls back to the app\'s player and says so');
  const gone = load({ media: { [VIDEO.id]: file() } }); gone.api.setState(USABLE); globalThis.fetch = async () => reply({ error: 'x', code: 'NO_VLC' }, 501); await gone.api.vlcTry(VIDEO, 0); assert.equal(gone.api.vlcUsable(), false, 'VLC was removed since: remembered');
  const none = load(); none.api.setState(USABLE); assert.equal(await none.api.vlcTry(VIDEO, 0), false, 'a file that is not kept here is the app\'s to play');
  const once = load({ media: { [VIDEO.id]: file() } }); once.api.setState(USABLE); once.api.playApp(VIDEO.id, 5); assert.deepEqual(once.played, [[VIDEO.id, 5]]); globalThis.fetch = async () => reply({}); assert.equal(await once.api.vlcTry(VIDEO, 5), false, 'one play in the app\'s player'); assert.equal(await once.api.vlcTry(VIDEO, 5), true, 'and the next is VLC\'s again');
});

test('the controller shows where VLC is, carries the clock forward between answers, keeps the place for Resume, goes away when VLC is closed, and never puts what a title says into the page as markup', async () => {
  const t = load(); t.api.vlcBarOpen({ kind: 'video', id: 'video-abcdef', title: '<img src=x onerror=1>Trip' });
  assert.ok(!t.nodes.vlcbar.innerHTML.includes('<img') && t.nodes.vlcbar.innerHTML.includes('&lt;img'), 'escaped'); assert.match(t.nodes.vlcbar.innerHTML, /in VLC/);
  const ask = (n) => async () => reply(n); await t.api.vlcPoll(ask({ running: true, playing: true, time: 10, length: 100, volume: 256 })); assert.equal(Math.round(t.api.vlcTime()), 10); t.tick(2500); assert.equal(Math.round(t.api.vlcTime()), 13, 'carried forward by the clock while it plays');
  await t.api.vlcPoll(ask({ running: true, playing: false, time: 40, length: 100, volume: 256 })); t.tick(5000); assert.equal(Math.round(t.api.vlcTime()), 40, 'not while it is paused'); assert.match(t.nodes.vlcbar.innerHTML, />Play<\/button>/);
  assert.deepEqual(t.progress.map((p) => p[1]), [10, 40], 'the place is kept as it moves'); await t.api.vlcPoll(ask({ running: true, playing: true, time: 42, length: 100 })); assert.equal(t.progress.length, 2, 'not for every second');
  await t.api.vlcPoll(ask({ running: true, playing: false, time: 99, length: 100 })); assert.deepEqual(t.progress.at(-1), ['video-abcdef', 0], 'at the end it starts from the beginning next time'); const n = t.progress.length; await t.api.vlcPoll(ask({ running: true, playing: false, time: 99, length: 100 })); assert.equal(t.progress.length, n);
  const sent = []; globalThis.fetch = async (u, o) => { sent.push([u, o.method]); return reply({ running: true, playing: false, time: 55, length: 100, volume: 300 }); };
  await t.api.vlcCmd('seek', 55.4); assert.deepEqual(sent.at(-1), ['./vlc/cmd?c=seek&v=55', 'POST']); assert.equal(t.api.bar.now.time, 55); await t.api.vlcToggle(); assert.equal(sent.at(-1)[0], './vlc/cmd?c=play&v=undefined'.replace('&v=undefined', ''), 'paused: the toggle plays');
  await t.api.vlcPoll(ask({ running: true, playing: true, time: 56, length: 100 })); await t.api.vlcToggle(); assert.equal(sent.at(-1)[0], './vlc/cmd?c=pause', 'playing: the toggle pauses'); await t.api.vlcCmd('fullscreen'); assert.equal(sent.at(-1)[0], './vlc/cmd?c=fullscreen');
  for (let i = 0; i < 2; i++) await t.api.vlcPoll(ask({ running: false })); assert.ok(t.api.bar, 'one or two missed answers do not close it'); await t.api.vlcPoll(ask({ running: false })); assert.equal(t.api.bar, null); assert.equal(t.nodes.vlcbar.hidden, true, 'VLC was closed: the controller goes');
  t.api.vlcBarOpen({ kind: 'audio', id: 'h'.repeat(8), title: 'Memo' }); assert.ok(!t.nodes.vlcbar.innerHTML.includes('Full screen'), 'no full screen for sound'); await t.api.vlcStop(); assert.equal(sent.at(-1)[0], './vlc/cmd?c=stop'); assert.equal(t.api.bar, null);
});

test('playhead(): VLC\'s when VLC is playing, the app\'s own video\'s otherwise, nothing when nothing is playing', async () => {
  const t = load(); assert.equal(t.api.playhead(), null);
  t.nodes.pvid = { currentTime: 12.5, paused: false }; t.ctx.PLAYER = { id: 'video-abcdef' }; assert.deepEqual(plain(t.api.playhead()), { source: 'video', id: 'video-abcdef', time: 12.5, playing: true });
  t.api.vlcBarOpen({ kind: 'video', id: 'video-abcdef', title: 'Trip' }); await t.api.vlcPoll(async () => reply({ running: true, playing: true, time: 30, length: 100 })); t.tick(1000); const p = plain(t.api.playhead()); assert.deepEqual([p.source, p.id, Math.round(p.time), p.playing], ['vlc', 'video-abcdef', 31, true]);
});

test('audio: a button only where VLC can be used and chosen, the recording sent under its own hash, and a recording that is not here says so', async () => {
  const hash = 'ab'.repeat(32), items = [{ hash, mime: 'audio/webm', title: 'Memo', doc: 'd1' }], t = load({ items, blobs: { [hash]: { bytes: new Uint8Array(40), type: 'audio/webm' } } });
  assert.equal(t.api.vlcAudioBtn({ hash }), ''); t.api.setState(USABLE); assert.match(t.api.vlcAudioBtn({ hash }), new RegExp(`onclick="vlcPlayAudio\\('${hash}'\\)">Play in VLC`)); assert.equal(load({ stored: new Map([['eodb-player', 'app']]) }).api.vlcAudioBtn({ hash }), '');
  const sent = []; globalThis.fetch = async (u) => { sent.push(u); return reply({ playing: true }); }; assert.equal(await t.api.vlcPlayAudio(hash), true); assert.match(sent.filter((u) => u.startsWith('./vlc/play')).at(-1), new RegExp(`^\\./vlc/play\\?id=${hash}&ext=webm&size=40&start=0$`)); assert.equal(t.api.bar.kind, 'audio');
  const none = load({ items, blobs: {} }); assert.equal(await none.api.vlcPlayAudio(hash), false); assert.deepEqual(none.snacks, ['It is not on this device yet.']);
});

test('the Settings card appears only where a server can reach VLC, says what the choice does, and turns it off and on; the page loads it and styles the controller with only the theme\'s colours', () => {
  const t = load(); assert.equal(t.api.vlcCardHtml(), '', 'a page on the web: no card');
  t.api.setState(USABLE); assert.match(t.api.vlcCardHtml(), /Use VLC to play videos and audio/); assert.match(t.api.vlcCardHtml(), /<input type="checkbox" checked /); assert.match(t.api.vlcCardHtml(), /open in VLC, with its own window and menus/);
  t.api.setVlcPref('app'); assert.equal(t.stored.get('eodb-player'), 'app'); assert.ok(!/<input type="checkbox" checked /.test(t.api.vlcCardHtml()), 'unchecked');   // regex-ok: our own markup
  assert.match(t.api.vlcCardHtml(), /play in the app’s own player|play in the app\u2019s own player/); t.api.setVlcPref('vlc'); assert.equal(t.stored.has('eodb-player'), false);
  t.api.setState({ supported: true, installed: false }); assert.match(t.api.vlcCardHtml(), /VLC was not found on this computer\. It is a free player: <a href="https:\/\/www\.videolan\.org\/vlc\/"/);
  const page = wholePage(); assert.match(page, /<script src="\.\/vlc\.js"><\/script>/); assert.ok(page.includes("if(typeof vlcTry==='function'&&await vlcTry(m,from))return;stopPlayer();"), 'Play asks VLC first, and the app\'s player is what is left');
  assert.ok(page.includes("(vl?' in VLC':'')") && page.includes("playApp(\\''+id+'\\','+(at||0)+')\">Play in the app"), 'the sheet says which, and offers the other'); assert.ok(page.includes("(typeof vlcAudioBtn==='function'?vlcAudioBtn(x):'')") && page.includes("(typeof vlcCardHtml==='function'?vlcCardHtml():'')"));
  const css = rulesFor(/#vlcbar|\.vlc/);   // regex-ok: selectors assert.ok(css.length > 300 && !/#[0-9a-fA-F]{3,8}\b/.test(css.replace(/#vlcbar/g, '')), 'no colour written into it'); assert.ok(read('installs.mjs').includes("'app/vlc.js'") && read('installs.mjs').includes("'app/vlc-bridge.mjs'"));   // regex-ok: reading our own CSS for colours
});

test('a stream address: rtsp, rtmp, udp and the like, or a web address that is a playlist or a manifest; a plain web page, a file and a script are not', () => {
  const t = load(), a = t.api.vlcStreamAddress;
  for (const ok of ['rtsp://cam.local/s', 'RTMP://live.example/app', 'udp://@:1234', 'https://x.example/live/index.m3u8', 'http://x.example/a/b.MPD?x=1', 'https://x.example/radio.pls', '  rtsp://cam.local/s  ']) assert.ok(a(ok), ok);
  assert.equal(a('  rtsp://cam.local/s  '), 'rtsp://cam.local/s', 'trimmed');
  for (const no of ['https://example.com/', 'https://example.com/page.html', 'https://x.example/video.mp4', 'example.com', 'file:///tmp/x.m3u8', 'javascript:alert(1)', 'rtsp://a b/c', 'rtsp://a/b\nquit', '', null, 'tides at dover']) assert.equal(a(no), null, String(no));
});

test('playing a stream: in VLC where the page has a server and VLC; with no server it says what is needed and sends nothing; with VLC missing it shows the way to get it; a failure is said in words; the controller says Live and has no seek', async () => {
  const sent = []; globalThis.fetch = async (u, o) => { sent.push([u, o && o.method]); return reply({ playing: true }); };
  const t = load(); t.api.setState(USABLE); assert.equal(await t.api.vlcStream('rtsp://cam.local/s1'), true); assert.deepEqual(sent[0], ['./vlc/stream?url=rtsp%3A%2F%2Fcam.local%2Fs1', 'POST']); assert.equal(t.api.bar.kind, 'stream'); assert.equal(t.api.bar.title, 'cam.local');
  assert.match(t.nodes.vlcbar.innerHTML, /<span class="vb-t">Live<\/span>/); assert.ok(!t.nodes.vlcbar.innerHTML.includes('vb-seek') && !t.nodes.vlcbar.innerHTML.includes('seek'), 'a live stream has nothing to seek in'); assert.match(t.nodes.vlcbar.innerHTML, /Full screen/);
  await t.api.vlcPoll(async () => reply({ running: true, playing: true, time: 5, length: 600, volume: 256 })); assert.ok(t.nodes.vlcbar.innerHTML.includes('vb-seek'), 'a stream that has a length (a playlist of a recording) can be sought in');
  sent.length = 0; const none = load(); none.api.setState({ unavailable: true, why: 'none' }); assert.equal(await none.api.vlcStream('rtsp://cam.local/s1'), false); assert.equal(sent.length, 0); assert.deepEqual(none.snacks, ['A stream like this plays in VLC, on a computer that runs the Foldbase app.']);
  const gone = load(); gone.api.setState({ supported: true, installed: false }); assert.equal(await gone.api.vlcStream('rtsp://cam.local/s1'), false); assert.equal(gone.sheets[0].t, 'This needs VLC'); assert.equal(sent.length, 0);
  globalThis.fetch = async () => reply({ error: 'that is not a stream address VLC is given', code: 'BAD' }, 400); const bad = load(); bad.api.setState(USABLE); assert.equal(await bad.api.vlcStream('rtsp://x/y'), false); assert.match(bad.snacks.at(-1), /VLC could not play it \(that is not a stream address VLC is given\)\./);
  globalThis.fetch = async () => reply({ error: 'VLC was not found on this computer', code: 'NO_VLC' }, 501); const missing = load(); missing.api.setState(USABLE); await missing.api.vlcStream('rtsp://x/y'); assert.equal(missing.api.vlcUsable(), false, 'remembered');
  const page = wholePage(); assert.ok(page.includes("function streamRow(q){const a=typeof vlcStreamAddress==='function'?vlcStreamAddress(q):null;") && page.includes("const sr=typeof streamRow==='function'?streamRow(q):null;if(sr)JUMP.unshift(sr);"), 'offered first in the search box');
});
