// Reticulum as a route. Two REAL Reticulum instances (python `rns`, no shared instance) joined by a loopback TCP interface, the real bridge on each,
// and eodb's own engine syncing a space across them: the serving side holds only ciphertext, and the address is a destination hash, not an IP.
// Skips with the typed reason `rns-absent` when python `rns` is not importable (pip install rns, or set EODB_RNS_PYTHON).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { tcpServer, reticulumAdapter } from '../tcp.mjs';
import { directServer } from '../direct.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const bridge = path.join(here, '..', 'reticulum', 'bridge.py');
const py = process.env.EODB_RNS_PYTHON || 'python3';
const have = spawnSync(py, ['-c', 'import RNS']).status === 0;
const skip = have ? false : 'rns-absent: pip install rns (or set EODB_RNS_PYTHON)';
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));

const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eodb-rns-'));
const procs = [], opened = [], servers = [];
// A serving address that is new on every run pays Reticulum's one-time proof-of-work on every run (17 s to over 2 minutes in Python), and a test that waits 60 s for it fails about half the time.
// So the serving side of tests 1 and 6 is one identity and storage folder KEPT between runs, warmed once here: a machine pays it once, and the dial then takes under a second.
const warm = path.join(os.tmpdir(), 'eodb-rns-warm-serve');
const warmed = () => { try { return fs.readdirSync(path.join(warm, 'storage', 'stamps')).length > 0; } catch { return false; } };
test.before(async () => {
  if (skip || warmed()) return;
  const wirePort = await freePort(), p = spawn(py, [bridge, 'serve', '--rns-config', rnsConfig(warm, `    type = TCPServerInterface\n    listen_ip = 127.0.0.1\n    listen_port = ${wirePort}`), '--target', '127.0.0.1:1'], { stdio: ['ignore', 'ignore', 'ignore'] });
  const end = Date.now() + 10 * 60 * 1000; while (Date.now() < end && !warmed()) await new Promise((r) => setTimeout(r, 500));
  p.kill(); await new Promise((r) => { if (p.exitCode !== null || p.signalCode) return r(); p.on('exit', () => r()); });
  if (!warmed()) throw new Error('the serving address did not finish its one-time proof-of-work in 10 minutes');
}, { timeout: 11 * 60 * 1000 });
test.after(async () => { for (const sp of opened) sp.close(); for (const p of procs) p.kill(); for (const s of servers) await s.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

// A shared instance is found by its name on Linux, but on a Mac (and Windows) by a port that is the same for everyone, so two of them there need ports of their own: the second would join the first instead.
function rnsConfig(dir, iface, { shared = null } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const share = shared ? `  share_instance = Yes\n  instance_name = eodb-${path.basename(dir)}-${process.pid}\n  shared_instance_port = ${shared[0]}\n  instance_control_port = ${shared[1]}\n` : '  share_instance = No\n';
  fs.writeFileSync(path.join(dir, 'config'), `[reticulum]\n  enable_transport = False\n${share}  respond_to_probes = No\n[interfaces]\n${iface ? `  [[link]]\n    enabled = yes\n${iface}\n` : ''}`);
  return dir;
}
// start rnsd as the shared instance for `dir` (what a user running rnsd, Sideband or MeshChat already has) and wait until a client can attach
async function rnsd(dir) {
  const p = spawn(py, ['-m', 'RNS.Utilities.rnsd', '--config', dir], { stdio: ['ignore', 'pipe', 'pipe'] }); procs.push(p);
  let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  const end = Date.now() + 60000;   // under load (other suites running in parallel) startup has taken over 30 s
  while (Date.now() < end) { if (spawnSync(py, ['-m', 'RNS.Utilities.rnstatus', '--config', dir], { timeout: 10000 }).status === 0) return p; await new Promise((r) => setTimeout(r, 500)); }
  const st = spawnSync(py, ['-m', 'RNS.Utilities.rnstatus', '--config', dir], { timeout: 10000, encoding: 'utf8' });
  throw new Error(`rnsd did not come up (exit ${p.exitCode}): ${out.slice(-600)} | rnstatus: ${String(st.stdout).slice(-300)} ${String(st.stderr).slice(-300)}`);
}
const stderrOf = (proc) => { let t = ''; proc.stderr.on('data', (d) => { t += d; }); return () => t; };
const firstLine = (proc) => new Promise((res, rej) => {
  let buf = ''; const t = setTimeout(() => rej(new Error('bridge printed nothing: ' + buf)), 20000);
  proc.stdout.on('data', (d) => { buf += d; const i = buf.indexOf('\n'); if (i >= 0) { clearTimeout(t); res(buf.slice(0, i).trim()); } });
  proc.on('exit', (c) => rej(new Error('bridge exited ' + c)));
});

test('1. a space syncs across two Reticulum instances by destination hash, and the far side holds only ciphertext', { skip, timeout: 60000 }, async () => {
  const wire = await freePort();
  const store = new Map();
  const target = await tcpServer({ port: 0 }, (ch) => directServer(ch, store)); servers.push(target);
  const aCfg = rnsConfig(warm, `    type = TCPServerInterface\n    listen_ip = 127.0.0.1\n    listen_port = ${wire}`);
  const bCfg = rnsConfig(path.join(tmp, 'b'), `    type = TCPClientInterface\n    target_host = 127.0.0.1\n    target_port = ${wire}`);

  const serve = spawn(py, [bridge, 'serve', '--rns-config', aCfg, '--target', `127.0.0.1:${target.port}`], { stdio: ['ignore', 'pipe', 'inherit'] }); procs.push(serve);
  const dest = await firstLine(serve);
  assert.match(dest, /^[0-9a-f]{32}$/, 'the printed address is a 16-byte hash');
  const bport = await freePort();
  const conn = spawn(py, [bridge, 'connect', '--rns-config', bCfg, '--listen', `127.0.0.1:${bport}`], { stdio: ['ignore', 'pipe', 'inherit'] }); procs.push(conn);
  await firstLine(conn);

  const route = `reticulum:${dest}?bridge=127.0.0.1:${bport}`;
  const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
  const A = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, adapters: { reticulum: reticulumAdapter } }); opened.push(A);
  A.append('ws+', { id: 'w1', name: 'SECRET-WORKSPACE-NAME' });
  const link = await A.share({ routes: [route] }); await A.settle();
  await A.syncOnce();
  assert.ok(store.size > 0, 'the founder put segments across Reticulum');
  assert.ok(![...store.values()].some((b) => Buffer.from(b).toString('latin1').includes('SECRET-WORKSPACE-NAME')), 'ciphertext only at the far end');

  const J = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, join: link, adapters: { reticulum: reticulumAdapter } }); opened.push(J);
  await J.syncOnce(); await J.settle();
  assert.ok(J.view().some((e) => e.op === 'ws+' && e.body.name === 'SECRET-WORKSPACE-NAME'), 'the joiner read the founder\'s entry over Reticulum');
  assert.equal(J.report().share.routesUp, 1);
});

test('2. a route with no bridge fails with how to start one, not a hang', async () => {
  const p = await freePort();
  await assert.rejects(reticulumAdapter(`reticulum:${'ab'.repeat(16)}?bridge=127.0.0.1:${p}`), /no bridge at .*bridge\.py connect/);
  await assert.rejects(reticulumAdapter('reticulum:nothex'), /32-hex destination hash/);
});

test('3. a destination nobody announced is refused by the bridge with a typed reason', { skip }, async () => {
  const bCfg = rnsConfig(path.join(tmp, 'c'), '');
  const bport = await freePort();
  const conn = spawn(py, [bridge, 'connect', '--rns-config', bCfg, '--listen', `127.0.0.1:${bport}`, '--timeout', '2'], { stdio: ['ignore', 'pipe', 'inherit'] }); procs.push(conn);
  await firstLine(conn);
  await assert.rejects(reticulumAdapter(`reticulum:${'cd'.repeat(16)}?bridge=127.0.0.1:${bport}`), /no path to/);
});

test('4. both bridges ATTACH to running rnsd shared instances (no Reticulum setup of their own), and a space syncs through them', { skip, timeout: 180000 }, async () => {
  const wire = await freePort(), store = new Map();
  const target = await tcpServer({ port: 0 }, (ch) => directServer(ch, store)); servers.push(target);
  const aCfg = rnsConfig(path.join(tmp, 'sa'), `    type = TCPServerInterface\n    listen_ip = 127.0.0.1\n    listen_port = ${wire}`, { shared: [await freePort(), await freePort()] });
  const bCfg = rnsConfig(path.join(tmp, 'sb'), `    type = TCPClientInterface\n    target_host = 127.0.0.1\n    target_port = ${wire}`, { shared: [await freePort(), await freePort()] });
  await rnsd(aCfg); await rnsd(bCfg);
  const serve = spawn(py, [bridge, 'serve', '--rns-config', aCfg, '--require-shared', '--target', `127.0.0.1:${target.port}`], { stdio: ['ignore', 'pipe', 'pipe'] }); procs.push(serve);
  const serveErr = stderrOf(serve); const dest = await firstLine(serve);
  const bport = await freePort();
  const conn = spawn(py, [bridge, 'connect', '--rns-config', bCfg, '--require-shared', '--listen', `127.0.0.1:${bport}`], { stdio: ['ignore', 'pipe', 'pipe'] }); procs.push(conn);
  const connErr = stderrOf(conn); await firstLine(conn);
  assert.match(serveErr(), /instance: attached/, 'serving bridge used the running rnsd');
  assert.match(connErr(), /instance: attached/, 'dialing bridge used the running rnsd');

  const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
  const route = `reticulum:${dest}?bridge=127.0.0.1:${bport}`;
  const A = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, adapters: { reticulum: reticulumAdapter } }); opened.push(A);
  A.append('ws+', { id: 'w1', name: 'via-shared-instance' });
  const link = await A.share({ routes: [route] }); await A.settle(); await A.syncOnce();
  const J = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, join: link, adapters: { reticulum: reticulumAdapter } }); opened.push(J);
  await J.syncOnce(); await J.settle();
  assert.ok(J.view().some((e) => e.op === 'ws+' && e.body.name === 'via-shared-instance'));
  // test 5 needs no shared instance to be running. On macOS a shared instance is one fixed local port, so the ones this test started must be gone before the next test.
  for (const p of procs.splice(0)) p.kill(); await new Promise((r) => setTimeout(r, 1000));
});

test('5. --require-shared refuses to start when no shared instance is running, and says what to start', { skip, timeout: 60000 }, async () => {
  const cfg = rnsConfig(path.join(tmp, 'none'), '', { shared: [await freePort(), await freePort()] });
  const r = spawnSync(py, [bridge, 'connect', '--rns-config', cfg, '--require-shared', '--listen', `127.0.0.1:${await freePort()}`], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 3);
  assert.match(r.stderr, /no shared Reticulum instance is running|refused/);
});

test('6. the mailbox bridge: the web app\'s own mailbox client reaches a real Reticulum store, with the Python side started by --spawn', { skip, timeout: 180000 }, async () => {
  const wire = await freePort(), store = new Map();
  const target = await tcpServer({ port: 0 }, (ch) => directServer(ch, store)); servers.push(target);
  const aCfg = rnsConfig(warm, `    type = TCPServerInterface\n    listen_ip = 127.0.0.1\n    listen_port = ${wire}`);
  const bCfg = rnsConfig(path.join(tmp, 'mb-b'), `    type = TCPClientInterface\n    target_host = 127.0.0.1\n    target_port = ${wire}`);
  const serve = spawn(py, [bridge, 'serve', '--rns-config', aCfg, '--target', `127.0.0.1:${target.port}`], { stdio: ['ignore', 'pipe', 'inherit'] }); procs.push(serve);
  const dest = await firstLine(serve);
  const { startReticulumBridge } = await import('../reticulum/mailbox-bridge.mjs'), { mailboxCarrier } = await import('../net.mjs');
  const b = await startReticulumBridge({ dest, bridge: `127.0.0.1:${await freePort()}`, token: 'tok', cors: [], spawnPython: { python: py, rnsConfig: bCfg } }); servers.push({ close: () => b.close() });
  assert.ok(await b.waitUp(120000), 'the bridge found the store over real Reticulum (the first dial has taken about 30 s)');
  const mb = mailboxCarrier(b.url, b.token), bytes = new Uint8Array(3 * 1024 * 1024 + 5).map((_, i) => (i * 7) & 255);
  await mb.putNew('s1/real', bytes);
  assert.deepEqual(await mb.list(), ['s1/real']);
  const back = await mb.get('s1/real'); assert.equal(back.length, bytes.length); assert.deepEqual([...back.slice(0, 32)], [...bytes.slice(0, 32)]);
  assert.ok([...store.keys()].some((k) => k.startsWith('s1/real/')), 'it arrived at the far store across Reticulum, in parts');
});

// A new address makes Reticulum do a one-time proof-of-work before it may announce (17 s to over 2 minutes in Python, measured 2026-12-09 on rns 1.6.1; with the identity kept, the next start dialed in 0.4 s).
// So the address must survive a restart: that is what makes the work a one-time cost, and a route made from it keep working. Starting the proof-of-work is not waited for here.
test('7. a serving bridge keeps its address across restarts: in the Reticulum folder it was given, or in the identity file it was given', { skip, timeout: 60000 }, async () => {
  const target = await tcpServer({ port: 0 }, (ch) => directServer(ch, new Map())); servers.push(target);
  const gone = (p) => new Promise((res) => { if (p.exitCode !== null || p.signalCode) return res(); p.on('exit', () => res()); });
  const start = async (cfg, ...extra) => { const p = spawn(py, [bridge, 'serve', '--rns-config', cfg, '--target', `127.0.0.1:${target.port}`, ...extra], { stdio: ['ignore', 'pipe', 'pipe'] }); procs.push(p); p.stderr.resume(); const addr = await firstLine(p); p.kill(); await gone(p); return addr; };
  const iface = async () => `    type = TCPServerInterface\n    listen_ip = 127.0.0.1\n    listen_port = ${await freePort()}`;
  const kept = rnsConfig(path.join(tmp, 'kept'), await iface());
  const a1 = await start(kept), a2 = await start(kept);
  assert.match(a1, /^[0-9a-f]{32}$/); assert.equal(a2, a1, 'the same address after a restart, with no flag but the folder');
  assert.ok(fs.existsSync(path.join(kept, 'eodb-identity')), 'the identity is kept in the folder it was given');
  assert.equal(fs.statSync(path.join(kept, 'eodb-identity')).mode & 0o077, 0, 'and only its owner can read the private key');
  const other = rnsConfig(path.join(tmp, 'other'), await iface()), file = path.join(tmp, 'named-identity');
  const b1 = await start(other, '--identity', file), b2 = await start(other, '--identity', file);
  assert.equal(b2, b1, 'and the same with an identity file named'); assert.notEqual(b1, a1, 'a different identity is a different address');
  assert.ok(!fs.existsSync(path.join(other, 'eodb-identity')), 'a named identity file is used, and none is made in the folder');
});
