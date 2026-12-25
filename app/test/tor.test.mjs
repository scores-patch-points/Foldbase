// A node on Tor, tried with a stand-in SOCKS port (socks-standin.mjs): no Tor and no network is needed. Under the node a spy (tor-spy.mjs) records every
// connection, look-up, UDP socket and program that really gets as far as Node, so "nothing leaves" is seen, not taken from the guard's own word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import tls from 'node:tls';
import http from 'node:http';
import https from 'node:https';
import dgram from 'node:dgram';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openSpace } from '../engine.mjs';
import { fsBackend } from '../fs-backend.mjs';
import { startRelay } from '../relay.mjs';
import { torFlags, torChoice, savedChoice, parseSocks } from '../tor.mjs';
import { vetRoute, unreachableHere } from '../route-policy.mjs';
import { directServer } from '../direct.mjs';
import { tcpServer } from '../tcp.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { socksStandin } from './socks-standin.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.join(here, '..');
const cells = JSON.parse(fs.readFileSync(path.join(app, 'vendor', 'pharos', 'cells.json'), 'utf8'));
const SPY = pathToFileURL(path.join(here, 'tor-spy.mjs')).href;
const ONION = `${'a2'.repeat(28)}.onion`;
const RELAY_NAME = 'relay.foldbase.test';   // resolves nowhere real: only the stand-in (and the spy's pretend hosts) know it
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-tor-'));
const closers = [], children = new Set();
test.after(async () => { for (const c of children) c.kill('SIGKILL'); for (const c of closers.reverse()) await c(); fs.rmSync(temp, { recursive: true, force: true }); });

// this test process reaches the stand-in names by their servers on this machine, as an ordinary member with a working DNS would
const pretend = new Map();
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => { if (typeof input === 'string') { const u = new URL(input); if (pretend.has(u.hostname)) { u.hostname = '127.0.0.1'; return realFetch(u.href, init); } } return realFetch(input, init); };

const listen = async (server) => { await new Promise((r) => server.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => { server.closeAllConnections?.(); server.close(r); })); return server.address().port; };
const standin = async (names = {}, opts) => { const s = await socksStandin(opts); for (const [n, p] of Object.entries(names)) s.names.set(n, p); closers.push(() => s.close().catch(() => {})); return s; };
const freePort = async () => { const s = net.createServer(); await new Promise((r) => s.listen(0, '127.0.0.1', r)); const p = s.address().port; await new Promise((r) => s.close(r)); return p; };
const records = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const until = async (what, ok, ms = 30_000) => { const end = Date.now() + ms; for (;;) { const v = await ok(); if (v) return v; if (Date.now() > end) throw new Error(`waited too long: ${what}`); await new Promise((r) => setTimeout(r, 100)); } };

let probes = 0;
/** run tor-probe.mjs under the guard -> { results, left: what the spy saw leave } */
async function probe(mode, socks, what, plan = {}, env = {}) {
  const file = path.join(temp, `probe-${++probes}.spy`);
  const child = spawn(process.execPath, ['--import', SPY, path.join(here, 'tor-probe.mjs'), mode, String(socks), what, JSON.stringify(plan)], { env: { ...process.env, TOR_SPY_LOG: file, FAKE_HOSTS: `${RELAY_NAME}=127.0.0.1,web.foldbase.test=127.0.0.1,mail.foldbase.test=127.0.0.1`, NODE_NO_WARNINGS: '1', ...env } });
  children.add(child);
  let out = '', err = '';
  child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { err += d; });
  const code = await new Promise((r) => child.on('close', r));
  children.delete(child);
  assert.equal(code, 0, `the probe stopped (${code}): ${err}\n${out}`);
  return { results: JSON.parse(out.trim().split('\n').at(-1)), left: records(file) };
}

/** a headless node, running. `spied`: with the spy under it. */
function headless(name, args = [], { spied = true } = {}) {
  const dir = path.join(temp, name), file = path.join(temp, `${name}.spy`);
  fs.rmSync(file, { force: true });
  const child = spawn(process.execPath, [...(spied ? ['--import', SPY] : []), path.join(app, 'headless.mjs'), '--dir', dir, '--passphrase', 'test-passphrase', '--syncMs', '300', ...args],
    { env: { ...process.env, TOR_SPY_LOG: file, FAKE_HOSTS: `${RELAY_NAME}=127.0.0.1`, NODE_NO_WARNINGS: '1' } });
  children.add(child);
  const node = { dir, out: '', err: '', code: undefined, left: () => records(file) };
  node.lines = () => node.out.split('\n').slice(0, -1).map((l) => JSON.parse(l));
  child.stdout.on('data', (d) => { node.out += d; }); child.stderr.on('data', (d) => { node.err += d; });
  node.exited = new Promise((r) => child.on('close', (code) => { node.code = code; children.delete(child); r(code); }));
  const alive = () => { if (node.code !== undefined) throw new Error(`${name} stopped (${node.code}): ${node.err}${node.out}`); };
  node.line = (what, ok) => until(`${name}: ${what}`, () => { const l = node.lines().find(ok); if (!l) alive(); return l; });
  node.says = (what, text) => until(`${name}: ${what}`, () => { const m = node.err.includes(text); if (!m) alive(); return m; });
  node.stop = async () => { child.kill('SIGTERM'); await node.exited; };
  return node;
}

/** what a stopped node's own directory holds, read without letting it reach anything */
const nothing = () => ({ list: async () => [], get: async () => null, putNew: async () => { throw new Error('not in this test'); } });
async function held(node) {
  const s = await openSpace({ name: 'eodb', backend: fsBackend(path.join(node.dir, 'store')), blobBackend: fsBackend(path.join(node.dir, 'blobs')), cells, passphrase: 'test-passphrase', autosync: false, adapters: { relay: nothing } });
  const names = s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
  s.close();
  return names;
}

test('1. the command line: what is understood, what stops the node, and what is kept', () => {
  assert.deepEqual(torFlags(['--dir', 'x', '--note', 'hello']), { mode: null, socks: null });
  assert.equal(torFlags(['--tor']).mode, 'use');
  assert.equal(torFlags(['--tor', '--worker']).mode, 'use');
  assert.equal(torFlags(['--tor', 'only']).mode, 'only');
  assert.equal(torFlags(['--tor-only', '--tor-only']).mode, 'only');
  assert.equal(torFlags(['--tor', 'off']).mode, 'off');
  assert.deepEqual(torFlags(['--tor-only', '--tor-socks', '127.0.0.1:9150']), { mode: 'only', socks: '127.0.0.1:9150' });
  // anything that was meant to ask for Tor and is not understood stops the node: it never runs without
  for (const argv of [['--toronly'], ['--tor_only'], ['--only-tor'], ['--use-tor'], ['--onion'], ['-tor-only'], ['—tor-only'], ['--Tor-Only'], ['--tor=only'], ['--tor', 'yes'], ['--tor-only', 'please'], ['--tor-socks'], ['--tor', '--tor-only'], ['--tor-only', '--tor', 'off']])
    assert.throws(() => torFlags(argv), /nothing was started|Nothing was started/, argv.join(' '));

  assert.deepEqual(parseSocks('127.0.0.1:9050'), { host: '127.0.0.1', port: 9050 });
  assert.deepEqual(parseSocks('localhost:9150'), { host: '127.0.0.1', port: 9150 });
  assert.deepEqual(parseSocks('[::1]:9050'), { host: '::1', port: 9050 });
  for (const bad of ['9050', 'tor.example.org:9050', '10.0.0.1:9050', '0.0.0.0:9050', '127.0.0.1:0', '127.0.0.1:99999']) assert.throws(() => parseSocks(bad), /this computer/, bad);

  const dir = path.join(temp, 'choice'), file = path.join(dir, 'tor.json');
  assert.equal(torChoice([], dir).mode, null);
  assert.ok(!fs.existsSync(dir), 'with no Tor asked for, nothing is written');
  assert.throws(() => torChoice(['--tor-socks', '127.0.0.1:9150'], dir), /goes with/);
  const c1 = torChoice(['--tor-only'], dir); assert.deepEqual({ mode: c1.mode, socks: c1.socks, was: c1.was }, { mode: 'only', socks: '127.0.0.1:9050', was: null });
  assert.equal(c1.user, 'foldbase', 'a sign-in for this install alone'); assert.match(c1.pass, /^[0-9a-f]{32}$/, '32 hex chars of isolation');
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).pass === c1.pass, 'kept in tor.json');
  const c2 = torChoice([], dir); assert.deepEqual({ mode: c2.mode, socks: c2.socks, was: c2.was }, { mode: 'only', socks: '127.0.0.1:9050', was: 'only' }, 'a later start without the flag is still Tor only');
  assert.equal(c2.pass, c1.pass, 'the sign-in is stable: same isolation domain');
  assert.equal(torChoice(['--tor-socks', '127.0.0.1:9150'], dir).mode, 'only');
  const sc = savedChoice(dir); assert.deepEqual({ mode: sc.mode, socks: sc.socks }, { mode: 'only', socks: '127.0.0.1:9150' }); assert.equal(sc.user, 'foldbase'); assert.match(sc.pass, /^[0-9a-f]{32}$/);
  fs.writeFileSync(file, '{"mode":"onl');
  assert.throws(() => torChoice([], dir), /cannot be read/, 'a choice that cannot be read is never taken for none');
  assert.equal(torChoice(['--tor'], dir).mode, 'use', 'saying it again replaces it');
  assert.deepEqual(torChoice(['--tor', 'off'], dir), { mode: null, socks: null, user: null, pass: null, was: 'use' });
  assert.ok(!fs.existsSync(file));
});

test('2. route policy: a .onion route only on a node that can use Tor, and it opens no way to a private address', () => {
  const onion = `relay:http://${ONION}`;
  assert.equal(vetRoute(onion, { origin: 'log', onion: true }).ok, true);
  assert.equal(vetRoute(onion, { origin: 'link', onion: true }).ok, true);
  assert.equal(vetRoute(`mailbox:http://${ONION}#tok`, { origin: 'log', onion: true }).ok, true);
  for (const origin of ['log', 'link']) for (const u of [onion, `mailbox:http://${ONION}#tok`, `lora:http://${ONION}`, `relay:https://${ONION.toUpperCase()}`, `relay:http://${ONION}.`, `relay:http://x%2Eonion`, `direct:tcp://${ONION}:8854`])
    assert.match(vetRoute(u, { origin, onion: false }).why || '', /needs Tor/, `${origin} ${u}`);
  assert.equal(vetRoute(onion, { origin: 'log' }).ok, true, 'the page says nothing, and a browser decides what it can reach, as before');
  for (const u of ['relay:http://127.0.0.1:8853', 'relay:http://192.168.1.4', 'relay:http://localhost', 'relay:http://169.254.169.254', 'relay:http://[::1]', 'relay:http://nas.local', `relay:http://user:pw@${ONION}`, 'relay:http://short.onion'])
    assert.equal(vetRoute(u, { origin: 'log', onion: true }).ok, false, u);

  const only = { onion: true, torOnly: true }, none = { onion: false, torOnly: false }, both = { onion: true, torOnly: false };
  for (const u of ['relay:https://relay.example.org', onion, 'mailbox:https://m.example.org#t', 'lora:https://g.example.org', 'outlook:common/00000000-0000-0000-0000-000000000000', 'jmap:api.fastmail.com', 'filen:foldbase', 'file:by-hand']) assert.equal(unreachableHere(u, only), null, u);   // mail routes are web requests too
  for (const u of [`direct:tcp://203.0.113.9:8854`, `direct:tcp://${ONION}:1`, 'webrtc:peers', 'nearby:', 'nostr:wss://relay.example.org', `reticulum:${'ab'.repeat(16)}`, `lxmf:${'ab'.repeat(16)}?tag=${'cd'.repeat(16)}`, 'carrier-pigeon:loft', 'relay:http://127.0.0.1:8853', 'relay:http://192.168.1.4', 'mailbox:http://nas#t', 'relay:http://[fd00::1]'])
    assert.match(unreachableHere(u, only) || '', /^Tor only:/, u);
  assert.match(unreachableHere(onion, none), /needs Tor/);
  for (const u of ['relay:http://127.0.0.1:8853', 'direct:tcp://10.0.0.1:1', 'webrtc:peers']) { assert.equal(unreachableHere(u, none), null, u); assert.equal(unreachableHere(u, both), null, u); assert.equal(unreachableHere(u, undefined), null, u); }
});

test('3. what a node can reach is the running program\'s word: the log narrows nothing and widens nothing', async () => {
  const relay = await startRelay({ port: 0 }); closers.push(() => relay.close());
  pretend.set(RELAY_NAME, true); pretend.set(ONION, true);
  let hits = 0; const bait = await listen(net.createServer((s) => { hits++; s.destroy(); })), linked = await freePort();
  const port = new URL(relay.url).port, routes = [`relay:http://${RELAY_NAME}:${port}`];
  const mk = (extra) => openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra }).then((s) => { closers.push(() => s.close()); return s; });
  const why = (s, uri) => String((s.network().routes.find((r) => r.uri === uri) || {}).error || '');

  const A = await mk({ reach: { onion: false, torOnly: false } });
  A.append('ws+', { id: 'w1', name: 'x' });
  const link = await A.share({ routes: [...routes, `direct:tcp://127.0.0.1:${linked}`] });
  let met = 0;
  const T = await mk({ join: link, reach: { onion: true, torOnly: true }, live: async () => { met++; return []; }, rtc: {}, adapters: { direct: () => { throw new Error('a Tor only node dialed a direct route'); } } });
  const announced = [`relay:http://127.0.0.1:${bait}`, 'relay:http://192.168.1.4', `direct:tcp://203.0.113.9:1`, 'webrtc:peers', `relay:http://${ONION}:${port}`];
  for (const u of announced) A.announceRoute(u);
  await A.settle(); await A.syncOnce(); await T.syncOnce(); await T.syncOnce(); await A.syncOnce();

  assert.ok(T.view().some((e) => e.op === 'ws+'), 'the Tor only node has the space, through the relay both reach');
  assert.match(why(T, `direct:tcp://127.0.0.1:${linked}`), /refused: Tor only/, 'a link route is refused too');
  assert.match(why(T, `relay:http://127.0.0.1:${bait}`), /refused:/);
  assert.match(why(T, 'relay:http://192.168.1.4'), /refused:/);
  assert.match(why(T, `direct:tcp://203.0.113.9:1`), /refused:/);
  assert.equal(why(T, `relay:http://${ONION}:${port}`), '', 'a Tor node takes the owner\'s .onion route');
  assert.match(why(A, `relay:http://${ONION}:${port}`), /needs Tor/, 'a node without Tor does not');
  assert.equal(met, 0, 'nearby devices are not even looked for');
  assert.equal(T.directOn, false);
  await assert.rejects(T.setDirect(true), /Tor only/);
  assert.equal(hits, 0);
  pretend.delete(ONION);
});

test('4. Tor only: every way out is refused, and nothing gets as far as the network', async () => {
  let tcpHits = 0, udpHits = 0;
  const tcp = await listen(net.createServer((s) => { tcpHits++; s.destroy(); }));
  const sock = dgram.createSocket('udp4'); sock.on('message', () => { udpHits++; }); await new Promise((r) => sock.bind(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => sock.close(r)));
  const proxy = await standin({ [RELAY_NAME]: tcp });
  const { results, left } = await probe('only', proxy.port, 'direct', { tcp, udp: sock.address().port, name: RELAY_NAME });
  assert.ok(Object.keys(results).length > 35);
  for (const [what, r] of Object.entries(results)) { assert.equal(r.ok, false, `${what} was not refused`); assert.match(r.error, /Tor only/, `${what}: ${r.error}`); }
  assert.deepEqual(left, [], 'nothing reached a socket, a look-up, UDP or a program');
  assert.equal(proxy.asked.length, 0);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(tcpHits, 0); assert.equal(udpHits, 0);
});

test('5. Tor only: what cannot go through Tor is refused by name', async () => {
  let hits = 0; const tcp = await listen(net.createServer((s) => { hits++; s.destroy(); }));
  const proxy = await standin({ [RELAY_NAME]: tcp, [ONION]: tcp });
  const { results, left } = await probe('only', proxy.port, 'features', { tcp, onion: ONION });
  for (const [what, r] of Object.entries(results)) {
    assert.equal(r.ok, false, `${what} was not refused`);
    assert.match(r.error, /Tor only|Tor cannot reach it/, `${what}: ${r.error}`);
  }
  assert.match(results.reticulum.error, /Reticulum/); assert.match(results['lxmf bot'].error, /LXMF bot/); assert.match(results.direct.error, /direct connection/);
  assert.deepEqual(left, []); assert.equal(proxy.asked.length, 0); assert.equal(hits, 0);
});

const site = () => (q, r) => {
  const body = [];
  q.on('data', (d) => body.push(d));
  q.on('end', () => {
    const go = (code, to) => { r.writeHead(code, { location: to }); r.end(); };
    const p = new URL(q.url, 'http://x').pathname;
    if (p === '/echo') { r.writeHead(200, { 'content-type': 'application/json' }); return r.end(JSON.stringify({ method: q.method, body: Buffer.concat(body).toString(), headers: q.headers })); }
    if (p === '/found') return go(302, '/hello');
    if (p === '/see-other') return go(303, '/echo');
    if (p === '/keep') return go(307, '/echo');
    if (p === '/away') return go(307, 'http://other.foldbase.test/echo');
    if (p === '/inward') return go(302, 'http://127.0.0.1:1/hello');
    if (p === '/cookies') { r.writeHead(200, { 'set-cookie': ['a=1', 'b=2'] }); return r.end(); }
    if (p === '/empty') { r.writeHead(204); return r.end(); }
    if (p === '/gzip') { r.writeHead(200, { 'content-encoding': 'gzip' }); return r.end(zlib.gzipSync('squeezed '.repeat(100))); }
    if (p === '/hang') return undefined;
    r.writeHead(p === '/hello' ? 200 : 404, { 'content-type': 'text/plain' }); return r.end(p === '/hello' ? 'hello' : 'no');
  });
};

test('6. Tor only: fetch goes through the SOCKS port, by name, and behaves as fetch does', async () => {
  const web = await listen(http.createServer(site()));
  const proxy = await standin({ 'web.foldbase.test': web, 'other.foldbase.test': web });
  const at = 'http://web.foldbase.test', post = (extra = {}) => ({ method: 'POST', body: 'carried', ...extra });
  const { results, left } = await probe('only', proxy.port, 'web', { cases: {
    get: { url: `${at}/hello?q=1` }, put: { url: `${at}/echo`, init: { method: 'PUT', body: 'bytes', headers: { 'x-mine': 'kept' } } }, post: { url: `${at}/echo`, init: post() },
    found: { url: `${at}/found` }, manual: { url: `${at}/found`, init: { redirect: 'manual' } }, error: { url: `${at}/found`, init: { redirect: 'error' } },
    seeOther: { url: `${at}/see-other`, init: post() }, keep: { url: `${at}/keep`, init: post({ headers: { authorization: 'Bearer one' } }) },
    away: { url: `${at}/away`, init: post({ headers: { authorization: 'Bearer one', 'x-mine': 'kept' } }) },
    cookies: { url: `${at}/cookies` }, empty: { url: `${at}/empty` }, head: { url: `${at}/hello`, init: { method: 'HEAD' } }, gzip: { url: `${at}/gzip` }, missing: { url: `${at}/nothing-here` },
    hang: { url: `${at}/hang`, abortAfter: 400 }, inward: { url: `${at}/inward` }, nowhere: { url: 'http://nowhere.foldbase.test/' }, words: { url: 'data:text/plain,kept%20here' },
  } });
  const v = (k) => { assert.ok(results[k].ok, `${k}: ${results[k].error}`); return results[k].value; };
  const echoed = (k) => JSON.parse(v(k).text);
  assert.equal(v('get').text, 'hello'); assert.equal(v('get').status, 200); assert.equal(v('get').url, `${at}/hello?q=1`);
  assert.equal(echoed('put').body, 'bytes'); assert.equal(echoed('put').headers['x-mine'], 'kept'); assert.equal(echoed('put').headers.host, 'web.foldbase.test'); assert.equal(echoed('put').headers['content-length'], '5');
  assert.match(echoed('post').headers['content-type'], /^text\/plain/);
  assert.equal(v('found').text, 'hello'); assert.equal(v('found').redirected, true); assert.equal(v('found').url, `${at}/hello`);
  assert.equal(v('manual').status, 302); assert.equal(v('manual').headers.location, '/hello');
  assert.equal(results.error.ok, false); assert.equal(results.error.name, 'TypeError');
  assert.deepEqual([echoed('seeOther').method, echoed('seeOther').body], ['GET', '']);
  assert.deepEqual([echoed('keep').method, echoed('keep').body, echoed('keep').headers.authorization], ['POST', 'carried', 'Bearer one']);
  assert.deepEqual([echoed('away').headers.authorization, echoed('away').headers['x-mine'], echoed('away').headers.host], [undefined, 'kept', 'other.foldbase.test'], 'a sign-in does not follow to another site');
  assert.deepEqual(v('cookies').cookies, ['a=1', 'b=2']);
  assert.deepEqual([v('empty').status, v('empty').text], [204, '']);
  assert.equal(v('head').text, '');
  assert.equal(v('gzip').text, 'squeezed '.repeat(100));
  assert.equal(v('missing').status, 404);
  assert.equal(results.hang.name, 'AbortError');
  assert.match(results.inward.error, /Tor cannot reach it/, 'a redirect to this machine is not followed');
  assert.match(results.nowhere.error, /could not reach nowhere\.foldbase\.test/); assert.equal(results.nowhere.name, 'TypeError');
  assert.equal(v('words').text, 'kept here');
  assert.ok(proxy.asked.length > 15 && proxy.asked.every((a) => a.atyp === 3 && a.host.endsWith('.foldbase.test') && a.port === 80), 'the port is given names, for it to look up');
  assert.deepEqual([...new Set(left.map((x) => JSON.stringify(x)))], [JSON.stringify({ tcp: `127.0.0.1:${proxy.port}` })], 'the only thing that left was the connection to the SOCKS port: no look-up here');
});

const haveOpenssl = spawnSync('openssl', ['version']).status === 0;
test('7. https and mail over TLS through Tor check the certificate against the name asked for', { skip: haveOpenssl ? false : 'openssl is needed to make a certificate' }, async () => {
  const key = path.join(temp, 'key.pem'), cert = path.join(temp, 'cert.pem');
  const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=foldbase-test', '-addext', 'subjectAltName=DNS:web.foldbase.test,DNS:mail.foldbase.test']);
  assert.equal(made.status, 0, String(made.stderr));
  const files = { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  const secure = await listen(https.createServer(files, site()));
  const imap = await listen(tls.createServer(files, (s) => { s.on('error', () => {}); s.write('* OK fake\r\n'); s.on('data', (d) => { for (const l of String(d).split('\r\n').filter(Boolean)) { const [tag, cmd] = l.split(' '); s.write(cmd === 'LOGOUT' ? `${tag} OK\r\n` : `${tag} OK done\r\n`); } }); }));
  // mail sent on port 587: plain at first, then TLS on the same connection (STARTTLS), here through Tor
  let signedIn = 0;
  const submission = await listen(net.createServer((plain) => {
    plain.on('error', () => {}); plain.write('220 fake\r\n');
    const talk = (s, secureNow) => { let ask = 0; const on = (d) => { for (const l of String(d).split('\r\n').filter(Boolean)) {
      if (!secureNow && l === 'STARTTLS') { s.removeListener('data', on); s.write('220 go\r\n'); const t = new tls.TLSSocket(s, { isServer: true, ...files }); t.on('error', () => {}); return talk(t, true); }
      if (ask) { if (!--ask) signedIn += secureNow ? 1 : 100; s.write(ask ? '334 next\r\n' : '235 ok\r\n'); } else if (l === 'AUTH LOGIN') { ask = 2; s.write('334 who\r\n'); } else s.write('250 ok\r\n');
    } return undefined; }; s.on('data', on); };
    talk(plain, false);
  }));
  const proxy = await standin({ 'web.foldbase.test': secure, 'wrong.foldbase.test': secure, 'mail.foldbase.test': imap, 'submit.foldbase.test': submission });
  const submit = await standin({ 'mail.foldbase.test': submission });
  const trusted = { NODE_EXTRA_CA_CERTS: cert };
  const { results } = await probe('only', proxy.port, 'web', { cases: { good: { url: 'https://web.foldbase.test/hello' }, wrong: { url: 'https://wrong.foldbase.test/hello' } } }, trusted);
  assert.equal(results.good.value.text, 'hello', results.good.error);
  assert.equal(results.wrong.ok, false); assert.match(results.wrong.error, /altnames|certificate/);
  const unknown = await probe('only', proxy.port, 'web', { cases: { good: { url: 'https://web.foldbase.test/hello' } } });
  assert.match(unknown.results.good.error, /self.signed|certificate/, 'a certificate no one vouches for is refused');
  const mail = await probe('only', proxy.port, 'mail', { host: 'nowhere.foldbase.test', smtp: 25, imap: 143, tlsHost: 'mail.foldbase.test', tlsPort: 993 }, trusted);
  assert.equal(mail.results['imap over TLS'].ok, true, mail.results['imap over TLS'].error);
  const started = await probe('only', submit.port, 'submission', { host: 'mail.foldbase.test' }, trusted);
  assert.equal(started.results.starttls.ok, true, started.results.starttls.error);
  assert.equal(signedIn, 1, 'the password went only after TLS had started');
});

const fakeMail = async () => {
  const box = [];
  const lines = (sock, onLine) => { let b = ''; sock.on('error', () => {}); sock.on('data', (d) => { b += d.toString('latin1'); let i; while ((i = b.indexOf('\r\n')) >= 0) { const l = b.slice(0, i); b = b.slice(i + 2); onLine(l); } }); };
  const smtp = await listen(net.createServer((sock) => {
    sock.write('220 fake\r\n'); let data = null, ask = 0;
    lines(sock, (l) => {
      if (data) { if (l === '.') { box.push(data.join('\n')); data = null; sock.write('250 queued\r\n'); } else data.push(l); return; }
      if (ask) { sock.write(--ask ? '334 next\r\n' : '235 ok\r\n'); return; }
      if (l.startsWith('EHLO')) sock.write('250 fake\r\n'); else if (l === 'AUTH LOGIN') { ask = 2; sock.write('334 who\r\n'); } else if (l === 'DATA') { data = []; sock.write('354 go\r\n'); } else if (l === 'QUIT') sock.end('221 bye\r\n'); else sock.write('250 ok\r\n');
    });
  }));
  const imap = await listen(net.createServer((sock) => {
    sock.write('* OK fake imap\r\n');
    lines(sock, (l) => { const [tag, cmd] = l.split(' '); sock.write(cmd === 'UID' ? `* SEARCH\r\n${tag} OK\r\n` : cmd === 'SELECT' ? `* OK [UIDVALIDITY 7] ok\r\n${tag} OK\r\n` : `${tag} OK\r\n`); });
  }));
  return { box, smtp, imap };
};

test('8. Tor only: mail and web links go through Tor', async () => {
  const web = await listen(http.createServer(site()));
  const mail = await fakeMail();
  // the mail server's greeting arrives in the same packet as the SOCKS answer: it must not be lost
  const post = await standin({ 'mail.foldbase.test': mail.smtp }, { glue: true });
  const sent = await probe('only', post.port, 'mail', { host: 'mail.foldbase.test', smtp: 25, imap: 143 });
  assert.equal(sent.results.smtp.value.accepted, true, sent.results.smtp.error);
  assert.match(mail.box[0], /Subject: over tor/);
  const fetchBox = await standin({ 'mail.foldbase.test': mail.imap }, { glue: true });
  const got = await probe('only', fetchBox.port, 'mail', { host: 'mail.foldbase.test', smtp: 25, imap: 143 });
  assert.deepEqual(got.results.imap.value, { uidValidity: 7, messages: [] }, got.results.imap.error);
  const proxy = await standin({ 'web.foldbase.test': web });
  const link = await probe('only', proxy.port, 'ingest', { urls: { page: 'http://web.foldbase.test/found', inside: 'http://127.0.0.1:1/', lan: 'http://router.local/' } });
  assert.deepEqual(link.results.page.value, { text: 'hello', url: 'http://web.foldbase.test/hello' }, link.results.page.error);
  assert.match(link.results.inside.error, /private network/); assert.match(link.results.lan.error, /private network/);
  for (const x of [...sent.left, ...got.left, ...link.left]) assert.ok(x.tcp && [post.port, fetchBox.port, proxy.port].includes(Number(x.tcp.split(':')[1])), `left the process: ${JSON.stringify(x)}`);
});

test('9. with Tor down nothing is sent anywhere', async () => {
  let hits = 0; const bait = await listen(net.createServer((s) => { hits++; s.destroy(); }));
  const down = await freePort();
  const web = await probe('only', down, 'web', { cases: { get: { url: `http://${RELAY_NAME}:${bait}/hello` }, put: { url: `https://${RELAY_NAME}:${bait}/o/x`, init: { method: 'PUT', body: 'sealed' } }, onion: { url: `http://${ONION}/` } } });
  const mail = await probe('only', down, 'mail', { host: 'mail.foldbase.test', smtp: bait, imap: bait });
  const link = await probe('only', down, 'ingest', { urls: { page: `http://web.foldbase.test:${bait}/` } });
  const all = [...Object.values(web.results), ...Object.values(mail.results), ...Object.values(link.results)];
  for (const r of all) { assert.equal(r.ok, false); assert.match(r.error, /Tor is not answering/); }
  assert.deepEqual([...new Set([...web.left, ...mail.left, ...link.left].map((x) => JSON.stringify(x)))], [JSON.stringify({ tcp: `127.0.0.1:${down}` })]);
  assert.equal(hits, 0);
});

test('10. can use Tor: .onion goes through the SOCKS port, and everything else is as before', async () => {
  const web = await listen(http.createServer(site()));
  const proxy = await standin({ [ONION]: web });
  const { results, left } = await probe('use', proxy.port, 'web', { cases: {
    onion: { url: `http://${ONION}/hello` }, plain: { url: `http://web.foldbase.test:${web}/hello` }, here: { url: `http://127.0.0.1:${web}/hello` },
  } });
  for (const k of ['onion', 'plain', 'here']) assert.equal(results[k].value?.text, 'hello', `${k}: ${results[k].error}`);
  assert.deepEqual(proxy.asked.map((a) => [a.atyp, a.host]), [[3, ONION]], 'only the .onion request used the port');
  assert.ok(left.some((x) => x.lookup === 'web.foldbase.test'), 'other names are looked up here, as before');
  assert.ok(left.some((x) => x.tcp === `127.0.0.1:${web}` || x.tcp === `web.foldbase.test:${web}`), 'and dialed directly, as before');
  assert.ok(!left.some((x) => JSON.stringify(x).includes('.onion')), 'no .onion name was looked up or dialed from here');

  // the ways that would ask this network for a .onion name are shut, and the rest are open
  const { results: other } = await probe('use', proxy.port, 'direct', { tcp: web, udp: 9, name: ONION });
  for (const what of ['net.connect by name', 'http.get by name', 'dns.lookup', 'dns.promises.lookup', 'dns/promises resolve4', 'new Resolver()']) assert.match(other[what].error || '', /\.onion address/, what);
  for (const what of ['net.connect', 'http.get', 'spawn', 'execSync', 'listen (net)', 'dgram.createSocket']) assert.equal(other[what].ok, true, `${what}: ${other[what].error}`);

  const store = new Map(); const peer = await tcpServer({ port: 0 }, (ch) => directServer(ch, store)); closers.push(() => peer.close());
  const link = await standin({ [ONION]: peer.port });
  const direct = await probe('use', link.port, 'channel', { onion: ONION, tcp: 8854 });
  assert.deepEqual(direct.results['direct to an onion'].value, ['x/1'], direct.results['direct to an onion'].error);
  assert.deepEqual(link.asked.map((a) => [a.atyp, a.host, a.port]), [[3, ONION, 8854]]);

  const away = await listen(http.createServer((q, r) => { r.writeHead(302, { location: 'http://web.foldbase.test/hello' }); r.end(); }));
  const redirecting = await standin({ [ONION]: away });
  const ingest = await probe('use', redirecting.port, 'ingest', { urls: { page: `http://${ONION}/x` } });
  assert.match(ingest.results.page.error, /pointed to the ordinary web/);
  assert.ok(!ingest.left.some((x) => x.lookup), 'the site it pointed to was not even looked up');
});

test('11. a Tor only node, an ordinary node and a Tor only guest sync through one relay', async () => {
  const relay = await startRelay({ port: 0 }); closers.push(() => relay.close());
  const port = Number(new URL(relay.url).port), route = `relay:http://${RELAY_NAME}:${port}`;
  const proxy = await standin({ [RELAY_NAME]: port });
  const tor = ['--tor-only', '--tor-socks', `127.0.0.1:${proxy.port}`];
  const founder = headless('founder', [...tor, '--routes', route, '--note', 'from the tor founder']);
  const { link } = await founder.line('the link', (l) => l.link);
  assert.deepEqual(founder.lines()[0], { tor: 'only', socks: `127.0.0.1:${proxy.port}` });
  const ordinary = headless('ordinary', ['--join', link, '--note', 'from the ordinary node']);
  const guest = headless('guest', [...tor, '--join', link, '--note', 'from the tor guest']);
  await ordinary.line('joined', (l) => l.role === 'guest'); await guest.line('joined', (l) => l.role === 'guest');

  const all = ['from the tor founder', 'from the ordinary node', 'from the tor guest'];
  const watcher = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, join: link }); closers.push(() => watcher.close());
  await until('all three notes at the relay', async () => { await watcher.syncOnce(); const names = watcher.view().filter((e) => e.op === 'ws+').map((e) => e.body.name); return all.every((n) => names.includes(n)); });
  const since = Date.now();
  for (const n of [founder, ordinary, guest]) await until('two more passes, or time for them: a node that its relay tells of news makes fewer (relay-push.mjs)', () => Date.now() - since > 6000 || new Set(n.lines().filter((l) => l.last > since).map((l) => l.last)).size >= 2);
  for (const n of [founder, ordinary, guest]) await n.stop();
  for (const n of [founder, ordinary, guest]) { const names = await held(n); for (const want of all) assert.ok(names.includes(want), `${path.basename(n.dir)} has "${want}": ${names}`); }

  const torLeft = [...founder.left(), ...guest.left()];
  assert.ok(torLeft.length > 5);
  assert.deepEqual([...new Set(torLeft.map((x) => JSON.stringify(x)))], [JSON.stringify({ tcp: `127.0.0.1:${proxy.port}` })], 'the Tor only nodes reached the SOCKS port and nothing else, with no look-up');
  assert.ok(proxy.asked.length > 5 && proxy.asked.every((a) => a.atyp === 3 && a.host === RELAY_NAME && a.port === port));

  // without any Tor option: no Tor line, nothing kept, names looked up here and dialed directly, as before
  assert.ok(!ordinary.lines().some((l) => 'tor' in l || 'refused' in l || 'why' in l), ordinary.out);
  assert.ok(!fs.existsSync(path.join(ordinary.dir, 'tor.json')));
  assert.ok(ordinary.left().some((x) => x.lookup === RELAY_NAME));
  assert.ok(ordinary.left().some((x) => x.tcp === `${RELAY_NAME}:${port}`));
  assert.ok(!ordinary.left().some((x) => x.tcp === `127.0.0.1:${proxy.port}`));
});

test('12. while Tor is down a node waits and sends nothing; when Tor is back it goes on', async () => {
  const relay = await startRelay({ port: 0 }); closers.push(() => relay.close());
  let requests = 0; relay.server.on('request', () => requests++);
  const port = Number(new URL(relay.url).port), route = `relay:http://${RELAY_NAME}:${port}`;
  pretend.set(RELAY_NAME, true);
  const kept = { backend: B.memoryBackend(), blobBackend: B.memoryBackend() };
  const maker = await openSpace({ name: 'eodb', ...kept, cells, autosync: false }); closers.push(() => maker.close());
  maker.append('ws+', { id: 'w1', name: 'made before' });
  const link = await maker.share({ routes: [route] }); await maker.settle(); await maker.syncOnce();
  maker.close();   // sharing keeps a space syncing: only the waiting node is to be heard from now
  const before = requests, socks = await freePort();
  const waiting = headless('waiting', ['--tor-only', '--tor-socks', `127.0.0.1:${socks}`, '--join', link]);
  await until('it said it is waiting, twice', () => (waiting.err.match(/waiting:/g) || []).length >= 2);
  assert.match(waiting.err, /every route failed/);
  assert.equal(waiting.code, undefined, 'it did not give up');
  assert.equal(requests, before, 'the relay heard nothing');
  assert.deepEqual([...new Set(waiting.left().map((x) => JSON.stringify(x)))], [JSON.stringify({ tcp: `127.0.0.1:${socks}` })]);

  const proxy = await standin({ [RELAY_NAME]: port }, { port: socks });
  await waiting.line('joined once Tor was back', (l) => l.role === 'guest');
  await proxy.close();
  await waiting.line('it says why it is waiting', (l) => (l.why || []).some((w) => w.includes('Tor is not answering')));
  const quiet = requests;
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(requests, quiet, 'with Tor gone again, nothing reaches the relay');
  assert.equal(waiting.code, undefined);
  await waiting.stop();
  assert.ok((await held(waiting)).includes('made before'));
  assert.deepEqual([...new Set(waiting.left().map((x) => JSON.stringify(x)))], [JSON.stringify({ tcp: `127.0.0.1:${socks}` })]);

  // a link the space asks it to fetch waits too: tried while Tor is down it would be recorded as failed, and never tried again
  const web = await listen(http.createServer(site()));
  const ask = await openSpace({ name: 'eodb', ...kept, cells, autosync: false }); closers.push(() => ask.close());   // the owner's own device: a helper fetches for nobody else
  const way = await standin({ [RELAY_NAME]: port, 'web.foldbase.test': web }, { port: socks });
  const catchUp = headless('waiting'); await catchUp.line('running', (l) => l.role); await catchUp.stop();
  ask.append('url-in+', { id: 'u1', url: 'http://web.foldbase.test/hello', ws: 'w1' }); await ask.settle(); await ask.syncOnce();
  const fetched = headless('waiting'); await fetched.line('running', (l) => l.role);
  await until('the node has the request', () => new Set(fetched.lines().filter((l) => l.last).map((l) => l.last)).size >= 2);
  await way.close();
  const down = headless('waiting', ['--pim', '--pim-ms', '200']);
  await down.line('running', (l) => l.role);
  await new Promise((r) => setTimeout(r, 1500));
  assert.ok(!down.lines().some((l) => l.pim), `no pass runs while Tor is down: ${down.out}`);
  const back = await standin({ [RELAY_NAME]: port, 'web.foldbase.test': web }, { port: socks });
  await until('the link is fetched once Tor is back', async () => { await ask.syncOnce(); return ask.view().find((e) => e.op === 'pim-done+' && e.body.of === 'u1'); });
  assert.equal(ask.view().find((e) => e.op === 'pim-done+' && e.body.of === 'u1').body.ok, true, 'and succeeds: it was never recorded as failed');
  assert.ok(back.asked.some((a) => a.host === 'web.foldbase.test'));
  await down.stop();
  assert.ok([...fetched.left(), ...down.left()].every((x) => x.tcp === `127.0.0.1:${socks}`));
});

test('13. headless: refusals are said by name, the choice is kept, and the other tools will not open a Tor only directory', async () => {
  const proxy = await standin({});
  const socks = ['--tor-socks', `127.0.0.1:${proxy.port}`];
  const stops = async (args, why) => { const n = headless(`refused-${Math.random().toString(36).slice(2, 7)}`, args); assert.equal(await n.exited, 2, n.err + n.out); assert.match(n.err, why); assert.deepEqual(n.left(), []); assert.equal(n.out, ''); };
  await stops(['--tor-only', ...socks, '--routes', 'direct:tcp://203.0.113.9:8854'], /--routes direct:.*Tor only: a direct connection/s);
  await stops(['--tor-only', ...socks, '--routes', 'relay:http://192.168.1.2:8853'], /Tor cannot reach an address on this computer or this network/);
  await stops(['--tor-only', ...socks, '--routes', `reticulum:${'ab'.repeat(16)}`], /Reticulum/);
  await stops(['--tor-only', ...socks, '--lxmf-bot', '--bot-allow', 'ab'.repeat(16)], /--lxmf-bot: Tor only/);
  await stops(['--tor-only', ...socks, '--lxmf-bridge', '127.0.0.1:7772'], /--lxmf-bridge: Tor only/);
  await stops(['--tor_only', '--routes', 'relay:https://relay.example.org'], /not understood/);
  const other = spawnSync(process.execPath, [path.join(app, 'server.mjs'), '--dir', path.join(temp, 'srv'), '--passphrase', 'test-passphrase', '--tor-only', '--port', '0'], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(other.status, 2, other.stdout + other.stderr); assert.match(other.stderr, /server\.mjs has no Tor support/);

  const first = headless('kept', ['--tor-only', ...socks, '--routes', `relay:http://${RELAY_NAME}:1`]);
  await first.line('shared', (l) => l.link); await first.stop();
  const again = headless('kept', []);
  assert.deepEqual(await again.line('the first line', () => true), { tor: 'only', socks: `127.0.0.1:${proxy.port}` }, 'no flag, still Tor only');
  await again.line('running', (l) => l.role); await again.stop();
  assert.ok(again.left().every((x) => x.tcp === `127.0.0.1:${proxy.port}`));

  for (const [script, args] of [['server.mjs', ['--dir', first.dir, '--passphrase', 'test-passphrase', '--port', '0']], ['peek.mjs', [first.dir, 'test-passphrase']]]) {
    const r = spawnSync(process.execPath, [path.join(app, script), ...args], { encoding: 'utf8', timeout: 30_000 });
    assert.equal(r.status, 2, `${script}: ${r.stdout}${r.stderr}`); assert.match(r.stderr, /Tor only node/, script);
  }

  const off = headless('kept', ['--tor', 'off']);
  await off.line('running', (l) => l.role); await off.stop();
  assert.match(off.err, /was Tor only/); assert.ok(!off.lines().some((l) => l.tor)); assert.ok(!fs.existsSync(path.join(first.dir, 'tor.json')));
  fs.writeFileSync(path.join(first.dir, 'tor.json'), 'not json');
  const broken = headless('kept', []);
  assert.equal(await broken.exited, 2); assert.match(broken.err, /cannot be read/); assert.deepEqual(broken.left(), []);
});

test('14. one relay, two addresses: a --tor node given both carries between an ordinary member and a member who reaches only the .onion', async () => {
  const relay = await startRelay({ port: 0 }); closers.push(() => relay.close());
  const port = Number(new URL(relay.url).port), onion = `relay:http://${ONION}:${port}`, plain = `relay:http://${RELAY_NAME}:${port}`;
  const wide = await standin({ [ONION]: port }), narrow = await standin({ [ONION]: port });   // neither can reach the relay by its ordinary name
  const founder = headless('bridge', ['--tor', '--tor-socks', `127.0.0.1:${wide.port}`, '--routes', `${onion},${plain}`]);
  const { link } = await founder.line('the link', (l) => l.link);
  const ordinary = headless('bridge-ordinary', ['--join', link, '--note', 'from the ordinary member']);
  const hidden = headless('bridge-hidden', ['--tor-only', '--tor-socks', `127.0.0.1:${narrow.port}`, '--join', link, '--note', 'from the onion member']);
  await ordinary.line('joined', (l) => l.role === 'guest'); await hidden.line('joined', (l) => l.role === 'guest');
  assert.deepEqual(await ordinary.line('the .onion route refused, by name', (l) => l.refused), { refused: onion, why: 'a .onion address needs Tor, and this node does not use it' });
  const since = Date.now();
  for (const n of [founder, ordinary, hidden]) await until('four more passes, or time for them: a node that its relay tells of news makes fewer (relay-push.mjs)', () => Date.now() - since > 6000 || new Set(n.lines().filter((l) => l.last > since).map((l) => l.last)).size >= 4);
  for (const n of [founder, ordinary, hidden]) await n.stop();
  for (const n of [ordinary, hidden]) { const names = await held(n); for (const want of ['from the ordinary member', 'from the onion member']) assert.ok(names.includes(want), `${path.basename(n.dir)} has "${want}": ${names}`); }
  assert.ok(!JSON.stringify(ordinary.left()).includes('.onion'), 'the ordinary node never asked for the .onion name');
  assert.ok(hidden.left().every((x) => x.tcp === `127.0.0.1:${narrow.port}`));
});

test('15. behind an onion service the relay\'s bridges can be shut: EODB_NO_BRIDGES=1', async () => {
  const { server } = await import('../serve.mjs');
  const port = await listen(server);
  // what an onion visitor can send: it arrives from this machine and names whatever host it likes
  const ask = () => new Promise((res, rej) => http.get({ host: '127.0.0.1', port, path: '/mail/fetch', headers: { host: `127.0.0.1:${port}` } }, (r) => { r.resume(); res(r.statusCode); }).on('error', rej));
  const was = process.env.EODB_NO_BRIDGES;
  delete process.env.EODB_NO_BRIDGES;
  assert.notEqual(await ask(), 403, 'without it, a visitor like that reaches the bridge');
  process.env.EODB_NO_BRIDGES = '1';
  assert.equal(await ask(), 403);
  if (was === undefined) delete process.env.EODB_NO_BRIDGES; else process.env.EODB_NO_BRIDGES = was;
});
