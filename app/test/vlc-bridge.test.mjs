// the VLC bridge, run against a stand-in for VLC's remote-control interface (a small program that opens the same kind of UNIX socket and answers the same commands, found by VLC_PATH like the real one): the copy kept in a private cache,
// VLC started on it, its controls and its playhead passed through, what is refused, and the routes over a real socket. No real VLC is started here (that was tried by hand: see the head of vlc-bridge.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Readable } from 'node:stream';
import { makeVlc, vlcPath, rcCommand, rcAsk, vlcRoute, streamUrl } from '../vlc-bridge.mjs';

const FAKE = `#!/usr/bin/env node
const net = require('net'), fs = require('fs');
const i = process.argv.indexOf('--rc-unix'), sock = process.argv[i + 1];
fs.writeFileSync(sock + '.pid', String(process.pid)); fs.writeFileSync(sock + '.args', process.argv.slice(2).join(' '));
const s = { playing: false, time: 0, length: 0, vol: 256 };
setInterval(() => { if (s.playing) s.time++; }, 1000);
net.createServer((c) => { c.on('data', (d) => { for (const line of d.toString().split('\\n').map((x) => x.trim()).filter(Boolean)) { const [cmd, ...r] = line.split(' '), a = r.join(' ');
  if (cmd === 'add') { s.playing = true; s.time = 0; s.length = 120; s.file = a; c.write('status change: ( new input: file://' + a + ' )\\n'); }
  else if (cmd === 'is_playing') c.write((s.playing ? 1 : 0) + '\\n'); else if (cmd === 'get_time') c.write(s.time + '\\n'); else if (cmd === 'get_length') c.write(s.length + '\\n');
  else if (cmd === 'volume') { if (a) s.vol = +a; c.write('status change: ( audio volume: ' + s.vol + ' )\\nvolume: returned 0 (no error)\\n'); } else if (cmd === 'pause') s.playing = !s.playing; else if (cmd === 'play') s.playing = true; else if (cmd === 'stop') { s.playing = false; s.time = 0; }
  else if (cmd === 'seek') s.time = +a; else if (['clear', 'f', 'faster', 'slower', 'normal', 'atrack', 'strack'].includes(cmd)) { /* accepted */ } else c.write('Unknown command \`' + cmd + "'. Type \`help' for help.\\n");
  if (!['is_playing', 'get_time', 'get_length', 'volume'].includes(cmd)) c.write(cmd + ': returned 0 (no error)\\n'); }
  c.write('> '); }); }).listen(sock);
`;
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlc-')), bin = path.join(dir, 'fakevlc'); fs.writeFileSync(bin, FAKE, { mode: 0o755 });
  const vlc = makeVlc({ env: { VLC_PATH: bin }, platform: 'linux', dir: path.join(dir, 'state') });
  const stop = () => { try { process.kill(Number(fs.readFileSync(vlc.sock + '.pid', 'utf8')), 'SIGTERM'); } catch (e) { /* not started */ } };
  return { dir, bin, vlc, stop };
}
const file = (n = 20000) => Buffer.alloc(n, 7);

test('VLC is found where it is named or where it usually is, never invented; a command is one of a short list, and numbers must be whole numbers in a range', () => {
  const has = (...ps) => (p) => ps.includes(p);
  assert.equal(vlcPath({ env: { VLC_PATH: '/x/vlc' }, platform: 'darwin', exists: has('/x/vlc') }), '/x/vlc'); assert.equal(vlcPath({ env: { VLC_PATH: '/x/vlc' }, platform: 'darwin', exists: has('/Applications/VLC.app/Contents/MacOS/VLC') }), null, 'a named one that is not there is not replaced by another');
  assert.equal(vlcPath({ env: {}, platform: 'darwin', exists: has('/Applications/VLC.app/Contents/MacOS/VLC') }), '/Applications/VLC.app/Contents/MacOS/VLC'); assert.equal(vlcPath({ env: {}, platform: 'linux', exists: has('/usr/bin/vlc') }), '/usr/bin/vlc'); assert.equal(vlcPath({ env: {}, platform: 'win32', exists: () => true }), null);
  assert.deepEqual(['pause', 'play', 'stop', 'fullscreen', 'faster'].map((c) => rcCommand(c)), ['pause', 'play', 'stop', 'f', 'faster']);
  assert.equal(rcCommand('seek', '30'), 'seek 30'); assert.equal(rcCommand('volume', '200'), 'volume 200'); assert.equal(rcCommand('atrack', '2'), 'atrack 2'); assert.equal(rcCommand('strack', '-1'), 'strack -1');
  for (const [c, v] of [['seek', '-1'], ['seek', '1.5'], ['seek', 'abc'], ['seek', '9999999'], ['volume', '513'], ['atrack', '65'], ['add', '/etc/passwd'], ['quit', ''], ['shutdown', ''], ['__proto__', ''], ['constructor', ''], ['toString', ''], ['hasOwnProperty', ''], ['seek', '3\nquit']]) assert.equal(rcCommand(c, v), null, `${c} ${v}`);
});

test('state says whether VLC is on this computer and running, and nothing of this computer\'s folders; Windows is said not to be supported yet', async () => {
  const none = makeVlc({ env: {}, platform: 'linux', dir: fs.mkdtempSync(path.join(os.tmpdir(), 'vlc-')), exists: () => false }); assert.deepEqual(await none.state(), { supported: true, installed: false, running: false });
  await assert.rejects(none.play({ id: 'abcdef', ext: 'mp4', size: 10, body: Readable.from([Buffer.alloc(10)]) }), (e) => e.code === 'NO_VLC');
  const win = makeVlc({ env: {}, platform: 'win32', dir: os.tmpdir() }); assert.equal((await win.state()).supported, false); await assert.rejects(win.play({ id: 'abcdef', ext: 'mp4', size: 1 }), (e) => e.code === 'UNSUPPORTED');
  const t = setup(); try { const s = await t.vlc.state(); assert.deepEqual(s, { supported: true, installed: true, running: false }); assert.ok(!JSON.stringify(s).includes(t.dir)); } finally { t.stop(); }
});

test('playing: the file is asked for first, copied once into a cache only this person can enter, VLC is started with the remote-control socket and not a network port, and a second play of the same file sends nothing', async () => {
  const t = setup(); try {
    await assert.rejects(t.vlc.play({ id: 'video-1', ext: 'mkv', size: 20000 }), (e) => e.code === 'NEED_BYTES', 'not cached: it says so, and nothing is started');
    assert.equal((await t.vlc.state()).running, false);
    const r = await t.vlc.play({ id: 'video-1', ext: 'MKV', size: 20000, body: Readable.from([file(12000), file(8000)]) }); assert.deepEqual(r, { playing: true, name: 'video-1-20000.mkv' });
    const cached = path.join(t.vlc.cache, 'video-1-20000.mkv'); assert.equal(fs.statSync(cached).size, 20000); assert.equal(fs.statSync(cached).mode & 0o777, 0o600, 'a copy only the owner reads'); assert.equal(fs.statSync(path.join(t.dir, 'state')).mode & 0o777, 0o700, 'a folder only the owner enters');
    const args = fs.readFileSync(t.vlc.sock + '.args', 'utf8'); assert.match(args, /--extraintf oldrc --rc-fake-tty --rc-unix /); assert.doesNotMatch(args, /--rc-host|--http|--extraintf http/, 'no port of any kind');
    const now = await t.vlc.now(); assert.deepEqual([now.running, now.playing, now.length, now.volume], [true, true, 120, 256]);
    const again = await t.vlc.play({ id: 'video-1', ext: 'mkv', size: 20000 }); assert.equal(again.playing, true, 'cached: no bytes needed'); assert.equal((await t.vlc.state()).running, true);
    const seeked = await t.vlc.play({ id: 'video-1', ext: 'mkv', size: 20000, start: 40 }); assert.ok(seeked.playing); assert.equal((await t.vlc.now()).time >= 40, true, 'it resumes where it was');
  } finally { t.stop(); }
});

test('what is refused: an id, an extension or a size that is not what a media file has, a copy that arrives at a different size (left no trace), a start that is not a time', async () => {
  const t = setup(); try {
    const body = () => Readable.from([file(100)]);
    for (const bad of [{ id: '../../etc/x', ext: 'mp4', size: 100 }, { id: 'a b c d e', ext: 'mp4', size: 100 }, { id: 'abcdef', ext: 'sh', size: 100 }, { id: 'abcdef', ext: 'mp4/../x', size: 100 }, { id: 'abcdef', ext: 'mp4', size: 0 }, { id: 'abcdef', ext: 'mp4', size: -5 }, { id: 'abcdef', ext: 'mp4', size: 2 ** 40 }, { id: 'abcdef', ext: 'mp4', size: 'big' }, { id: 'abcdef', ext: 'mp4', size: 100, start: -3 }, { id: 'abcdef', ext: 'mp4', size: 100, start: 99999999 }]) await assert.rejects(t.vlc.play({ ...bad, body: body() }), (e) => e.code === 'BAD', JSON.stringify(bad));
    await assert.rejects(t.vlc.play({ id: 'short-copy', ext: 'mp4', size: 500, body: body() }), (e) => e.code === 'BAD' && /different size/.test(e.message)); assert.deepEqual(fs.readdirSync(t.vlc.cache), [], 'neither the copy nor a half-written one is kept');
    assert.equal((await t.vlc.state()).running, false, 'nothing was started for any of them');
  } finally { t.stop(); }
});

test('the controls reach VLC and the answer is where VLC is afterwards; the playhead is read as seconds; anything else is refused; with VLC not running it says so', async () => {
  const t = setup(); try {
    await assert.rejects(t.vlc.command('pause'), (e) => e.code === 'NOT_UP'); assert.deepEqual(await t.vlc.now(), { running: false, playing: false, time: 0, length: 0, volume: null });
    await t.vlc.play({ id: 'audio-1', ext: 'mp3', size: 5000, body: Readable.from([file(5000)]) });
    assert.equal((await t.vlc.command('pause')).playing, false); assert.equal((await t.vlc.command('play')).playing, true);
    { const at = (await t.vlc.command('seek', '75')).time; assert.ok(at >= 75 && at <= 77, String(at)); } assert.equal((await t.vlc.command('volume', '300')).volume, 300); for (const c of ['fullscreen', 'faster', 'slower', 'normal']) assert.equal((await t.vlc.command(c)).running, true);
    assert.equal((await t.vlc.command('stop')).playing, false);
    for (const [c, v] of [['seek', '-5'], ['add', '/etc/passwd'], ['quit', '']]) await assert.rejects(t.vlc.command(c, v), (e) => e.code === 'BAD');
  } finally { t.stop(); }
});

test('a copy not touched for a week is removed the next time something is played; a recent one is kept', async () => {
  const t = setup(); try {
    await t.vlc.play({ id: 'recent-1', ext: 'mp4', size: 3000, body: Readable.from([file(3000)]) }); await t.vlc.play({ id: 'old-one-1', ext: 'mp4', size: 3000, body: Readable.from([file(3000)]) });
    const old = path.join(t.vlc.cache, 'old-one-1-3000.mp4'), long = new Date(Date.now() - 8 * 86400000); fs.utimesSync(old, long, long);
    await t.vlc.play({ id: 'recent-1', ext: 'mp4', size: 3000 }); assert.deepEqual(fs.readdirSync(t.vlc.cache), ['recent-1-3000.mp4']);
  } finally { t.stop(); }
});

test('over a real socket: state, the file asked for (409) then sent (200), the playhead, a control, a wrong method refused, VLC missing said as 501', async () => {
  const t = setup(), say = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const srv = http.createServer(async (req, res) => { const u = new URL(req.url, 'http://x'); if (!(await vlcRoute(req, res, u, t.vlc, say))) say(res, 404, { error: 'not here' }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}`, post = (p, body) => fetch(base + p, { method: 'POST', body, headers: body ? { 'content-type': 'application/octet-stream' } : { 'content-length': '0' } });
  try {
    assert.deepEqual(await (await fetch(base + '/vlc/state')).json(), { supported: true, installed: true, running: false });
    const ask = await post('/vlc/play?id=route-1&ext=mp4&size=9000'); assert.equal(ask.status, 409); assert.equal((await ask.json()).code, 'NEED_BYTES');
    const sent = await post('/vlc/play?id=route-1&ext=mp4&size=9000&start=0', file(9000)); assert.equal(sent.status, 200); assert.equal((await sent.json()).playing, true);
    const now = await (await fetch(base + '/vlc/now')).json(); assert.deepEqual([now.running, now.playing, now.length], [true, true, 120]);
    const c = await post('/vlc/cmd?c=seek&v=50'); const at = (await c.json()).time; assert.ok(at >= 50 && at <= 52, `the playhead moves on by itself, as VLC's does: ${at}`); assert.equal((await post('/vlc/cmd?c=quit')).status, 400); assert.equal((await post('/vlc/play?id=x&ext=exe&size=5', file(5))).status, 400);
    assert.equal((await fetch(base + '/vlc/cmd?c=pause')).status, 405); assert.equal((await fetch(base + '/vlc/play')).status, 405); assert.equal((await fetch(base + '/vlc/other')).status, 404);
  } finally { srv.close(); t.stop(); }
  const none = makeVlc({ env: {}, platform: 'linux', dir: fs.mkdtempSync(path.join(os.tmpdir(), 'vlc-')), exists: () => false });
  const off = http.createServer(async (req, res) => { await vlcRoute(req, res, new URL(req.url, 'http://x'), none, say); }); await new Promise((r) => off.listen(0, '127.0.0.1', r));
  try { const r = await fetch(`http://127.0.0.1:${off.address().port}/vlc/play?id=abcdef&ext=mp4&size=9`, { method: 'POST', body: Buffer.alloc(9) }); assert.equal(r.status, 501); assert.equal((await r.json()).code, 'NO_VLC'); } finally { off.close(); }
});

// the real VLC, where this computer has it: no window and no sound (-I dummy --no-video --aout dummy, the test's own extra arguments), a one-second system sound as the file
const REAL = vlcPath(), SOUND = '/System/Library/Sounds/Glass.aiff';
test('the real VLC: the bridge starts it on a copy, passes its playhead and a control through the socket, and the socket is private', { skip: process.env.FOLDBASE_TEST_REAL_VLC !== '1' ? 'starts the real VLC: run with FOLDBASE_TEST_REAL_VLC=1' : !REAL || !fs.existsSync(SOUND) ? 'VLC (or the sample sound) is not on this computer' : false, timeout: 90000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlc-real-')), vlc = makeVlc({ dir, extraArgs: ['-I', 'dummy', '--no-video', '--aout', 'dummy', '--repeat'] }), bytes = fs.readFileSync(SOUND);
  try {
    assert.deepEqual(await vlc.state(), { supported: true, installed: true, running: false });
    const r = await vlc.play({ id: 'real-test-1', ext: 'aiff', size: bytes.length, body: Readable.from([bytes]) }); assert.equal(r.playing, true);
    let n = await vlc.now(); assert.equal(n.running, true); for (let i = 0; i < 100 && !(n.length >= 1); i++) { await new Promise((r) => setTimeout(r, 100)); n = await vlc.now(); } // VLC answers before it has opened the sound; the app asks again and again too
    assert.ok(n.length >= 1, `its length: ${JSON.stringify(n)}`); assert.equal(fs.statSync(vlc.sock).isSocket(), true); assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    const p = await vlc.command('pause'); assert.equal(p.running, true); assert.equal((await vlc.command('volume', '128')).running, true); assert.equal((await vlc.state()).running, true);
  } finally { try { await rcAsk(vlc.sock, ['quit'], { quiet: 100, wait: 1500 }); } catch (e) { /* not running */ } fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a stream address is given to VLC only by its shape: a scheme from a short list and nothing that could start a second command; local files, discs, capture devices and scripts are not on the list', async () => {
  for (const ok of ['rtsp://cam.local:554/stream1', 'rtmp://live.example/app/key', 'udp://@239.0.0.1:1234', 'rtp://@:5004', 'mms://host/stream', 'https://x.example/live/index.m3u8?token=abc&t=1', 'http://192.168.1.5:8080/stream.mpd']) assert.equal(streamUrl(ok), ok, ok);
  for (const bad of ['file:///etc/passwd', 'dvd:///dev/disk2', 'screen://', 'v4l2:///dev/video0', 'javascript:alert(1)', 'data:text/html,x', 'ftp://x/y', 'rtsp://a b/c', 'rtsp://a/b\nquit', 'rtsp://a/b\r\nadd file:///x', 'rtsp://a/b :sout=#std{access=file,dst=/tmp/x}', 'rtsp://', '', null, undefined, 5, 'rtsp://' + 'x'.repeat(2001)]) assert.equal(streamUrl(bad), null, String(bad).slice(0, 40));
  const t = setup(); try {
    await assert.rejects(t.vlc.stream({ url: 'file:///etc/passwd' }), (e) => e.code === 'BAD'); assert.equal((await t.vlc.state()).running, false, 'nothing started for a refused address');
    assert.deepEqual(await t.vlc.stream({ url: 'rtsp://cam.local/stream1' }), { playing: true }); let n = await t.vlc.now(); for (let i = 0; i < 30 && !n.playing; i++) { await new Promise((r) => setTimeout(r, 100)); n = await t.vlc.now(); } assert.equal(n.running, true); assert.equal(n.playing, true);
    assert.match(fs.readFileSync(t.vlc.sock + '.args', 'utf8'), /--extraintf oldrc/);
  } finally { t.stop(); }
  await assert.rejects(makeVlc({ env: {}, platform: 'linux', dir: fs.mkdtempSync(path.join(os.tmpdir(), 'vlc-')), exists: () => false }).stream({ url: 'rtsp://a/b' }), (e) => e.code === 'NO_VLC');
  await assert.rejects(makeVlc({ env: {}, platform: 'win32', dir: os.tmpdir() }).stream({ url: 'rtsp://a/b' }), (e) => e.code === 'UNSUPPORTED');
});

test('POST /vlc/stream over a real socket: played (200), a refused address (400), a wrong method (405), VLC missing (501)', async () => {
  const t = setup(), say = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const srv = http.createServer(async (req, res) => { if (!(await vlcRoute(req, res, new URL(req.url, 'http://x'), t.vlc, say))) say(res, 404, {}); }); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const ok = await fetch(base + '/vlc/stream?url=' + encodeURIComponent('rtsp://cam.local/s'), { method: 'POST' }); assert.equal(ok.status, 200); assert.equal((await ok.json()).playing, true);
    assert.equal((await fetch(base + '/vlc/stream?url=' + encodeURIComponent('file:///etc/passwd'), { method: 'POST' })).status, 400); assert.equal((await fetch(base + '/vlc/stream?url=', { method: 'POST' })).status, 400); assert.equal((await fetch(base + '/vlc/stream?url=rtsp://a/b')).status, 405);
  } finally { srv.close(); t.stop(); }
  const none = makeVlc({ env: {}, platform: 'linux', dir: fs.mkdtempSync(path.join(os.tmpdir(), 'vlc-')), exists: () => false }), off = http.createServer(async (req, res) => { await vlcRoute(req, res, new URL(req.url, 'http://x'), none, say); }); await new Promise((r) => off.listen(0, '127.0.0.1', r));
  try { assert.equal((await fetch(`http://127.0.0.1:${off.address().port}/vlc/stream?url=rtsp%3A%2F%2Fa%2Fb`, { method: 'POST' })).status, 501); } finally { off.close(); }
});
