// The rclone bridge (rclone-bridge.mjs) against a real rclone and its local backend: the same calls the app makes to any mailbox route, answered with rclone commands.
// It needs rclone: set RCLONE_BIN to its path, or have `rclone` on the PATH. Without one these tests are skipped, not passed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { startBridge, validName, validRemote } from '../rclone-bridge.mjs';
import { mailboxCarrier, parseMailboxRoute } from '../net.mjs';

const found = (() => { const b = process.env.RCLONE_BIN || 'rclone'; const r = spawnSync(b, ['version'], { encoding: 'utf8' }); return r.status === 0 ? b : null; })();
const skip = found ? false : 'rclone is not installed (set RCLONE_BIN)';
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const same = (a, b) => a && b && a.length === b.length && a.every((x, i) => x === b[i]);

// one rclone config, with one remote `t` that is a folder on this computer: it stands in for a cloud
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-bridge-test-')), conf = path.join(work, 'rclone.conf');
fs.writeFileSync(conf, '[t]\ntype = local\n');
const env = { ...process.env, RCLONE_CONFIG: conf };
const opened = [];
after(() => { for (const b of opened) b.close(); fs.rmSync(work, { recursive: true, force: true }); });
async function start(o = {}) {
  const store = fs.mkdtempSync(path.join(work, 'store-')), token = 'secret-token-1234';
  const b = await startBridge({ remote: `t:${store}`, rclone: found, token, env, ...o }); opened.push(b);
  return { b, store, c: mailboxCarrier(b.url, token) };
}
const files = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath || e.path, e.name));

test('names and remotes: only a plain object name, and only a named remote', () => {
  for (const n of ['w1/000001-3-abcd1234.seg', 's1/AbC_-9', 'blob/' + 'a'.repeat(64)]) assert.equal(validName(n), true, n);
  for (const n of ['', '../x', 'a/../b', '/abs', 'a//b', '.hidden', 'a b', 'x'.repeat(513), 'a\\b']) assert.equal(validName(n), false, n);
  for (const r of ['gdrive:foldbase', 'b2:bucket/dir', 'my-remote:', 'a.b_c:x y']) assert.equal(validRemote(r), true, r);
  for (const r of ['', ':sftp,host=evil:', 'nocolon', '-x:y', 'a:b\nc', 'a:b\0']) assert.equal(validRemote(r), false, r);
  assert.throws(() => startBridge({ remote: ':local:' }), /--remote/);
});

test('a token is made when none is given, and the route carries it', { skip }, async () => {
  const store = fs.mkdtempSync(path.join(work, 'store-')), b = await startBridge({ remote: `t:${store}`, rclone: found, env }); opened.push(b);
  assert.match(b.token, /^[0-9a-f]{48}$/); assert.equal(b.route, `mailbox:${b.url}#${b.token}`);
  const { base, token } = parseMailboxRoute(b.route); assert.equal(base, b.url); assert.equal(token, b.token);
});

test('the carrier contract: put, list, get, the same bytes again, different bytes refused, delete', { skip }, async () => {
  const { c, store } = await start(); const a = random(3000), b = random(500);
  assert.deepEqual(await c.list(), [], 'nothing has been put: an empty list, not an error');
  await c.putNew('w1/000001-3-abcd1234.seg', a); await c.putNew('s1/AbCdEf', b);
  assert.deepEqual((await c.list()).sort(), ['s1/AbCdEf', 'w1/000001-3-abcd1234.seg']);
  assert.ok(same(await c.get('w1/000001-3-abcd1234.seg'), a)); assert.ok(same(await c.get('s1/AbCdEf'), b));
  assert.equal(await c.get('s1/nothing'), null, 'an object that is not there is null'); assert.equal(await c.get('nodir/nothing'), null, 'and so is one in a folder that is not');
  await c.putNew('w1/000001-3-abcd1234.seg', a);   // the same bytes again is fine
  await assert.rejects(c.putNew('w1/000001-3-abcd1234.seg', random(3000)), (e) => e.status === 409, 'different bytes under a name that is taken are refused, even at the same size');
  assert.ok(same(await c.get('w1/000001-3-abcd1234.seg'), a), 'and the first stays');
  await c.del('s1/AbCdEf'); assert.equal(await c.get('s1/AbCdEf'), null); assert.ok(!(await c.list()).includes('s1/AbCdEf')); await c.del('s1/AbCdEf');   // deleting what is gone is fine
  assert.equal(files(store).length, 1, 'one file is left in the folder');
});

test('what lands in the folder is only the bytes the app sent, and nothing is left staged', { skip }, async () => {
  const { c, store, b } = await start(); const bytes = random(2000); await c.putNew('s1/Zz9', bytes);
  assert.ok(same(new Uint8Array(fs.readFileSync(files(store)[0])), bytes));
  const staged = fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('fb-bridge-') && !f.startsWith('fb-bridge-test-')).flatMap((f) => { try { return fs.readdirSync(path.join(os.tmpdir(), f)); } catch (e) { return []; } });
  assert.deepEqual(staged, [], 'the staging folder is empty after a put');
});

test('without the token nothing is listed, read, put or deleted', { skip }, async () => {
  const { b, c } = await start(); await c.putNew('s1/Aa', random(10));
  for (const [method, p] of [['GET', '/v1/list'], ['GET', '/v1/objects/s1/Aa'], ['PUT', '/v1/objects/s1/Bb'], ['DELETE', '/v1/objects/s1/Aa']]) {
    for (const auth of [undefined, 'Bearer wrong', 'Bearer ']) assert.equal((await fetch(b.url + p, { method, headers: auth ? { authorization: auth } : {}, body: method === 'PUT' ? 'x' : undefined })).status, 401, `${method} ${p} ${auth}`);
  }
  assert.ok(same(await c.get('s1/Aa').then((x) => x && new Uint8Array(x)), (await c.get('s1/Aa'))), 'and the object is untouched'); assert.equal((await fetch(b.url + '/health')).status, 200);
});

test('a bad name is refused before rclone is asked anything', { skip }, async () => {
  const { b, store } = await start(); const h = { authorization: `Bearer ${b.token}` };
  for (const p of ['/v1/objects/..%2F..%2Fetc%2Fpasswd', '/v1/objects/a%2F..%2Fb', '/v1/objects/.hidden', '/v1/objects/a%20b', '/v1/objects/%E0%A4%A']) assert.equal((await fetch(b.url + p, { method: 'PUT', headers: h, body: 'x' })).status, 400, p);
  assert.equal(files(store).length, 0);
});

test('an object over the cap is refused, whether it says so or not', { skip }, async () => {
  const { b, store } = await start({ maxObject: 1000 }); const h = { authorization: `Bearer ${b.token}` };
  assert.equal((await fetch(b.url + '/v1/objects/s1/Big', { method: 'PUT', headers: h, body: new Uint8Array(2000) })).status, 413);
  assert.equal(files(store).length, 0);
});

test('two devices putting the same name at once: one wins, the other is told it exists', { skip }, async () => {
  const { c, store } = await start(); const a = random(800), z = random(800);
  const r = await Promise.allSettled([c.putNew('w1/000009-1-aaaaaaaa.seg', a), c.putNew('w1/000009-1-aaaaaaaa.seg', z)]);
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1, JSON.stringify(r.map((x) => x.status))); assert.equal(r.find((x) => x.status === 'rejected').reason.status, 409);
  const won = await c.get('w1/000009-1-aaaaaaaa.seg'); assert.ok(same(won, a) || same(won, z)); assert.equal(files(store).length, 1);
});

test('many objects at once all arrive, and the listing has every one', { skip }, async () => {
  const { c } = await start(); const data = Array.from({ length: 24 }, (_, i) => [`s1/obj${String(i).padStart(2, '0')}`, random(300 + i)]);
  await Promise.all(data.map(([n, d]) => c.putNew(n, d)));
  assert.deepEqual((await c.list()).sort(), data.map(([n]) => n).sort());
  for (const [n, d] of data) assert.ok(same(await c.get(n), d), n);
});

test('a page on another address may use it only if it was named, and Chrome\'s check for reaching this computer is answered', { skip }, async () => {
  const { b } = await start({ cors: ['https://app.example'] });
  const pre = (origin) => fetch(b.url + '/v1/list', { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'GET', 'access-control-request-private-network': 'true' } });
  const yes = await pre('https://app.example'); assert.equal(yes.status, 204); assert.equal(yes.headers.get('access-control-allow-origin'), 'https://app.example'); assert.equal(yes.headers.get('access-control-allow-private-network'), 'true');
  const no = await pre('https://evil.example'); assert.equal(no.headers.get('access-control-allow-origin'), null); assert.equal(no.headers.get('access-control-allow-private-network'), null);
  const get = await fetch(b.url + '/v1/list', { headers: { origin: 'https://evil.example', authorization: `Bearer ${b.token}` } }); assert.equal(get.headers.get('access-control-allow-origin'), null, 'a token alone does not open it to another page');
});

test('rclone failing is an error the app can see, not a hang or an empty answer', { skip }, async () => {
  const b = await startBridge({ remote: 'nosuchremote:folder', rclone: found, token: 'tok', env }); opened.push(b); const c = mailboxCarrier(b.url, 'tok');
  await assert.rejects(c.get('s1/x'), (e) => e.status === 502); await assert.rejects(c.putNew('s1/x', random(10)), (e) => e.status === 502);
  const h = await fetch(b.url + '/health'); assert.equal(h.status, 200);
});
