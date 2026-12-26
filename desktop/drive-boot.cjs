// drive-boot.cjs: how the Foldbase.app that lies on a sealed drive starts (desktop/pack-drive.mjs). It opens the drive beside it in Foldbase's window, with the program the drive carries (tool/), run by the app's own Electron: the computer needs nothing.
// It keeps nothing on the computer: what the window itself needs is in a folder that goes when it quits. Files opened from the drive may leave traces of their own in other programs.
'use strict';
const { app, BrowserWindow, dialog, Menu, shell } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawn } = require('node:child_process');

app.setName('Foldbase'); const own = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-drive-')); app.setPath('userData', own);
if (process.env.FOLDBASE_QUIET) { app.dock?.hide(); app.on('browser-window-created', (_e, w) => { w.hide(); w.show = () => {}; w.focus = () => {}; }); }   // for tests: nothing on screen
const beside = path.resolve(__dirname, '..', '..', '..', '..'), sealed = (d) => fs.existsSync(path.join(d, 'drive.json')) && fs.existsSync(path.join(d, 'tool', 'tools', 'seal-drive.mjs'));
const found = () => { const l = sealed(beside) ? [beside] : fs.readdirSync(beside, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => path.join(beside, e.name)).filter(sealed); return l; };
let hyphae = null, left = false;
const open = async () => {
  const [drive] = found(); if (!drive) throw new Error('There is no drive of files beside this app, or its files are still being moved in. Open Foldbase from the drive itself.');
  hyphae ||= require('./hyphae-drive.cjs').createHyphaeDrives({ BrowserWindow, shell, spawn, fs, path, dir: path.join(drive, 'tool'), find: async () => found(), title: 'Foldbase' }); await hyphae.open();
};
app.whenReady().then(async () => {
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { label: 'File', submenu: [{ label: 'Read Me', click: () => shell.openPath(path.join(beside, 'README.html')) }, { role: 'close' }] }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }]));
  try { await open(); } catch (e) { if (process.env.FOLDBASE_QUIET) console.error(e.message); else await dialog.showMessageBox({ message: 'Foldbase could not open this drive', detail: e.message }); app.quit(); }
});
app.on('activate', () => { if (!left && hyphae && !BrowserWindow.getAllWindows().length) open().catch(() => {}); });
app.on('window-all-closed', () => app.quit());   // closing the window locks the drive
app.on('before-quit', (e) => {
  if (left || !hyphae) return; e.preventDefault(); if (hyphae.leaving) return; hyphae.leaving = true;
  hyphae.stop().then(async (all) => {
    if (all) { left = true; return app.quit(); }
    hyphae.leaving = false; await dialog.showMessageBox({ message: 'The drive is still in use', detail: 'A file on it is open in another program. Close it there, then quit Foldbase again. Do not unplug the drive yet.' }); open().catch(() => {});
  });
});
app.on('quit', () => { try { fs.rmSync(own, { recursive: true, force: true }); } catch { /* the system clears it */ } });
