// THE CARRIER (app/carrier/), falsified: the real server over localhost on a temporary folder; disk faults and free space are injected. Flooding, a full disk, lifetime, what is on disk, install and uninstall.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startCarrier, ringStore, settings } from '../carrier/carrier.mjs';
import { RECORD, hourAt, hex, readPost } from '../carry-store.mjs';
import { solve, readAsk } from '../relay-work.mjs';
import { sha256 } from '../vendor/pharos/core.mjs';

const HOUR = 3_600_000, here = path.dirname(fileURLToPath(import.meta.url));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'carrier-'));
const closers = []; after(async () => { for (const c of closers) await c(); });
const rec = (i, exp = hourAt(Date.now()) + 2) => { const r = new Uint8Array(RECORD); const v = new DataView(r.buffer); v.setUint32(0, exp); v.setUint32(4, i); return r; };
const start = async (given = {}, hooks = {}) => { const c = await startCarrier({ dir: tmp(), diskMb: 1, keepFreeMb: 1, unitBits: 0, ...given }, hooks); closers.push(c.close); return c; };
const post = (c, body, q = '') => fetch(`${c.url}/carry${q}`, { method: 'POST', body });
const take = async (c, after = 0, n = 8) => new Uint8Array(await (await fetch(`${c.url}/carry?after=${after}&n=${n}`)).arrayBuffer());
const status = async (c, headers) => (await fetch(`${c.url}/carry/status`, { headers }));

test('1. a cell posted is taken back; the answer is the same length with nothing to give; there is no other call', async () => {
  const c = await start();
  assert.equal((await take(c)).length, 8 + 8 * RECORD);
  assert.equal((await post(c, rec(1))).status, 200);
  assert.deepEqual((await take(c)).subarray(8, 8 + RECORD), rec(1));
  for (const [m, p] of [['DELETE', '/carry'], ['PUT', '/carry'], ['GET', '/carry/abc'], ['GET', '/'], ['GET', '/o']]) assert.ok((await fetch(c.url + p, { method: m })).status >= 404, `${m} ${p}`);
});

test('2. a flood never grows the disk past its cap, drops the oldest, and is refused past its rate', async () => {
  const c = await start({ cellsPerSecond: 20, burst: 400 });
  const file = path.join(c.dir, 'ring'), size = fs.statSync(file).size;
  assert.equal(size, c.settings.slots * RECORD);
  let ok = 0, refused = 0;
  for (let i = 0; i < 100; i++) { const body = new Uint8Array(8 * RECORD); for (let k = 0; k < 8; k++) body.set(rec(i * 8 + k + 1), k * RECORD); const r = await post(c, body); if (r.status === 200) ok++; else { assert.equal(r.status, 429); refused++; } }
  assert.ok(refused > 30 && ok > 30, `${ok} taken, ${refused} refused`);
  assert.equal(fs.statSync(file).size, size);
  assert.deepEqual(fs.readdirSync(c.dir), ['ring']);
  assert.ok(c.store.size() <= c.settings.slots);
});

test('3. the oldest goes when the ring is full; a repeat takes no second place', async () => {
  const s = ringStore({ dir: tmp(), slots: 4 });
  const put = (i) => s.post(readPost(rec(i), Date.now()));
  for (let i = 1; i <= 6; i++) put(i);
  put(6);
  const got = s.take(0, 8), first = new DataView(got.buffer).getUint32(8 + 4);
  assert.equal(first, 3); assert.equal(s.size(), 4);
  s.close();
});

test('4. a full disk refuses the post and keeps serving; too little free room takes nothing at all', async () => {
  let full = false;
  const c = await start({}, { write: (...a) => { if (full) throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); return fs.writeSync(...a); } });
  assert.equal((await post(c, rec(1))).status, 200);
  full = true;
  assert.equal((await post(c, rec(2))).status, 507);
  assert.deepEqual((await take(c)).subarray(8, 8 + RECORD), rec(1));
  let free = 10_000 * 1024 * 1024;
  const d = await start({ keepFreeMb: 100 }, { freeBytes: () => free });
  assert.equal((await post(d, rec(1))).status, 200);
  free = 50 * 1024 * 1024;
  assert.equal((await post(d, rec(2))).status, 507);
  await assert.rejects(startCarrier({ dir: tmp(), diskMb: 1, keepFreeMb: 100 }, { freeBytes: () => free }), /free/);
});

test('5. a day has a ceiling on bytes, both ways, and the meter says so', async () => {
  const c = await start({ dailyMb: 1 });
  let last = 200;
  for (let i = 0; i < 60 && last === 200; i++) last = (await fetch(`${c.url}/carry?n=8`)).status;
  assert.equal(last, 429);
  const m = await (await status(c)).json();
  assert.ok(m.today.out <= 1024 * 1024 && m.today.refused >= 1);
  assert.equal((await status(c, { 'x-forwarded-for': '203.0.113.9' })).status, 404, 'the meter is not shown through the front door');
});

test('6. a cell is gone from the disk after its hour', async () => {
  let t = 1000 * HOUR;
  const dir = tmp(), s = ringStore({ dir, slots: 4, now: () => t });
  s.post(readPost(rec(0xabcdef, 1002), t));
  assert.ok(fs.readFileSync(path.join(dir, 'ring')).subarray(0, RECORD).some((b) => b));
  t += 3 * HOUR; s.sweep();
  assert.equal(s.size(), 0);
  assert.ok(fs.readFileSync(path.join(dir, 'ring')).every((b) => b === 0));
  s.close();
});

test('7. with work on, a post pays for itself; the ceiling on lifetime and size is the carry\'s', async () => {
  const c = await start({ unitBits: 8 }), body = rec(5);
  const asked = await post(c, body); assert.equal(asked.status, 428);
  const w = await solve({ box: 'carry', name: hex(sha256(body)), size: body.length, ...readAsk(await asked.text()) });
  assert.equal((await post(c, body, `?w=${encodeURIComponent(w)}`)).status, 200);
  assert.equal((await post(c, rec(1, hourAt(Date.now()) + 50))).status, 400);
  assert.equal((await post(c, new Uint8Array(100 * RECORD))).status, 413);
});

test('8. settings that would break a limit are refused or clamped', () => {
  assert.equal(settings({ diskMb: 10_000_000 }).diskMb, 30_000);
  assert.ok(settings({ diskMb: 2048 }).cellsPerSecond * 7200 <= settings({ diskMb: 2048 }).slots, 'a flood cannot turn the ring over in under two hours');
  assert.equal(settings({ diskMb: 'junk' }).diskMb, 2048);
});

const CADDY = '# keep me\nmatrix.foldbase.org {\n\thandle /v1/* {\n\t\treverse_proxy 127.0.0.1:8792\n\t}\n\thandle {\n\t\treverse_proxy 127.0.0.1:8444\n\t}\n}\n';
const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter((f) => fs.statSync(path.join(dir, f)).isFile()).sort() : []);
test('9. install then uninstall leaves the machine as it was, to the byte; the installed copy runs from where it was put', { timeout: 120_000 }, async () => {
  const root = tmp(), caddy = path.join(root, 'etc', 'caddy', 'Caddyfile');
  fs.mkdirSync(path.dirname(caddy), { recursive: true }); fs.writeFileSync(caddy, CADDY);
  const env = { ...process.env, CARRIER_PREFIX: root, CARRIER_HOST: 'matrix.foldbase.org' }, script = (n, ...a) => execFileSync('sh', [path.join(here, '..', 'carrier', n), ...a], { env, encoding: 'utf8' });
  const before = files(root);
  script('install.sh'); script('install.sh');   // twice is once
  const now = fs.readFileSync(caddy, 'utf8');
  assert.equal(now.split('# BEGIN foldbase-carrier').length, 2);
  assert.match(now, /handle \/carry \{/);
  assert.match(fs.readFileSync(path.join(root, 'etc/systemd/system/foldbase-carrier.service'), 'utf8'), /MemoryMax=|IPAddressDeny=any/);
  const child = spawn(process.execPath, [path.join(root, 'opt/foldbase-carrier/carrier/carrier.mjs'), '--dir', path.join(root, 'var/lib/foldbase-carrier'), '--port', '0', '--disk-mb', '1', '--keep-free-mb', '1'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const line = await new Promise((res, rej) => { child.stdout.once('data', (d) => res(String(d))); child.once('exit', () => rej(new Error('the installed copy did not start'))); });
  assert.match(line, /listening/);
  child.kill(); await new Promise((r) => child.once('exit', r));
  script('uninstall.sh');
  assert.equal(fs.readFileSync(caddy, 'utf8'), CADDY);
  assert.deepEqual(files(root), before);
});

test('10. install refuses a web server file it does not understand, and changes nothing', () => {
  const root = tmp(), caddy = path.join(root, 'etc', 'caddy', 'Caddyfile');
  fs.mkdirSync(path.dirname(caddy), { recursive: true }); fs.writeFileSync(caddy, 'other.example {\n}\n');
  const before = files(root);
  assert.throws(() => execFileSync('sh', [path.join(here, '..', 'carrier', 'install.sh')], { env: { ...process.env, CARRIER_PREFIX: root, CARRIER_HOST: 'matrix.foldbase.org' }, stdio: 'pipe' }));
  assert.deepEqual(files(root), before);
});
