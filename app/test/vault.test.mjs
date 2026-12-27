// The Mac vault (desktop/vault/), with made-up data and a stand-in for the security chip. What it does NOT show: a real login of its own, launchd, the real chip or a finger (desktop/vault/owner-test.sh).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startVault, atScreen } from '../../desktop/vault/service.mjs';
import { connect, unlock, setUp, useChip, vaultBackend, chip } from '../../desktop/vault/client.mjs';
import { createFlow } from '../../desktop/vault/flow.mjs';
import { openCopy } from '../../desktop/vault/restore.mjs';
import { solid, writeWhole } from '../../desktop/vault/pieces.mjs';
import * as L from '../../desktop/vault/lock.mjs';
import { encode } from '../../desktop/vault/wire.mjs';
import { openSpace } from '../engine.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), me = process.getuid?.(), mac = process.platform === 'darwin';
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const it = (name, f) => test(name, { skip: !mac && 'macOS only', timeout: 120_000 }, f);
const WORDS = 'made-up words for a test', MARK = 'MADE-UP-MARKER-4471', stretch = { N: 1024, r: 8, p: 1 };
const code = (c) => (e) => { assert.equal(e.code, c, e.message); return true; };
const files = (d) => fs.readdirSync(d, { recursive: true }).map((f) => path.join(d, f)).filter((f) => fs.statSync(f).isFile());

/** a vault of its own in a new folder. `peer`: who the system would say is calling */
async function made(t, { peer, limits, config: more = {}, keep } = {}) {
  const root = keep || fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fbv-')));
  for (const [d, m] of [['data', 0o700], ['run', 0o755]]) fs.mkdirSync(path.join(root, d), { recursive: true, mode: m });
  const log = path.join(root, 'chip-secrets'), enclave = path.join(root, 'chip');
  const standin = (say = '') => fs.writeFileSync(enclave, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec '${process.execPath}' '${path.join(here, 'vault-chip-standin.mjs')}' "$1" '${log}' ${say}\n`, { mode: 0o755 }); standin();
  const config = { v: 1, person: me, vault: me, ai: 90001, edit: 90002, data: path.join(root, 'data'), socket: path.join(root, 'run', 'v.sock'), enclave, owners: 'test', ...more };
  const s = { t: Date.now(), at: true }, o = { config, stretch, screen: async () => s.at, now: () => s.t, limits: { tickMs: 1e8, slowMs: 1, ...limits }, ...(peer ? { peer } : {}) };
  let v = await startVault(o); const conns = [], shown = [];
  const w = { root, config, log, standin, s, shown, vault: () => v, again: async () => { await v.stop(); v = await startVault(o); },
    dial: async (opts) => { const c = await connect(config, opts); conns.push(c); return c; },
    setUp: async (c, opts = {}) => setUp(c, config, { passphrase: WORDS, show: async (k) => { shown.push(k); return k; }, withoutChip: async (e) => { throw e; }, ...opts }),
    unlock: (c, p = WORDS) => { w.asked = 0; return unlock(c, config, { passphrase: async () => { w.asked++; return p; } }); } };
  t.after(async () => { for (const c of conns) c.close(); await v.stop().catch(() => {}); if (!keep) fs.rmSync(root, { recursive: true, force: true }); });
  return w;
}
const put = (c, name, text) => c.ask('put', { name }, Buffer.from(text)), get = async (c, name, more) => { const r = await c.ask('get', { name, ...more }); return r.there ? r.body.toString() : null; };

it('set up, used, locked, and opened again: a touch, and the passphrase only after a restart', async (t) => {
  const w = await made(t), a = await w.dial();
  assert.deepEqual((({ state, ready }) => ({ state, ready }))(await a.ask('hello')), { state: 'empty', ready: false }, 'off until it is set up');
  assert.deepEqual(await w.setUp(a), { chip: true });
  assert.deepEqual((({ state, ready, chip: c, here: h }) => ({ state, ready, c, h }))(await a.ask('hello')), { state: 'open', ready: true, c: true, h: true });
  await put(a, 'a note', MARK); assert.equal(await get(a, 'a note'), MARK); assert.deepEqual((await a.ask('list')).names, ['a note'], 'its own pieces are not listed');
  await a.ask('lock'); await assert.rejects(get(a, 'a note'), code('LOCKED'));
  await w.unlock(a); assert.equal(w.asked, 0, 'a touch is enough'); assert.equal(await get(a, 'a note'), MARK);
  await w.again(); const b = await w.dial(); await assert.rejects(get(b, 'a note'), code('LOCKED'));
  await w.unlock(b); assert.equal(w.asked, 1, 'after a restart the passphrase too'); assert.equal(await get(b, 'a note'), MARK);
  await b.ask('lock'); await w.again(); const c = await w.dial(); await assert.rejects(w.unlock(c, 'not the words at all'), code('WRONG')); await w.unlock(c); assert.equal(await get(c, 'a note'), MARK);
  assert.equal((await c.ask('remove', { name: 'a note' })).there, true); assert.equal(await get(c, 'a note'), null);
});

it('nothing is written until the recovery key is typed back, and a chip that fails is never depended on', async (t) => {
  const w = await made(t), a = await w.dial(), tries = [];
  await assert.rejects(a.ask('setup.begin', { passphrase: 'short' }), code('SHORT'));
  const { recoveryKey } = await a.ask('setup.begin', { passphrase: WORDS }); assert.equal(fs.existsSync(path.join(w.config.data, 'lock.json')), false);
  await assert.rejects(a.ask('setup.confirm', { recoveryKey: recoveryKey.slice(0, -1) + (recoveryKey.endsWith('A') ? 'B' : 'A') }), code('WRONG')); assert.equal(fs.existsSync(path.join(w.config.data, 'lock.json')), false);
  a.close(); const b = await w.dial(); while ((await b.ask('hello')).state !== 'empty') await new Promise((r) => setTimeout(r, 20));
  w.standin('cancelled');
  const r = await w.setUp(b, { show: async (k) => { tries.push(k); return tries.length < 3 ? 'no' : k; }, withoutChip: async (e) => { assert.equal(e.code, 'cancelled'); } });
  assert.equal(tries.length, 3); assert.deepEqual(r, { chip: false }); assert.equal((await b.ask('hello')).ready, true);
  await b.ask('lock'); await w.unlock(b); assert.equal(w.asked, 1, 'without a chip the passphrase every time');
  // a chip whose answer is wrong does not get to be the lock
  const { ask } = await b.ask('setup.chip', { blob: 'AAAA', pub: (() => { const e = crypto.createECDH('prime256v1'); return e.generateKeys('base64'); })() });
  await assert.rejects(b.ask('setup.proof', { id: ask.id, eph: ask.to, box: L.b64(crypto.randomBytes(60)) }), code('CHIP')); assert.equal((await b.ask('hello')).chip, false);
  w.standin(); await useChip(b, w.config); assert.equal((await b.ask('hello')).chip, true); await b.ask('lock'); await w.unlock(b);
});

it('the person’s login is not enough: another connection of the same login reads nothing, and closing the one that unlocked locks it', async (t) => {
  const w = await made(t), a = await w.dial(); await w.setUp(a); await put(a, 'n', MARK);
  const other = await w.dial();
  for (const op of ['get', 'list', 'put', 'remove', 'grant', 'revoke', 'leases', 'audit', 'copy.list', 'copy.get', 'setup.chip', 'setup.finish']) await assert.rejects(other.ask(op, { name: 'n', file: 'recovery.json' }), code('NOT_UNLOCKED'), op);
  await assert.rejects(other.ask('setup.begin', { passphrase: WORDS }), code('THERE')); await assert.rejects(other.ask('constructor'), code('OP')); await assert.rejects(other.ask('toString'), code('OP'));
  await a.ask('lock'); const { ask } = await other.ask('unlock.start'), r = await chip(w.config, 'open', ask); await assert.rejects(other.ask('unlock.finish', { id: ask.id, eph: r.eph, box: r.box }), code('PASS'), 'a touch given to another program is not enough: it does not know the passphrase'); await w.unlock(a); assert.equal(w.asked, 0);
  a.close(); while ((await other.ask('hello')).state !== 'locked') await new Promise((r) => setTimeout(r, 20));
  assert.equal(w.vault().state().open, false);
});

it('a login nobody named is dropped, and the system is asked who it is', async (t) => {
  const w = await made(t, { config: { person: 90003 } }); await assert.rejects((async () => { const c = await w.dial(); await c.ask('hello'); })(), code('CLOSED'));
  await w.vault().stop(); assert.match(fs.readFileSync(path.join(w.config.data, 'audit.log'), 'utf8'), new RegExp(`"what":"refused","uid":${me},"why":"LOGIN"`));   // regex-ok: a log line
});

it('an AI gets the pieces it was lent, while it was lent them and the vault is open, and nothing else', async (t) => {
  let uid = me; const w = await made(t, { peer: async () => uid }), a = await w.dial(); await w.setUp(a); await put(a, 'lent', 'yes'); await put(a, 'mine', MARK);
  const dialAs = async (u) => { uid = u; try { const s = net.createConnection(w.config.socket); await new Promise((r) => setTimeout(r, 100)); s.destroy(); return await (async () => { const c = await connect(w.config, { peer: async () => me }); await c.ask('hello'); return c; })(); } finally { uid = me; } };
  const ai = await dialAs(90001), ed = await dialAs(90002);
  assert.equal((await ai.ask('hello')).who, 'ai');
  const { lease } = await a.ask('grant', { to: 'ai', agent: 'a helper', purpose: 'to read one note', files: ['lent'], expires: w.s.t + 60_000 });
  assert.equal(await get(ai, 'lent', { lease }), 'yes'); assert.deepEqual((await ai.ask('list', { lease })).names, ['lent']);
  await assert.rejects(get(ai, 'mine', { lease }), code('NOT_GIVEN')); await assert.rejects(get(ai, 'lent'), code('NO_LEASE')); await assert.rejects(get(ed, 'lent', { lease }), code('NO_LEASE'), 'a lease is for one login');
  for (const op of ['put', 'remove', 'grant', 'lock', 'audit', 'copy.get', 'unlock.start', 'recover', 'setup.begin', 'leases']) await assert.rejects(ai.ask(op, { name: 'lent', lease }), (e) => ['NOT_YOURS'].includes(e.code), op);
  await assert.rejects(a.ask('grant', { to: 'ai', agent: 'a', purpose: 'b', files: ['lent'] }), (e) => e.code !== 'FAILED', 'an end is needed');
  await a.ask('lock'); await assert.rejects(get(ai, 'lent', { lease }), code('LOCKED'));
  await w.unlock(a); assert.equal(await get(ai, 'lent', { lease }), 'yes', 'a lease outlives a lock');
  w.s.t += 61_000; await assert.rejects(get(ai, 'lent', { lease }), code('EXPIRED'));
  const two = (await a.ask('grant', { to: 'ai', agent: 'a', purpose: 'b', files: ['lent'], expires: w.s.t + 60_000 })).lease; await a.ask('revoke', { lease: two }); await assert.rejects(get(ai, 'lent', { lease: two }), code('REVOKED'));
});

it('it locks itself: left alone, asleep, the screen locked. An AI reading does not keep it open', async (t) => {
  const w = await made(t, { limits: { idleMs: 100_000, sleptMs: 30_000 } }), events = [], a = await w.dial({ onEvent: (e) => events.push(e.why) }); await w.setUp(a); const v = w.vault();
  const step = async (ms) => { w.s.t += ms; await v.tick(); };
  await step(20_000); await step(20_000); assert.equal(v.state().open, true); await a.ask('list'); for (let i = 0; i < 4; i++) await step(20_000); assert.equal(v.state().open, true, 'used in between'); await step(20_000); assert.equal(v.state().open, false);
  await w.unlock(a); await v.tick(); await step(31_000); assert.equal(v.state().open, false, 'the clock jumped: it slept');
  await w.unlock(a); w.s.at = false; await v.tick(); assert.equal(v.state().open, false);
  await assert.rejects(w.unlock(a), code('AWAY')); w.s.at = true; await w.unlock(a); await a.ask('list'); assert.deepEqual(events, ['idle', 'slept', 'screen']);
});

it('attack: a secret the chip gave once opens nothing later, an answer is for one question, and a question is asked once', async (t) => {
  const w = await made(t), a = await w.dial(); await w.setUp(a); const lock = () => JSON.parse(fs.readFileSync(path.join(w.config.data, 'lock.json'), 'utf8')), old = lock();
  await a.ask('lock'); await w.unlock(a); const last = Buffer.from(fs.readFileSync(w.log, 'utf8').trim().split('\n').pop(), 'hex');
  assert.ok(await L.openOuter(old.daily, last, old.id), 'control: it opened the lock it was made for'); assert.equal(await L.openOuter(lock().daily, last, old.id), null, 'and not the one there now');
  await a.ask('lock'); const { ask } = await a.ask('unlock.start'), r = await chip(w.config, 'open', ask), proof = { id: ask.id, eph: r.eph, box: r.box };
  const b = await w.dial(); await assert.rejects(b.ask('unlock.finish', proof), code('STALE'), 'another connection cannot use it');
  await a.ask('unlock.finish', proof); await a.ask('lock'); await assert.rejects(a.ask('unlock.finish', proof), code('STALE'));
  await a.ask('unlock.start'); await assert.rejects(a.ask('unlock.finish', proof), code('STALE'));
  const late = (await a.ask('unlock.start')).ask, l = await chip(w.config, 'open', late); w.s.t += 121_000; await assert.rejects(a.ask('unlock.finish', { id: late.id, ...l }), code('STALE'));
  const q = (await a.ask('unlock.start')).ask; await assert.rejects(a.ask('unlock.finish', { ...proof, id: q.id }), code('WRONG'), 'an old answer under a new number');
});

it('attack: the whole folder is stolen. The chip alone does not open it, the passphrase alone does not, and no name or word shows', async (t) => {
  const w = await made(t), a = await w.dial(); await w.setUp(a); await put(a, `named ${MARK}`, `${MARK} and more`);
  const j = JSON.parse(fs.readFileSync(path.join(w.config.data, 'lock.json'), 'utf8')), secret = await L.fromPassphrase(WORDS, L.unb64(j.salt), j.stretch);
  assert.equal(j.daily.inner, undefined); assert.equal(await L.openOuter(j.daily, crypto.randomBytes(32), j.id), null, 'the passphrase never gets to its lock');
  const k = crypto.createECDH('prime256v1'); k.setPrivateKey(j.daily.chip.blob, 'base64'); const inner = await L.openOuter(j.daily, k.computeSecret(L.unb64(j.daily.eph)), j.id);
  assert.ok(inner); assert.equal(await L.openInner(inner, crypto.randomBytes(32), j.id), null, 'P-256 broken: the hybrid lock inside still holds'); assert.ok(await L.openInner(inner, secret, j.id), 'control: both open it');
  const gone = [MARK, WORDS, w.shown[0], w.shown[0].replaceAll('-', ''), Buffer.from(secret).toString('hex'), Buffer.from(secret).toString('base64'), (await L.openInner(inner, secret, j.id)).toString('hex'), (await L.openInner(inner, secret, j.id)).toString('base64')];
  for (const f of files(w.root)) { if (f === w.log) continue; const b = fs.readFileSync(f); for (const g of gone) assert.equal(b.includes(g), false, `${path.relative(w.root, f)} holds what it must not`); assert.equal(f.startsWith(w.config.data) && (fs.statSync(f).mode & 0o077) !== 0, false, `${f} can be read by others`); }
});

it('attack: a socket, folder or file put in the vault’s place is refused by both ends', async (t) => {
  const w = await made(t); await w.vault().stop(); const { socket } = w.config, run = path.dirname(socket);
  fs.symlinkSync('/dev/null', socket); await assert.rejects(startVault({ config: w.config }), /something else is at/); await assert.rejects(connect(w.config), code('NOT_VAULT')); fs.unlinkSync(socket);
  const false_ = net.createServer(() => {}).listen(socket); await new Promise((r) => false_.once('listening', r));
  await assert.rejects(connect({ ...w.config, vault: 90009 }), code('NOT_VAULT'), 'the socket is not the vault login’s'); await assert.rejects(connect(w.config, { peer: async () => 90009 }), code('NOT_VAULT'), 'the system says someone else listens'); await new Promise((r) => false_.close(r));
  fs.chmodSync(run, 0o777); assert.match(solid(run), /can be changed by others/); await assert.rejects(startVault({ config: w.config }), /can be changed/); fs.chmodSync(run, 0o755);
  fs.renameSync(run, `${run}2`); fs.symlinkSync(`${run}2`, run); await assert.rejects(startVault({ config: w.config }), /through a link/); fs.unlinkSync(run); fs.renameSync(`${run}2`, run);
  fs.chmodSync(w.config.data, 0o755); await assert.rejects(startVault({ config: w.config }), /read by others/); fs.chmodSync(w.config.data, 0o700);
  await fs.promises.rm(path.join(w.config.data, 'audit.log')); fs.symlinkSync('/tmp/nowhere-fbv', path.join(w.config.data, 'audit.log')); await assert.rejects(startVault({ config: w.config }));
  fs.unlinkSync(path.join(w.config.data, 'audit.log')); await w.again().catch(() => {});
});

it('attack: messages too long, broken or before their time end the connection and not the vault', async (t) => {
  const w = await made(t), raw = (b) => new Promise((r) => { const s = net.createConnection(w.config.socket, () => s.write(b)); s.on('error', () => {}); s.on('close', r); s.resume(); });
  const big = Buffer.alloc(8); big.writeUInt32BE(0xffffffff, 0); await raw(big); await raw(encode({ op: 'put', name: 'x' }, Buffer.from('a body before it was unlocked'))); const bad = Buffer.from('\0\0\0\u0003\0\0\0\0nop', 'latin1'); await raw(bad); await raw(Buffer.concat([Buffer.from([0, 0, 0, 2, 0, 0, 0, 0]), Buffer.from('[]')]));
  const a = await w.dial(); assert.equal((await a.ask('hello')).state, 'empty'); await w.setUp(a);
  for (const name of ['', '\u0000leases', 7, 'x'.repeat(1025)]) await assert.rejects(a.ask('get', { name }), code('NAME')); await assert.rejects(a.ask('copy.get', { file: '../data/lock.json' }), code('NAME')); await assert.rejects(a.ask('copy.get', { file: 'lock.json' }), code('NAME'));
});

it('killed while writing: the old piece or the new one, never half, and the lock still opens', async (t) => {
  const w = await made(t), a = await w.dial(); await w.setUp(a); await put(a, 'n', 'old'); const dir = path.join(w.root, 'k'); fs.mkdirSync(dir); const f = path.join(dir, 'one');
  const url = new URL('../../desktop/vault/pieces.mjs', import.meta.url).href;
  const child = spawn(process.execPath, ['--input-type=module', '-e', `import { writeWhole } from ${JSON.stringify(url)}; for (let i = 0; ; i = (i + 1) % 9) { await writeWhole(${JSON.stringify(f)}, Buffer.alloc(3_000_000, 48 + i)); process.stdout.write('.'); }`]);
  await new Promise((r) => child.stdout.once('data', r)); await new Promise((r) => setTimeout(r, 150)); child.kill('SIGKILL'); await new Promise((r) => child.once('close', r));
  const b = fs.readFileSync(f); assert.equal(b.length, 3_000_000); assert.ok(b.every((x) => x === b[0]), 'one whole writing');
  fs.writeFileSync(path.join(w.config.data, '.new-half'), 'half'); fs.writeFileSync(path.join(w.config.data, 'pieces', '.new-half'), 'half'); fs.appendFileSync(path.join(w.config.data, 'audit.log'), '{"at":"half');
  await w.again(); assert.equal(files(w.config.data).some((x) => x.includes('.new-')), false); const c = await w.dial(); await w.unlock(c); assert.equal(await get(c, 'n'), 'old');
  const rows = (await c.ask('audit')).rows; assert.equal(rows.filter((r) => r.what === 'damaged line').length, 1, 'the torn line is alone'); assert.ok(rows.some((r) => r.what === 'unlocked')); assert.ok(!JSON.stringify(rows).includes('"n"'));
  await assert.rejects(writeWhole(f, 'x', { fresh: true }), code('EEXIST'));
  const id = fs.readdirSync(path.join(w.config.data, 'pieces')).length; const p = files(path.join(w.config.data, 'pieces')).find((x) => fs.statSync(x).size < 400), d = fs.readFileSync(p); d[d.length - 1] ^= 1; fs.writeFileSync(p, d); assert.ok(id >= 1); await assert.rejects(get(c, 'n'), code('DAMAGED'));
});

it('the recovery key opens it when the chip and the passphrase are lost, here and from a copy on another computer', async (t) => {
  const w = await made(t), a = await w.dial(); await w.setUp(a); await put(a, 'n', MARK);
  const copy = path.join(w.root, 'copy'); fs.mkdirSync(path.join(copy, 'pieces'), { recursive: true }); for (const f of (await a.ask('copy.list')).files) fs.writeFileSync(path.join(copy, f), (await a.ask('copy.get', { file: f })).body);
  assert.ok(!fs.existsSync(path.join(copy, 'lock.json'))); const p = await openCopy(copy, w.shown[0].toLowerCase()); assert.equal((await p.get('n')).toString(), MARK); await assert.rejects(openCopy(copy, 'FBRK-nothing'));
  await w.again(); const b = await w.dial(); await assert.rejects(b.ask('recover', { recoveryKey: 'FBRK-AAAA', passphrase: 'other made-up words' }), code('WRONG'));
  await b.ask('recover', { recoveryKey: w.shown[0], passphrase: 'other made-up words' }); assert.equal(await get(b, 'n'), MARK); assert.equal((await b.ask('hello')).chip, false);
  await b.ask('lock'); await assert.rejects(w.unlock(b), code('WRONG')); await w.unlock(b, 'other made-up words');
});

it('a Foldbase can be kept in it: a real space, closed and opened again', async (t) => {
  const w = await made(t), a = await w.dial(); await w.setUp(a);
  const open = (c) => openSpace({ name: 'made-up', backend: vaultBackend(c, 'log'), blobBackend: vaultBackend(c, 'blobs'), passphrase: WORDS, iterations: 1000, cells, autosync: false });
  const s = await open(a), be = vaultBackend(a, 'x y/z'); await be.putChunk('s/1', 1, { iv: new Uint8Array([1]), ct: new Uint8Array([2]) }); await assert.rejects(be.putChunk('s/1', 1, {}), code('EXISTS')); assert.deepEqual(await be.streams(), ['s/1']); assert.deepEqual((await be.chunks('s/1'))[0].record.ct, new Uint8Array([2])); await be.deleteStream('s/1'); assert.deepEqual(await be.streams(), []);
  const pub = s.publicKey || s.boxPublic; await s.close(); await a.ask('lock'); await assert.rejects(open(a)); await w.unlock(a); const s2 = await open(a); assert.equal(s2.publicKey || s2.boxPublic, pub, 'the same device, kept in the vault'); await s2.close();
});

it('the real screen can be asked about', async () => { assert.equal(typeof await atScreen(me), 'boolean'); assert.equal(await atScreen(90001), false); });

it('many messages at once, long ones too, all answered (handing the socket to perl once left it blocking, and the service stopped)', async (t) => {
  const w = await made(t), a = await w.dial(); await w.setUp(a); const big = crypto.randomBytes(3_000_000);
  await Promise.all(Array.from({ length: 12 }, (_, i) => a.ask('put', { name: `n${i}` }, i % 3 ? Buffer.from(`${i}`) : big))); const got = await Promise.all(Array.from({ length: 12 }, (_, i) => a.ask('get', { name: `n${i}` })));
  got.forEach((r, i) => assert.ok(r.body.equals(i % 3 ? Buffer.from(`${i}`) : big)));
});

it('the window’s steps: new, the key once, typed wrong, a touch refused and tried again, ready; then locked and open', async (t) => {
  const w = await made(t), f = createFlow(w.config); t.after(() => f.close());
  assert.deepEqual(await f.do('look'), { screen: 'new' }); assert.equal((await f.do('begin', 'short')).code, 'SHORT');
  const k = await f.do('begin', WORDS); assert.equal(k.screen, 'key'); assert.deepEqual(await f.do('typed', 'no'), { screen: 'again' }); assert.deepEqual(await f.do('typed', 'FBRK'), { screen: 'again' });
  w.standin('cancelled'); assert.equal((await f.do('typed', k.key)).code, 'cancelled'); assert.equal((await f.do('look')).screen, 'finish'); assert.equal((await f.vault().ask('hello')).ready, false, 'not on yet');
  w.standin(); assert.deepEqual(await f.do('finish'), { screen: 'done', chip: true }); assert.equal((await f.do('look')).screen, 'open');
  assert.deepEqual(await f.do('lock'), { screen: 'locked', pass: false }); assert.equal((await f.do('unlock')).screen, 'open');
  await w.again(); assert.deepEqual(await f.do('look'), { screen: 'locked', pass: true }); assert.equal((await f.do('unlock', 'wrong words here')).code, 'WRONG'); assert.equal((await f.do('unlock', WORDS)).screen, 'open');
  await f.do('lock'); assert.deepEqual(await f.do('recover', { key: k.key, passphrase: 'other made-up words' }), { screen: 'finish' }); assert.deepEqual(await f.do('skip'), { screen: 'done', chip: false }); await assert.rejects(f.do('constructor'), /Not known/);
});
