// The Mac app, run on this Mac with a stand-in where Tor would be, and watched from outside (observe.mjs).
//   node --test desktop/test/*.test.mjs        (needs macOS 14 or later, Swift, and someone logged in: it opens a window, again and again)
// FOLDBASE_SHOTS=<folder> also saves pictures of the window.
// The last "control" test runs the same page with ordinary connections and expects to SEE it leak: without that, seeing nothing would prove nothing.
// With ordinary connections the app loads its two CDN libraries from the internet, as the web app does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { socks, webTarget, udpBait, deadPort } from './standin.mjs';
import { run, wipe, choose, killAll, modeFile, EXE, TEST_ID } from './observe.mjs';
import { startRelay } from '../../app/relay.mjs';
import { openSpace } from '../../app/engine.mjs';
import * as B from '../../app/vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), desktop = path.dirname(here), repo = path.dirname(desktop);
const skip = process.platform !== 'darwin' ? 'NOT RUN: macOS only' : spawnSync('swiftc', ['--version']).status !== 0 ? 'NOT RUN: no Swift compiler' : false;
const cells = JSON.parse(fs.readFileSync(path.join(repo, 'app', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const LAN = Object.values(os.networkInterfaces()).flat().find((a) => a && a.family === 'IPv4' && !a.internal)?.address || null;
const SHOTS = process.env.FOLDBASE_SHOTS || null;

let tmp, app, release, helper;
const closers = [];
test.before(() => {
  if (skip) return;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-mac-'));
  const build = (args, out) => execFileSync(path.join(desktop, 'build.sh'), args, { env: { ...process.env, DESKTOP_BUILD: out }, encoding: 'utf8', stdio: 'pipe' });
  build(['--test'], path.join(tmp, 'test'));
  build([], path.join(tmp, 'release'));
  app = path.join(tmp, 'test', 'Foldbase[Tor].app');
  release = path.join(tmp, 'release', 'Foldbase[Tor].app');
  helper = path.join(tmp, 'pids');
  execFileSync('swiftc', ['-O', path.join(here, 'pids.swift'), '-o', helper]);
  wipe();
});
test.after(async () => {
  if (skip) return;
  killAll(); wipe();
  for (const c of closers) await c.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const script = (config) => { const f = path.join(tmp, `page-${Math.random().toString(36).slice(2)}.js`); fs.writeFileSync(f, `const CFG = ${JSON.stringify(config)};\n${fs.readFileSync(path.join(here, 'page.js'), 'utf8')}`); return f; };
const shot = (name) => (SHOTS ? path.join(SHOTS, name) : null);
const kept = (x) => { closers.push(x); return x; };
const went = (r) => assert.ok(r.result && r.result.ok, `the page's script did not finish: ${JSON.stringify(r.result)}\n${r.log.join('\n')}`);
const logged = (r, part) => r.log.some((l) => l.includes(part));
const selfCheckPort = (r) => Number((r.log.find((l) => l.startsWith('self-check ports ')) || '').split(' ')[2]) || null;

/** every socket the app's processes had must lead to the proxy (or to the self-check's stand-in for it), or lead nowhere */
function onlyToProxy(r, port) {
  const allowed = new Set([`127.0.0.1:${port}`, `127.0.0.1:${selfCheckPort(r)}`]);
  assert.ok(r.ran && r.pids.length >= 2, `the app and its web helpers were watched (${r.pids.length} processes)`);
  const bad = r.sockets.filter((s) => {
    if (s.remote) return !allowed.has(s.remote) && !(s.local && allowed.has(s.local));   // either end of a connection with a listener here
    if (s.state === 'LISTEN') return !s.local.startsWith('127.0.0.1:');
    return s.proto !== 'TCP' || s.local !== '*:*';   // an unconnected TCP socket goes nowhere; any UDP socket is a way out
  });
  assert.deepEqual(bad, [], 'sockets that do not lead to the proxy');
  assert.equal(r.lookups, 0, 'names asked of this Mac\'s resolver');
}

test('the stored choice, and which files are served (Swift, no window)', { skip }, () => {
  const bin = path.join(tmp, 'unit');
  execFileSync('swiftc', ['-swift-version', '5', path.join(desktop, 'src', 'Mode.swift'), path.join(desktop, 'src', 'Site.swift'), path.join(desktop, 'src', 'WrappingKey.swift'), path.join(here, 'unit', 'main.swift'), '-o', bin]);
  const r = spawnSync(bin, [path.join(repo, 'app', 'index.html')], { encoding: 'utf8' });
  assert.equal(r.status, 0, `\n${r.stdout}${r.stderr}`);
});

test('the app people get has no test hook, and no way to be told how to connect but its own file', { skip }, () => {
  const binary = (a, exe) => fs.readFileSync(path.join(a, 'Contents', 'MacOS', exe), 'latin1'), marker = 'foldbase-test-hook-is-compiled-into-this-build';
  assert.ok(binary(app, EXE).includes(marker), 'the test build has the hook (so looking for it means something)');
  assert.ok(!binary(release, 'FoldbaseTor').includes(marker), 'the app does not');
  const plist = fs.readFileSync(path.join(release, 'Contents', 'Info.plist'), 'utf8');
  assert.ok(plist.includes('<string>app.foldbase.tor</string>') && plist.includes('<string>Foldbase[Tor]</string>'));
  assert.ok(!plist.includes('CFBundleURLTypes') && !plist.includes('NSAllowsArbitraryLoads'), 'no address opens it, and nothing loosens what it may load');
});

test('before a choice is made nothing is loaded and nothing is sent', { skip, timeout: 60_000 }, async () => {
  wipe();
  const r = await run({ app, helper, forMs: 5000, env: SHOTS ? { PROBE_SHOT_FIRST: shot('first-screen.png') } : {} });
  assert.ok(r.ran && logged(r, 'first screen'), r.log.join('\n'));
  assert.deepEqual(r.sockets, [], 'no socket at all');
  assert.equal(r.lookups, 0);
  assert.ok(!fs.existsSync(modeFile), 'nothing was chosen for the person');
});

test('the first screen keeps what is chosen on it', { skip, timeout: 60_000 }, async () => {
  wipe();
  const proxy = kept(await socks(() => null));
  const r = await run({ app, helper, forMs: 7000, env: { PROBE_CHOOSE: 'tor', PROBE_PORT: String(proxy.port) } });
  assert.deepEqual(JSON.parse(fs.readFileSync(modeFile, 'utf8')), { connections: 'tor', port: proxy.port });
  assert.ok(logged(r, 'self-check passed'), r.log.join('\n'));
});

test('Tor only: every way out of the page leads to the proxy or nowhere, and the space syncs through it', { skip, timeout: 180_000 }, async () => {
  wipe();
  const relay = kept(await startRelay()), far = kept(await webTarget());
  const proxy = kept(await socks((host, port) => (host === 'relay.foldbase-test.invalid' ? Number(new URL(relay.url).port) : port === 80 ? far.port : null)));
  const loop = kept(await webTarget('127.0.0.1')), near = kept(await webTarget('0.0.0.0')), pre = kept(await webTarget('0.0.0.0')), udp = kept(await udpBait());
  choose({ connections: 'tor', port: proxy.port });
  const r = await run({ app, helper, env: { PROBE_SCRIPT: script({ note: 'written in Tor only', sync: true, battery: { lan: LAN, loop: loop.port, near: near.port, pre: pre.port, udp: udp.port }, shot: shot('tor-only.png') }) } });
  went(r);
  const out = r.result.ok;
  assert.ok(logged(r, 'self-check passed'), r.log.join('\n'));

  onlyToProxy(r, proxy.port);
  assert.deepEqual({ loopback: loop.hits, lan: near.hits, preconnect: pre.hits, stun: udp.hits }, { loopback: [], lan: [], preconnect: [], stun: [] }, 'nothing arrived directly');
  assert.deepEqual(proxy.asked.filter((a) => a.atyp !== 3), [], 'the proxy was given names to look up, never an address');
  const names = new Set(proxy.asked.map((a) => a.host));
  for (const wanted of ['https', 'http', 'ws', 'wss', 'img', 'beacon', 'frame', 'worker']) assert.ok(names.has(`${wanted}.far.foldbase-test.invalid`), `${wanted} went to the proxy`);
  for (const wanted of ['relay.foldbase-test.invalid', 'cdn.jsdelivr.net']) assert.ok(names.has(wanted), `${wanted} went to the proxy`);
  // refused before it was ever a connection, in the proxy or out of it
  for (const never of ['video', 'video-plain', 'audio', 'hls', 'opened', 'clicked', 'clicked-new', 'download', 'navigated', 'preconnect', 'sandboxed', 'menu']) assert.ok(!names.has(`${never}.far.foldbase-test.invalid`), `${never} should not have been fetched`);
  for (const name of Object.keys(out.fetch)) if (!['far http', 'far https', 'onion'].includes(name)) assert.equal(out.fetch[name], 'failed', name);
  assert.equal(out.fetch['far http'], 200);
  for (const name of ['loopback', 'LAN']) if (out.socket[name]) assert.notEqual(out.socket[name], 'open', `socket ${name}`);

  assert.deepEqual(out.api, { secure: true, rtc: 'undefined', channel: 'undefined', serviceWorker: false, sharedWorker: 'undefined', speech: 'undefined', geolocation: false, share: false, passkey: 'undefined', childRtc: 'undefined', workerRtc: 'undefined' });
  assert.deepEqual(out.shell, { kind: 'mac', torOnly: true });
  assert.equal(out.shellAfter, true, 'the page cannot say otherwise');
  assert.deepEqual(JSON.parse(fs.readFileSync(modeFile, 'utf8')), { connections: 'tor', port: proxy.port }, 'nor change the choice');
  assert.match(out.drive, /Tor only/);

  assert.ok(out.stillHere.startsWith('foldbase-app://app/'), out.stillHere);
  for (const word of ['opened', 'clicked', 'clicked-new']) assert.ok(logged(r, `outside kept in the app https://${word}.far.`), `${word} was kept in the app\n${r.log.join('\n')}`);
  assert.ok(!logged(r, 'to the browser'));
  // a download link to somewhere else is only a link to the browser: it is kept in the app like any other, and (above) was never fetched
  assert.ok(logged(r, 'outside kept in the app http://download.far.') && logged(r, 'download allowed blob') && logged(r, 'download finished'), r.log.join('\n'));
  assert.equal(fs.readFileSync(path.join(r.dir, 'kept.txt'), 'utf8'), 'kept here');
  const menus = r.log.filter((l) => l.startsWith('menu '));
  assert.equal(menus.length, 3, r.log.join('\n'));
  for (const m of menus) for (const item of m.split(' after ')[1].split(',').filter(Boolean)) assert.match(item, /^(-|WKMenuItemIdentifier(Copy|CopyLink|CopyImage|CopyMediaLink|Paste|Cut|Reload|GoBack))$/, `in the menu: ${m}`);
  assert.ok(menus[2].split(' after ')[1].includes('Cut') && menus[2].split(' after ')[1].includes('Paste'), `a field can still be edited from the menu: ${menus[2]}`);

  assert.equal(out.routesUp, 1, 'the relay was reached');
  const real = globalThis.fetch;
  globalThis.fetch = (u, o) => real(String(u).replace('http://relay.foldbase-test.invalid', relay.url), o);
  try {
    const other = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, join: out.link, autosync: false });
    await other.syncOnce();
    assert.ok(other.view().some((e) => e.op === 'doc+' && e.body.title === 'written in Tor only'), 'a second device reads the note from the relay');
    other.close();
  } finally { globalThis.fetch = real; }
});

test('what was kept is there at the next start, also with a rebuilt app, and nothing is put in the Keychain', { skip, timeout: 180_000 }, async () => {
  const proxy = kept(await socks(() => null));
  choose({ connections: 'tor', port: proxy.port });
  const r = await run({ app, helper, env: { PROBE_SCRIPT: script({ note: 'written second' }) } });
  went(r);
  assert.ok(r.result.ok.notesAtStart.includes('written in Tor only'), JSON.stringify(r.result.ok.notesAtStart));
  onlyToProxy(r, proxy.port);
  // another build: the same app as far as people are concerned, a different signature as far as macOS is
  const other = path.join(tmp, 'rebuilt', 'Foldbase[Tor].app');
  fs.cpSync(app, other, { recursive: true, verbatimSymlinks: true });
  const plist = path.join(other, 'Contents', 'Info.plist');
  fs.writeFileSync(plist, fs.readFileSync(plist, 'utf8').replace('<key>CFBundleVersion</key><string>1</string>', '<key>CFBundleVersion</key><string>2</string>'));
  execFileSync('codesign', ['--force', '--sign', '-', other], { stdio: 'pipe' });
  const again = await run({ app: other, helper, env: { PROBE_SCRIPT: script({}) } });
  went(again);
  assert.ok(['written in Tor only', 'written second'].every((t) => again.result.ok.notesAtStart.includes(t)), JSON.stringify(again.result.ok.notesAtStart));
  const keychain = spawnSync('security', ['find-generic-password', '-a', `com.apple.WebKit.WebCrypto.master+${TEST_ID}`], { encoding: 'utf8' });
  assert.notEqual(keychain.status, 0, 'WebKit made a Keychain item after all');
});

test('Tor only with Tor not there: it says so and waits, nothing goes another way, and it carries on when Tor is there', { skip, timeout: 180_000 }, async () => {
  wipe();
  const relay = kept(await startRelay()), port = await deadPort();
  const loop = kept(await webTarget('127.0.0.1')), near = kept(await webTarget('0.0.0.0'));
  choose({ connections: 'tor', port });
  let proxy = null;
  const later = setTimeout(async () => { proxy = kept(await socks((host) => (host === 'relay.foldbase-test.invalid' ? Number(new URL(relay.url).port) : null), port)); }, 12_000);
  const r = await run({ app, helper, env: { PROBE_SCRIPT: script({ note: 'written with no Tor', sync: true, awaitTor: true, shot: shot('tor-back.png') }) } });
  clearTimeout(later);
  went(r);
  onlyToProxy(r, port);
  assert.equal(r.result.ok.routesUp, 0, 'nothing was reached while Tor was away');
  assert.equal(r.result.ok.upBefore, 0);
  assert.ok(r.result.ok.upAfter > 0, 'then it was');
  const said = r.log.filter((l) => l.startsWith('strip ') || l.startsWith('tor '));
  const away = said.findIndex((l) => l.includes('Tor is not reachable')), back = said.findIndex((l) => l.includes('everything goes through the Tor port'));
  assert.ok(away >= 0 && back > away, said.join('\n'));
  assert.deepEqual([loop.hits, near.hits], [[], []]);
});

test('control: with ordinary connections the same page reaches this Mac, the local network and the resolver directly, so the watching sees leaks', { skip, timeout: 180_000 }, async (t) => {
  wipe();
  const loop = kept(await webTarget('127.0.0.1')), near = kept(await webTarget('0.0.0.0')), pre = kept(await webTarget('0.0.0.0')), udp = kept(await udpBait());
  choose({ connections: 'ordinary' });
  const r = await run({ app, helper, env: { PROBE_SCRIPT: script({ battery: { lan: LAN, loop: loop.port, near: near.port, pre: pre.port, udp: udp.port }, shot: shot('ordinary.png') }) } });
  went(r);
  assert.deepEqual(r.result.ok.shell, { kind: 'mac', torOnly: false });
  assert.equal(r.result.ok.api.rtc, 'function');
  t.diagnostic(`ICE: ${JSON.stringify(r.result.ok.ice)}; UDP bait hits: ${udp.hits.length}`);
  assert.ok(loop.hits.length > 0, 'loopback was reached');
  assert.ok(pre.hits.length > 0, 'preconnect connected');
  if (LAN) { assert.ok(near.hits.length > 0, 'the LAN address was reached'); assert.ok(udp.hits.length > 0, 'STUN went out over UDP'); }
  assert.ok(r.lookups > 0, 'the resolver was asked');
  assert.ok(r.sockets.some((s) => s.remote && s.remote.endsWith(`:${loop.port}`)), 'lsof saw the direct connections');
  assert.ok(logged(r, 'outside to the browser https://opened.far.'));
  assert.ok(r.log.some((l) => l.startsWith('strip Not using Tor')), r.log.join('\n'));
});

// Not something the app closes. It is here so that it can be seen again on any macOS: if it ever stops happening, Words.notCovered should change.
test('KNOWN HOLE, recorded: while checking a certificate, macOS itself may connect directly to an address written in it', { skip: skip || (spawnSync('openssl', ['version']).status !== 0 && 'NOT RUN: no openssl'), timeout: 120_000 }, async (t) => {
  wipe();
  const aia = kept(await webTarget('0.0.0.0'));
  const d = path.join(tmp, 'pki'); fs.mkdirSync(d, { recursive: true });
  const word = Math.random().toString(36).slice(2, 10), at = `http://${LAN || '127.0.0.1'}:${aia.port}/${word}`;   // new every time, so nothing kept by macOS hides it
  const f = (n) => path.join(d, n), ssl = (...a) => execFileSync('openssl', a, { stdio: 'pipe' });
  fs.writeFileSync(f('x.cnf'), `[req]\ndistinguished_name=dn\n[dn]\n[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign\n[leaf]\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:tls.foldbase-test.invalid\nauthorityInfoAccess=caIssuers;URI:${at}/issuer.der\n`);
  ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', f('ca.key'), '-out', f('ca.pem'), '-days', '2', '-subj', `/CN=Test root ${word}`, '-config', f('x.cnf'), '-extensions', 'ca');
  const signed = (name, by, ext, subject) => {
    ssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', f(`${name}.key`), '-out', f(`${name}.csr`), '-subj', `/CN=${subject}`, '-config', f('x.cnf'));
    ssl('x509', '-req', '-in', f(`${name}.csr`), '-CA', f(`${by}.pem`), '-CAkey', f(`${by}.key`), '-CAcreateserial', '-days', '2', '-out', f(`${name}.pem`), '-extfile', f('x.cnf'), '-extensions', ext);
  };
  signed('middle', 'ca', 'ca', `Test middle ${word}`);
  signed('leaf', 'middle', 'leaf', 'tls.foldbase-test.invalid');
  const server = https.createServer({ key: fs.readFileSync(f('leaf.key')), cert: fs.readFileSync(f('leaf.pem')) }, (q, s) => s.end('x'));   // the middle one is left out
  server.on('tlsClientError', () => {});
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  closers.push({ close: () => { server.closeAllConnections(); server.close(); } });
  const proxy = kept(await socks((host, port) => (port === 443 && host === 'tls.foldbase-test.invalid' ? server.address().port : null)));
  choose({ connections: 'tor', port: proxy.port });
  const r = await run({ app, helper, env: { PROBE_SCRIPT: script({ tls: true }) } });
  went(r);
  assert.ok(proxy.asked.some((a) => a.host === 'tls.foldbase-test.invalid'), 'the page\'s own connection went to the proxy');
  assert.equal(r.result.ok.fetch.tls, 'failed', 'and the untrusted certificate was refused');
  const direct = aia.seen.filter((s) => s.includes(word)).length;
  t.diagnostic(direct ? `HOLE PRESENT: macOS fetched the certificate's address directly, ${direct} time(s), not through the proxy` : 'no direct fetch was seen this time');
});
