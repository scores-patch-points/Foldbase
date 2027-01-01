// Every connection is on Heimdall's Network list whichever way it was made, and nothing more than where, who, how often and how much.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import dgram from 'node:dgram';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { makeTraffic, watchTraffic, family, psList, lsofList, osqueryList, lookAtSystem, isLocal } from '../traffic.mjs';
import { network, wayWords } from '../heimdall.mjs';
import { tunnelsFrom, wireguardCards, proxiesFrom, lookAtTunnels } from '../tunnels.mjs';

const t = makeTraffic(), open = []; watchTraffic(t); after(() => open.forEach((s) => s.close()));
const listen = (s) => new Promise((r) => { open.push(s); s.listen(0, '127.0.0.1', () => r(s.address().port)); });
const count = (dir = 'Out') => t.snapshot().rows.filter((r) => r.dir === dir && r.how !== 'UDP').reduce((n, r) => n + r.n, 0);
const web = () => { const s = http.createServer((q, r) => { q.resume(); q.on('end', () => r.end('y'.repeat(5000))); }); s.on('upgrade', (_q, c) => c.destroy()); return listen(s); };

test('fetch, http, a plain socket, TLS and WebSocket: each new connection is one more, both ends', async () => {
  const ways = {
    fetch: (p) => fetch(`http://127.0.0.1:${p}/a-path?word=1`, { method: 'POST', body: 'x'.repeat(3000) }).then((r) => r.text()), http: (p) => new Promise((r) => http.get(`http://localhost:${p}/`, (x) => { x.resume(); x.on('end', r); })),
    net: (p) => new Promise((r) => { const c = net.connect(p, '127.0.0.1', () => c.end()); c.on('close', r); }), tls: (p) => new Promise((r) => { tls.connect(p, '127.0.0.1').on('error', () => {}).on('close', r); }),
    WebSocket: (p) => new Promise((r) => { new WebSocket(`ws://127.0.0.1:${p}/`).onclose = r; }),
  };
  for (const [name, go] of Object.entries(ways)) { const p = await web(), out = count(), got = count('In'); await go(p); await new Promise((r) => setTimeout(r, 50)); assert.equal(count(), out + 1, `${name} out`); assert.equal(count('In'), got + 1, `${name} in`); }
  const { rows } = t.snapshot(), sent = rows.filter((r) => r.dir === 'Out'); assert.ok(sent.reduce((n, r) => n + r.out, 0) > 3000 && sent.reduce((n, r) => n + r.in, 0) > 10_000, 'its bytes');
  assert.ok(rows.some((r) => r.host === 'localhost'), 'by its name'); assert.ok(!JSON.stringify(rows).includes('a-path') && !JSON.stringify(rows).includes('word'), 'never a path');
});
test('a connection still open has its bytes too, and they are counted once', async () => {
  const s = net.createServer((c) => c.on('data', () => {})), p = await listen(s), c = net.connect(p, '127.0.0.1'); await new Promise((r) => c.once('connect', r)); const total = () => t.snapshot().rows.reduce((n, r) => n + (r.dir === 'Out' ? r.out : 0), 0), was = total();
  await new Promise((r) => c.write('z'.repeat(777), r)); assert.equal(total() - was, 777); assert.equal(total() - was, 777); c.destroy(); await new Promise((r) => c.once('close', r)); assert.equal(total() - was, 777);
});
test('UDP, both ways', async () => {
  const a = dgram.createSocket('udp4'), b = dgram.createSocket('udp4'); await new Promise((r) => b.bind(0, '127.0.0.1', r)); const got = new Promise((r) => b.once('message', r)); a.send('hello', b.address().port, '127.0.0.1'); await got; a.close(); b.close();
  const u = t.snapshot().rows.filter((r) => r.how === 'UDP'); assert.deepEqual(u.map((r) => [r.dir, r.out, r.in]).sort(), [['In', 0, 5], ['Out', 5, 0]]);
});
test('the programs started from here, and theirs, and nobody else\'s: the same from osquery as from lsof', () => {
  const names = family(psList('  1 0 launchd\n 10 1 /App/Electron\n 11 10 /App/Electron Helper (Renderer)\n 12 10 /x/ipfs\n 13 12 /usr/bin/ssh\n 20 1 /bin/other'), 10); assert.deepEqual([...names], [[12, 'ipfs'], [13, 'ssh']]);
  const a = lsofList('p12\nf3\nPTCP\nn10.0.0.2:5->9.9.9.9:4001\nPUDP\nn*:4001\np13\nPTCP\nn[fd::1]:7->[2001:db8::1]:22\np20\nPTCP\nn1.1.1.1:1->2.2.2.2:2', names), q = (pid, l, lp, r, rp, protocol = '6') => ({ pid: String(pid), protocol, local_address: l, local_port: lp, remote_address: r, remote_port: rp });
  assert.deepEqual(a, osqueryList([q(12, '10.0.0.2', '5', '9.9.9.9', '4001'), q(12, '0.0.0.0', '4001', '', '0', '17'), q(13, 'fd::1', '7', '2001:db8::1', '22'), q(20, '1.1.1.1', '1', '2.2.2.2', '2')], names)); assert.equal(a.length, 2);
  const x = makeTraffic(); x.fromSystem(a, 10, 'lsof'); x.fromSystem(a, 10, 'lsof'); assert.deepEqual(x.snapshot().rows.map((r) => r.n), [1, 1], 'one that stays is one'); x.fromSystem([], 10, 'lsof'); x.fromSystem(a, 10, 'lsof'); assert.equal(x.snapshot().rows[0].n, 2);
});
test('the system\'s own list agrees with the record, and one that is not recorded is found out', async () => {
  const s = net.createServer(() => {}), p = await listen(s), c = net.connect(p, '127.0.0.1'); await new Promise((r) => c.once('connect', r)); await new Promise((r) => setTimeout(r, 50));
  const ways = [await lookAtSystem(process.pid, null), await lookAtSystem()].filter(Boolean); assert.ok(ways.length || process.platform === 'win32');
  for (const { list, by } of ways) {
    const ours = list.filter((x) => x.pid === process.pid && [x.at[1], x.far[1]].includes(String(p))); assert.equal(ours.length, 2, `${by}: both ends`);
    const before = t.snapshot().missed; t.fromSystem(ours, process.pid, by); assert.equal(t.snapshot().missed, before, `${by}: recorded`);
    const blind = makeTraffic(); blind.fromSystem(ours, process.pid, by); assert.equal(blind.snapshot().missed, 2, `${by}: a record that missed them says so`);
  }
  c.destroy();
});
test('the record is Zeek\'s conn.log: its names, its kinds of value, its states', async () => {
  const dead = await web(); open.pop().close(); await new Promise((r) => setTimeout(r, 50)); await new Promise((r) => { net.connect(dead, '127.0.0.1').on('error', () => {}).on('close', r); });
  const lines = t.record().trim().split('\n').map((l) => JSON.parse(l)), addr = (v) => net.isIP(v) > 0;
  for (const l of lines) { assert.equal(l._path, 'conn'); assert.ok(typeof l.ts === 'number' && /^C[A-Za-z0-9]{16}$/.test(l.uid), l.uid); assert.ok(addr(l['id.resp_h']) && ['id.orig_p', 'id.resp_p'].every((k) => Number.isInteger(l[k])), JSON.stringify(l)); assert.ok(['tcp', 'udp'].includes(l.proto) && ['S0', 'S1', 'SF', 'REJ', 'OTH'].includes(l.conn_state)); for (const k of Object.keys(l)) assert.ok(/^(_path|ts|uid|id\.(orig|resp)_[hp]|proto|service|duration|(orig|resp)_bytes|conn_state|local_(orig|resp)|foldbase\.(who|host|via))$/.test(k), k); }   // regex-ok: Zeek's field names
  assert.equal(new Set(lines.map((l) => l.uid)).size, lines.length); assert.ok(lines.some((l) => l.conn_state === 'REJ' && l['id.resp_p'] === dead), 'one that was refused is there'); assert.ok(lines.some((l) => l.conn_state === 'SF') && lines.some((l) => l.orig_bytes > 3000 && l.resp_bytes > 5000));
});
test('a socket that is a file on this computer is not the network; a name that does not resolve is on the list as failed', async () => {
  const was = t.record().split('\n').length; await new Promise((r) => net.connect('/nowhere/at-all.sock').on('error', () => {}).on('close', r)); assert.equal(t.record().split('\n').length, was); assert.ok(!t.record().includes('at-all'));
  await new Promise((r) => net.connect({ port: 80, host: 'no.example', lookup: (_h, _o, cb) => cb(Object.assign(new Error('no'), { code: 'ENOTFOUND', syscall: 'getaddrinfo' })) }).on('error', () => {}).on('close', r)); assert.equal(t.snapshot().rows.find((r) => r.host === 'no.example')?.stopped, 1);
});
test('an error nobody handles is still one', async () => {
  const { spawnSync } = await import('node:child_process'), r = spawnSync(process.execPath, ['--input-type=module', '-e', `import { watchTraffic } from ${JSON.stringify(new URL('../traffic.mjs', import.meta.url).href)}; import net from 'node:net'; watchTraffic(); net.connect(1, '127.0.0.1');`]); assert.notEqual(r.status, 0);
});
test('tunnels: macOS\'s own utun cards are none; WireGuard, Tailscale and a VPN are told apart, and whether everything goes through', async () => {
  const a = (address, internal = false) => ({ address, internal }), mac = { lo0: [a('127.0.0.1', true)], en0: [a('192.168.1.5')], utun0: [a('fe80::1')], utun1: [a('fe80::2')] }; assert.deepEqual(tunnelsFrom(mac, { leaves: ['192.168.1.5'] }), []);
  const on = { ...mac, utun5: [a('10.2.0.2')], utun6: [a('100.70.1.2'), a('fd7a:115c:a1e0::1')], utun7: [a('fd12::9')], office: [a('10.9.0.1')], utun8: [a('172.16.0.2')] }, got = tunnelsFrom(on, { own: 'utun7', wireguard: new Set(['utun5', 'office']), leaves: ['10.2.0.2'] });
  assert.deepEqual(got.map((x) => [x.card, x.kind, x.all]), [['utun5', 'WireGuard', true], ['utun6', 'Tailscale', false], ['utun7', 'Foldbase\u2019s WireGuard', false], ['office', 'WireGuard', false], ['utun8', 'VPN', false]]);
  assert.deepEqual([...wireguardCards(['eth0', 'office'], { platform: 'linux', readFile: (f) => (f.includes('office') ? 'DEVTYPE=wireguard\nINTERFACE=office' : 'INTERFACE=eth0') })], ['office']);
  assert.deepEqual([...wireguardCards([], { platform: 'darwin', list: () => ['home.name', 'home.sock'], readFile: () => 'utun5' })], ['utun5']);
  assert.match(wayWords({ tunnels: got.slice(0, 1), proxies: [] }), /^WireGuard is on \(utun5\), and everything goes through it\.$/); assert.equal(wayWords({ tunnels: [], proxies: [] }), 'No VPN or proxy found.');
  assert.deepEqual(proxiesFrom('  HTTPSEnable : 1\n  HTTPSProxy : p.example\n  HTTPSPort : 8080\n  SOCKSEnable : 0', { HTTP_PROXY: 'http://me:secret@q.example:3128' }), ['p.example:8080', 'q.example:3128']);
  const here = await lookAtTunnels(); assert.ok(Array.isArray(here.tunnels) && Array.isArray(here.proxies));
});
test('a connection is put down to the tunnel whose address it left by', async () => {
  const s = net.createServer((c) => c.end()), p = await listen(s), x = makeTraffic(), c = net.connect(p, '127.0.0.1'); x.setWay({ tunnels: [{ card: 'utun5', kind: 'WireGuard', addresses: ['10.2.0.2'], all: true }], proxies: [] }); c.destroy();
  x.fromSystem([{ pid: 5, name: 'ipfs', at: ['10.2.0.2', '5'], far: ['9.9.9.9', '4001'], how: 'TCP' }, { pid: 5, name: 'ipfs', at: ['192.168.1.5', '6'], far: ['8.8.8.8', '4001'], how: 'TCP' }], 1, 'osquery');
  assert.deepEqual(x.snapshot().rows.map((r) => r.via), ['WireGuard', '']); assert.match(x.record(), /"foldbase\.via":"WireGuard"/); assert.deepEqual(network({ server: x.snapshot() }).find((r) => r.who === '9.9.9.9').facts.find(([k]) => k === 'Went through'), ['Went through', 'WireGuard']);
});
test('the desktop window: requests, sizes, what was stopped; a private tab gives no address', () => {
  const { createNetLog } = createRequire(import.meta.url)('../../desktop/net-status.cjs'), log = createNetLog(), x = makeTraffic(); log.also = x.fromWindow;
  log.log({ target: 'relay.example', dir: 'out', kind: 'foldbase-sync', bytes: 10, secure: true }); log.log({ target: 'relay.example', dir: 'in', kind: 'foldbase-sync', bytes: 90, secure: true });
  log.log({ target: 'site.example', dir: 'out', kind: 'web', place: 'Browser tab', secure: false }); log.log({ target: 'secret.example', dir: 'out', kind: 'web', place: 'Private tab', secure: true }); log.log({ target: 'bad.example', dir: 'out', kind: 'web', verdict: 'deny' });
  const s = x.snapshot(); assert.ok(s.window && !JSON.stringify(s).includes('secret')); assert.deepEqual(s.rows.map((r) => [r.host, r.who, r.n, r.out, r.in, r.stopped]), [['relay.example', 'Foldbase', 1, 10, 90, 0], ['site.example', 'Browser tab', 1, 0, 0, 0], ['not kept', 'Private tab', 1, 0, 0, 0], ['bad.example', 'Browser tab', 0, 0, 0, 1]]);
});
test('more addresses than it tells apart are counted together, not dropped', () => { const x = makeTraffic({ most: 5 }); for (let i = 0; i < 50; i++) x.add({ host: `h${i}`, who: 'Browser tab', how: 'Web' }); const { rows } = x.snapshot(); assert.equal(rows.length, 6); assert.equal(rows.reduce((n, r) => n + r.n, 0), 50); });
test('the list: loopback apart, latest first, and in the desktop app no request twice', () => {
  const r = (o) => ({ key: o.host, who: 'Foldbase', dir: 'Out', how: 'Web', secure: true, local: false, n: 1, out: 0, in: 2_500_000, stopped: 0, sized: true, first: 1, last: 1, ...o }), page = [r({ host: 'a.example' }), r({ host: '9.9.9.9', how: 'Direct', last: 5 })];
  const server = { window: true, rows: [r({ host: 'a.example', key: 'w', last: 3 }), r({ host: '127.0.0.1', local: true })] };
  assert.deepEqual(network({ page, server, app: true, routes: new Set(['a.example']) }).map((x) => [x.who, x.what]), [['9.9.9.9', 'Foldbase \u00b7 1 time, 2.5 MB'], ['a.example', 'Foldbase, syncing \u00b7 1 time, 2.5 MB']]); assert.equal(network({ page, server }).length, 3, 'another browser on the same server keeps its own');
  assert.deepEqual(network({ page, server, local: true }).map((x) => x.who), ['127.0.0.1']); assert.ok(isLocal('::ffff:127.0.0.1') && isLocal('[::1]') && !isLocal('127.example.com'));
});
test('the page\'s record is its first own script, and a call that fails still fails as it did', async () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8'); assert.equal(html.match(/<script src="([^"]+)"/)[1], './traffic-page.js');   // regex-ok: our own source
  const w = { fetch: () => Promise.reject(new TypeError('no way')), location: { href: 'https://me.example/' }, navigator: {}, URL, URLSearchParams, Map, Date, WeakMap, Proxy, Reflect, Promise, setInterval, clearInterval }; w.window = w; w.parent = w; vm.runInNewContext(fs.readFileSync(new URL('../traffic-page.js', import.meta.url), 'utf8'), w);
  await assert.rejects(w.fetch('https://x.example/p'), /no way/); const [r] = [...w.EODB_TRAFFIC.rows.values()]; assert.deepEqual([r.host, r.n, r.stopped], ['x.example', 1, 1]);
});
