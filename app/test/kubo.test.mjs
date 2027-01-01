// kubo: the built-in IPFS is fetched only as the pinned bytes, and is set to be this app's own. Here with a stand-in archive; the real program is not run by this file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { getKubo, settings, startKubo, configure, KUBO } from '../kubo.mjs';
import { speak, ipfsCarrier } from '../ipfs-carrier.mjs';

test('only the pinned archive is unpacked, and it is fetched once', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kubo-'));
  try {
    fs.mkdirSync(path.join(d, 'src', 'kubo'), { recursive: true }); fs.writeFileSync(path.join(d, 'src', 'kubo', 'ipfs'), 'stand-in');
    execFileSync('tar', ['-czf', path.join(d, 'a.tgz'), '-C', path.join(d, 'src'), 'kubo']);
    const bytes = fs.readFileSync(path.join(d, 'a.tgz')), pinned = { version: 'v0', files: { here: { name: 'x', sha512: crypto.createHash('sha512').update(bytes).digest('hex') } } };
    let asked = 0; const fetcher = async () => { asked++; return { ok: true, arrayBuffer: async () => bytes }; };
    await assert.rejects(getKubo(d, { fetcher, at: 'here', pinned: { ...pinned, files: { here: { name: 'x', sha512: '0'.repeat(128) } } } }), /not the one expected/);
    const bin = await getKubo(d, { fetcher, at: 'here', pinned });
    assert.equal(fs.readFileSync(bin, 'utf8'), 'stand-in');
    await getKubo(d, { fetcher, at: 'here', pinned }); assert.equal(asked, 2);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
test('its controls are on this computer and locked, it serves no gateway, and every pinned file has a whole checksum', () => {
  const s = Object.fromEntries(settings('w'));
  assert.equal(s['Addresses.API'], '/ip4/127.0.0.1/tcp/0'); assert.deepEqual(s['Addresses.Gateway'], []); assert.equal(s['API.Authorizations'].foldbase.AuthSecret, 'bearer:w');
  assert.equal(s['Routing.Type'], 'none', 'no directory is asked, or told'); assert.deepEqual([s.Bootstrap, s['Swarm.ResourceMgr.Allowlist'], s['Discovery.MDNS.Enabled'], s['Swarm.RelayService.Enabled'], s['Swarm.RelayClient.Enabled'], s['AutoConf.Enabled']], [[], [], false, false, false, false]);
  assert.deepEqual(Object.fromEntries(settings('w', { only: ['P'] }))['Swarm.ResourceMgr.Allowlist'], ['/ip4/0.0.0.0/ipcidr/0/p2p/P', '/ip6/::/ipcidr/0/p2p/P']); assert.equal(Object.fromEntries(settings('w', { open: true }))['Swarm.RelayService.Enabled'], false); assert.equal(s['AutoTLS.Enabled'], false); assert.equal(Object.fromEntries(settings('w', { open: true }))['Routing.Type'], 'autoclient');
  assert.equal(Object.fromEntries(settings('w', { sock: '/a b/api.sock' }))['Addresses.API'], '/unix/a b/api.sock');
  for (const f of Object.values(KUBO.files)) assert.match(f.sha512, /^[0-9a-f]{128}$/);
});

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'k-'));
test('its word is written into a file only this login can read, and never said on a command line', () => {
  const d = tmp(), f = path.join(d, 'config'); try {
    fs.writeFileSync(f, JSON.stringify({ Identity: { PeerID: 'p' }, Swarm: { ConnMgr: { a: 1 } } }), { mode: 0o644 }); configure(f, settings('the-word', { sock: '/x/api.sock' }));
    const c = JSON.parse(fs.readFileSync(f)); assert.equal(c.API.Authorizations.foldbase.AuthSecret, 'bearer:the-word'); assert.equal(c.Identity.PeerID, 'p'); assert.equal(c.Swarm.ConnMgr.a, 1, 'what else is set there stays'); assert.equal(fs.statSync(f).mode & 0o777, 0o600);
    assert.ok(!/'config', '--json'/.test(fs.readFileSync(new URL('../kubo.mjs', import.meta.url), 'utf8')));   // regex-ok: our own source
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
test('a program that has the number of one left running is not stopped', { timeout: 30000 }, async () => {
  const d = tmp(), other = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)']); let ended = false; other.on('exit', () => { ended = true; });
  try { fs.mkdirSync(path.join(d, 'repo')); fs.writeFileSync(path.join(d, 'repo', 'config'), '{}'); fs.writeFileSync(path.join(d, 'repo', 'api'), 'x'); fs.writeFileSync(path.join(d, 'pid'), String(other.pid));
    await assert.rejects(startKubo(d, '/usr/bin/false', { waitMs: 1500 })); assert.equal(ended, false);
  } finally { other.kill(); fs.rmSync(d, { recursive: true, force: true }); }
});
test('its controls are spoken to through a file, and an answer larger than any piece is not taken', { timeout: 30000 }, async () => {
  const d = tmp(), sock = path.join(d, 'api.sock'), seen = []; let endless = 0;
  const s = http.createServer((q, r) => { const b = []; q.on('data', (x) => b.push(x)); q.on('end', () => { seen.push([q.url, q.headers.authorization, Buffer.concat(b).toString('latin1')]);
    if (q.url.includes('huge')) { const go = () => { if (!r.destroyed && r.write(Buffer.alloc(1 << 20))) { endless++; setImmediate(go); } else if (!r.destroyed) r.once('drain', () => { endless++; go(); }); }; return go(); }
    if (q.url.includes('bad')) { r.statusCode = 500; return r.end(JSON.stringify({ Message: 'file does not exist' })); } r.end('yes'); }); });
  await new Promise((r) => s.listen(sock, r));
  try { const call = speak(`unix:${sock}`, 'w'); assert.equal((await call('files/write', [['arg', '/a b']], { body: Buffer.from('piece') })).toString(), 'yes'); assert.equal(seen[0][0], '/api/v0/files/write?arg=%2Fa+b'); assert.equal(seen[0][1], 'Bearer w'); assert.ok(seen[0][2].includes('piece'));
    await assert.rejects(call('bad'), (e) => e.ipfs === 'file does not exist'); await assert.rejects(call('huge'), /too large/); assert.ok(endless < 200);
    ipfsCarrier({ secret: 'a'.repeat(64), api: `unix:${sock}` }); assert.throws(() => ipfsCarrier({ secret: 'a'.repeat(64), api: 'http://192.168.1.4:5001' }), /on this computer/);
  } finally { s.closeAllConnections(); s.close(); fs.rmSync(d, { recursive: true, force: true }); }
});
test('the real one: nothing of it answers on a port of this computer but its own network', { skip: process.env.IPFS_BIN ? false : 'IPFS_BIN not set', timeout: 120000 }, async () => {
  const d = tmp(), n = await startKubo(d, process.env.IPFS_BIN); try {
    assert.ok(n.api.startsWith('unix:'), n.api); assert.equal(fs.statSync(d).mode & 0o777, 0o700); const pid = fs.readFileSync(path.join(d, 'pid'), 'utf8'), listens = execFileSync('lsof', ['-nP', '-a', '-p', pid, '-iTCP', '-sTCP:LISTEN']).toString();
    for (const p of [...listens.matchAll(/:(\d+) \(LISTEN\)/g)].map((m) => m[1])) { const got = await new Promise((r) => { const q = http.get(`http://127.0.0.1:${p}/debug/vars`, (x) => { r(x.statusCode); x.destroy(); }); q.on('error', () => r(0)); q.setTimeout(2000, () => { r(0); q.destroy(); }); }); assert.notEqual(got, 200, p); }   // regex-ok: a program's list of ports
    assert.ok(JSON.parse(await speak(n.api, n.word)('id')).ID); await assert.rejects(speak(n.api, 'wrong')('id'));
  } finally { n.stop(); await new Promise((r) => setTimeout(r, 2500)); fs.rmSync(d, { recursive: true, force: true }); }
});
