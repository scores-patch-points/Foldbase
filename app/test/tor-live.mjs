// The real thing, run by hand. NOT part of the test suite: it needs Tor and the internet.
//   node app/test/tor-live.mjs [--socks 127.0.0.1:9050] [--work <a new folder>]
// 1. A Tor only node fetches https://check.torproject.org/api/ip through the Tor already running at --socks, as a step of its own automation.
// 2. app/serve.mjs runs on this machine with test data only, published as a temporary onion service by a SECOND tor process of this script's own
//    (`tor` on the PATH), and two Tor only nodes and one --tor node sync through it.
// The spy (tor-spy.mjs) is under every node and says what really left it. All that is made is in --work and is removed at the end. The Tor at
// --socks is only used: nothing about it is changed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openSpace } from '../engine.mjs';
import { fsBackend } from '../fs-backend.mjs';
import { parseSocks, socksConnect } from '../tor.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), app = path.join(here, '..');
const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? null : process.argv[i + 1]; };
const socks = arg('socks') || '127.0.0.1:9050', proxy = parseSocks(socks);
const work = arg('work') ? path.resolve(arg('work')) : fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-tor-live-'));
fs.mkdirSync(work, { recursive: true });
assert.deepEqual(fs.readdirSync(work), [], '--work must be a new folder: it is removed at the end');
const cells = JSON.parse(fs.readFileSync(path.join(app, 'vendor', 'pharos', 'cells.json'), 'utf8'));
const SPY = pathToFileURL(path.join(here, 'tor-spy.mjs')).href;
const running = new Set();
const say = (...a) => console.log(`[${((Date.now() - began) / 1000).toFixed(1)}s]`, ...a), began = Date.now();
const until = async (what, ok, ms = 300_000) => { const end = Date.now() + ms; for (;;) { const v = await ok(); if (v) return v; if (Date.now() > end) throw new Error(`waited too long: ${what}`); await new Promise((r) => setTimeout(r, 500)); } };

function run(command, args, env = {}) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('EODB_')));
  const child = spawn(command, args, { env: { ...clean, NODE_NO_WARNINGS: '1', ...env } });
  const p = { out: '', err: '', code: undefined };
  child.stdout.on('data', (d) => { p.out += d; }); child.stderr.on('data', (d) => { p.err += d; });
  p.exited = new Promise((r) => child.on('close', (code) => { p.code = code; running.delete(child); r(code); }));
  p.stop = async () => { child.kill('SIGTERM'); await p.exited; };
  p.alive = () => { if (p.code !== undefined) throw new Error(`${command} ${args.join(' ').slice(0, 80)} stopped (${p.code}): ${p.err}${p.out}`); };
  running.add(child);
  return p;
}
function headless(name, args) {
  const dir = path.join(work, name), spy = path.join(work, `${name}-${Math.random().toString(36).slice(2, 6)}.spy`);
  const p = run(process.execPath, ['--import', SPY, path.join(app, 'headless.mjs'), '--dir', dir, '--passphrase', 'test-passphrase', ...args], { TOR_SPY_LOG: spy });
  p.dir = dir;
  p.lines = () => p.out.split('\n').slice(0, -1).map((l) => JSON.parse(l));
  p.line = (what, ok) => until(`${name}: ${what}`, () => { const l = p.lines().find(ok); if (!l) p.alive(); return l; });
  p.left = () => (fs.existsSync(spy) ? [...new Set(fs.readFileSync(spy, 'utf8').split('\n').filter(Boolean))] : []);
  return p;
}
const nothing = () => ({ list: async () => [], get: async () => null, putNew: async () => { throw new Error('closed'); } });
const openDir = (dir) => openSpace({ name: 'eodb', backend: fsBackend(path.join(dir, 'store')), blobBackend: fsBackend(path.join(dir, 'blobs')), cells, passphrase: 'test-passphrase', autosync: false, adapters: { relay: nothing } });
const onlyThePort = (p, name) => assert.deepEqual(p.left(), [JSON.stringify({ tcp: socks })], `${name} reached something besides the Tor port`);

try {
  (await socksConnect(proxy, 'check.torproject.org', 443)).destroy();
  say(`Tor answers at ${socks}`);

  // 1. a Tor only node asks check.torproject.org where it is
  {
    const dir = path.join(work, 'asks');
    const s = await openDir(dir);
    s.append('auto+', { name: 'where from', nodes: [{ id: 'h', type: 'http', fields: { url: 'https://check.torproject.org/api/ip' } }], edges: [] });
    s.registerTrigger({ id: 't1', auto: 'where from', type: 'poll', intervalMs: 3_600_000 });
    await s.settle(); s.close();
    const node = headless('asks', ['--tor-only', '--tor-socks', socks, '--worker', '--worker-ms', '3600000']);
    await node.line('ran the automation', (l) => l.pass);
    await node.stop();
    const after = await openDir(dir);
    const step = after.view().find((e) => e.op === 'auto-node+' && e.body.node === 'h');
    after.close();
    assert.equal(step.body.ok, true, step.body.error);
    assert.equal(step.body.output.json.IsTor, true, step.body.output.body);
    onlyThePort(node, 'the asking node');
    say(`check.torproject.org, asked by a Tor only node: ${step.body.output.body.trim()}; it left the process only for ${socks}`);
  }

  // 2. a relay of our own as an onion service, and three nodes through it
  const free = await new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
  const ownerKey = crypto.randomBytes(24).toString('hex');
  const relay = run(process.execPath, [path.join(app, 'serve.mjs'), String(free)], { EODB_HOST: '127.0.0.1', EODB_NO_BRIDGES: '1', EODB_RELAY_KEY: ownerKey, EODB_OPENCODE_URL: 'http://127.0.0.1:9' });
  await until('serve.mjs listening', () => { relay.alive(); return relay.out.includes('http://127.0.0.1'); }, 30_000);
  const data = path.join(work, 'tor-data'), service = path.join(work, 'tor-onion'), torrc = path.join(work, 'torrc');
  for (const d of [data, service]) fs.mkdirSync(d, { mode: 0o700 });
  fs.writeFileSync(torrc, [`DataDirectory ${data}`, 'SocksPort 0', `HiddenServiceDir ${service}`, `HiddenServicePort 80 127.0.0.1:${free}`, 'Log notice stdout', ''].join('\n'));
  const tor = run('tor', ['-f', torrc, '--defaults-torrc', '/dev/null']);
  await until('our own tor bootstrapped', () => { tor.alive(); return tor.out.includes('Bootstrapped 100%'); });
  const onion = (await until('the onion name', () => (fs.existsSync(path.join(service, 'hostname')) ? fs.readFileSync(path.join(service, 'hostname'), 'utf8') : null))).trim();
  say('our own tor is up; waiting for the onion service to be reachable');
  await until('the onion service reachable', async () => { try { (await socksConnect(proxy, onion, 80, { timeoutMs: 60_000 })).destroy(); return true; } catch (e) { say(`  not yet: ${e.message}`); await new Promise((r) => setTimeout(r, 5000)); return false; } }, 600_000);
  say('reachable');

  const route = `relay:http://${onion}`, t = ['--tor-only', '--tor-socks', socks];
  let mark = Date.now();
  const founder = headless('founder', [...t, '--routes', route, '--relay-key', ownerKey, '--note', 'from the tor-only founder']);
  const { link } = await founder.line('the link', (l) => l.link);
  say(`founder shared in ${((Date.now() - mark) / 1000).toFixed(1)} s`);
  mark = Date.now();
  const guest = headless('guest', [...t, '--join', link, '--note', 'from the tor-only guest']);
  await guest.line('joined', (l) => l.role === 'guest');
  say(`tor-only guest joined in ${((Date.now() - mark) / 1000).toFixed(1)} s`);
  const user = headless('user', ['--tor', '--tor-socks', socks, '--join', link, '--note', 'from the can-use-tor node']);
  await user.line('joined', (l) => l.role === 'guest');
  say('the --tor node joined');
  const since = Date.now(), nodes = { founder, guest, user };
  for (const [name, n] of Object.entries(nodes)) await until(`${name}: two more passes`, () => { n.alive(); return new Set(n.lines().filter((l) => l.last > since && !l.error).map((l) => l.last)).size >= 2; });
  for (const n of Object.values(nodes)) await n.stop();
  const all = ['from the tor-only founder', 'from the tor-only guest', 'from the can-use-tor node'];
  for (const [name, n] of Object.entries(nodes)) {
    const s = await openDir(n.dir); const names = s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name); s.close();
    for (const want of all) assert.ok(names.includes(want), `${name} does not have "${want}": ${names}`);
    onlyThePort(n, name);
    const failed = n.lines().filter((l) => l.error), reasons = [...new Set(failed.map((l) => [l.error, ...(l.why || []).map((w) => w.replaceAll(onion, '<our .onion>'))].join(' | ')))];
    say(`${name}: has all three notes; left the process only for ${socks}${failed.length ? `; ${failed.length} status lines with an error, then recovered: ${reasons.join(' || ')}` : ''}`);
  }
  await relay.stop(); await tor.stop();
  say('PASSED');
} finally {
  for (const c of running) c.kill('SIGKILL');
  fs.rmSync(work, { recursive: true, force: true });
}
