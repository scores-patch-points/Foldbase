// What the vault asks of the system (desktop/vault/roles.mjs), against a made-up system in a temporary folder: no login is made, nothing runs as root. What it does NOT show: that macOS does what these commands say.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, check, install, setAi, remove, programFiles, plistText, PLACE, PLIST, LABEL } from '../../desktop/vault/roles.mjs';
import { ground, runtimeParts } from '../../desktop/vault/service.mjs';

const source = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), mac = process.platform === 'darwin';
const it = (name, f) => test(name, { skip: !mac && 'macOS only', timeout: 60_000 }, f);
/** a system that remembers what it was told. `fail`: a command that does not work */
function pretend(t, { fail = () => false, tools = true, screen = 'yes' } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fbr-'))), users = { somebody: { UniqueID: '499', RealName: 'Somebody' } }, groups = { somebody: { PrimaryGroupID: '499' } }, said = [], owner = new Map(); let server = null;
  fs.mkdirSync(path.join(root, 'Library/Application Support'), { recursive: true }); fs.mkdirSync(path.join(root, 'Library/LaunchDaemons')); const app = path.join(root, 'made.app'); fs.mkdirSync(app); fs.writeFileSync(path.join(app, 'run'), 'x');
  t.after(async () => { if (server) await new Promise((r) => server.close(r)); fs.rmSync(root, { recursive: true, force: true }); });
  const run = async (file, args, opt = {}) => {
    const line = [path.basename(file), ...args].join(' '); said.push(line); if (fail(line)) return { code: 1, out: '' };
    if (file === '/usr/bin/dscl') {
      const plist = args[0] === '-plist', a = plist ? args.slice(1) : args, [, act, where, k, v] = a, [, kind, name] = where.split('/'), all = kind === 'Users' ? users : groups;
      if (act === '-list') return { code: 0, out: Object.entries(all).map(([n, x]) => `${n}      ${x[k]}`).join('\n') };
      if (act === '-create') { all[name] ||= {}; if (k) all[name][k] = v; return { code: 0, out: '' }; } if (!all[name]) return { code: 56, out: '' };
      if (act === '-delete') { delete all[name]; return { code: 0, out: '' }; } return { code: 0, out: `<array><string>${all[name].RealName}</string></array><array><string>${all[name].UniqueID}</string></array>` };
    }
    if (file === '/usr/bin/ditto') fs.cpSync(args[2], args[3], { recursive: true }); if (file === '/usr/bin/xcode-select') return { code: tools ? 0 : 2, out: '' };
    if (file === '/usr/bin/sudo' && args.includes('--screen')) { assert.equal(args[2], `#${users._foldbasevault.UniqueID}`); return { code: 0, out: `${screen}\n` }; }
    if (file === '/usr/bin/sudo') { assert.equal(args[2], `#${users._foldbasevault.UniqueID}`, 'Apple’s tools run as the vault’s login'); fs.writeFileSync(args[args.indexOf('-o') + 1], 'made'); }
    if (path.basename(file) === 'enclave') return { code: 1, out: '{"error":"usage"}' };
    if (args[0] === 'bootout' && server) { await new Promise((r) => server.close(r)); server = null; } if (args[0] === 'bootstrap') { process.chdir(path.join(root, PLACE, 'run')); server = net.createServer().listen('vault.sock'); await new Promise((r) => server.once('listening', r)); process.chdir(source); }
    return { code: 0, out: '' };
  };
  return { root, users, groups, said, owner, sys: { root, run, tries: 2, isRoot: () => true, chown: (p, u) => owner.set(path.relative(root, p), u) }, with: { person: 501, source, runtime: { from: app, exec: 'run', env: { A: 'b' } } }, at: (...p) => path.join(root, PLACE, ...p) };
}

it('install: a hidden login of its own, the program the system’s, only data and run the vault’s; again repairs; remove leaves no login', async (t) => {
  const p = pretend(t); fs.mkdirSync(p.at('..'), { recursive: true }); const r = await install({ ...p.with, ai: 440, edit: true, ...p.sys });
  assert.deepEqual({ vault: r.vault, edit: r.edit, enclave: r.enclave }, { vault: 498, edit: 503 - 1, enclave: true }); assert.deepEqual(p.users._foldbasevault, { IsHidden: '1', RealName: 'Foldbase Vault', UniqueID: '498', PrimaryGroupID: '498', UserShell: '/usr/bin/false', NFSHomeDirectory: '/var/empty', Password: '*' });
  assert.equal(p.groups._foldbasevault.PrimaryGroupID, '498'); assert.ok(!p.said.some((l) => l.includes('staff') || l.includes('admin')), 'in no shared group');
  const own = (f) => p.owner.get(path.join(PLACE.slice(1), f)); assert.deepEqual(['', 'bin', 'program', 'data', 'run', 'bin/enclave'].map((f) => own(f) ?? own(f.replace(/\/$/, '')) ?? p.owner.get(PLACE.slice(1))), [0, 0, 0, 498, 498, 0]);   // regex-ok: a path
  assert.equal(fs.statSync(p.at('data')).mode & 0o777, 0o700); assert.equal(fs.statSync(p.at('run')).mode & 0o777, 0o755); assert.equal(fs.existsSync(p.at('bin', 'making')), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(p.at('config.json'), 'utf8')), { v: 1, person: 501, ai: 440, edit: 502, vault: 498, data: `${PLACE}/data`, socket: `${PLACE}/run/vault.sock`, enclave: `${PLACE}/bin/enclave`, app: null });
  const item = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path.join(p.root, PLIST)])); assert.equal(item.UserName, '_foldbasevault'); assert.deepEqual(item.HardResourceLimits, { Core: 0 }); assert.deepEqual(item.EnvironmentVariables, { A: 'b' }); assert.equal(item.ProgramArguments[0], `${PLACE}/bin/made.app/run`);
  fs.writeFileSync(p.at('data', 'kept'), 'sealed'); fs.symlinkSync('/etc/hosts', p.at('data', 'link')); const again = await install({ ...p.with, ...p.sys }); assert.equal(again.vault, 498); assert.equal(fs.readFileSync(p.at('data', 'kept'), 'utf8'), 'sealed'); assert.equal(fs.existsSync(p.at('data', 'link')), false);
  await setAi(441, p.sys); assert.equal(JSON.parse(fs.readFileSync(p.at('config.json'), 'utf8')).ai, 441); await assert.rejects(setAi(501, p.sys)); await assert.rejects(setAi(498, p.sys));
  await assert.rejects(remove(p.sys)); assert.equal((await remove({ data: 'keep', ...p.sys })).kept, `${PLACE}/data`); assert.deepEqual(Object.keys(p.users), ['somebody']); assert.deepEqual(Object.keys(p.groups), ['somebody']); assert.deepEqual(fs.readdirSync(p.at()), ['data']); assert.equal(fs.existsSync(path.join(p.root, PLIST)), false);
  await remove({ data: 'delete', ...p.sys }); assert.equal(fs.existsSync(p.at()), false);
});

it('a step that fails undoes the ones before it; someone else’s login or group stops it; without Apple’s tools the passphrase is used alone', async (t) => {
  for (const bad of ['bootstrap', 'ditto', 'UserShell']) { const p = pretend(t, { fail: (l) => l.includes(bad) }); await assert.rejects(install({ ...p.with, ...p.sys })); assert.deepEqual(Object.keys(p.users), ['somebody'], bad); assert.deepEqual(Object.keys(p.groups), ['somebody'], bad); assert.equal(fs.existsSync(p.at()), false, bad); assert.equal(fs.existsSync(path.join(p.root, PLIST)), false, bad); }
  const q = pretend(t); q.users._foldbasevault = { UniqueID: '450', RealName: 'Not ours' }; await assert.rejects(install({ ...q.with, ...q.sys }), /not Foldbase's/); assert.equal(q.users._foldbasevault.UniqueID, '450');
  const g = pretend(t); g.groups._foldbasevault = { PrimaryGroupID: '450' }; await assert.rejects(install({ ...g.with, ...g.sys }), /already a group/); assert.ok(g.groups._foldbasevault);
  const n = pretend(t, { tools: false }); assert.equal((await install({ ...n.with, ...n.sys })).enclave, false); assert.equal(JSON.parse(fs.readFileSync(n.at('config.json'), 'utf8')).enclave, null); assert.ok(!n.said.some((l) => l.includes('swiftc')));
  await assert.rejects(install({ ...n.with, ...n.sys, isRoot: () => false }), /installer/); await assert.rejects(install({ ...n.with, person: 0, ...n.sys })); await assert.rejects(install({ ...n.with, ai: 501, ...n.sys }), /login of their own/);
});

it('the parts it copies are enough to run, and it will not run where the person’s programs could change it', async (t) => {
  const to = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fbp-'))); t.after(() => fs.rmSync(to, { recursive: true, force: true }));
  for (const f of programFiles(source)) { fs.mkdirSync(path.dirname(path.join(to, f)), { recursive: true }); fs.copyFileSync(path.join(source, f), path.join(to, f)); }
  const r = spawnSync(process.execPath, [path.join(to, 'desktop/vault/service.mjs'), path.join(to, 'config.json')], { encoding: 'utf8' }); assert.equal(r.status, 1); assert.match(r.stderr, /^Foldbase's vault did not start: .* belongs to someone else\n$/);
  for (const f of ['client', 'restore']) assert.equal(spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(path.join(to, `desktop/vault/${f}.mjs`))})`]).status, 0, f);
  assert.equal(ground(to, [], [0, process.getuid()]), ''); fs.chmodSync(path.join(to, 'desktop/vault/lock.mjs'), 0o666); assert.match(ground(to, [], [0, process.getuid()]), /lock.mjs can be changed by others/); assert.ok(runtimeParts().length >= 1);
  assert.deepEqual(await check({ source: to, runtime: { from: '/nowhere', exec: 'x', env: {} } }), ['The runtime does not start.']); assert.ok((await check({ source: '/nowhere', runtime: { from: process.execPath, exec: '', env: {} } })).includes('Foldbase is not all here.'));
  assert.equal(describe({ person: 501 }).logins.length, 1); assert.throws(() => describe({ person: 0 })); assert.match(plistText({ a: '<&>' }), /&lt;&amp;&gt;/); assert.equal(LABEL, 'org.foldbase.vault');
});
