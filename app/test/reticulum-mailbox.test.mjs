// The Reticulum mailbox bridge: a browser's way onto a Reticulum store. The Python side is stood in for by a few lines that take one dial frame and then act as the far store
// (the real protocol, app/reticulum/bridge.py); everything else is real: the Reticulum adapter, the chunked carrier, the HTTP layer, and the app's own mailbox client and engine.
// The same path over real Reticulum is in reticulum.test.mjs and needs `rns`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { tcpServer } from '../tcp.mjs';
import { directServer } from '../direct.mjs';
import { startReticulumBridge, startPython } from '../reticulum/mailbox-bridge.mjs';
import { mailboxCarrier } from '../net.mjs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const DEST = 'ab'.repeat(16), PAGE = 'https://app.example.org';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eodb-rmb-')), closers = [];
test.after(async () => { for (const c of closers.reverse()) await c(); fs.rmSync(tmp, { recursive: true, force: true }); });
const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

/** what bridge.py does for a dial: one {t:'dial', dest} frame in; {t:'up'} out if the destination is known, else {t:'err'}; then the far store answers list / get / put */
async function farSide({ known = DEST, delayMs = 0 } = {}) {
  const store = new Map(), dials = [], channels = [];
  const s = await tcpServer({ port: 0 }, (ch) => {
    channels.push(ch);
    ch.onMessage((text) => {
      const m = JSON.parse(text); dials.push(m);
      if (m.t === 'dial' && m.dest === known) { const go = () => { directServer(ch, store); ch.send(JSON.stringify({ t: 'up' })); }; if (delayMs) setTimeout(go, delayMs); else go(); }
      else ch.send(JSON.stringify({ t: 'err', m: `no path to ${m.dest} (it has not been announced where we can hear it)` }));
    });
  });
  closers.push(() => s.close());
  return { store, dials, address: `127.0.0.1:${s.port}`, dropLinks: () => { for (const c of channels.splice(0)) c.close(); } };
}
async function bridgeTo(far, o = {}, { connected = true } = {}) {
  const logs = [], b = await startReticulumBridge({ dest: DEST, bridge: far.address, token: 'tok-1', cors: [PAGE], log: (l) => logs.push(l), ...o });
  closers.push(() => b.close());
  if (connected) assert.ok(await b.waitUp(10000), 'the bridge dialed the store: ' + logs.join(' | '));   // it dials at startup, before any call
  return { ...b, logs };
}
const until = async (fn, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 25)); } return false; };
const rnd = (n) => { const u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = (i * 31 + 7) & 255; return u; };

test('the app\'s own mailbox client puts and gets through it, big objects cross in parts, and the far store holds only those parts', async () => {
  const far = await farSide(), b = await bridgeTo(far), mb = mailboxCarrier(b.url, b.token);
  assert.deepEqual(await mb.list(), []);
  await mb.putNew('s1/small', rnd(100)); await mb.putNew('s1/large', rnd(2.5 * 1024 * 1024));
  assert.deepEqual([...(await mb.get('s1/small'))], [...rnd(100)]);
  const big = await mb.get('s1/large'); assert.equal(big.length, 2.5 * 1024 * 1024); assert.deepEqual([...big.subarray(0, 64)], [...rnd(64)]); assert.deepEqual([...big.subarray(-64)], [...rnd(2.5 * 1024 * 1024).subarray(-64)]);
  assert.deepEqual((await mb.list()).sort(), ['s1/large', 's1/small'], 'the list shows objects, not their parts');
  assert.deepEqual([...far.store.keys()].filter((k) => k.startsWith('s1/large')).sort(), ['s1/large/manifest', 's1/large/p0', 's1/large/p1', 's1/large/p2'], '2.5 MiB is three parts of at most 1 MiB, and a manifest');
  assert.equal(await mb.get('s1/never'), null);
  assert.equal(far.dials.length, 1, 'one Link, kept: not dialed again for every call');
  assert.equal(far.dials[0].t, 'dial'); assert.equal(far.dials[0].dest, DEST);
});

test('a space syncs through it: a founder writes, a joiner reads, and the far store never holds the words', async () => {
  const far = await farSide(), b = await bridgeTo(far), mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() }), opened = [];
  try {
    const A = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false }); opened.push(A);
    A.append('ws+', { id: 'w1', name: 'SECRET-WORKSPACE-NAME' });
    const link = await A.share({ routes: [b.route] }); await A.settle(); await A.syncOnce();
    assert.ok(far.store.size > 0, 'the founder put segments across the link');
    assert.ok(![...far.store.values()].some((v) => Buffer.from(v).toString('latin1').includes('SECRET-WORKSPACE-NAME')), 'ciphertext only at the far end');
    const J = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, join: link }); opened.push(J);
    await J.syncOnce(); await J.settle();
    assert.ok(J.view().some((e) => e.op === 'ws+' && e.body.name === 'SECRET-WORKSPACE-NAME'), 'the joiner read the founder\'s entry through the bridge');
    assert.equal(J.report().share.routesUp, 1);
  } finally { for (const s of opened) s.close(); }
});

test('with no Python side at the address, or a destination nobody announced, the page is told to try again at once and the operator is told why', async () => {
  const dead = { address: `127.0.0.1:${await freePort()}` }, b = await bridgeTo(dead, {}, { connected: false });
  const r = await fetch(b.url + '/v1/list', { headers: { authorization: 'Bearer tok-1' } });
  assert.equal(r.status, 503); assert.equal(r.headers.get('retry-after'), '3'); assert.deepEqual(await r.json(), { error: 'connecting over Reticulum: try again in a moment' });
  assert.ok(await until(() => b.logs.some((l) => /no bridge at .*bridge\.py connect.*pip install rns/.test(l))), 'the log says how to start one: ' + b.logs.join(' | '));   // regex-ok: a log line
  const far = await farSide({ known: 'cd'.repeat(16) }), b2 = await bridgeTo(far, {}, { connected: false });
  assert.equal((await fetch(b2.url + '/v1/list', { headers: { authorization: 'Bearer tok-1' } })).status, 503);
  assert.ok(await until(() => b2.logs.some((l) => l.includes('no path to ' + DEST))), 'and says the destination was not heard: ' + b2.logs.join(' | '));
});

test('the bridge dials at startup, and a call that comes before the link is up is answered at once with "try again", not held until the page gives up', async () => {
  const far = await farSide({ delayMs: 700 }), b = await bridgeTo(far, {}, { connected: false });
  const t0 = Date.now(), r = await fetch(b.url + '/v1/list', { headers: { authorization: 'Bearer tok-1' } }), took = Date.now() - t0;
  assert.equal(r.status, 503); assert.ok(took < 400, `answered at once, not after the dial: ${took} ms`); assert.equal(b.connected(), false);
  await assert.rejects(mailboxCarrier(b.url, b.token).list(), (e) => e.status === 503 && /still connecting, try again soon/.test(e.message), 'the app\'s own client says plainly what it means');
  assert.ok(await b.waitUp(5000)); assert.equal(far.dials.length, 1, 'one dial, begun before any call asked for it');
  assert.equal((await fetch(b.url + '/v1/list', { headers: { authorization: 'Bearer tok-1' } })).status, 200, 'and the same call works once it is up');
});

test('a Link that dies is dialed again by the bridge itself, and nothing is lost for it', async () => {
  const far = await farSide(), b = await bridgeTo(far), mb = mailboxCarrier(b.url, b.token);
  await mb.putNew('s1/before', rnd(10)); assert.equal(far.dials.length, 1);
  far.dropLinks(); await new Promise((r) => setTimeout(r, 50));
  await assert.rejects(mb.list(), (e) => e.status === 502, 'the call that finds the Link dead says so');
  assert.ok(await b.waitUp(10000), 'and the bridge dials again without being asked');
  assert.deepEqual(await mb.list(), ['s1/before'], 'what is kept is still there'); assert.equal(far.dials.length, 2);
});

test('deleting is not offered, and a bad destination is refused up front', async () => {
  const far = await farSide(), b = await bridgeTo(far);
  assert.equal((await fetch(b.url + '/v1/objects/s1/a', { method: 'DELETE', headers: { authorization: 'Bearer tok-1' } })).status, 501);
  for (const dest of ['', 'nothex', 'ab'.repeat(15), 'AB'.repeat(16), 'ab'.repeat(17)]) await assert.rejects(startReticulumBridge({ dest }), /32-hex/, JSON.stringify(dest));
});

test('only a page that was named may call it, and the token is still needed from that page', async () => {
  const far = await farSide(), b = await bridgeTo(far);
  const pre = await fetch(b.url + '/v1/list', { method: 'OPTIONS', headers: { origin: PAGE, 'access-control-request-private-network': 'true' } });
  assert.equal(pre.headers.get('access-control-allow-origin'), PAGE); assert.equal(pre.headers.get('access-control-allow-private-network'), 'true');
  assert.equal((await fetch(b.url + '/v1/list', { headers: { origin: PAGE } })).status, 401);
  assert.equal((await fetch(b.url + '/v1/list', { method: 'OPTIONS', headers: { origin: 'https://other.example' } })).headers.get('access-control-allow-origin'), null);
});

// ---- starting the Python side ------------------------------------------------------------------------------------------------------------------------------------
const script = (name, body) => { const f = path.join(tmp, name); fs.writeFileSync(f, body); return f; };
test('the Python side: ready when it says it is listening, stopped with the bridge, and every way it can fail says what to do', async () => {
  const ready = script('ready.mjs', "console.log('7770'); setInterval(() => {}, 1000);");
  const far = await farSide(), b = await startReticulumBridge({ dest: DEST, bridge: far.address, token: 'tok-1', spawnPython: { python: process.execPath, script: ready } });
  assert.ok(b.python && b.python.child.pid, 'it started the Python side'); const exited = once(b.python.child, 'exit');
  await b.close(); const stopped = await Promise.race([exited.then(() => true), new Promise((r) => setTimeout(() => r(false), 5000))]); if (!stopped) b.python.child.kill();   // never leave it running, even when the test fails
  assert.equal(stopped, true, 'closing the bridge stops the Python side');

  await assert.rejects(startPython({ python: path.join(tmp, 'no-such-python') }), /could not start .*pip install rns/);
  await assert.rejects(startPython({ python: process.execPath, script: script('dies.mjs', "console.error('ModuleNotFoundError: No module named RNS'); process.exit(1);") }), /stopped \(1\)\. ModuleNotFoundError/);
  await assert.rejects(startPython({ python: process.execPath, script: script('silent.mjs', 'setInterval(() => {}, 1000);'), readyMs: 300 }), /did not say it was listening within 0\.3 s/);
  // and when the Python side fails, the bridge does not start half-way
  await assert.rejects(startReticulumBridge({ dest: DEST, spawnPython: { python: path.join(tmp, 'no-such-python') } }), /could not start/);
});

test('the program on the command line: usage without --dest, a route printed once with a made token, --spawn passed on, and a clear stop when Python is missing', async () => {
  const { spawnSync, spawn } = await import('node:child_process');
  const cli = path.join(here, '..', 'reticulum', 'mailbox-bridge.mjs');
  const usage = spawnSync(process.execPath, [cli], { encoding: 'utf8' }); assert.equal(usage.status, 1); assert.match(usage.stderr, /usage: .*--dest/);
  const noPy = spawnSync(process.execPath, [cli, '--dest', DEST, '--spawn'], { encoding: 'utf8', env: { ...process.env, EODB_RNS_PYTHON: path.join(tmp, 'no-such-python') } });
  assert.equal(noPy.status, 1); assert.match(noPy.stderr, /could not start .*pip install rns/);
  const far = await farSide(), port = await freePort();
  const child = spawn(process.execPath, [cli, '--dest', DEST, '--bridge', far.address, '--port', String(port), '--cors', PAGE], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', (d) => { out += d; }); await new Promise((r) => { const t = setInterval(() => { if (out.includes('route')) { clearInterval(t); r(); } }, 25); });
  try {
    const route = /route \(keep it private; shown once\): (mailbox:\S+)/.exec(out)?.[1]; assert.ok(route, out);   // regex-ok: the program's own output
    const [, base, token] = /^mailbox:(http:\/\/127\.0\.0\.1:\d+)#([0-9a-f]+)$/.exec(route); assert.equal(base, `http://127.0.0.1:${port}`);   // regex-ok: a route's shape
    const mbc = mailboxCarrier(base, token); for (let i = 0; ; i++) { try { await mbc.putNew('s1/cli', rnd(5)); break; } catch (e) { if (e.status !== 503 || i >= 60) throw e; await new Promise((r) => setTimeout(r, 100)); } }   // it is still dialing for a moment
    assert.deepEqual([...(await mbc.get('s1/cli'))], [...rnd(5)]);
  } finally { child.kill(); }
});

test('a name that is already there on the far side is a 409 to the app, and any other failure is a 502 (the adapter is swapped for one that says each)', async () => {
  const says = (err) => ({ list: async () => [], get: async () => null, putNew: async () => { throw err; } });
  const exists = await startReticulumBridge({ dest: DEST, token: 'tok-1', adapter: async () => says(Object.assign(new Error('x exists'), { code: 'EXISTS' })) }); closers.push(() => exists.close()); assert.ok(await exists.waitUp(5000));
  await assert.rejects(mailboxCarrier(exists.url, 'tok-1').putNew('s1/a', rnd(3)), (e) => e.status === 409);
  const broken = await startReticulumBridge({ dest: DEST, token: 'tok-1', adapter: async () => says(new Error('reticulum: no answer over the link')) }); closers.push(() => broken.close()); assert.ok(await broken.waitUp(5000));
  await assert.rejects(mailboxCarrier(broken.url, 'tok-1').putNew('s1/a', rnd(3)), (e) => e.status === 502);
});
