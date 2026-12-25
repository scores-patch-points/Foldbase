// Radio: nothing of Reticulum before a yes, exact versions only, radio settings only when a radio is named, and pages read only for one's own devices.
// No radio, no network. Test 5 installs from a local folder of wheels when EODB_RNS_WHEELHOUSE names one (else it skips).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as R from '../reticulum/radio.mjs';
import { startLxmfBot } from '../lxmf-bot.mjs';
import { tcpServer } from '../tcp.mjs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eodb-radio-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const fresh = (n) => { const d = path.join(tmp, n); fs.mkdirSync(d, { recursive: true }); return d; };
const spy = () => { const calls = []; const f = (...a) => { calls.push(a); throw new Error('nothing may run before a yes'); }; f.calls = calls; return f; };
const runNode = (args) => new Promise((ok) => { const c = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, EODB_NO_UPDATE: '1' } }); let out = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; }); c.on('close', (code) => ok({ code, out })); });

test('1. without a yes, nothing is fetched, made or run, and the licence is said', async () => {
  const dir = fresh('noyes'), s = spy();
  await assert.rejects(R.getRns(dir, { spawn: s }), (e) => e.code === 'LICENCE' && e.licence.conditions.length === 2);
  await assert.rejects(R.getRns(dir, { yes: 'yes', spawn: s }), (e) => e.code === 'LICENCE');   // only true is a yes
  assert.equal(s.calls.length, 0); assert.equal(fs.existsSync(R.homeOf(dir)), false); assert.equal(R.rnsPython(dir), '');
});

test('2. headless --radio and serve.mjs --radio refuse without a yes, and leave nothing behind', { timeout: 120000 }, async () => {
  const dir = fresh('headless');
  const h = await runNode([path.join(here, '..', 'headless.mjs'), '--dir', dir, '--passphrase', 'x', '--radio', '--no-update']);
  assert.equal(h.code, 2, h.out); assert.match(h.out, /training dataset/); assert.match(h.out, /Nothing was fetched/);
  const s = await runNode([path.join(here, '..', 'reticulum', 'serve.mjs'), '--radio', '--dir', dir]);
  assert.equal(s.code, 2, s.out); assert.match(s.out, /Nothing was fetched/);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('.foldbase-rns')), []);
});

test('3. radio settings: written only for a named radio and region, into the node\'s own folder', () => {
  const t = R.rnodeConfig({ port: '/dev/ttyACM0', region: 'eu868' });
  for (const l of ['type = RNodeInterface', 'port = /dev/ttyACM0', 'frequency = 869525000', 'airtime_limit_long = 1', 'share_instance = No']) assert.ok(t.includes(l), l);
  assert.throws(() => R.rnodeConfig({ port: '/dev/ttyACM0', region: 'us915' }), /No radio settings/);
  assert.throws(() => R.rnodeConfig({ port: 'x\n[[evil]]', region: 'eu868' }), /Name the radio/);
  assert.throws(() => R.rnodeConfig({ region: 'eu868' }), /Name the radio/);
  const dir = fresh('cfg'); assert.equal(R.radioConfig(dir), '');
  const at = R.writeRadioConfig(dir, { port: 'ble://RNode 1234', region: 'eu868' });
  assert.equal(at, path.join(dir, '.foldbase-rns', 'rns')); assert.equal(R.radioConfig(dir), at);
});

test('4. pins: every package exact, every one with sha256, lxmf left out when not needed', () => {
  const all = R.requirements(), lines = all.trim().split('\n');
  assert.equal(lines.length, R.PINS.packages.length);
  for (const l of lines) { assert.match(l, /^[a-z]+==[0-9.]+ --hash=sha256:[0-9a-f]{64}/); }
  assert.ok(!R.requirements(R.PINS, { lxmf: false }).includes('lxmf=='));
});

const python = spawnSync('python3', ['-c', 'import sys;assert sys.version_info>=(3,11)']).status === 0 ? 'python3' : '';
const house = process.env.EODB_RNS_WHEELHOUSE || '';
test('5. a wheel that is not the pinned one is not kept', { skip: python ? false : 'python3.11-absent', timeout: 300000 }, async () => {
  const dir = fresh('bad'), wh = fresh('badhouse');
  fs.writeFileSync(path.join(wh, 'rns-1.6.2-py3-none-any.whl'), 'not the real one');
  if (house) for (const f of fs.readdirSync(house)) if (!f.startsWith('rns-')) fs.copyFileSync(path.join(house, f), path.join(wh, f));
  await assert.rejects(R.getRns(dir, { yes: true, wheelhouse: wh }), house ? /not the exact Reticulum expected/ : /./);
  assert.equal(R.rnsPython(dir), ''); assert.equal(fs.existsSync(path.join(R.homeOf(dir), 'venv')), false);
});

test('6. with a yes: the pinned Reticulum and LXMF in a folder of their own; asked again, nothing runs; removed again', { skip: python && house ? false : 'needs python3.11 and EODB_RNS_WHEELHOUSE', timeout: 600000 }, async () => {
  const dir = fresh('good');
  const py = await R.getRns(dir, { yes: true, wheelhouse: house });
  assert.ok(py.startsWith(R.homeOf(dir)));
  const r = spawnSync(py, ['-I', '-c', 'import RNS, LXMF, importlib.metadata as m; print(m.version("rns"), m.version("lxmf"))'], { encoding: 'utf8' });
  assert.equal(r.stdout.trim(), '1.6.2 1.3.2', r.stderr);
  assert.equal(await R.getRns(dir, { yes: true, spawn: spy() }), py);
  R.removeRns(dir); assert.equal(R.rnsPython(dir), '');
});

// a stand-in for this node's LXMF daemon: what the bot sends is recorded, and messages are pushed as if they came over the air
async function standIn() {
  const sent = []; let push;
  const srv = await tcpServer({ port: 0 }, (ch) => { ch.onMessage((raw) => { const m = JSON.parse(raw); if (m.t === 'bot') ch.send(JSON.stringify({ t: 'up', address: 'f'.repeat(32) })); else sent.push(m); }); push = (from, text) => ch.send(JSON.stringify({ t: 'msg', from, text })); });
  return { srv, sent, push: (f, t) => push(f, t) };
}
const until = async (fn, ms = 10000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) return false; await new Promise((r) => setTimeout(r, 25)); } return true; };

test('7. read <url>: only one\'s own device gets the words, in small numbered pieces; nothing is kept', { timeout: 60000 }, async () => {
  const body = `<html><head><title>T</title><script>SECRET_SCRIPT()</script></head><body><h1>Weather</h1><p>${'Rain later, wind from the west. '.repeat(200)}</p></body></html>`;
  const web = http.createServer((q, a) => { a.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); a.end(body); }); await new Promise((r) => web.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${web.address().port}/`;
  const space = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells: JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8')), autosync: false });
  space.append('ws+', { id: 'w1', name: 'x' }); await space.settle(); const before = space.view().length;
  const d = await standIn(), own = 'a'.repeat(32), friend = 'b'.repeat(32), stranger = 'c'.repeat(32);
  const bot = await startLxmfBot(space, { bridge: `127.0.0.1:${d.srv.port}`, allow: [friend], readFor: [own], read: { allowPrivate: true } });
  try {
    d.push(stranger, `read ${url}`); d.push(friend, `read ${url}`); d.push(own, `read ${url}`);
    assert.ok(await until(() => { const p = d.sent.filter((m) => m.to === own).map((m) => R.parsePiece(m.text)); return p.length && p[0] && p.length === p[0].of; }), 'every piece sent');
    const mine = d.sent.filter((m) => m.to === own), pieces = mine.map((m) => R.parsePiece(m.text));
    for (const m of mine) assert.ok(Buffer.byteLength(m.text) <= 280 + 12, 'a piece fits one radio packet');
    const words = pieces.sort((a, b) => a.i - b.i).map((p) => p.text).join('');
    assert.ok(words.startsWith('T\nWeather\nRain later'), words.slice(0, 40)); assert.ok(!words.includes('SECRET_SCRIPT')); assert.ok(Buffer.byteLength(words) <= 4096 + 10); assert.ok(words.endsWith('[cut]'));
    assert.equal(d.sent.filter((m) => m.to === stranger).length, 0, 'a stranger is told nothing');
    assert.deepEqual(d.sent.filter((m) => m.to === friend).map((m) => m.text), ['pages are read only for this person\'s own devices']);
    assert.equal(space.view().length, before, 'nothing written to the space');
    assert.ok(!JSON.stringify(bot.handled).includes('127.0.0.1'), 'the address read is not kept');
    // without the test's allowance, an address inside a private network is refused, as anywhere in fetchurl.mjs
    const bot2 = await startLxmfBot(space, { bridge: `127.0.0.1:${d.srv.port}`, readFor: [own] }); d.sent.length = 0;
    d.push(own, `read ${url}`); assert.ok(await until(() => d.sent.some((m) => m.to === own && m.text.includes('private network')))); bot2.close();
  } finally { bot.close(); space.close(); await d.srv.close(); web.close(); }
});

test('8. Settings: a browser or the phone is told radio is not here; the desktop app shows the licence before anything, and the two lines when on', async () => {
  const page = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8'), from = page.indexOf('let RADIO=null;'), to = page.indexOf('function bridgeWhy(', from);
  assert.ok(from > 0 && to > from); const vm = await import('node:vm');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);   // regex-ok: HTML escaping
  const run = (host) => { const ctx = vm.createContext({ esc, window: { foldbaseHost: host }, foldbaseHost: host, render: () => {}, document: { getElementById: () => null } }); vm.runInContext(page.slice(from, to), ctx); return ctx; };
  assert.match(run(undefined).vRadio(), /Not from here/);
  const st = { licence: R.LICENCE, fetched: false, on: false, regions: { eu868: 'Europe 868 MHz' }, read: R.READ_WORDS }, calls = [];
  const host = { radio: { status: async () => st, start: async (o) => { calls.push(o); return st; } } };
  const ctx = run(host); assert.equal(ctx.vRadio(), ''); await new Promise((r) => setTimeout(r, 0));
  const off = ctx.vRadio(); assert.ok(off.includes('never to make AI training data')); assert.ok(off.includes('Yes, fetch and turn on')); assert.equal(calls.length, 0, 'nothing started by showing the card');
  vm.runInContext('RADIO={...RADIO,on:true,address:"ab",interfaces:[{name:"RNodeInterface[Foldbase radio]",airtime_long:0.4}],heard:0}', ctx);
  const on = ctx.vRadio(); for (const w of R.READ_WORDS) assert.ok(on.includes(esc(w)), w); assert.ok(on.includes('airtime 0.4%')); assert.ok(on.includes('nothing yet'));
});

test('9. desktop: turning on without a yes fetches nothing; with a yes, a named radio is checked before the fetch', async () => {
  const { createRequire } = await import('node:module'); const { createRadioHost } = createRequire(import.meta.url)('../../desktop/radio.cjs');
  const got = []; const fake = { ...R, getRns: async (...a) => { got.push(a); throw new Error('stop here'); } };
  const dir = fresh('desk'), h = createRadioHost({ dir, load: async () => fake });
  let s = await h.start({}); assert.equal(got.length, 0); assert.equal(s.on, false); assert.equal(fs.existsSync(path.join(dir, 'radio')), false);
  s = await h.start({ yes: true, rnode: '/dev/ttyACM0', region: 'us915' }); assert.equal(got.length, 0); assert.match(s.error, /No radio settings/);
  s = await h.start({ yes: true }); assert.equal(got.length, 1); assert.equal(got[0][1].yes, true); assert.match(s.error, /stop here/);
});
