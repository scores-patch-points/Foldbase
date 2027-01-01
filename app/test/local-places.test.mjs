// A folder on this computer, and IPFS, as places for sealed pieces (folder-carrier.mjs, ipfs-carrier.mjs, local-bridge.mjs). The folder tests need nothing. The real programs are used where they are named:
//   SYNCTHING_BIN=<syncthing> IPFS_BIN=<ipfs> node --test app/test/local-places.test.mjs        both run on loopback only, with their own folders, joined to nobody
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { folderCarrier, fileFor, pack } from '../folder-carrier.mjs';
import { ipfsCarrier, keyFrom } from '../ipfs-carrier.mjs';
import { startLocalBridge } from '../local-bridge.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { routeSalt } from '../net.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'local-places-')), bye = [() => fs.rmSync(tmp, { recursive: true, force: true })];
after(async () => { for (const f of bye.reverse()) { try { await f(); } catch { /* closed */ } } });
const folder = (n) => { const d = path.join(tmp, n); fs.mkdirSync(d, { recursive: true }); return d; };
const port = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const until = async (f, ms, every = 200) => { for (const end = Date.now() + ms; Date.now() < end;) { try { const v = await f(); if (v) return v; } catch { /* not yet */ } await new Promise((r) => setTimeout(r, every)); } throw new Error('waited too long'); };
const start = (bin, args, env) => { const c = spawn(bin, args, { env: { PATH: process.env.PATH, HOME: tmp, ...env }, stdio: 'ignore' }); bye.push(() => new Promise((r) => { if (c.exitCode !== null) return r(); c.once('exit', r); c.kill('SIGKILL'); })); return c; };
const open = async (x = {}) => { const s = await openSpace({ name: 'places', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, holdEverything: true, ...x }); bye.push(() => s.close()); return s; };
/** two devices linked through a relay that then goes for good. (A folder is never in a link, so a NEW device cannot join by one.) */
const linked = async (first) => { const r = await startRelay({ port: 0 }), A = await open(), link = await A.share({ routes: [`relay:${r.url}`] }); await pass(A); const G = await open({ join: link }); for (let i = 0; i < 3; i++) { await pass(G); await pass(A); } await r.close(); say(A, first); return { A, G }; };
const pass = async (s) => { await s.settle(); await s.syncOnce(); }, say = (s, id) => s.append('ws+', { id, name: id }), has = (s, id) => s.viewAll().some((e) => e.op === 'ws+' && e.body.id === id);
const bridge = async (o) => { const b = await startLocalBridge(o); bye.push(() => b.close()); return b; };

test('a folder: create-only, whole pieces only, other files left alone, and a missing folder is not an empty one', async () => {
  const d = folder('a'), c = folderCarrier(d), name = 'dev/000001-1-aa.seg';
  assert.equal(await c.put(name, Buffer.from('one')), 'created'); assert.equal(await c.put(name, Buffer.from('one')), 'created'); assert.equal(await c.put(name, Buffer.from('two')), 'exists');
  fs.writeFileSync(path.join(d, 'notes.txt'), 'mine'); fs.writeFileSync(path.join(d, fileFor(name).replace('.fbp', '.sync-conflict-1.fbp')), 'x');
  const half = pack('dev/half', Buffer.from('a whole piece')); fs.writeFileSync(path.join(d, fileFor('dev/half')), half.subarray(0, half.length - 3)); fs.writeFileSync(path.join(d, fileFor('dev/other')), pack('dev/wrong name', Buffer.from('x')));
  assert.deepEqual((await c.list()).map((x) => x.name), [name]); assert.equal(await c.get('dev/half'), null); assert.equal(await c.put('dev/half', Buffer.from('a whole piece')), 'created'); assert.equal((await c.list()).length, 2, 'a half-copied piece is put right');
  assert.equal(fs.readdirSync(d).some((f) => f.endsWith('.tmp')), false); assert.equal(await c.del(name), true); assert.equal(fs.readFileSync(path.join(d, 'notes.txt'), 'utf8'), 'mine');
  fs.rmSync(d, { recursive: true }); await assert.rejects(c.list(), /not there/);
});
test('each computer\u2019s bridge has a port of its own, and the names are the same through all of them; every other address is salted as it always was', () => {
  assert.equal(routeSalt('mailbox:http://127.0.0.1:1111/at/folder#a'), routeSalt('mailbox:http://127.0.0.1:2222/at/folder#b')); assert.notEqual(routeSalt('mailbox:http://127.0.0.1:1111/at/folder'), routeSalt('mailbox:http://127.0.0.1:1111/at/ipfs'));
  for (const u of ['mailbox:http://127.0.0.1:8853', 'mailbox:https://box.example/at/folder', 'relay:https://r.example/relay', 'mailbox:http://127.0.0.1:8853/at/folder/more']) assert.equal(routeSalt(`${u}/#t`), `route|${u}`);
});
test('two devices meet in a folder that something else carries, never on together, and it shows nothing', async () => {
  const d = folder('shared'), a = await bridge({ kind: 'folder', dir: d }), b = await bridge({ kind: 'folder', dir: d }), { A, G } = await linked('left in the folder');
  await A.addLocalRoute(a.route); await pass(A); await pass(A);
  await G.addLocalRoute(b.route); await pass(G); await pass(G); assert.ok(has(G, 'left in the folder'));
  say(G, 'and back'); await pass(A); await pass(G); await pass(G); await pass(A); assert.ok(has(A, 'and back')); assert.ok(!fs.readdirSync(d).some((f) => fs.readFileSync(path.join(d, f)).includes('left in the folder')));
});
test('REAL SYNCTHING: what one computer puts in its folder is read from the other\u2019s', { skip: !process.env.SYNCTHING_BIN && 'SYNCTHING_BIN is not set', timeout: 90_000 }, async () => {
  const bin = process.env.SYNCTHING_BIN, mk = async (n) => { const home = folder(`st-${n}`), gui = await port(), tcp = await port(), key = crypto.randomBytes(16).toString('hex'); execFileSync(bin, ['generate', '--home', home], { env: { PATH: process.env.PATH, HOME: tmp }, stdio: 'ignore' });
    let x = fs.readFileSync(path.join(home, 'config.xml'), 'utf8'); const id = execFileSync(bin, ['device-id', '--home', home], { env: { HOME: tmp } }).toString().trim();
    for (const [k, v] of [['globalAnnounceEnabled', 'false'], ['localAnnounceEnabled', 'false'], ['relaysEnabled', 'false'], ['natEnabled', 'false'], ['urAccepted', '-1'], ['crashReportingEnabled', 'false'], ['listenAddress', `tcp://127.0.0.1:${tcp}`]]) x = x.replace(new RegExp(`<${k}>[^<]*</${k}>`), `<${k}>${v}</${k}>`);   // regex-ok: XML
    x = x.replace(/<address>127\.0\.0\.1:\d+<\/address>/, `<address>127.0.0.1:${gui}</address>`).replace(/<apikey>[^<]*<\/apikey>/, `<apikey>${key}</apikey>`); fs.writeFileSync(path.join(home, 'config.xml'), x);   // regex-ok: XML
    return { home, gui, tcp, key, id, dir: folder(`st-files-${n}`), api: (p, o = {}) => fetch(`http://127.0.0.1:${gui}/rest/${p}`, { ...o, headers: { 'X-API-Key': key } }).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r; }) }; };
  const one = await mk('1'), two = await mk('2');
  for (const s of [one, two]) start(bin, ['serve', '--home', s.home, '--no-browser', '--no-upgrade']);
  for (const [s, o] of [[one, two], [two, one]]) { await until(() => s.api('system/ping'), 20_000); await s.api('config/devices', { method: 'POST', body: JSON.stringify({ deviceID: o.id, addresses: [`tcp://127.0.0.1:${o.tcp}`] }) }); await s.api('config/folders', { method: 'POST', body: JSON.stringify({ id: 'fb', path: s.dir, fsWatcherEnabled: true, fsWatcherDelayS: 1, rescanIntervalS: 5, devices: [{ deviceID: s.id }, { deviceID: o.id }] }) }); }
  const a = await bridge({ kind: 'folder', dir: one.dir }), b = await bridge({ kind: 'folder', dir: two.dir }), { A, G } = await linked('by syncthing'); await A.addLocalRoute(a.route); await pass(A);
  await G.addLocalRoute(b.route); await until(async () => { await pass(G); return has(G, 'by syncthing'); }, 40_000, 1000);
  say(G, 'and back'); await until(async () => { await pass(G); await pass(A); return has(A, 'and back'); }, 40_000, 1000);
});
test('the IPFS name comes from the secret alone, and only a program on this computer is spoken to', () => {
  assert.equal(keyFrom('a'.repeat(64)), keyFrom('a'.repeat(64))); assert.notEqual(keyFrom('a'.repeat(64)), keyFrom('b'.repeat(64)));
  assert.throws(() => ipfsCarrier({ secret: 'short' }), /64 hex/); assert.throws(() => ipfsCarrier({ secret: 'a'.repeat(64), api: 'http://ipfs.example:5001' }), /on this computer/);
});
test('looking for the name takes as long as it takes, and list, get and put answer meanwhile', async () => {
  const files = new Map(); let looks = 0;   // a stand-in for the IPFS program's controls: the network never answers
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'), cmd = u.pathname.slice('/api/v0/'.length), arg = u.searchParams.get('arg') || '', say = (o) => res.end(JSON.stringify(o)), chunks = []; for await (const c of req) chunks.push(c);
    if (cmd === 'name/resolve') { looks++; return; }
    if (cmd === 'files/mkdir') return res.end(); if (cmd === 'key/list') return say({ Keys: [] }); if (cmd === 'key/import') return say({ Id: 'k51' });
    if (cmd === 'files/ls') return say({ Entries: [...files].map(([k, b]) => ({ Name: k, Size: b.length })) });
    if (cmd === 'files/write') { const raw = Buffer.concat(chunks), from = raw.indexOf('\r\n\r\n') + 4, edge = raw.subarray(0, raw.indexOf('\r\n')); files.set(path.basename(arg), raw.subarray(from, raw.lastIndexOf(edge) - 2)); return res.end(); }
    if (cmd === 'files/read') { const b = files.get(path.basename(arg)); if (b) return res.end(b); res.statusCode = 500; return say({ Message: 'file does not exist' }); }
    res.statusCode = 500; say({ Message: cmd });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const c = ipfsCarrier({ secret: 'b'.repeat(64), api: `http://127.0.0.1:${srv.address().port}`, lookMs: 0, findMs: 60_000 });
  try {
    const soon = (p) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('it waited for the network')), 3000).unref())]);
    assert.deepEqual(await soon(c.list()), []); assert.equal(await soon(c.put('w/one.seg', Buffer.from('x1'))), 'created');
    assert.deepEqual(await soon(c.list()), [{ name: 'w/one.seg', size: 2 }]); assert.equal(String(await soon(c.get('w/one.seg'))), 'x1');
    while (!looks) await new Promise((r) => setTimeout(r, 5)); await soon(c.list()); assert.equal(looks, 1, 'and one look at a time, however often it is asked');
  } finally { c.stop(); srv.closeAllConnections(); srv.close(); }
});
test('only what was read here and is a whole piece is taken in, a big folder comes in several goes, and a piece put meanwhile stays', async () => {
  const files = new Map(), net = new Map(), asked = []; let said = 0, during = null;   // a stand-in for the program; `net`: hash -> what lies under it
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'), cmd = u.pathname.slice('/api/v0/'.length), arg = u.searchParams.get('arg') || '', say = (o) => res.end(JSON.stringify(o)), chunks = []; for await (const c of req) chunks.push(c);
    const none = () => { res.statusCode = 500; say({ Message: 'file does not exist' }); }, base = path.basename(arg); asked.push(cmd);
    if (cmd === 'name/resolve') return say({ Path: '/ipfs/folder' }); if (cmd === 'ls') return say({ Objects: [{ Links: [...net].map(([Hash, x]) => ({ Hash, Name: x.name })) }] });
    if (cmd === 'cat') { const b = net.get(base).bytes; if (during && base === 'h3') { const f = during; during = null; await f(); } return res.end(b.subarray(0, Number(u.searchParams.get('length')))); }
    if (cmd === 'files/mkdir') return res.end(); if (cmd === 'key/list') return say({ Keys: [] }); if (cmd === 'key/import') return say({ Id: 'k51' });
    if (cmd === 'files/ls') return say({ Entries: [...files].map(([k, b]) => ({ Name: k, Size: b.length })) });
    if (cmd === 'files/stat') return base.endsWith('.fbp') ? (files.has(base) ? say({ Hash: 'x' }) : none()) : say({ Hash: `root${files.size}` });
    if (cmd === 'files/write') { const raw = Buffer.concat(chunks), from = raw.indexOf('\r\n\r\n') + 4, edge = raw.subarray(0, raw.indexOf('\r\n')); files.set(base, raw.subarray(from, raw.lastIndexOf(edge) - 2)); return res.end(); }
    if (cmd === 'files/read') { const b = files.get(base); return b ? res.end(b) : none(); }
    if (cmd === 'name/publish') { said = files.size; return say({}); }
    res.statusCode = 500; say({ Message: cmd });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const lay = (hash, name, bytes) => net.set(hash, { name, bytes }), good = (n) => lay(`h${n}`, fileFor(`w/${n}`), pack(`w/${n}`, Buffer.from(`piece ${n}`)));
  for (let i = 0; i < 510; i++) lay(`junk${i}`, fileFor(`j/${i}`), Buffer.from('not a piece'));
  lay('other', fileFor('w/asked'), pack('w/different', Buffer.from('x'))); const cut = pack('w/cut', Buffer.alloc(5000, 7)); lay('cut', fileFor('w/cut'), cut.subarray(0, 4000)); lay('hello', `${'c'.repeat(64)}.fbn`, Buffer.alloc(90_000));
  for (let i = 0; i < 700; i++) good(i);
  const c = ipfsCarrier({ secret: 'd'.repeat(64), api: `http://127.0.0.1:${srv.address().port}`, circle: true });
  try {
    during = () => { files.set(fileFor('w/3'), pack('w/3', Buffer.from('put here first'))); };
    await c.say(); assert.equal(files.size, 700, 'the 700 whole ones, past 513 that are not'); assert.equal(said, 700, 'and it speaks only when it has them all');
    assert.equal(String(await c.get('w/3')), 'put here first'); assert.equal(String(await c.get('w/699')), 'piece 699'); assert.ok(!files.has(fileFor('w/asked')) && !files.has(fileFor('w/cut')));
    assert.ok(!asked.includes('files/cp'), 'no hash is taken on trust'); assert.equal(asked.filter((x) => x === 'name/resolve').length, 3, 'in goes of 500');
  } finally { c.stop(); srv.closeAllConnections(); srv.close(); }
});
test('REAL IPFS: two programs find each other\u2019s pieces by a name nobody told them, and each keeps what the other had', { skip: !process.env.IPFS_BIN && 'IPFS_BIN is not set', timeout: 100_000 }, async () => {
  const bin = process.env.IPFS_BIN, swarm = `/key/swarm/psk/1.0.0/\n/base16/\n${crypto.randomBytes(32).toString('hex')}\n`;   // a private network of these two: nothing reaches the public one
  const mk = async (n) => { const home = folder(`ipfs-${n}`), api = await port(), tcp = await port(), env = { IPFS_PATH: home, LIBP2P_FORCE_PNET: '1', IPFS_TELEMETRY: 'off' }, run = (...a) => execFileSync(bin, a, { env: { HOME: tmp, ...env }, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(), set = (k, v) => run('config', '--json', k, JSON.stringify(v));
    run('init', '--profile', 'test'); fs.writeFileSync(path.join(home, 'swarm.key'), swarm); set('Addresses.API', `/ip4/127.0.0.1/tcp/${api}`); set('Addresses.Gateway', []); set('Addresses.Swarm', [`/ip4/127.0.0.1/tcp/${tcp}`]); set('Routing.Type', 'dht'); set('AutoConf.Enabled', false); set('Bootstrap', []); set('AutoTLS.Enabled', false); set('Swarm.Transports.Network.Websocket', false); set('DNS.Resolvers', {}); set('Routing.DelegatedRouters', []); set('Ipns.DelegatedPublishers', []);
    return { api: `http://127.0.0.1:${api}`, addr: `/ip4/127.0.0.1/tcp/${tcp}/p2p/${run('config', 'Identity.PeerID')}`, env }; };
  const one = await mk('1'), two = await mk('2'); for (const s of [one, two]) start(bin, ['daemon'], s.env);
  for (const s of [one, two]) await until(() => fetch(`${s.api}/api/v0/id`, { method: 'POST' }).then((r) => r.ok), 25_000);
  const j = await (await fetch(`${one.api}/api/v0/swarm/connect?arg=${encodeURIComponent(two.addr)}`, { method: 'POST' })).text(); assert.match(j, /success/);
  const secret = crypto.randomBytes(32).toString('hex'), logs = [], a = ipfsCarrier({ secret, api: one.api, lookMs: 0, log: (m) => logs.push(m) }), b = ipfsCarrier({ secret, api: two.api, lookMs: 0, log: (m) => logs.push(m) }); bye.push(a.stop, b.stop);
  await a.put('dev/one', Buffer.from('from one')); await a.say();
  await until(async () => (await b.list()).some((x) => x.name === 'dev/one'), 30_000, 1000); assert.equal((await b.get('dev/one')).toString(), 'from one');
  await b.put('dev/two', Buffer.from('from two')); await b.say(); await until(async () => (await a.list()).length === 2, 30_000, 1000); assert.equal((await a.get('dev/two')).toString(), 'from two');
  assert.deepEqual((await b.list()).map((x) => x.name).sort(), ['dev/one', 'dev/two'], 'neither replaced the other\u2019s'); assert.equal(await a.put('dev/one', Buffer.from('else')), 'exists'); assert.deepEqual(logs, []);
});
