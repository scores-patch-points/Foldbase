// drive-boot.cjs: how the Foldbase.app on a sealed drive starts (desktop/pack-drive.mjs). Two steps, one app.
//   first: the drive is asked for its passphrase (the program it carries, tool/, run by this app's own Electron), and shown as a disk.
//   then:  this app is started again as Foldbase itself, with its data on that disk: sealed on the drive, the same on any Mac, with a past like any file. When it quits, the drive is locked.
// The program (no one's data) is kept on the computer, where it starts fast: copying its 900 files onto the disk took minutes.
// The code comes from the app (seed/) and is then kept up with GitHub's main by the updater Foldbase has (app/local/update.mjs). A copy from main that cannot show a drive is put back: it would lose the drive's files from Foldbase.
// Typed gaps: passwords Foldbase keeps under this computer's keychain do not open on another. Nothing proves who wrote a commit (the updater's own). Needs a disk: where macOS is told not to show one, the drive's own window still has the files.
'use strict';
const { app, BrowserWindow, dialog, Menu, shell } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawn } = require('node:child_process');
const quiet = !!process.env.FOLDBASE_QUIET, child = !!process.env.FOLDBASE_CHILD;
app.setName('Foldbase');
if (quiet) { app.dock?.hide(); app.on('browser-window-created', (_e, w) => { w.hide(); w.show = () => {}; w.focus = () => {}; }); }   // for tests: nothing on screen
const say = (title, detail) => (quiet ? console.error(`${title}: ${detail}`) : dialog.showMessageBox({ message: title, detail }));

if (child) {
  const home = process.env.FOLDBASE_CHILD, CODE = path.join(app.getPath('appData'), 'foldbase-drive-code'), SEED = path.join(__dirname, 'seed'), read = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };
  process.env.FOLDBASE_USERDATA = path.join(home, 'data'); app.setPath('userData', process.env.FOLDBASE_USERDATA);
  // what is only a copy of something else stays on the computer: it need not travel, would fill the drive's past, and the page's offline cache does not work through the disk
  for (const name of ['Service Worker', 'Cache', 'Code Cache', 'GPUCache', 'GPUPersistentCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GraphiteDawnCache', 'blob_storage']) {
    const at = path.join(process.env.FOLDBASE_USERDATA, name), here = path.join(app.getPath('appData'), 'foldbase-drive-cache', name);
    try { fs.mkdirSync(here, { recursive: true }); fs.mkdirSync(process.env.FOLDBASE_USERDATA, { recursive: true }); let is = null; try { is = fs.readlinkSync(at); } catch { fs.rmSync(at, { recursive: true, force: true }); } if (is !== here) { fs.rmSync(at, { recursive: true, force: true }); fs.symlinkSync(here, at); } } catch (e) { console.error(`${name} stays on the drive: ${e.message}`); }
  }
  if (process.env.FOLDBASE_DEBUG_PORT) app.commandLine.appendSwitch('remote-debugging-port', String(Number(process.env.FOLDBASE_DEBUG_PORT)));   // loopback only; main.cjs asks too late for this
  const usable = () => fs.existsSync(path.join(CODE, 'app', 'hyphae-place.js')) && fs.existsSync(path.join(CODE, 'desktop', 'main.cjs'));
  const plant = () => fs.cpSync(SEED, CODE, { recursive: true, force: true });
  const updater = (...extra) => new Promise((ok) => {
    const c = spawn(process.execPath, [path.join(CODE, 'update.mjs'), CODE, ...extra], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'pipe', 'ignore'] }); let out = '';
    c.stdout.on('data', (d) => { out += d; }); c.on('error', (e) => ok({ status: 'failed', why: e.message })); c.on('close', () => { try { ok(JSON.parse(out.trim().split('\n').pop())); } catch { ok({ status: 'failed', why: 'the updater did not answer' }); } });
  });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(async () => {
    if (!usable() || read(path.join(CODE, '.seed')) !== read(path.join(SEED, 'VERSION'))) { fs.rmSync(CODE, { recursive: true, force: true }); plant(); fs.writeFileSync(path.join(CODE, '.seed'), read(path.join(SEED, 'VERSION'))); }   // a newer app brings a newer first copy
    let wait = null; const slow = setTimeout(() => { wait = new BrowserWindow({ width: 320, height: 120, resizable: false, title: 'Foldbase', backgroundColor: '#17171a', show: !quiet }); wait.loadURL(`data:text/html,${encodeURIComponent('<meta charset="utf-8"><body style="margin:0;height:100vh;display:grid;place-items:center;font:14px -apple-system;color:#f4f4f6;background:#17171a">Updating Foldbase…</body>')}`); }, 1200);
    if (!process.env.FOLDBASE_NO_UPDATE) { const got = await updater(); try { fs.appendFileSync(path.join(CODE, 'update.log'), `${new Date().toISOString()} ${JSON.stringify(got)}\n`); } catch { /* a log is never a reason not to open */ } if (!usable()) { await updater('--rollback'); if (!usable()) plant(); } }
    clearTimeout(slow);
    app.once('browser-window-created', () => setImmediate(() => wait?.destroy()));
    try { require(path.join(CODE, 'desktop', 'main.cjs')); } catch (e) { plant(); await say('Foldbase could not start', `${e.message}\nIts first copy was put back. Open it again.`); app.quit(); }
  });
} else {
  const own = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-drive-')); app.setPath('userData', own);
  const beside = path.resolve(__dirname, '..', '..', '..', '..'), sealed = (d) => fs.existsSync(path.join(d, 'drive.json')) && fs.existsSync(path.join(d, 'tool', 'tools', 'seal-drive.mjs'));
  const found = () => (sealed(beside) ? [beside] : fs.readdirSync(beside, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => path.join(beside, e.name)).filter(sealed));
  let hyphae = null, running = null, left = false, timer = null, folding = null;
  const lock = async () => { if (folding) await folding.stop(); return hyphae ? hyphae.stop() : true; };   // what folds holds files of the disk: it goes first
  const launch = (it) => {
    const home = path.join(it.folder, '.foldbase'); fs.mkdirSync(home, { recursive: true });
    const env = { ...process.env, FOLDBASE_CHILD: home, FOLDBASE_DRIVE_URL: it.url, FOLDBASE_DRIVE_NAME: it.name }; delete env.ELECTRON_RUN_AS_NODE;
    try { folding?.start(it.folder); } catch (e) { console.error(`edits will not fold: ${e.message}`); }
    running = spawn(process.execPath, [], { env, stdio: quiet ? 'inherit' : 'ignore' }); running.on('exit', () => { running = null; app.quit(); });
    hyphae.hide();
  };
  const watch = () => { timer = setInterval(async () => {
    const it = hyphae.opened()[0]; if (!it || running) return;
    try { const d = await (await fetch(`${it.url}api/drive`)).json(); if (!d.locked && d.folder) { clearInterval(timer); launch({ url: it.url, folder: d.folder, name: d.name }); } else if (!d.locked && !d.folder) { clearInterval(timer); await say('Foldbase needs the drive shown as a disk', 'macOS did not allow it. The files still open in this window.'); } } catch { /* not up yet */ }
  }, 1000); };
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { label: 'File', submenu: [{ label: 'Read Me', click: () => shell.openPath(path.join(beside, 'README.html')) }, { role: 'close' }] }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }]));
    try {
      const [drive] = found(); if (!drive) throw new Error('There is no drive of files beside this app. Open Foldbase from the drive itself.');
      folding = await require('./fold-beside.cjs').foldBeside(path.join(__dirname, 'fold')); if (folding) Object.assign(process.env, folding.env);   // before the drive's program starts: it is handed these
      hyphae = require('./hyphae-drive.cjs').createHyphaeDrives({ BrowserWindow, shell, spawn, fs, path, dir: path.join(drive, 'tool'), find: async () => found(), title: 'Foldbase' }); await hyphae.open(); watch();
    } catch (e) { await say('Foldbase could not open this drive', e.message); app.quit(); }
  });
  app.on('window-all-closed', () => { if (!running) app.quit(); });
  app.on('before-quit', (e) => {
    if (left || !hyphae) return; e.preventDefault(); if (hyphae.leaving) return; hyphae.leaving = true; clearInterval(timer);
    const gone = running ? new Promise((ok) => { running.once('exit', ok); running.kill('SIGTERM'); }) : Promise.resolve();
    gone.then(lock).then(async (all) => { if (all) { left = true; return app.quit(); } hyphae.leaving = false; await say('The drive is still in use', 'A file on it is open in another program. Close it there, then quit Foldbase again. Do not unplug the drive yet.'); });
  });
  app.on('quit', () => { try { fs.rmSync(own, { recursive: true, force: true }); } catch { /* the system clears it */ } });
}
