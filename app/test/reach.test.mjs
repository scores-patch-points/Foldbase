// This computer as a public place (reach.mjs), with stand-ins for the tunnels: a small program that prints an address, and a fetch that leads there. The real tunnels are tried by hand: tools/reach-live.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createReach, getCloudflared, TUNNELS } from '../reach.mjs';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { canSeal, openDoor, doorProfile, sealTunnel } from '../reach-box.mjs';
import { startRelay } from '../relay.mjs';
import { openSpace, parseJoin } from '../engine.mjs';
import { PASS_HEADER, boxOf } from '../keys/def-ground/box.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reach-')), bye = [() => fs.rmSync(dir, { recursive: true, force: true })];
after(async () => { for (const f of bye.reverse()) { try { await f(); } catch { /* closed */ } } });
const until = async (f, ms = 10_000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 25)); } throw new Error('waited too long'); };
const ports = new Map();   // the made-up public name -> the port behind it
const fetcher = (u, o) => { const x = new URL(u), p = ports.get(x.hostname); if (!p) return Promise.reject(new TypeError('no such host')); return fetch(`http://127.0.0.1:${p}${x.pathname}${x.search}`, o); };
let n = 0;
const tunnel = (name, code = 'console.log("at " + process.argv[1]); setInterval(() => {}, 1e3)', lead = (port) => port) => ({ name, operator: name, address: /https:\/\/[a-z0-9-]+\.test\b/, command: async (port) => { const host = `${name}-${++n}.test`; ports.set(host, lead(port)); return { cmd: process.execPath, args: ['-e', code, `https://${host}`] }; } });
/** the door's part without its sandbox, at a port: for what is asked of reach.mjs itself. The real one is tried below. */
const door = async ({ onHere }) => { const boxes = new Set(), r = await startRelay({ port: 0, onlyBoxes: boxes, pull: false, limits: { pairs: 0 } }); r.server.prependListener('request', (q) => { const m = /here=([0-9a-f]+)$/.exec(q.url); if (m) onHere(m[1]); }); return { sock: String(r.server.address().port), allow: (l) => { boxes.clear(); l.forEach((b) => boxes.add(b)); }, close: () => r.close() }; };
const make = (tunnels, o = {}) => { const r = createReach({ dir, tunnels, fetcher, door, seal: (cmd, args) => ({ cmd, args }), startMs: 3000, checkMs: 100, waits: [50], ...o }); bye.push(() => r.stop()); return r; };

test('it starts by itself, gets an address that leads here, and stops with nothing left running', async () => {
  const r = make([tunnel('one')]); await r.start(); await until(() => r.status().url); assert.match(r.status().url, /^https:\/\/one-\d+\.test$/);
  const port = ports.get(new URL(r.status().url).hostname); await r.stop(); assert.equal(r.status().url, ''); await assert.rejects(fetch(`http://127.0.0.1:${port}/health`));
});
test('an address that leads to somebody else is not used; the next way is tried', async () => {
  const stranger = await startRelay({ port: 0 }); bye.push(() => stranger.close());
  const r = make([tunnel('wrong', undefined, () => Number(new URL(stranger.url).port)), tunnel('right')], { startMs: 700 }); await r.start(); await until(() => r.status().url); assert.match(r.status().url, /right/);
});
test('a tunnel that ends, or stops answering, is replaced by a new address', async () => {
  const r = make([tunnel('short', 'console.log(process.argv[1]); setTimeout(() => process.exit(), 1200)'), tunnel('long')]); await r.start(); await until(() => /short/.test(r.status().url)); await until(() => /long/.test(r.status().url));
  const was = r.status().url; ports.delete(new URL(was).hostname); await until(() => r.status().url && r.status().url !== was);
});
test('a stranger can start no box, leave no introduction and have nothing fetched; the app\u2019s own box is taken', async () => {
  const r = make([tunnel('safe')]); await r.start(); await until(() => r.status().url); const at = r.status().url, pass = 'a1'.repeat(32), put = (p, name = 'x') => fetcher(`${at}/o/${name}`, { method: 'PUT', headers: { [PASS_HEADER]: p }, body: 'sealed' });
  assert.equal((await put(pass)).status, 403); assert.ok((await fetcher(`${at}/pair/${'0'.repeat(32)}`, { method: 'PUT', body: 'x' })).status >= 400);
  for (const p of ['/pull?u=https://example.com', '/carry', '/mail', '/oc', '/', '/index.html']) assert.equal((await fetcher(at + p)).status, 404, p);
  assert.equal(r.allow([await boxOf(pass), 'not a box']), 1); assert.equal((await put(pass)).status, 201); assert.equal((await put('b2'.repeat(32))).status, 403);
  r.allow([]); assert.equal((await put(pass, 'y')).status, 403, 'a box no longer named takes nothing more');
});
test('the app\u2019s own way to it does not go through the tunnel, and is of no use without its secret', async () => {
  const r = make([tunnel('near')]); await r.start(); await until(() => r.status().url); const { near, url } = r.status(), pass = 'a1'.repeat(32), h = { [PASS_HEADER]: pass }; r.allow([await boxOf(pass)]);
  assert.match(near, /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{48}$/); assert.equal((await fetch(`${near}/o/x`, { method: 'PUT', headers: h, body: 'sealed' })).status, 201); assert.equal(await (await fetcher(`${url}/o/x`, { headers: h })).text(), 'sealed', 'the same relay');
  assert.equal((await fetch(`${new URL(near).origin}/health`)).status, 404); assert.equal((await fetch(`${new URL(near).origin}/${'0'.repeat(48)}/health`)).status, 404); await r.stop(); await assert.rejects(fetch(`${near}/health`));
});
test('nothing of the person goes with the tunnel programs, and neither points at the app\u2019s own server', async () => {
  assert.deepEqual(TUNNELS.map((t) => t.name), ['Cloudflare', 'localhost.run']); assert.ok(TUNNELS.every((t) => t.needs && t.needs.ports.length));
  const ssh = await TUNNELS[1].command('/tmp/x/s', dir), a = ssh.args.join(' ');
  for (const w of ['-F', 'IdentityAgent=none', 'IdentityFile=none', 'nokey@localhost.run', '80:/tmp/x/s']) assert.ok(a.includes(w), w);
  assert.ok(!a.includes(os.userInfo().username + '@')); assert.equal(TUNNELS[0].address.test('https://api.trycloudflare.com'), false);
});
test('a tunnel program that is not exactly the pinned one is never kept or run', async () => {
  const body = Buffer.from('#!/bin/sh\necho hi\n'), sum = crypto.createHash('sha256').update(body).digest('hex'), pin = (s) => ({ version: 't' + s.slice(0, 4), files: { here: { name: 'tool', sha256: s } } }); let asked = 0;
  const get = async () => { asked++; return new Response(body); };
  await assert.rejects(getCloudflared(dir, { fetcher: get, at: 'here', pinned: pin('0'.repeat(64)) }), /not the one expected/); assert.equal(fs.existsSync(path.join(dir, 'cloudflared-t0000')), false);
  const bin = await getCloudflared(dir, { fetcher: get, at: 'here', pinned: pin(sum) }); assert.equal(asked, 2); await getCloudflared(dir, { fetcher: get, at: 'here', pinned: pin(sum) }); assert.equal(asked, 2, 'kept');
  fs.writeFileSync(bin, 'changed'); await getCloudflared(dir, { fetcher: get, at: 'here', pinned: pin(sum) }); assert.equal(asked, 3, 'one that was changed on disk is fetched again');
});
test('the other devices learn the address from the log, use it when the first place is gone, and drop it when it changes', async () => {
  const open = async (x = {}) => { const s = await openSpace({ name: 'reach', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, holdEverything: true, ...x }); bye.push(() => s.close()); return s; };
  const real = globalThis.fetch; globalThis.fetch = (u, o) => (/\.test$/.test(new URL(u).hostname) ? fetcher(u, o) : real(u, o)); bye.push(() => { globalThis.fetch = real; });
  const first = await startRelay({ port: 0 }), boxes = new Set(), home = async (host) => { const r = await startRelay({ port: 0, onlyBoxes: boxes, pull: false }); ports.set(host, r.server.address().port); bye.push(() => r.close()); return r; };
  const one = await home('home-one.test'), two = await home('home-two.test'), holds = (r) => [...r.boxes.values()].some((b) => b.size);
  const pass = async (...all) => { for (let i = 0; i < 4; i++) for (const s of all) { await s.settle(); await s.syncOnce(); } }, has = (s, id) => s.viewAll().some((e) => e.op === 'ws+' && e.body.id === id), says = (s, id) => s.append('ws+', { id, name: id });
  const A = await open(), link = await A.share({ routes: [`relay:${first.url}`] }), G = await open({ join: link }); await pass(A, G);
  const move = async (host) => { const at = `relay:https://${host}`; for (const b of await A.boxesAt(at)) boxes.add(b); return A.setReach(at); };
  assert.equal(await move('home-one.test'), true); assert.equal(await move('home-one.test'), false, 'said once'); await pass(A, G); assert.ok(holds(one));
  assert.ok(!(await A.share({})).includes('home-one'), 'in the log, never in a link');
  await first.close(); says(A, 'from home'); says(G, 'from away'); await pass(A, G, A); assert.ok(has(G, 'from home') && has(A, 'from away'), 'the first place is gone and this computer carries both ways');
  await move('home-two.test'); await pass(A, G); assert.ok(holds(two), 'filled again at the new address');
  ports.delete('home-one.test'); says(A, 'at the new one'); await pass(A, G); assert.ok(has(G, 'at the new one'), 'the other device followed');
  // an address on a slow tunnel is asked only when nothing else answers; the computer itself always has its own short way
  const third = await home('slow.test'), other = await startRelay({ port: 0 }); bye.push(() => other.close()); let asked = 0; third.server.on('request', () => { asked++; }); for (const b of await A.boxesAt('relay:https://slow.test')) boxes.add(b); await A.addRoute(`relay:${other.url}`); await pass(A, G);
  let far = 0; const f = globalThis.fetch; globalThis.fetch = (u, o) => { if (String(u).includes('slow.test')) far++; return f(u, o); }; await A.setReach('relay:https://slow.test', { near: `http://127.0.0.1:${third.server.address().port}`, slow: true }); says(A, 'near'); await pass(A); assert.equal(far, 0, 'this computer goes straight'); assert.ok(holds(third) && asked);
  await pass(G); far = 0; await pass(G); assert.equal(far, 0, 'the other does not wait for it'); await other.close(); ports.delete('home-two.test'); says(A, 'last resort'); await pass(A, G); await pass(G); assert.ok(far > 0 && has(G, 'last resort'), `and uses it when the rest is gone: ${far} ${JSON.stringify(G.routeList().map((r) => [r.uri, r.ok, r.error]))}`); globalThis.fetch = f;
  const kept = one.boxes.size; assert.ok(kept); assert.equal(await A.setReach(''), true); assert.equal(await A.setReach(''), false);
});

test('THE DOOR: it shows that it can read, write, run and reach nothing, answers only at its socket, and ends when the app does', { skip: canSeal() || false }, async () => {
  const here = [], d = await openDoor({ onHere: (x) => here.push(x) }); bye.push(() => d.close());
  const get = (p, o = {}) => new Promise((r, no) => http.request({ socketPath: d.sock, path: p, ...o }, (x) => { x.resume(); r(x.statusCode); }).on('error', no).end(o.body)), pass = 'a1'.repeat(32), put = (body = 'sealed') => get('/o/x', { method: 'PUT', headers: { [PASS_HEADER]: pass }, body });
  assert.equal(await get(`/health?here=${'c'.repeat(32)}`), 200); await until(() => here.length); assert.equal(here[0], 'c'.repeat(32));
  for (const p of ['/pull?u=https://example.com', '/carry', '/mail', '/../../etc/passwd', '//']) assert.ok((await get(p).catch(() => 400)) >= 400, p); assert.equal(await put(), 403); d.allow([await boxOf(pass)]); await until(async () => (await put()) === 201);
  assert.equal(fs.statSync(path.dirname(d.sock)).mode & 0o077, 0, 'nobody else on this computer can come to the socket');
  const many = (await Promise.all(Array.from({ length: 100 }, async () => { let n = 0; for (let i = 0; i < 8; i++) if ((await get('/health').catch(() => 0)) !== 200) n++; return n; }))).reduce((a, b) => a + b, 0); assert.ok(many > 0, 'a flood is turned away'); process.kill(d.pid, 0);
  await d.close(); assert.equal(fs.existsSync(d.sock), false); assert.throws(() => process.kill(d.pid, 0));
});
test('a door that is not shut in is never opened: each hole made in the sandbox is found', { skip: canSeal() || false }, async () => {
  for (const hole of ['(allow file-read*)', '(allow file-write*)', '(allow process-fork) (allow process-exec)', '(allow network-outbound (remote tcp "localhost:*"))', '(allow network-outbound (remote tcp "*:443"))', '(allow network-bind network-inbound (local ip "*:*"))']) await assert.rejects(openDoor({ profile: (e, s) => doorProfile(e, s) + hole }), /could not be shut in/, hole);
  const r = createReach({ dir, tunnels: [tunnel('never')], door: () => openDoor({ profile: (e, s) => `${doorProfile(e, s)}(allow file-read*)` }) }); assert.match((await r.start()).error, /shut in/); assert.equal(r.status().on, false); assert.equal(r.status().url, '');
});

test('THE TUNNEL: a program run as one can read no file of the person\u2019s, write only in its own folder, reach no port of this computer, and ends when the app is gone', { skip: canSeal() || false }, async () => {
  const own = fs.mkdtempSync(path.join(dir, 'own-')), secret = path.join(dir, 'secret'); fs.writeFileSync(secret, 'mine'); fs.writeFileSync(path.join(own, 'ok'), 'its own');
  const at = net.createServer((c) => c.end('hello')); await new Promise((r) => at.listen(0, '127.0.0.1', r)); bye.push(() => at.close()); const port = String(at.address().port);
  const run = (cmd, args, ms = 4000) => new Promise((r) => { const s = sealTunnel(cmd, args, '/private/tmp/none/s', own, { ports: [443, 7844], serves: true }), c = spawn(s.cmd, s.args, { cwd: '/', stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin' } }); let out = ''; c.stdout.on('data', (b) => { out += b; }); c.stderr.on('data', (b) => { out += b; }); c.once('exit', (code) => r({ code, out })); setTimeout(() => c.stdin.end(), ms).unref(); });
  assert.equal((await run('/bin/cat', [path.join(own, 'ok')])).out, 'its own', 'it does run'); const no = await run('/bin/cat', [secret]); assert.notEqual(no.code, 0); assert.ok(!no.out.includes('mine'));
  for (const f of [path.join(os.homedir(), '.ssh'), path.join(os.homedir(), 'Library')]) assert.match((await run('/bin/ls', [f])).out, /not permitted/, f);
  assert.match((await run('/usr/bin/touch', [path.join(dir, 'left')])).out, /not permitted/); assert.ok(!(await run('/usr/bin/nc', ['-w', '2', '127.0.0.1', port])).out.includes('hello'), 'no port of this computer');
  const began = Date.now(); await run('/bin/sleep', ['30'], 300); assert.ok(Date.now() - began < 5000, 'its input ended, and so did it');
});

test('A CODE ON A SCREEN leads to this computer first, with the relays behind it: it joins with every relay gone, joins with this computer gone, and the ended address is forgotten', async () => {
  const open = async (x = {}) => { const s = await openSpace({ name: 'code' + (++n), backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, holdEverything: true, ...x }); bye.push(() => s.close()); return s; };
  const real = globalThis.fetch; globalThis.fetch = (u, o) => (/\.test$/.test(new URL(u).hostname) ? fetcher(u, o) : real(u, o)); bye.push(() => { globalThis.fetch = real; });
  const relay = await startRelay({ port: 0 }), boxes = new Set(), home = async (host) => { const r = await startRelay({ port: 0, onlyBoxes: boxes, pull: false }); ports.set(host, r.server.address().port); bye.push(() => r.close()); return `relay:https://${host}`; };
  const pass = async (...all) => { for (let i = 0; i < 4; i++) for (const s of all) { await s.settle(); await s.syncOnce(); } }, has = (s, id) => s.viewAll().some((e) => e.op === 'ws+' && e.body.id === id), says = (s, id) => s.append('ws+', { id, name: id });
  const far = `relay:${relay.url}`, ways = (l) => parseJoin(l).routes, A = await open(); await A.besideReady({ routes: [far] }); says(A, 'here'); await pass(A);
  const move = async (at, o) => { for (const b of await A.boxesAt(at)) boxes.add(b); await A.setReach(at, { near: `http://127.0.0.1:${ports.get(new URL(at.slice(6)).hostname)}`, ...o }); await pass(A); };
  assert.equal(ways(await A.deviceLink({ name: 'none yet' })).some((u) => u.includes('.test')), false, 'no address yet: the relays alone');
  const one = await home('code-one.test'); await move(one); const link = await A.deviceLink({ name: 'phone' }); await pass(A);
  assert.equal(ways(link)[0], one); assert.ok(ways(link).includes(far)); assert.ok(!ways(await A.share({})).includes(one), 'not in a link that lasts'); assert.ok(!ways(await A.ownLink({})).includes(one));
  // this computer gone, the relay there
  const at = ports.get('code-one.test'); ports.delete('code-one.test'); const G = await open({ join: link }); await pass(G, A); assert.ok(has(G, 'here'), 'the relay behind it was enough'); ports.set('code-one.test', at);
  // every relay gone, this computer there
  const second = await A.deviceLink({ name: 'tablet' }); await pass(A); await relay.close(); const H = await open({ join: second }); await pass(H, A, H); assert.ok(has(H, 'here'), 'no relay but this computer'); says(H, 'back'); await pass(H, A); assert.ok(has(A, 'back'));
  // the address changes while everyone is there: the old one is let go
  const two = await home('code-two.test'); await move(two); await pass(H, A); ports.delete('code-one.test'); says(A, 'moved'); await pass(A, H); assert.ok(has(H, 'moved')); assert.ok(!H.routeList().some((r) => r.uri === one) && H.routeList().some((r) => r.uri === two));
  // a slow one goes last
  const slow = await home('code-slow.test'); await move(slow, { slow: true }); assert.equal(ways(await A.deviceLink({ name: 'x' })).at(-1), slow);
});
