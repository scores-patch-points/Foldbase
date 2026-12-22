// The Mac app (app/local/install-mac.mjs): what it installs, what its launcher does on every open (update, start the server, put the old copy back if the new one will not start), and that
// uninstalling removes the app and its folder and nothing else. The launcher is the real script, run against a stand-in for GitHub; the browser window is switched off (FOLDBASE_NO_WINDOW).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { install, uninstall, placesFor, launcherScript } from '../local/install-mac.mjs';
import { startGithub, tree } from './github-standin.mjs';

const exec = promisify(execFile);
const mac = process.platform === 'darwin';
const made = [], servers = [], homes = [];
const home = () => { const h = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-home-')); made.push(h); homes.push(h); return h; };
const github = async () => { const g = await startGithub(); servers.push(g); return g; };
const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (port) => { try { return await (await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1500) })).text(); } catch (e) { return null; } };
after(async () => { for (const h of homes) await uninstall({ home: h, port: 0 }).catch(() => {}); for (const g of servers) await g.close(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const pidOf = (h) => fs.readFileSync(path.join(placesFor(h).dir, 'server.pid'), 'utf8').trim();
const alive = (pid) => { try { process.kill(Number(pid), 0); return true; } catch (e) { return false; } };

/** run the app's launcher the way a double click does, against the stand-in */
async function launch(h, g, port) {
  const script = path.join(placesFor(h).app, 'Contents', 'MacOS', 'Foldbase');
  const t = Date.now();
  await exec('/bin/sh', [script], { env: { ...process.env, HOME: h, FOLDBASE_PORT: String(port), FOLDBASE_NO_WINDOW: '1', ...(g ? g.env : { FOLDBASE_UPDATE_API: 'http://127.0.0.1:9', FOLDBASE_UPDATE_CODELOAD: 'http://127.0.0.1:9' }) }, timeout: 60000 });
  return Date.now() - t;
}
const log = (h) => fs.readFileSync(path.join(placesFor(h).dir, 'update.log'), 'utf8');

test('1. install makes the app and its folder, records the commit, keeps the relay setting, and refuses an insecure relay', { skip: !mac }, async () => {
  const g = await github(), h = home(), sha = g.publish('v1', tree('v1'));
  const r = await install({ home: h, source: g.source, relay: 'https://relay.example/some/path', node: process.execPath });
  const { app, dir } = placesFor(h);
  assert.equal(r.version, sha); assert.match(fs.readFileSync(path.join(dir, 'app', 'engine.mjs'), 'utf8'), /v1/);
  for (const f of ['Contents/Info.plist', 'Contents/PkgInfo', 'Contents/MacOS/Foldbase']) assert.ok(fs.existsSync(path.join(app, f)), f);
  assert.ok(fs.statSync(path.join(app, 'Contents', 'MacOS', 'Foldbase')).mode & 0o111, 'the launcher is executable');
  await exec('/bin/sh', ['-n', path.join(app, 'Contents', 'MacOS', 'Foldbase')]);   // it parses
  assert.match(fs.readFileSync(path.join(dir, 'app', 'config.js'), 'utf8'), /relay:https:\/\/relay\.example['"]/, 'the relay setting is in the copy, as an origin');   // regex-ok: a script's text, not language
  assert.ok(fs.existsSync(path.join(dir, 'update.mjs')), 'the updater is in the folder, outside app/, so a swap cannot remove it');
  await assert.rejects(install({ home: home(), source: g.source, relay: 'http://relay.example', node: process.execPath }), /https/);
  const again = await install({ home: h, source: g.source, node: process.execPath });
  assert.equal(again.update.status, 'current'); assert.match(fs.readFileSync(path.join(dir, 'app', 'config.js'), 'utf8'), /relay\.example/, 'installing again keeps the relay setting');
});

test('2. install says plainly when it cannot download, and installs nothing', { skip: !mac }, async () => {
  const g = await github(), h = home(); g.state.mode = 'down';
  await assert.rejects(install({ home: h, source: g.source, node: process.execPath, limits: { askMs: 400, downloadMs: 2000, archiveBytes: 1e8, staleLockMs: 1e6 } }), /could not be downloaded/);
  assert.ok(!fs.existsSync(placesFor(h).app), 'no app was made');
});

test('3. the launcher updates, starts the server, restarts it on an update, puts the old copy back when the new one will not start, and opens offline', { skip: !mac }, async () => {
  const g = await github(), h = home(), port = await freePort(), v1 = g.publish('v1', tree('v1'));
  await install({ home: h, source: g.source, node: process.execPath });
  assert.equal(await get(port), null, 'nothing is listening before the first open');

  await launch(h, g, port);
  assert.equal(await get(port), 'foldbase v1', 'the first open starts the server from the copy');
  const first = pidOf(h);

  await launch(h, g, port);
  assert.equal(pidOf(h), first, 'nothing new on GitHub: the server that was running is left running');

  const v2 = g.publish('v2', tree('v2')); await launch(h, g, port);
  assert.equal(await get(port), 'foldbase v2', 'a new commit on main is what opens'); assert.notEqual(pidOf(h), first, 'and the server was restarted for it'); assert.ok(!alive(first), 'the old server is gone');
  assert.match(log(h), new RegExp(`"status":"updated".*${v2}`));   // regex-ok: a log line, not language

  const v3 = g.publish('v3', tree('v3', { 'app/serve.mjs': 'process.exit(1);\n' })); await launch(h, g, port);
  assert.equal(await get(port), 'foldbase v2', 'a version that will not start is put back, and the old one is running');
  assert.equal(fs.readFileSync(path.join(placesFor(h).dir, 'VERSION'), 'utf8').trim(), v2); assert.equal(fs.readFileSync(path.join(placesFor(h).dir, 'BAD'), 'utf8').trim(), v3);
  assert.match(log(h), /rolled back/);
  await launch(h, g, port); assert.match(log(h).trim().split('\n').at(-1), /"status":"skipped"/, 'and it does not try that version again');

  const afterPut = pidOf(h);
  await g.close(); servers.splice(servers.indexOf(g), 1);
  const took = await launch(h, null, port);
  assert.equal(await get(port), 'foldbase v2', 'offline, with the server running: it just opens'); assert.ok(took < 8000, `${took} ms`); assert.equal(pidOf(h), afterPut);
  process.kill(Number(pidOf(h))); for (let i = 0; i < 20 && alive(pidOf(h)); i++) await sleep(100);
  assert.equal(await get(port), null);
  await launch(h, null, port);
  assert.equal(await get(port), 'foldbase v2', 'offline, with nothing running: it starts from the copy already here');
});

test('4. uninstall stops this install\'s server and removes the app and its folder, and leaves everything else where it is', { skip: !mac }, async () => {
  const g = await github(), h = home(), port = await freePort(); g.publish('v1', tree('v1'));
  await install({ home: h, source: g.source, node: process.execPath }); await launch(h, g, port);
  assert.equal(await get(port), 'foldbase v1');
  // things that belong to the person, or to somebody else, near the install
  const keep = [path.join(h, '.foldbase', 'bridge-token'), path.join(h, 'Library', 'Application Support', 'Foldbase-backup-1', 'app', 'x'), path.join(h, 'Library', 'Application Support', 'BraveSoftware', 'data')];
  for (const f of keep) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'mine'); }
  const pid = pidOf(h);
  const r = await uninstall({ home: h, port });
  assert.deepEqual(r.stopped, [Number(pid)]); assert.equal(r.removed.length, 2);
  assert.ok(!fs.existsSync(placesFor(h).app) && !fs.existsSync(placesFor(h).dir)); assert.equal(await get(port), null, 'the server is stopped');
  for (const f of keep) assert.equal(fs.readFileSync(f, 'utf8'), 'mine', `${path.relative(h, f)} is untouched`);
  assert.deepEqual((await uninstall({ home: h, port })).removed, [], 'uninstalling again has nothing to do');
});

test('5. uninstall does not stop a server that is not this install\'s, even on the same port', { skip: !mac }, async () => {
  const h = home(), port = await freePort();
  const other = net.createServer().listen(port, '127.0.0.1'); await new Promise((r) => other.once('listening', r));
  try { const r = await uninstall({ home: h, port }); assert.deepEqual(r.stopped, []); assert.ok(other.listening, 'it was left running'); } finally { other.close(); }
});

test('7. the desktop app\'s Electron, once renamed to Foldbase.app, gets Foldbase\'s own icon too, not Electron\'s', { skip: !mac }, async () => {
  const iconPng = fs.readFileSync(new URL('../icon-512.png', import.meta.url));   // sips refuses to make an icns from a too-small stand-in image, so this uses the app's real icon
  const g = await github(), h = home(); g.publish('v1', tree('v1', { 'app/icon-512.png': iconPng }));
  const { dir } = placesFor(h);
  // stand in for what a ditto of a real Electron.app would already have in place: a renamed-away-from-nothing Electron.app bundle, Electron's own icon named in its plist.
  const electronApp = path.join(dir, 'desktop', 'node_modules', 'electron', 'dist', 'Electron.app');
  fs.mkdirSync(path.join(electronApp, 'Contents', 'Resources'), { recursive: true });
  fs.writeFileSync(path.join(electronApp, 'Contents', 'Resources', 'electron.icns'), 'not a real icns, just needs to exist');
  fs.writeFileSync(path.join(electronApp, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Electron</string>
  <key>CFBundleDisplayName</key><string>Electron</string>
  <key>CFBundleIdentifier</key><string>com.github.Electron</string>
  <key>CFBundleIconFile</key><string>electron.icns</string>
</dict></plist>
`);

  await install({ home: h, source: g.source, node: process.execPath });

  const renamed = path.join(dir, 'desktop', 'node_modules', 'electron', 'dist', 'Foldbase.app');
  assert.ok(fs.existsSync(renamed), 'Electron.app is renamed to Foldbase.app');
  const plist = fs.readFileSync(path.join(renamed, 'Contents', 'Info.plist'), 'utf8');
  assert.match(plist, /<key>CFBundleName<\/key>\s*<string>Foldbase<\/string>/);
  const icon = path.join(renamed, 'Contents', 'Resources', 'Foldbase.icns');
  assert.ok(fs.existsSync(icon) && fs.statSync(icon).size > 0, 'a real Foldbase.icns is made from the app\'s own icon-512.png');
  assert.match(plist, /<key>CFBundleIconFile<\/key>\s*<string>Foldbase\.icns<\/string>/, 'the bundle points at its own icon, not electron.icns');
});

test('6. the launcher text names the node it was installed with and falls back to the one on the path', () => {
  const s = launcherScript({ node: "/opt/it's/node" });
  assert.match(s, /NODE='\/opt\/it'\\''s\/node'/, 'a quote in the path cannot break the script');   // regex-ok: a script's text, not language
  assert.match(s, /command -v node/); assert.match(s, /update\.mjs/); assert.match(s, /--rollback/);
});
