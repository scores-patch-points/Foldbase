'use strict';
// The vault's small window: set up, unlock, move Foldbase in, lock. It is there only on a Mac where the vault was installed (roles.mjs, start.cjs).
const path = require('node:path');
const load = (f) => import(require('node:url').pathToFileURL(path.join(__dirname, f)).href);

async function createVaultWindow({ BrowserWindow, ipcMain, config, acts = {}, changed = () => {}, closed = () => {} }) {
  const { createFlow } = await load('flow.mjs'); let win = null, told = Promise.resolve();
  const flow = createFlow(config, { acts, changed: (s, why) => { if (win && !win.isDestroyed()) win.webContents.send('foldbase:vault:changed', s); told = told.then(() => changed(s, why)).catch((e) => console.warn('Foldbase: the vault:', e.message)); } });
  ipcMain.handle('foldbase:vault', (e, what, value) => { if (!win || e.sender !== win.webContents || e.senderFrame !== win.webContents.mainFrame) throw new Error('not for this page'); return flow.do(String(what), value); });
  const show = () => {
    if (win) { win.show(); return win.focus(); }
    win = new BrowserWindow({ width: 420, height: 460, resizable: false, title: 'Vault', backgroundColor: '#17171a', webPreferences: { preload: path.join(__dirname, 'window-preload.cjs'), partition: 'foldbase-vault-window', contextIsolation: true, sandbox: true, nodeIntegration: false } });
    win.setContentProtection(true);   // the recovery key is not in a screenshot or a shared screen
    win.setMenuBarVisibility(false); win.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.on('closed', () => { win = null; closed(); }); win.loadFile(path.join(__dirname, 'window.html'));
  };
  return { show, hide: () => { if (win) win.destroy(); }, window: () => win, vault: flow.vault, hello: flow.hello, do: flow.do, end: flow.close };
}
module.exports = { createVaultWindow };
