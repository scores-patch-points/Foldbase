// A Foldbase kept in the Mac's vault: the page's places, the app's settings and files, the copy of the app, and signed versions. Made-up data; the vault's service runs as this login. The real app is driven by e2e/vault-desktop.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startVault } from '../../desktop/vault/service.mjs';
import { connect, setUp, unlock, asker, vaultBackend } from '../../desktop/vault/client.mjs';
import { createHome } from '../../desktop/vault/home.mjs';
import { closeFuses, versionFiles } from '../../desktop/vault/app-copy.mjs';
import { fetchIn } from '../../desktop/vault/update.mjs';
import { role, PLACE } from '../../desktop/vault/roles.mjs';
import { peerProgram } from '../../desktop/vault/wire.mjs';
import * as V from '../vault-page.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { runs } from '../bulk-places.mjs';
import { message } from '../release.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), mac = process.platform === 'darwin', me = process.getuid?.(), WORDS = 'made-up words for a test';
const it = (name, f) => test(name, { skip: !mac && 'macOS only', timeout: 300_000 }, f), code = (c) => (e) => { assert.equal(e.code, c, e.message); return true; };
const folder = (t) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fbh-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
async function made(t, { app = null, program, s = { at: true } } = {}) {
  const d = folder(t); fs.mkdirSync(path.join(d, 'data'), { mode: 0o700 }); fs.mkdirSync(path.join(d, 'run'), { mode: 0o755 });
  const config = { v: 1, person: me, vault: me, ai: null, edit: null, app, data: path.join(d, 'data'), socket: path.join(d, 'run', 'v.sock'), enclave: null };
  const v = await startVault({ config, stretch: { N: 1024, r: 8, p: 1 }, screen: async () => s.at, limits: { tickMs: 1e8, slowMs: 1 }, ...(program ? { program } : {}) }), conns = []; t.after(async () => { conns.forEach((c) => c.close()); await v.stop(); });
  const dial = async () => { const c = await connect(config); conns.push(c); return c; }; return { d, config, s, v, dial, open: async () => { const c = await dial(); await setUp(c, config, { passphrase: WORDS, show: async (k) => k }); return c; } };
}

it('the page’s places: a space without a password, videos, large files, a folder, a key; what is dropped is gone', async (t) => {
  const w = await made(t), c = await w.open(), ask = asker(c, 'p/');
  for (const x of [{ a: 1, b: new Uint8Array([1, 2]), c: [new Uint8Array(0), null, 'é'] }, 'x', null, { $b: 'not bytes' }]) assert.deepEqual(V.decode(V.encode(x)), x);
  const s = await B.openBrowserStore({ name: 'Kiln', backend: vaultBackend(c, 'eodb-log-Kiln') }); s.append('a.log', new TextEncoder().encode('one')); await s.flush(); await s.putSecret('k', new Uint8Array([7]));
  const again = await B.openBrowserStore({ name: 'Kiln', backend: vaultBackend(c, 'eodb-log-Kiln') }); assert.equal(new TextDecoder().decode(again.read('a.log', 0)), 'one'); assert.deepEqual([...await again.getSecret('k')], [7]); assert.equal(again.report().keymode, 'device', 'a space without a password, its key in the vault');
  await again.addPassphrase('made up words'); await assert.rejects(B.openBrowserStore({ name: 'Kiln', backend: vaultBackend(c, 'eodb-log-Kiln') }), code('NEEDS_PASSPHRASE'));
  const m = V.mediaKept(ask, ''), big = crypto.randomBytes(9_000_000); await m.keep('v', new Blob([big], { type: 'video/mp4' })); const f = await m.fileFor('v'); assert.equal(f.type, 'video/mp4'); assert.ok(big.equals(Buffer.from(await f.arrayBuffer()))); assert.equal(await V.mediaKept(ask, 'acct:B:').fileFor('v'), null, 'another account’s is not shown');
  await m.keep('v', new Blob(['short'])); assert.equal(await (await m.fileFor('v')).text(), 'short'); await m.forget('v'); assert.equal(await m.fileFor('v'), null);
  const l = V.largeKept(ask, 'Kiln', runs); for (const i of [0, 1, 3]) await l.put('t', i, new Uint8Array([i])); assert.deepEqual(await l.have('t'), [[0, 1], [3, 3]]); await l.cut('t', 3); assert.equal(await l.get('t', 3), null); assert.deepEqual([...await l.get('t', 1)], [1]);
  const g = V.folderKept(ask, 'workspace'); await g.write('/a/b.txt', 'hé'); assert.equal(await g.read('a/b.txt'), 'hé'); assert.deepEqual(await g.list(), [{ name: 'a', dir: true, size: 0 }]); assert.deepEqual(await g.list('a'), [{ name: 'b.txt', dir: false, size: 3 }]); await assert.rejects(g.read('no'), /not there/);
  const k = V.boxKept(ask, 'key', { valid: () => true, pick: (x) => x }, ''); await k.save({ id: 1 }); assert.deepEqual(await k.load(), { id: 1 });
  globalThis.localStorage = { getItem: () => 'Kiln' }; t.after(() => delete globalThis.localStorage); await V.dropSpace('Kiln', ask); assert.deepEqual((await c.ask('list', { under: 'p/s/' })).names, []); assert.deepEqual((await c.ask('list', { under: 'p/b/' })).names, []); assert.equal(await k.load(), null);
  assert.equal((await ask('get', '../d/f/passwords.json')).there, false); assert.equal((await ask('unlock.start', 'x')).code, 'OP', 'the page may ask four things');
  for (let i = 0; i < 700; i++) await c.ask('put', { name: `n/${'x'.repeat(400)}${i}` }, Buffer.alloc(1)); assert.equal((await c.ask('list', { under: 'n/' })).names.length, 700, 'more names than a message’s head holds');
});

it('settings and the app’s files: from memory, written to the vault, waiting there while it is locked, never on the disk', async (t) => {
  const w = await made(t), c = await w.open(); let v = c; const h = createHome(() => v); await h.load();
  h.set('settings', 'a', '1'); h.set('settings', 'b', '2'); h.set('settings', 'a', '3'); assert.equal(await h.settled(), true); await c.ask('lock');
  h.set('settings', 'c', '4'); h.set('settings', 'b', null); assert.equal(await h.settled(200), false); assert.equal(h.pending(), 2, 'kept until it opens'); await unlock(c, w.config, { passphrase: async () => WORDS }); assert.equal(await h.settled(), true);
  const f = h.files(path.join(w.d, 'person')); f.mkdirSync(path.join(w.d, 'person'), { recursive: true }); f.writeFileSync(path.join(w.d, 'person', 'passwords.json'), '{"x":1}', { mode: 0o600 }); f.chmodSync(path.join(w.d, 'person', 'passwords.json'), 0o600); assert.equal(f.readFileSync(path.join(w.d, 'person', 'passwords.json'), 'utf8'), '{"x":1}');
  assert.throws(() => f.readFileSync(path.join(w.d, 'person', 'no.json')), code('ENOENT')); assert.equal(f.existsSync(path.join(w.d, 'person', 'no.json')), false); assert.throws(() => f.createWriteStream(path.join(w.d, 'person', 'x')), /not for a Foldbase/); assert.equal(fs.existsSync(path.join(w.d, 'person')), false); assert.ok(f.readFileSync(path.join(root, 'AGENTS.md'), 'utf8').length, 'outside it, the real one'); await h.settled();
  // a made-up browser: one site's jar, watched
  const jars = {}, session = { fromPartition: (n) => (jars[n] ||= { all: [], on: null, cookies: { on(_e, g) { jars[n].on = g; }, async get() { return jars[n].all; }, async set(x) { jars[n].all.push(x); if (jars[n].on) jars[n].on(); } } }) };
  const s = await h.jars(session, { cookieCopy: (x) => x, waitMs: 1 }); await s.fromPartition('persist:foldbase-lane-example.org').cookies.set({ name: 'kept', expirationDate: 9e9 }); await s.fromPartition('persist:foldbase-lane-example.org').cookies.set({ name: 'until it closes' }); await new Promise((r) => setTimeout(r, 30)); assert.equal(await h.settled(), true);
  assert.ok(Object.keys(jars).every((n) => !n.startsWith('persist:'))); s.fromPartition('persist:foldbase-browser'); assert.ok(Object.keys(jars).every((n) => !n.startsWith('persist:')), 'never a session kept on the disk');
  const b = createHome(() => v); await b.load(); assert.deepEqual([...b.held.settings], [['a', '3'], ['c', '4']]); assert.deepEqual(JSON.parse(b.held.jars.get('example.org')).map((x) => x.name), ['kept']); assert.deepEqual(b.files('/x').readdirSync('/x/Partitions'), ['foldbase-lane-example.org']); v = null; await assert.rejects(b.load(), code('LOCKED'));
});

it('home is the vault’s own word, and only once it is ready; a screen it cannot see opens nothing and says so', async (t) => {
  const w = await made(t), c = await w.dial(); await assert.rejects(c.ask('home'), code('LOCKED')); const o = await w.open(); assert.equal((await c.ask('hello')).home, false); await assert.rejects(c.ask('home'), code('NOT_UNLOCKED')); await o.ask('home'); assert.equal((await c.ask('hello')).home, true);
  await o.ask('lock'); w.s.at = null; await assert.rejects(unlock(o, w.config, { passphrase: async () => WORDS }), code('UNSURE')); w.s.at = false; await assert.rejects(unlock(o, w.config, { passphrase: async () => WORDS }), code('AWAY')); w.s.at = true; await unlock(o, w.config, { passphrase: async () => WORDS });
  w.s.at = null; await w.v.tick(); assert.equal(w.v.state().open, false, 'not known is locked');
});

it('only the app itself may unlock: another program, and one that passes its socket on and then becomes the app, are refused', async (t) => {
  const w = await made(t, { app: fs.realpathSync(process.execPath) }), c = await w.open(); assert.equal((await c.ask('hello')).state, 'open', 'this program is the one named'); await c.ask('lock');
  const say = (o) => { const h = Buffer.from(JSON.stringify(o)), n = Buffer.alloc(8); n.writeUInt32BE(h.length, 0); return Buffer.concat([n, h]).toString('hex'); }, from = async (script) => { const p = spawn('/usr/bin/perl', ['-e', script, w.config.socket, say({ op: 'unlock.start', n: 1 }), process.execPath], { stdio: ['ignore', 'pipe', 'inherit'], env: {} }); let out = ''; p.stdout.on('data', (d) => { out += d; }); await new Promise((r) => p.stdout.on('end', r)); return out; };
  const start = 'use Socket; $^F=99; $|=1; my ($f,$m,$x)=@ARGV; socket(S,PF_UNIX,SOCK_STREAM,0); connect(S,sockaddr_un($f)) or die "$!"; my $go=sub{ syswrite(S,pack("H*",$m)); my $b; sysread(S,$b,4000); print substr($b,8); };';
  assert.match(await from(`${start} $go->();`), /"code":"APP"/, 'another program'); assert.match(await from(`${start} if(!fork()){ sleep 2; $go->(); exit } exec $x,"-e","setTimeout(()=>{},6000)";`), /"code":"APP"/, 'the socket passed on');
  assert.equal(await peerProgram(null).catch(() => null), null);
});

it('a new version without the password: only what enough named people signed, whole, newer, and in its own place', async (t) => {
  const d = folder(t), inbox = path.join(d, 'inbox'), into = path.join(d, 'next'), keys = ['Ada', 'Bo', 'Eve'].map((name) => ({ name, ...crypto.generateKeyPairSync('ed25519') })), trust = { threshold: 2, signers: keys.slice(0, 2).map((k) => ({ name: k.name, key: Buffer.from(k.publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64') })) }, have = { commit: 'a', at: '2026-12-01T00:00:00Z' };
  const sha = (b) => crypto.createHash('sha256').update(b).digest('hex'), put = ({ files = { 'desktop/vault/service.mjs': 'one', 'app/x.mjs': 'two' }, by = keys.slice(0, 2), at = '2026-12-20T00:00:00Z', kind = 'mac', swap } = {}) => {
    fs.rmSync(inbox, { recursive: true, force: true }); fs.mkdirSync(path.join(inbox, 'files'), { recursive: true }); const r = { v: 1, kind, commit: 'c'.repeat(40), at, notes: 'x', files: Object.fromEntries(Object.entries(files).map(([p, b]) => { fs.writeFileSync(path.join(inbox, 'files', sha(b)), b); return [p, sha(b)]; })) };
    r.signatures = by.map((k) => crypto.sign(null, message(r), k.privateKey).toString('base64')); if (swap) swap(r); fs.writeFileSync(path.join(inbox, 'release.json'), JSON.stringify(r)); };
  put(); await fetchIn({ inbox, into, have, trust }); assert.equal(fs.readFileSync(path.join(into, 'app/x.mjs'), 'utf8'), 'two'); assert.equal(JSON.parse(fs.readFileSync(path.join(into, 'VERSION.json'))).commit, 'c'.repeat(40)); fs.rmSync(into, { recursive: true });
  await assert.rejects(fetchIn({ inbox, into, have }), /Nobody has been named/, 'as it is today: no signers');
  for (const [why, o] of Object.entries({ 'one signature': { by: [keys[0]] }, 'the same twice': { by: [keys[0], keys[0]] }, 'a stranger’s': { by: [keys[0], keys[2]] }, 'older': { at: '2026-11-01T00:00:00Z' }, 'for the web': { kind: 'web' }, 'its kind changed after': { kind: null, swap: (r) => { r.kind = 'mac'; } }, 'a file changed after': { swap: (r) => { r.files['app/x.mjs'] = sha('one'); } }, 'outside its place': { files: { 'desktop/vault/service.mjs': '1', 'app/../../x': '2' } }, 'elsewhere': { files: { 'desktop/vault/service.mjs': '1', 'etc/x': '2' } }, 'not whole': { files: { 'app/x.mjs': '2' } } })) { put(o); await assert.rejects(fetchIn({ inbox, into, have, trust }), undefined, why); assert.equal(fs.existsSync(into), false, why); }
  put(); fs.writeFileSync(path.join(inbox, 'files', sha('two')), 'swapped'); await assert.rejects(fetchIn({ inbox, into, have, trust }), /not the one/); put(); fs.rmSync(path.join(inbox, 'files', sha('two'))); fs.symlinkSync('/etc/hosts', path.join(inbox, 'files', sha('two'))); await assert.rejects(fetchIn({ inbox, into, have, trust }), code('ELOOP')); assert.equal(fs.existsSync(into), false);
});

it('the copy of the app is closed or not made; the role is what the one installer takes', async (t) => {
  const mark = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX', b = Buffer.concat([Buffer.from('xx' + mark), Buffer.from([1, 8]), Buffer.from('10110000')]); assert.equal(closeFuses(b), 1); assert.equal(b.subarray(-8).toString(), '00000000'); assert.throws(() => closeFuses(Buffer.from('nothing'))); assert.throws(() => closeFuses(Buffer.concat([Buffer.from(mark), Buffer.from([2, 8]), Buffer.from('10110000')])));
  const files = versionFiles(root); assert.ok(files.includes('desktop/vault/boot.cjs') && files.includes('app/index.html') && !files.some((f) => f.includes('node_modules') || f.startsWith('app/test/') || f.startsWith('app/e2e/')));
  const d = folder(t), from = path.join(d, 'Foldbase.app'); fs.mkdirSync(from); fs.writeFileSync(path.join(from, 'x'), 'x'); const r = await role({ person: 501, ai: true, edit: true, source: root, runtime: { from, exec: 'x', env: { ELECTRON_RUN_AS_NODE: '1' } }, digestOf: async () => 'd'.repeat(64) }); t.after(() => fs.rmSync(path.dirname(r.stage[0].from), { recursive: true, force: true }));
  assert.equal(r.id, 'vault'); assert.ok(!r.install[0].includes(root) && !r.install[0].includes(d), 'nothing outside what was staged is run'); assert.match(r.install[0], /"\$UID_ai"/); assert.ok(fs.existsSync(path.join(r.stage[0].from, 'desktop/vault/roles.mjs'))); assert.equal(r.checks.length, 3); assert.ok(r.remove[0].includes(PLACE));
});

it('whatever in the page writes to the browser’s own storage is known here, with where it goes when Foldbase is in the vault', () => {
  const known = {
    'app/accounts.js': 'settings: both to memory and the vault', 'app/vault-move.mjs': 'reads the old copy', 'app/index.html': 'spaces: VaultPage.autoBackend; folders picked: memory', 'app/bulk-places.mjs': 'large files: the vault; folders picked: memory', 'app/agent-fs.mjs': 'the vault', 'app/media.mjs': 'the vault', 'app/few-bytes-worker.mjs': 'the optional model for radio messages, a public file fetched again if it is gone: the browser’s own, not the vault', 'app/google-key.mjs': 'the vault', 'app/gmail-keep.mjs': 'memory', 'app/own-model.mjs': 'the key that seals your external model keys: the vault',
    'app/native/kernel.mjs': 'large files: the vault (not in the app yet)', 'app/elinor-here.mjs': 'only asks whether the browser has it (her files: native/store.mjs)', 'app/native/store.mjs': 'large files and her log: the vault; on the web, the browser’s own', 'app/native/sw.js': 'the app’s own files, in memory', 'app/native/reader-worker.mjs': 'large files: the vault (not in the app yet)', 'app/webcache.js': 'memory', 'app/cache.mjs': 'memory', 'app/nearby.mjs': 'Android only', 'app/sw.js': 'the app’s own files, in memory', 'app/versions.mjs': 'the app’s own files, in memory', 'app/site-bundle.mjs': 'published sites, not the app',
    'app/appdoor/worker.js': 'an app that runs on another of the person\u2019s devices: what the app itself lets a browser keep, at the app\u2019s own address: the browser\u2019s own, not the vault',
    'app/elinor/page.mjs': 'only asks whether the browser has it: Elinor’s own page on the web (/elinor/), not opened in the app', 'app/elinor/sw.js': 'that page’s own files, for no network; her files and log: native/store.mjs',
    'app/mini/sw.js': 'the form page, kept on a visitor’s device by a person’s own mini site: another site, never in the app',
    'app/fold-web/page.mjs': 'foldcode’s projects and, if asked, its API key: the browser’s own, not the vault (not built)',
  };
  const found = fs.readdirSync(path.join(root, 'app'), { recursive: true }).filter((f) => /\.(mjs|js|html)$/.test(f) && !/^(vendor|test|e2e|node_modules)\//.test(f)).filter((f) => /indexedDB|storage\??\.getDirectory|\bcaches\.open/.test(fs.readFileSync(path.join(root, 'app', f), 'utf8').replace(/^\s*(\/\/|\*).*$/gm, ''))).map((f) => `app/${f}`);   // regex-ok: names of the browser's storage
  assert.deepEqual(found.filter((f) => !known[f]), [], 'a new place where the page keeps things: say where it goes in the vault (app/vault-page.mjs), then add it here and to desktop/vault/README.md');
});
