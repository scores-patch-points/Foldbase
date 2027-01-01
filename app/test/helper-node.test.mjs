// The helper node (helper/): the store itself (no content keys, the token, the limits, what it logs), install.sh run against stand-ins for systemd and launchd under a temporary
// folder, and enrol.mjs run against a stand-in ssh that "is" each listed device on this computer. Nothing is installed, and no network is touched but 127.0.0.1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { openSpace, parseJoin } from '../engine.mjs';
import { run as runCli } from '../connect/cli.mjs';
import { ask } from './_words.mjs';
import { startRelay } from '../relay.mjs';
import { mailboxCarrier } from '../net.mjs';
import { parseAllow, allows } from '../gate.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { startHelper, PRIVATE, diskCost } from '../helper/helper.mjs';
import { parseList, enrolOne, ssh, FILES } from '../helper/enrol.mjs';

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const cells = JSON.parse(fs.readFileSync(path.join(app, 'vendor', 'pharos', 'cells.json'), 'utf8'));
const TOKEN = 't'.repeat(40);
const made = [], helpers = [], spaces = [], children = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-')); made.push(d); return d; };
const start = async (opts = {}) => { const h = await startHelper({ dir: tmp(), token: TOKEN, port: 0, listen: '127.0.0.1', ...opts }); helpers.push(h); return { ...h, url: `http://127.0.0.1:${h.port}` }; };
test.after(async () => { for (const s of spaces) s.close(); for (const c of children) c.kill(); for (const h of helpers) await h.close().catch(() => {}); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(String(p))); }); });
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const req = (url, { method = 'GET', token = TOKEN, body } = {}) => fetch(url, { method, body, headers: token ? { authorization: `Bearer ${token}` } : {} });

/** run a helper's program and wait for its startup line */
function run(command, args, env = {}) {
  const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  const said = { out: '', err: '' };
  child.stdout.on('data', (d) => { said.out += d; }); child.stderr.on('data', (d) => { said.err += d; });
  const exited = new Promise((ok) => child.on('exit', ok));
  const listening = new Promise((ok, no) => { child.stdout.on('data', () => { if (said.out.includes('\n')) ok(JSON.parse(said.out.split('\n')[0])); }); child.on('exit', (c) => no(new Error(`ended ${c}: ${said.err}`))); });
  listening.catch(() => {});
  return { child, said, listening, exited };
}

// ---- keys -----------------------------------------------------------------------------------------------------------------
test('a helper holds no content key: a space syncs through it, and nothing it has (its at-rest key included) opens what it holds', async () => {
  const h = await start();
  const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra }); spaces.push(s); return s; };
  const A = await open();
  A.append('ws+', { id: 'w1', name: 'PLAINTEXT-SECRET-NAME' });
  const link = await A.share({ routes: [`mailbox:${h.url}#${TOKEN}`] }); await A.settle(); await A.syncOnce();
  const G = await open({ join: link });
  assert.ok(G.view().some((e) => e.body.name === 'PLAINTEXT-SECRET-NAME'), 'a second device reads it through the helper');

  const j = parseJoin(link), dir = helpers.at(-1) && made.at(-1);
  const files = walk(dir), atRest = Buffer.from(fs.readFileSync(path.join(dir, 'master.key'), 'utf8'), 'hex');
  const objects = files.filter((f) => f.startsWith(path.join(dir, 'objects')));
  assert.ok(objects.length > 0);
  // everything the helper could ever make out: its files as they are, and every object with its own at-rest layer taken off
  const inside = objects.map((f) => { const name = path.relative(path.join(dir, 'objects'), f), o = JSON.parse(fs.readFileSync(f, 'utf8')); const d = crypto.createDecipheriv('aes-256-gcm', atRest, Buffer.from(o.nonce, 'hex')); d.setAAD(Buffer.from(name)); d.setAuthTag(Buffer.from(o.tag, 'hex')); return Buffer.concat([d.update(Buffer.from(o.ct, 'hex')), d.final()]); });
  const all = Buffer.concat([...files.map((f) => fs.readFileSync(f)), ...inside]);
  assert.ok(JSON.stringify(A.view()).includes('"ws+"'), 'this is how an entry says what it is');   // with its quotes: three letters alone turn up by chance in sealed bytes
  for (const needle of ['PLAINTEXT-SECRET-NAME', '"ws+"', j.key, j.invite.slice?.(0, 40) || j.key]) assert.ok(!all.includes(needle), `the helper must not have "${String(needle).slice(0, 12)}…"`);
  assert.ok(!all.includes(Buffer.from(j.key, 'hex')), 'nor the space key as bytes');
});

test('a helper loads no code that opens a space: FILES is exactly what helper.mjs imports', () => {
  const seen = new Set(), todo = ['helper/helper.mjs'];
  while (todo.length) {
    const f = todo.pop(); if (seen.has(f)) continue; seen.add(f);
    for (const m of fs.readFileSync(path.join(app, f), 'utf8').matchAll(/^\s*(?:import|export)\b[^'";]*?from\s*['"](\.[^'"]+)['"]|^\s*import\s*['"](\.[^'"]+)['"]/gm)) todo.push(path.posix.join(path.posix.dirname(f), m[1] || m[2]));
  }
  assert.deepEqual(FILES().sort(), [...seen, 'helper/install.sh', 'helper/FILES'].sort());
  for (const no of ['engine.mjs', 'net.mjs', 'fs-backend.mjs', 'keys/seg-figure/sealed.mjs', 'keys/ins-figure/envelope.mjs']) assert.ok(!seen.has(no), `${no} is not loaded`);
});

test('a space made from a shell takes a helper with add-place, and a link made afterwards carries it', async () => {
  const h = await start(), relay = await startRelay({ port: 0 }), folder = tmp();
  const cli = async (...a) => { let got; await runCli([...a, '--dir', folder], { env: {}, ask, out: (v) => { got = v; } }); return got; };
  try {
    await cli('create', '--name', 'p', '--relay', relay.url, '--write');
    const route = `mailbox:${h.url}#${TOKEN}`, places = await cli('add-place', route, '--write'), listed = places.places.find((p) => p.route === `mailbox:${h.url}`); assert.equal(listed.answered, true);
    assert.ok(!JSON.stringify(places).includes('#'), 'places prints no token');
    const named = parseJoin((await cli('link', '--write')).link).routes, own = named.find((r) => r.startsWith(`mailbox:${h.url}#`));
    assert.ok(own && !named.includes(route), 'the link opens this space on the helper, not the helper');
    assert.ok((await mailboxCarrier(h.url, own.split('#')[1]).list()).length > 0, 'the helper holds pieces of it');
    await cli('drop-place', route, '--write'); assert.ok(!parseJoin((await cli('link', '--write')).link).routes.some((r) => r.startsWith('mailbox:')), 'taken off by the line it was added with');
  } finally { await relay.close(); }
});

// ---- who may, and from where ----------------------------------------------------------------------------------------------
test('only the token stores, lists, reads or removes; a helper does not start without one', async () => {
  const h = await start();
  for (const token of ['', 'x'.repeat(40)]) for (const [method, p, body] of [['PUT', '/v1/objects/w/a.seg', 'x'], ['GET', '/v1/objects/w/a.seg'], ['GET', '/v1/list'], ['DELETE', '/v1/objects/w/a.seg'], ['PUT', `/v1/vouch/${'0'.repeat(64)}`], ['GET', '/']]) {
    assert.equal((await req(h.url + p, { method, token, body })).status, 401, `${method} ${p}`);
  }
  assert.equal((await req(`${h.url}/health`, { token: '' })).status, 200);
  assert.equal((await req(`${h.url}/v1/objects/w/a.seg`, { method: 'PUT', body: 'x' })).status, 201);
  await assert.rejects(startHelper({ dir: tmp(), token: '' }), /token/);
  await assert.rejects(startHelper({ dir: tmp(), token: 'short' }), /token/);
});

test('without --public only private addresses are answered; the gate is the relay’s and mailbox’s own', () => {
  const gate = parseAllow(PRIVATE);
  for (const a of ['127.0.0.1', '::1', '10.1.2.3', '172.16.0.9', '192.168.1.7', '169.254.3.3', 'fe80::1', 'fd12::5', '::ffff:192.168.1.7']) assert.ok(allows(gate, a), a);
  for (const a of ['8.8.8.8', '172.32.0.1', '100.64.0.1', '2001:db8::1', '::ffff:1.2.3.4', '']) assert.ok(!allows(gate, a), a);
});

// ---- limits ---------------------------------------------------------------------------------------------------------------
test('the disk cap holds: whole blocks are counted, a full store answers 507, and the count survives a restart', async () => {
  const dir = tmp(), cap = 3 * diskCost(100);
  const first = await start({ dir, diskBytes: cap });
  const put = (h, n, size = 100) => req(`${h.url}/v1/objects/w/${n}.seg`, { method: 'PUT', body: new Uint8Array(size) }).then((r) => r.status);
  assert.deepEqual([await put(first, 1), await put(first, 2), await put(first, 3), await put(first, 4, 0)], [201, 201, 201, 507]);
  await first.close(); helpers.splice(helpers.findIndex((h) => h.port === first.port), 1);
  const again = await start({ dir, diskBytes: cap });
  assert.equal(await put(again, 5), 507);
});

test('one object is capped, and a name may not make a deep tree of folders', async () => {
  const h = await start({ maxObject: 1000 });
  assert.equal((await req(`${h.url}/v1/objects/w/a.seg`, { method: 'PUT', body: new Uint8Array(1001) })).status, 413);
  assert.equal((await req(`${h.url}/v1/objects/${'a/'.repeat(30)}b`, { method: 'PUT', body: 'x' })).status, 400);
  const chunked = await new Promise((ok) => { const r = http.request(`${h.url}/v1/objects/w/c.seg`, { method: 'PUT', headers: { authorization: `Bearer ${TOKEN}` } }, (res) => ok(res.statusCode)); r.write('x'); r.end(); });
  assert.equal(chunked, 411, 'a put must say its size first');
});

test('the daily byte cap holds, is kept across a restart, and starts again the next day', async () => {
  const dir = tmp(); let t = Date.parse('2026-12-23T10:00:00Z');
  const opts = { dir, dailyBytes: 60_000, maxObject: 8000, now: () => t };
  const h = await start(opts);
  let stored = 0, last = 0;
  for (let i = 0; i < 40 && last !== 429; i++) { last = (await req(`${h.url}/v1/objects/w/${i}.seg`, { method: 'PUT', body: new Uint8Array(7000) })).status; if (last === 201) stored += 7000; }
  assert.equal(last, 429); assert.ok(stored > 0 && stored < 60_000, `stored ${stored}`); assert.ok(h.bytes.used <= 60_000 + 8000, `moved ${h.bytes.used}`);   // at most one refused body, already on the wire, past the cap
  await h.close(); helpers.splice(helpers.findIndex((x) => x.port === h.port), 1);
  const again = await start(opts);
  assert.ok([429, 'dropped'].includes(await req(`${again.url}/v1/objects/w/0.seg`).then((r) => r.status, () => 'dropped')), 'a get is refused (429, or dropped once the cap is passed) after a restart');
  t += 24 * 60 * 60 * 1000;
  assert.equal((await req(`${again.url}/v1/objects/w/0.seg`)).status, 200);
});

test('over its memory limit the helper ends itself', async () => {
  const eat = `data:text/javascript,setTimeout(()=>{globalThis.x=Buffer.alloc(300*1048576,1)},800)`;
  const r = run(process.execPath, ['--import', eat, path.join(app, 'helper', 'helper.mjs'), '--dir', tmp(), '--port', '0', '--listen', '127.0.0.1', '--memory-mb', '150'], { HELPER_TOKEN: TOKEN });
  await r.listening;
  assert.equal(await r.exited, 75); assert.match(r.said.err, /memory/);
});

test('it writes one line when it starts and nothing about anyone who calls', async () => {
  const r = run(process.execPath, [path.join(app, 'helper', 'helper.mjs'), '--dir', tmp(), '--port', '0', '--listen', '127.0.0.1'], { HELPER_TOKEN: TOKEN });
  const { port } = await r.listening, url = `http://127.0.0.1:${port}`;
  await req(`${url}/v1/list`, { token: '' }); await req(`${url}/v1/list`); await req(`${url}/v1/objects/w/a.seg`, { method: 'PUT', body: 'x' });
  await new Promise((ok) => { const r2 = http.request(`${url}/v1/objects/w/b.seg`, { method: 'PUT', headers: { authorization: `Bearer ${TOKEN}`, 'content-length': 100 } }); r2.on('error', ok); r2.write('partial'); setTimeout(() => { r2.destroy(); ok(); }, 200); });
  assert.equal((await mailboxCarrier(url, TOKEN).list()).length, 1);
  r.child.kill('SIGTERM'); await r.exited;
  assert.equal(r.said.out.trim().split('\n').length, 1); assert.equal(r.said.err, '');
  assert.ok(!r.said.out.includes('127.0.0.1') && !r.said.out.includes(TOKEN));
});

// ---- install.sh, against stand-ins ----------------------------------------------------------------------------------------
/** stand-ins for the system commands an install calls: each one writes what it was called with to `calls` */
function standins() {
  const dir = tmp(), bin = path.join(dir, 'bin'), calls = path.join(dir, 'calls'); fs.mkdirSync(bin); fs.writeFileSync(calls, '');
  const put = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> '${calls}'\n${body}\n`, { mode: 0o755 });
  for (const c of ['useradd', 'userdel', 'chown', 'launchctl', 'sleep']) put(c, 'exit 0');
  put('systemctl', 'if [ "$1" = is-active ] && [ -f "$HOME/down" ]; then exit 3; fi\n[ "$1" = restart ] && rm -f "$HOME/down"\nexit 0');
  put('id', 'if [ "$1" = -u ]; then echo 0; else exit 1; fi');
  put('uname', 'echo "${HELPER_OS:-Linux}"');
  fs.symlinkSync(process.execPath, path.join(bin, 'node'));
  return { bin, path: `${bin}:/usr/bin:/bin`, calls: () => fs.readFileSync(calls, 'utf8') };
}
const install = (s, prefix, osName, args = []) => spawnSync('sh', [path.join(app, 'helper', 'install.sh'), ...args], { env: { PATH: s.path, HELPER_PREFIX: prefix, HELPER_OS: osName, HOME: prefix }, encoding: 'utf8' });

test('install.sh on Linux: a locked-down unprivileged service that starts at boot, keeps its token, and is removed by one command', async () => {
  const s = standins(), prefix = tmp(), at = await freePort();
  const first = install(s, prefix, 'Linux', ['--port', at, '--listen', '127.0.0.1', '--disk-mb', '50', '--memory-mb', '128']);
  assert.equal(first.status, 0, first.stderr);
  const unit = fs.readFileSync(path.join(prefix, 'etc/systemd/system/foldbase-helper.service'), 'utf8');
  for (const line of ['User=foldbase-helper', 'NoNewPrivileges=yes', 'CapabilityBoundingSet=', 'ProtectSystem=strict', 'ProtectHome=yes', 'MemoryMax=128M', 'IPAddressDeny=any', 'WantedBy=multi-user.target']) assert.ok(unit.split('\n').includes(line), line);
  assert.match(s.calls(), /useradd --system --no-create-home/); assert.match(s.calls(), /systemctl enable foldbase-helper\nsystemctl restart foldbase-helper/);
  const envFile = path.join(prefix, 'etc/foldbase-helper/env'), env = fs.readFileSync(envFile, 'utf8').trim();
  assert.match(env, /^HELPER_TOKEN=[0-9a-f]{64}$/); assert.equal(fs.statSync(envFile).mode & 0o777, 0o600);
  assert.ok(!unit.includes(env.split('=')[1]) && !first.stdout.includes(env.split('=')[1]), 'the token is not in the unit or the output');
  // the command the unit would run does run, from the copied files alone
  const exec = unit.split('\n').find((l) => l.startsWith('ExecStart=')).slice('ExecStart='.length);
  const words = [...exec.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
  const r = run(words[0], words.slice(1), { HELPER_TOKEN: env.split('=')[1] });
  const { port } = await r.listening;
  assert.equal((await req(`http://127.0.0.1:${port}/v1/list`, { token: env.split('=')[1] })).status, 200);
  r.child.kill(); await r.exited;
  assert.equal(install(s, prefix, 'Linux').status, 0);
  assert.equal(fs.readFileSync(envFile, 'utf8').trim(), env, 'installing again keeps the token');
  assert.match(install(s, prefix, 'Linux', ['--route']).stdout, new RegExp(`^mailbox:http://.+:8792#${env.split('=')[1]}\n$`));
  assert.equal(install(s, prefix, 'Linux', ['--remove']).status, 0);
  assert.ok(!fs.existsSync(path.join(prefix, 'opt/foldbase-helper')) && !fs.existsSync(path.join(prefix, 'etc/systemd/system/foldbase-helper.service')));
  assert.ok(fs.existsSync(envFile), 'what it held is kept unless asked');
  assert.match(s.calls(), /systemctl disable --now foldbase-helper/);
  assert.equal(install(s, prefix, 'Linux', ['--remove', '--purge']).status, 0);
  assert.ok(!fs.existsSync(envFile) && !fs.existsSync(path.join(prefix, 'var/lib/foldbase-helper')));
});

test('install.sh on macOS: a per-user launch agent, its arguments run, and it is removed by one command', async () => {
  const s = standins(), prefix = tmp(), at = await freePort();
  const got = install(s, prefix, 'Darwin', ['--port', at, '--listen', '127.0.0.1']);
  assert.equal(got.status, 0, got.stderr);
  const plist = path.join(prefix, 'Library/LaunchAgents/app.foldbase.helper.plist'), text = fs.readFileSync(plist, 'utf8');
  assert.match(text, /<key>RunAtLoad<\/key><true\/>/); assert.match(text, /<key>KeepAlive<\/key><true\/>/);
  if (process.platform === 'darwin') assert.equal(spawnSync('/usr/bin/plutil', ['-lint', plist]).status, 0);
  const args = [...text.split('<array>')[1].split('</array>')[0].matchAll(/<string>(.*?)<\/string>/g)].map((m) => m[1]);
  const r = run(args[0], args.slice(1));
  assert.equal((await r.listening).helper, 'listening'); r.child.kill(); await r.exited;
  assert.ok(!text.includes(fs.readFileSync(path.join(prefix, 'Library/Application Support/FoldbaseHelper/token'), 'utf8').trim()));
  assert.match(s.calls(), /launchctl bootstrap gui\/0 /);
  assert.equal(install(s, prefix, 'Darwin', ['--remove']).status, 0);
  assert.ok(!fs.existsSync(plist) && !fs.existsSync(path.join(prefix, 'Library/Application Support/FoldbaseHelper/code')));
});

test('install.sh refuses a value that could write its own lines into a service file', () => {
  const s = standins(), prefix = tmp();
  for (const args of [['--allow', '10.0.0.0/8\nUser=root'], ['--listen', '0.0.0.0" --public "'], ['--disk-mb', '0'], ['--memory-mb', '10'], ['--what']]) assert.notEqual(install(s, prefix, 'Linux', args).status, 0, args.join(' '));
  assert.ok(!fs.existsSync(path.join(prefix, 'etc')));
});

// ---- the list and enrol ---------------------------------------------------------------------------------------------------
test('the list is plain lines; a range, a wildcard, an ssh option or an unknown word refuses the whole list', () => {
  assert.deepEqual(parseList('# mine\nnas nas.local admin disk=100 public=yes  # big\n\nattic 192.168.1.40 pi public=no\n'), [{ name: 'nas', address: 'nas.local', user: 'admin', args: ['--disk-mb', '100', '--public'] }, { name: 'attic', address: '192.168.1.40', user: 'pi', args: [] }]);
  for (const bad of ['a 10.0.0.0/24 pi', 'a *.local pi', 'a -oProxyCommand=x pi', 'a host -oX', 'a host', 'a host pi password=x', "a host pi allow=1';x", 'a h pi\na g pi']) assert.throws(() => parseList(bad), /line \d/, bad);
});

/** a stand-in ssh: the "device" at an address is a folder here, and the script sent is run in it. An address in `off` does not answer. */
function standinSsh() {
  const s = standins(), root = tmp(), log = path.join(root, 'ssh.log'), bin = path.join(root, 'ssh'); fs.writeFileSync(log, '');
  fs.writeFileSync(bin, `#!/bin/sh
echo "$*" >> '${log}'
while [ "$1" != -- ]; do shift; done; host=$2
[ -f '${root}/off-'"$host" ] && { echo "ssh: connect to host $host port 22: Operation timed out" >&2; exit 255; }
mkdir -p '${root}/dev-'"$host"
exec env -i PATH='${s.path}' HOME='${root}/dev-'"$host" HELPER_PREFIX='${root}/dev-'"$host" HELPER_OS=Linux sh -s
`, { mode: 0o755 });
  return { bin, root, off: (h, is) => (is ? fs.writeFileSync(path.join(root, `off-${h}`), '') : fs.rmSync(path.join(root, `off-${h}`), { force: true })), hosts: () => fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => l.split(' -- ')[1].split(' ')[0]), log: () => fs.readFileSync(log, 'utf8') };
}

test('ssh is called so that it never asks for a password and never trusts a host it has not been told of', async () => {
  const f = standinSsh(); await ssh({ user: 'pi', address: 'one.local' }, 'true\n', { bin: f.bin });
  for (const o of ['BatchMode=yes', 'StrictHostKeyChecking=yes', 'PasswordAuthentication=no', '-l pi -- one.local sh -s']) assert.ok(f.log().includes(o), o);
});

test('enrol: a dry run changes nothing; applying installs on listed devices only; a device that was off is picked up next time', async () => {
  const f = standinSsh(), list = path.join(f.root, 'devices.txt');
  fs.writeFileSync(list, 'one one.local pi\ntwo two.local root disk=10\n# three three.local pi\n');
  f.off('two.local', true);
  const cli = (...args) => spawnSync(process.execPath, [path.join(app, 'helper', 'enrol.mjs'), '--list', list, '--ssh', f.bin, ...args], { encoding: 'utf8', timeout: 120_000 });
  const device = (h) => path.join(f.root, `dev-${h}`, 'opt/foldbase-helper');

  const dry = cli();
  assert.equal(dry.status, 0, dry.stderr); assert.match(dry.stdout, /Dry run/); assert.match(dry.stdout, /one .*: would-install/); assert.match(dry.stdout, /two .*: offline: .*timed out/);
  assert.ok(!fs.existsSync(device('one.local')));

  const first = cli('--apply');
  assert.equal(first.status, 0, first.stdout + first.stderr); assert.match(first.stdout, /one .*: installed/); assert.match(first.stdout, /two .*: offline/);
  for (const x of FILES()) assert.ok(fs.existsSync(path.join(device('one.local'), x)), x);

  f.off('two.local', false);
  const second = cli('--apply');
  assert.match(second.stdout, /one .*: up-to-date/); assert.match(second.stdout, /two .*: installed/);
  assert.match(fs.readFileSync(path.join(f.root, 'dev-two.local/etc/systemd/system/foldbase-helper.service'), 'utf8'), /"--disk-mb" "10"/);
  assert.deepEqual([...new Set(f.hosts())].sort(), ['one.local', 'two.local'], 'nothing unlisted was contacted');

  fs.writeFileSync(path.join(f.root, 'dev-one.local', 'down'), '');   // the service stopped
  assert.match(cli('--only', 'one').stdout, /one .*: would-install/);
  assert.match(cli('--only', 'one', '--apply').stdout, /one .*: installed/);
  assert.match(cli('--only', 'one').stdout, /one .*: up-to-date/);

  const off = cli('--remove', '--only', 'one');
  assert.match(off.stdout, /would-remove/); assert.ok(fs.existsSync(device('one.local')));
  assert.match(cli('--remove', '--only', 'one', '--apply').stdout, /one .*: removed/);
  assert.ok(!fs.existsSync(device('one.local'))); assert.ok(fs.existsSync(device('two.local')));
  assert.equal(cli('--only', 'three').status, 2);
});

test('enrol says why it cannot: no node on the device, or an ssh user without password-free sudo', async () => {
  const dir = tmp(), bin = path.join(dir, 'ssh');
  const answer = (text) => fs.writeFileSync(bin, `#!/bin/sh\ncat >/dev/null\nprintf '${text}'\n`, { mode: 0o755 });
  const d = { name: 'a', address: 'a.local', user: 'pi', args: [] };
  answer('os=Linux\\nuid=0\\n'); assert.deepEqual(await enrolOne(d, { apply: true, bin }), { name: 'a', state: 'cannot', why: 'no node found; install it on the device first' });
  answer('os=Linux\\nuid=1000\\nnode=v22.0.0\\nsudo=no\\n'); assert.match((await enrolOne(d, { apply: true, bin })).why, /password-free sudo/);
  answer('os=FreeBSD\\nuid=0\\n'); assert.equal((await enrolOne(d, { bin })).state, 'cannot');
});
