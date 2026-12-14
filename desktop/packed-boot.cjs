// packed-boot.cjs: how the packed Foldbase.app (desktop/pack-mac.mjs) starts. The app carries a first copy of the code; on the person's computer that copy
// lives in the app's data folder, where the same updater as the Mac launcher (app/local/update.mjs) keeps it at what is on GitHub's main. Then the
// desktop app in that copy (desktop/main.cjs) is run as usual. Nothing needs Node or git on the computer: the app's own Electron runs the updater.
//
// NOT covered (typed gap, the updater's own): nothing proves who wrote a commit. Whoever can push to main runs code on every computer with this app.
// This file and Electron are not updated: only a new download changes them.
'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

// the same name and data folder desktop/main.cjs sets, set before anything is read from them
app.setName('Foldbase');
app.setPath('userData', path.join(app.getPath('appData'), 'foldbase-desktop'));
if (process.env.FOLDBASE_DEBUG_PORT) app.commandLine.appendSwitch('remote-debugging-port', String(Number(process.env.FOLDBASE_DEBUG_PORT)));   // loopback only; main.cjs asks too late for this
if (process.env.FOLDBASE_QUIET) { app.dock?.hide(); app.on('browser-window-created', (_e, w) => { w.hide(); w.show = () => {}; }); }   // for tests: nothing on screen

const SEED = path.join(__dirname, 'seed');
const CODE = path.join(app.getPath('userData'), 'code');
const STARTING = path.join(CODE, '.starting');   // there while a copy is being started: found again at the next launch, that copy did not come up
const read = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };
const version = () => read(path.join(CODE, 'VERSION'));
const plant = () => fs.cpSync(SEED, CODE, { recursive: true, force: true });

/** update.mjs, run by the app's own Electron as Node; its one line of JSON */
const updater = (...extra) => new Promise((resolve) => {
  const child = spawn(process.execPath, [path.join(CODE, 'update.mjs'), CODE, ...extra], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.on('error', (e) => resolve({ status: 'failed', why: e.message }));
  child.on('close', () => { try { resolve(JSON.parse(out.trim().split('\n').pop())); } catch { resolve({ status: 'failed', why: 'the updater did not answer' }); } });
});
const note = (line) => { try { fs.appendFileSync(path.join(CODE, 'update.log'), `${new Date().toISOString()} ${line}\n`); } catch { /* a log is never a reason not to open */ } };

if (!app.requestSingleInstanceLock()) app.quit();
else {
  const stay = () => {};   // closing the "Updating" window must not end the app before the real one is there
  app.on('window-all-closed', stay);
  app.whenReady().then(async () => {
    if (!fs.existsSync(path.join(CODE, 'app', 'serve.mjs'))) plant();
    // the copy tried last time never showed its window: go back to the one before it, or to the one the app came with
    if (read(STARTING) && read(STARTING) === version()) {
      const back = await updater('--rollback');
      note(JSON.stringify(back));
      if (back.status !== 'rolled back') plant();
    }
    let splash = null;
    const slow = setTimeout(() => {
      splash = new BrowserWindow({ width: 320, height: 120, resizable: false, minimizable: false, title: 'Foldbase', backgroundColor: '#17171a', show: !process.env.FOLDBASE_QUIET });
      splash.loadURL(`data:text/html,${encodeURIComponent('<meta charset="utf-8"><body style="margin:0;height:100vh;display:grid;place-items:center;font:14px -apple-system;color:#f4f4f6;background:#17171a">Updating Foldbase…</body>')}`);
    }, 1200);
    const got = await updater();
    clearTimeout(slow);
    note(JSON.stringify(got));
    fs.writeFileSync(STARTING, version());
    app.on('browser-window-created', (_e, w) => {
      if (w === splash) return;
      w.webContents.once('did-finish-load', () => { fs.rmSync(STARTING, { force: true }); app.removeListener('window-all-closed', stay); splash?.destroy(); splash = null; });
    });
    try { require(path.join(CODE, 'desktop', 'main.cjs')); }
    catch (e) { note(`the new copy did not load: ${e.message}`); app.relaunch(); app.exit(0); }   // .starting is still there, so the next launch goes back
  });
}
