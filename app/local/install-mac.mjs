// install-mac.mjs: Foldbase as an app on this Mac, kept current from GitHub.
//
//   node app/local/install-mac.mjs [--relay https://your-relay.example] [--no-launch]    install, or repair, and open it
//   node app/local/install-mac.mjs --uninstall                                          remove the app and its folder
//   --no-ai-login    do not make the login for AIs. Otherwise macOS asks once for its password and makes it (ai-login.mjs); --uninstall takes it away again
//   --no-reader      do not download the name reader AIs' free text goes through (about 560 MB, ai-reader.mjs). Without it that text is withheld
//
// What it makes: `~/Applications/Foldbase.app`, a launcher only, and `~/Library/Application Support/Foldbase`, which holds a copy of the app, the updater (`update.mjs`), the server's log and
// this computer's settings. Opening Foldbase.app does three things, in order:
//   1. asks GitHub whether main has moved and, if it has, downloads and swaps in the new copy (update.mjs: it never stops the app opening; offline, the copy already here is used);
//   2. starts Foldbase's own server on this computer (port 8890), or restarts it if step 1 changed the copy; a new copy that will not start is put back and the old one started;
//   3. opens Foldbase: the desktop app (Electron, a real browser inside) when it is installed under the folder, else an app window of
//      Brave, Chrome or Edge (whichever is installed first), else the default browser.
//
// The desktop app's Electron is installed once (desktop/node_modules) and kept across updates; the launcher prefers it because only it
// can show a page that refuses to sit in a frame (a sign-in page, for one). Its spaces live in its own storage, not the browser window's.
//
// Nothing else is installed. The window is a page from this computer, so the person's data stays in that browser's own storage for 127.0.0.1:8890: uninstalling does not touch it, and the port and
// address are kept the same on purpose, so a reinstall finds it again. `--relay` says which relay devices are linked through (a page on this computer cannot be reached from a phone); it is kept in
// `config.js` in the install folder and copied into every update.
//
// Typed gap: macOS only, and it needs Node 18 or newer already installed (it does not install Node). The launcher shows a plain message when Node is missing.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { updateOnce, SOURCE } from './update.mjs';

const exec = promisify(execFile);
export const PORT = 8890;
const here = path.dirname(fileURLToPath(import.meta.url));
const exists = (p) => fs.existsSync(p);

export const placesFor = (home) => ({ app: path.join(home, 'Applications', 'Foldbase.app'), dir: path.join(home, 'Library', 'Application Support', 'Foldbase') });

const INFO_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Foldbase</string>
  <key>CFBundleDisplayName</key><string>Foldbase</string>
  <key>CFBundleIdentifier</key><string>app.foldbase.launcher</string>
  <key>CFBundleExecutable</key><string>Foldbase</string>
  <key>CFBundleIconFile</key><string>Foldbase</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>2</string>
  <key>CFBundleShortVersionString</key><string>2.0</string>
  <key>LSUIElement</key><true/>
  <key>NSBluetoothAlwaysUsageDescription</key><string>Foldbase talks to a mesh radio you connect.</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
</dict>
</plist>
`;

/** the launcher: a short shell script, so it needs nothing but Node to run. FOLDBASE_DIR, FOLDBASE_PORT and FOLDBASE_NO_WINDOW exist for tests. */
export function launcherScript({ node }) {
  return `#!/bin/sh
# Foldbase on this Mac. Written by app/local/install-mac.mjs: it is rewritten when you install again, so do not edit it by hand.
#   1. update from GitHub (offline, or anything wrong: the copy already here is used)
#   2. start Foldbase's own server on this computer (restart it if an update was installed; put the old copy back if the new one will not start)
#   3. open Foldbase in an app window
# To remove it: node app/local/install-mac.mjs --uninstall   (or delete this app and the "Foldbase" folder in ~/Library/Application Support).
DIR="\${FOLDBASE_DIR:-$HOME/Library/Application Support/Foldbase}"
PORT="\${FOLDBASE_PORT:-${PORT}}"
URL="http://127.0.0.1:$PORT"
NODE='${node.replace(/'/g, `'\\''`)}'
[ -x "$NODE" ] || NODE=$(command -v node)
if [ -z "$NODE" ] || [ ! -x "$NODE" ]; then
  /usr/bin/osascript -e 'display dialog "Foldbase needs Node.js (version 18 or newer) on this computer. Install it from nodejs.org, then open Foldbase again." buttons {"OK"} with icon caution' >/dev/null 2>&1
  exit 1
fi
mkdir -p "$DIR"

RESULT=$("$NODE" "$DIR/update.mjs" "$DIR" 2>>"$DIR/update.log")
echo "$(date '+%Y-%m-%d %H:%M:%S') $RESULT" >> "$DIR/update.log"
UPDATED=0
case "$RESULT" in *'"status":"updated"'*) UPDATED=1;; esac

# the desktop app (Electron) shows every page inside itself, sign-in pages included, so it is opened instead of a browser window when its Electron is installed
ELECTRON="$DIR/desktop/node_modules/electron/dist/Foldbase.app/Contents/MacOS/Electron"
[ -x "$ELECTRON" ] || ELECTRON="$DIR/desktop/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
if [ -z "$FOLDBASE_NO_WINDOW" ] && [ -x "$ELECTRON" ]; then exec "$ELECTRON" "$DIR/desktop"; fi

stop_server() {
  [ -f "$DIR/server.pid" ] || return 0
  PID=$(cat "$DIR/server.pid")
  case "$(ps -o command= -p "$PID" 2>/dev/null)" in
    *"serve.mjs $PORT"*) kill "$PID" 2>/dev/null; for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do kill -0 "$PID" 2>/dev/null || break; sleep 0.25; done ;;
  esac
  rm -f "$DIR/server.pid"
}
start_server() {
  [ -f "$DIR/app/serve.mjs" ] || return 1
  cd "$DIR/app" || return 1
  nohup "$NODE" serve.mjs "$PORT" > "$DIR/server.log" 2>&1 &
  echo $! > "$DIR/server.pid"
  for i in $(seq 1 40); do
    /usr/bin/nc -z 127.0.0.1 "$PORT" 2>/dev/null && return 0
    kill -0 "$(cat "$DIR/server.pid")" 2>/dev/null || return 1   # it already stopped: no point waiting for its port
    sleep 0.5
  done
  return 1
}

if /usr/bin/nc -z 127.0.0.1 "$PORT" 2>/dev/null; then
  if [ "$UPDATED" = 1 ]; then stop_server; fi
fi
if ! /usr/bin/nc -z 127.0.0.1 "$PORT" 2>/dev/null; then
  if ! start_server && [ "$UPDATED" = 1 ]; then
    # the new copy would not start: put the old one back and start that
    stop_server
    "$NODE" "$DIR/update.mjs" "$DIR" --rollback >> "$DIR/update.log" 2>&1
    start_server
  fi
fi

[ -n "$FOLDBASE_NO_WINDOW" ] && exit 0
for NAME in "Brave Browser" "Google Chrome" "Microsoft Edge"; do
  BIN="/Applications/$NAME.app/Contents/MacOS/$NAME"
  [ -x "$BIN" ] && exec "$BIN" --app="$URL"
done
exec /usr/bin/open "$URL"
`;
}

const stableNode = () => ['/opt/homebrew/bin/node', '/usr/local/bin/node'].find(exists) || process.execPath;

function relayConfig(relay) {
  const u = new URL(relay);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))) throw new Error('the relay must be an https address');
  return `// This copy runs on this computer only. Devices are linked through this relay, never through an address on this computer.\nwindow.EODB_ROUTES = [${JSON.stringify(`relay:${u.origin}`)}];\n`;
}

/** an .icns made from the app's icon (macOS) */
export const makeIcon = (iconSource, out) => exec('/usr/bin/sips', ['-s', 'format', 'icns', iconSource, '--out', out]);
/** the Dock, the menu bar and About take an app's name from its bundle: this makes an Electron bundle Foldbase's (pack-mac.mjs too) */
export async function nameBundle(plist) {
  for (const [k, v] of [['CFBundleName', 'Foldbase'], ['CFBundleDisplayName', 'Foldbase'], ['CFBundleIdentifier', 'app.foldbase.desktop']]) await exec('/usr/libexec/PlistBuddy', ['-c', `Set :${k} ${v}`, plist]).catch(() => {});
}

async function writeBundle(app, { node, iconSource }) {
  await fsp.rm(app, { recursive: true, force: true });
  await fsp.mkdir(path.join(app, 'Contents', 'MacOS'), { recursive: true }); await fsp.mkdir(path.join(app, 'Contents', 'Resources'), { recursive: true });
  await fsp.writeFile(path.join(app, 'Contents', 'Info.plist'), INFO_PLIST);
  await fsp.writeFile(path.join(app, 'Contents', 'PkgInfo'), 'APPL????');
  await fsp.writeFile(path.join(app, 'Contents', 'MacOS', 'Foldbase'), launcherScript({ node }), { mode: 0o755 });
  if (iconSource && exists(iconSource) && process.platform === 'darwin') await makeIcon(iconSource, path.join(app, 'Contents', 'Resources', 'Foldbase.icns')).catch(() => {});   // an app without its icon still works
}

/** install, or repair. Returns what happened, in words a person can read. */
export async function install({ home = process.env.HOME || os.homedir(), relay = null, source = SOURCE, fetch = globalThis.fetch, node = stableNode(), limits } = {}) {
  const { app, dir } = placesFor(home);
  await fsp.mkdir(dir, { recursive: true });
  await fsp.copyFile(path.join(here, 'update.mjs'), path.join(dir, 'update.mjs'));
  if (relay) await fsp.writeFile(path.join(dir, 'config.js'), relayConfig(relay));
  const got = await updateOnce({ dir, source, fetch, ...(limits ? { limits } : {}) });
  if (!exists(path.join(dir, 'app', 'serve.mjs'))) throw new Error(`Foldbase could not be downloaded (${got.status}: ${got.why || 'no reason given'}). Check the internet connection and try again.`);
  // the desktop app's Electron is installed once, from the copy this was run from, and kept across updates (update.mjs sets it aside and puts it back):
  // without it the launcher stays an app window of Brave, Chrome or Edge. A failed copy only means that window, so it never fails the install.
  const srcDeps = path.join(here, '..', '..', 'desktop', 'node_modules'), dstDeps = path.join(dir, 'desktop', 'node_modules');
  // ditto, not a plain copy: an Electron .app is held together by relative symlinks inside its frameworks, and a copy that rewrites them
  // breaks the bundle ("icudtl.dat not found in bundle"). ditto keeps the bundle as Apple made it.
  if (source === SOURCE && !exists(dstDeps) && exists(srcDeps)) await exec(process.platform === 'darwin' ? '/usr/bin/ditto' : 'cp', process.platform === 'darwin' ? [srcDeps, dstDeps] : ['-R', srcDeps, dstDeps]).catch(() => {});
  // and the bundle is Foldbase's, not Electron's: the Dock, the menu bar and About take their name from it, not from the app's own setName.
  if (process.platform === 'darwin' && exists(path.join(dstDeps, 'electron', 'dist'))) {
    const dist = path.join(dstDeps, 'electron', 'dist'), from = path.join(dist, 'Electron.app'), to = path.join(dist, 'Foldbase.app');
    if (exists(from) && !exists(to)) await fsp.rename(from, to).catch(() => {});
    if (exists(to)) {
      const plist = path.join(to, 'Contents', 'Info.plist');
      await nameBundle(plist);
      // nameBundle only renames; left alone, the bundle would still show Electron's own icon (CFBundleIconFile: electron.icns), not Foldbase's.
      const icon = path.join(to, 'Contents', 'Resources', 'Foldbase.icns');
      if (!exists(icon)) await makeIcon(path.join(dir, 'app', 'icon-512.png'), icon).catch(() => {});
      if (exists(icon)) await exec('/usr/libexec/PlistBuddy', ['-c', 'Set :CFBundleIconFile Foldbase.icns', plist]).catch(() => {});
    }
  }
  await writeBundle(app, { node, iconSource: path.join(dir, 'app', 'icon-512.png') });
  return { app, dir, update: got, version: fs.readFileSync(path.join(dir, 'VERSION'), 'utf8').trim() };
}

/** stop the server that belongs to this install (found by its pid file, or by the port), and only that one */
export async function stopServer({ dir, port = PORT }) {
  const candidates = new Set();
  const pidFile = path.join(dir, 'server.pid');
  if (exists(pidFile)) candidates.add(fs.readFileSync(pidFile, 'utf8').trim());
  const listening = await exec('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']).then((r) => r.stdout, () => '');
  for (const p of listening.split('\n').filter(Boolean)) candidates.add(p);
  const stopped = [];
  for (const pid of candidates) {
    if (!/^\d+$/.test(pid)) continue;   // regex-ok: a process id, not language
    const command = await exec('/bin/ps', ['-o', 'command=', '-p', pid]).then((r) => r.stdout.trim(), () => '');
    const cwd = await exec('/usr/sbin/lsof', ['-a', '-p', pid, '-d', 'cwd', '-Fn']).then((r) => r.stdout.split('\n').find((l) => l.startsWith('n'))?.slice(1) || '', () => '');
    const real = (f) => { try { return fs.realpathSync(f); } catch (e) { return f; } };   // the system reports a process's folder by its real path
    if (!command.includes(`serve.mjs ${port}`) || !(real(cwd) === real(path.join(dir, 'app')) || real(cwd) === real(path.join(dir, 'app.prev')))) continue;   // not this install's server: leave it alone
    process.kill(Number(pid), 'SIGTERM');
    for (let i = 0; i < 20; i++) { try { process.kill(Number(pid), 0); } catch (e) { break; } await new Promise((r) => setTimeout(r, 250)); }
    stopped.push(Number(pid));
  }
  return stopped;
}

/** remove the app and its folder, and nothing else: the browser's stored data, ~/.foldbase and any backup are left where they are */
export async function uninstall({ home = process.env.HOME || os.homedir(), port = PORT } = {}) {
  const { app, dir } = placesFor(home);
  for (const p of [app, dir]) if (!path.resolve(p).startsWith(path.resolve(home) + path.sep)) throw new Error(`refusing to remove ${p}: it is not inside ${home}`);
  const stopped = await stopServer({ dir, port });
  const removed = [];
  for (const p of [app, dir]) if (exists(p)) { await fsp.rm(p, { recursive: true, force: true }); removed.push(p); }
  return { stopped, removed };
}

/** the part of setting up that keeps AIs out: a login of their own, with any other role that needs the administrator (`others`), in one password prompt. Never stops the install. */
export async function aiBarrier({ others = [], say = console.log, setUp = null } = {}) {
  const { setUpAi, loose } = await import('./ai-login.mjs');
  say('AIs get a login of their own on this Mac, so they cannot open your folders. macOS asks for your password; Foldbase does not see it.');
  const done = await (setUp || setUpAi)({ others }); say(done.told);
  const open = loose(); if (open.length) say(`Other logins on this Mac may enter: ${open.join(', ')}. Foldbase has not changed them.`);
  return done;
}

/** the name reader the AI gate needs before free text goes out, sealed. Never stops the install. */
export async function nameReader({ say = console.log, get = null } = {}) {
  const { installReader, readerPython, SIZE } = await import('./ai-reader.mjs');
  if (!get && readerPython()) return true;
  say(`Getting the name reader for AIs: ${SIZE}.`);
  try { await (get || installReader)(); say('The name reader is here.'); return true; }
  catch (e) { say(`No name reader, so AIs get no free text: ${e.message}. Later: foldbase reader install`); return false; }
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {   // real paths: the system may spell the same folder two ways (/var and /private/var)
  const args = process.argv.slice(2), flag = (n) => args.includes(n), value = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  if (process.platform !== 'darwin') { console.error('This installer is for macOS.'); process.exit(1); }
  try {
    if (flag('--uninstall')) {
      const { removeAi } = await import('./ai-login.mjs'), { RECORD } = await import('./roles.mjs'), vault = await (await import('./vault-role.mjs')).vaultRole();
      if (exists(RECORD)) { const gone = await removeAi({ others: vault ? [vault] : [] }); console.log(gone.some((g) => g.what === 'stopped') ? `The login for AIs is still there: ${gone.find((g) => g.what === 'stopped').said}` : 'Removed the login for AIs.'); }
      const { removeReader } = await import('./ai-reader.mjs'); if (removeReader().removed) console.log('Removed the name reader.');
      const r = await uninstall();
      console.log(r.stopped.length ? `Stopped Foldbase's server on this computer (process ${r.stopped.join(', ')}).` : 'No Foldbase server was running here.');
      console.log(r.removed.length ? `Removed:\n  ${r.removed.join('\n  ')}` : 'Nothing was installed.');
      console.log('Your data is not touched: it is kept by the browser window, not by this app.');
    } else {
      const r = await install({ relay: value('--relay') });
      console.log(`Installed Foldbase ${r.version.slice(0, 7)} (${r.update.status}).\n  app:    ${r.app}\n  folder: ${r.dir}`);
      console.log('Each time it opens it updates itself from GitHub first.');
      if (!flag('--no-ai-login')) await aiBarrier();
      if (!flag('--no-reader')) await nameReader();
      if (!flag('--no-launch')) { await exec('/usr/bin/open', [r.app]); console.log('Opening it now.'); }
    }
  } catch (e) { console.error(String((e && e.message) || e)); process.exit(1); }
}
