// Radio: nothing of Reticulum before a yes, exact versions only, radio settings only when a radio is named, and pages read only for one's own devices.
// No radio, no network. Test 5 installs from a local folder of wheels when EODB_RNS_WHEELHOUSE names one (else it skips).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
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
    for (const m of mine) assert.ok(Buffer.byteLength(m.text) <= 280 + 20, 'a piece fits one radio packet');
    const words = pieces.sort((a, b) => a.i - b.i).map((p) => p.text).join('');
    assert.ok(words.startsWith('T\nWeather\nRain later'), words.slice(0, 40)); assert.ok(!words.includes('SECRET_SCRIPT')); assert.ok(Buffer.byteLength(words) <= 4096 + 10); assert.ok(words.endsWith('[cut]'));
    assert.equal(d.sent.filter((m) => m.to === stranger).length, 0, 'a stranger is told nothing');
    assert.deepEqual(d.sent.filter((m) => m.to === friend).map((m) => R.parsePiece(m.text).said), ['pages are read only for this person\'s own devices']);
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
  const off = ctx.vRadio(); assert.ok(off.includes('never to make AI training data')); for (const c of R.LICENCE.conditions) assert.ok(off.includes(esc(c)), 'the licence word for word: ' + c.slice(0, 30)); assert.ok(off.includes('Yes, fetch and turn on')); assert.equal(calls.length, 0, 'nothing started by showing the card');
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

// a stand-in for the daemon process itself: startRadio's spawn, answering on a stand-in channel
function fakeDaemon(port) {
  const calls = [];
  const spawnFn = (cmd, args, opts) => {
    calls.push({ cmd, args, env: opts.env });
    const c = new EventEmitter(); c.stdout = new PassThrough(); c.stderr = new PassThrough(); c.exitCode = null; c.signalCode = null;
    c.kill = () => { c.exitCode = 0; c.emit('exit', 0); };
    setImmediate(() => c.stdout.write(JSON.stringify({ address: 'd'.repeat(32), port }) + '\n'));
    return c;
  };
  spawnFn.calls = calls; return spawnFn;
}

test('10. the daemon runs with none of the person\'s Python settings, no name in its announces, and never ~/.reticulum', { timeout: 60000 }, async () => {
  const d = await standIn(), dir = fresh('env'), sp = fakeDaemon(d.srv.port);
  const was = process.env.PYTHONPATH; process.env.PYTHONPATH = '/somewhere/else'; process.env.PIP_TARGET = '/x';
  try {
    const r = await R.startRadio({ dir, python: 'py', spawn: sp }); await r.stop();
    const { args, env } = sp.calls[0];
    assert.equal(env.PYTHONPATH, undefined); assert.equal(env.PIP_TARGET, undefined); assert.equal(env.PYTHONNOUSERSITE, '1');
    assert.equal(args[args.indexOf('--display-name') + 1], '');
    const cfg = args[args.indexOf('--rns-config') + 1]; assert.ok(cfg.startsWith(R.homeOf(dir)), cfg); assert.ok(args.includes('--require-shared'), 'no radio named: only joins one already running');
    const text = fs.readFileSync(path.join(cfg, 'config'), 'utf8'); assert.ok(!text.includes('AutoInterface')); assert.ok(!text.includes('[['), 'no interfaces of its own');
    R.writeRadioConfig(dir, { port: '/dev/ttyACM0', region: 'eu868' }); const sp2 = fakeDaemon(d.srv.port); await (await R.startRadio({ dir, python: 'py', spawn: sp2 })).stop();
    assert.ok(!sp2.calls[0].args.includes('--require-shared')); R.writeHereConfig(dir); assert.equal(R.ensureConfig(dir).here, true, 'a cleared port goes back');
  } finally { if (was === undefined) delete process.env.PYTHONPATH; else process.env.PYTHONPATH = was; delete process.env.PIP_TARGET; await d.srv.close(); }
  for (const k of Object.keys(R.cleanEnv({ PYTHONHOME: 'a', PYTHONSTARTUP: 'b', PIP_INDEX_URL: 'c', HOME: 'h' }))) assert.ok(['HOME', 'PYTHONNOUSERSITE', 'PIP_CONFIG_FILE'].includes(k), k);
});

test('11. ask(): a late piece of another read is not taken for this one', { timeout: 60000 }, async () => {
  const d = await standIn(), sp = fakeDaemon(d.srv.port), home = 'e'.repeat(32), url = 'https://example.org/new';
  try {
    const r = await R.startRadio({ dir: fresh('ask'), python: 'py', spawn: sp });
    const p = r.ask(home, url, { waitMs: 5000 });
    assert.ok(await until(() => d.sent.some((m) => m.text === `read ${url}`)));
    const id = R.readId(url), old = R.readId('https://example.org/old');
    d.push(home, R.piece(old, 3, 3, 'STALE')); d.push(home, R.piece(old, 1, 1, 'STALE')); d.push(home, 'unrelated'); d.push(home, R.piece(id, 1, 2, 'NEW-A')); d.push(home, R.piece(id, 2, 2, 'NEW-B'));
    assert.deepEqual(await p, { text: 'NEW-ANEW-B', pieces: 2, of: 2, said: '' }); await r.stop();
  } finally { await d.srv.close(); }
});

test('12. the bot: own devices only read, one page at a time, within the hour\'s share of radio', { timeout: 60000 }, async () => {
  const web = http.createServer((q, a) => { setTimeout(() => { a.writeHead(200, { 'content-type': 'text/plain' }); a.end('x'.repeat(3000)); }, 200); }); await new Promise((r) => web.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${web.address().port}/`;
  const space = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells: JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8')), autosync: false });
  space.append('ws+', { id: 'w1', name: 'x' }); await space.settle(); const before = space.view().length;
  const d = await standIn(), own = 'a'.repeat(32), said = () => d.sent.filter((m) => m.to === own).map((m) => R.parsePiece(m.text) || m.text);
  const bot = await startLxmfBot(space, { bridge: `127.0.0.1:${d.srv.port}`, readFor: [own], read: { allowPrivate: true }, budget: { bytes: 5000, ms: 3_600_000 } });
  try {
    d.push(own, 'note hello'); d.push(own, 'recent 3');
    assert.ok(await until(() => said().length === 2)); assert.deepEqual(said(), ['this device may only ask: read <url>', 'this device may only ask: read <url>']);
    assert.equal(space.view().length, before, 'nothing written');
    d.sent.length = 0; d.push(own, `read ${url}`); d.push(own, `read ${url}`);
    assert.ok(await until(() => said().some((p) => p.said && p.said.includes('one page at a time'))), JSON.stringify(said()));
    assert.ok(await until(() => said().filter((p) => p.i).length === said().find((p) => p.i)?.of));
    const sent = said().filter((p) => p.i).reduce((n, p) => n + Buffer.byteLength(p.text), 0); assert.ok(sent >= 3000 && sent <= 5000, String(sent));
    d.sent.length = 0; d.push(own, `read ${url}`);
    assert.ok(await until(() => said().length > 0)); const r2 = said();
    const second = r2.filter((p) => p.i).reduce((n, p) => n + Buffer.byteLength(p.text), 0);
    assert.ok(sent + second <= 5000 + 10, 'within the hour\'s share: ' + (sent + second));
    d.sent.length = 0; d.push(own, `read ${url}`); assert.ok(await until(() => said().length > 0)); assert.match(said()[0].said || '', /share of radio for pages is used/);
  } finally { bot.close(); space.close(); await d.srv.close(); web.close(); }
});

test('13. page words: long pages in linear time, a number no character has does not stop the page', async () => {
  const { htmlText } = await import('../page-words.mjs');
  assert.equal(htmlText('<p>ok &#1114112; &#x41; more</p>'), 'ok \ufffd A more');
  const big = '<p>a</p>' + '<script>x</script>'.repeat(16000) + '<p>b</p>'; const t = Date.now(); assert.equal(htmlText(big), 'a\nb');
  assert.ok(Date.now() - t < 5000, `took ${Date.now() - t} ms (before: about 21 s)`);
});

test('14. headless --radio takes only on or off; off removes the yes to the licence too', { timeout: 120000 }, async () => {
  const dir = fresh('off'); fs.mkdirSync(path.join(R.homeOf(dir), 'lxmf'), { recursive: true }); fs.writeFileSync(path.join(R.homeOf(dir), 'licence.json'), '{"yes":true}\n');
  const no = await runNode([path.join(here, '..', 'headless.mjs'), '--dir', dir, '--passphrase', 'x', '--radio', 'no', '--no-update']);
  assert.equal(no.code, 2, no.out); assert.match(no.out, /on or off/);
  const off = await runNode([path.join(here, '..', 'headless.mjs'), '--dir', dir, '--radio', 'off', '--no-update']);
  assert.equal(off.code, 0, off.out); assert.equal(fs.existsSync(R.homeOf(dir)), false);
});

test('15. what comes over Reticulum is never handed to Elinor: Foldbase pages say never, and the page reader and Browse honour it', async () => {
  const { createRequire } = await import('node:module');
  const PT = createRequire(import.meta.url)('../../desktop/page-text.cjs');
  assert.match(R.LICENCE.ours, /never used to make AI training data, and Elinor does not read it/);
  const page = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
  assert.ok(page.slice(0, page.indexOf('<script')).includes('<meta name="foldbase-reader" content="never">'), 'the app page is marked before any script runs');
  assert.ok(page.includes('s.licence.ours'), 'the Radio card shows the line');
  // the page reader, run against a page that carries the mark, takes nothing, whatever its body holds
  const marked = { querySelector: (q) => (q === 'meta[name="foldbase-reader"][content="never"]' ? {} : null), body: { textContent: 'radio words' }, title: 'Foldbase' };
  const got = new Function('document', `return ${PT.PAGE_TEXT}`)(marked);
  assert.deepEqual(got, { title: '', blocks: [], cut: false, never: true });
  assert.deepEqual(PT.cleanPage({ ...got, blocks: [{ kind: 'p', text: 'radio words' }] }), { title: '', blocks: [], cut: false, never: true });
  // the desktop host refuses such a page, and Browse says why
  const host = fs.readFileSync(path.join(here, '..', '..', 'desktop', 'browser-host.cjs'), 'utf8');
  assert.ok(host.includes("if (got && got.never === true) return { no: 'never' };"));
  assert.ok(fs.readFileSync(path.join(here, '..', 'browser-ui.mjs'), 'utf8').includes("never: 'Foldbase pages are never read"));
  // and nothing that carries radio words knows the way to Elinor
  for (const f of ['reticulum/radio.mjs', 'lxmf-bot.mjs', 'page-words.mjs', '../desktop/radio.cjs']) {
    const s = fs.readFileSync(path.join(here, '..', f), 'utf8');
    assert.ok(!/elinor-bridge|\/elinor\/|LivePage/.test(s), `${f} has no way to Elinor`);   // regex-ok: file names and paths
  }
});
