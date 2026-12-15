// Run this branch's desktop app beside the installed one, with a data folder of its own, so the installed app's data is not touched:
//
//   desktop/node_modules/.bin/electron app/e2e/try-desktop.cjs
//
// It is the real app talking to the real services: whatever you sign in to here, you sign in to for real. What it keeps is in "foldbase-try" in your
// application data folder; delete that folder to forget it.
'use strict';
const { app, safeStorage } = require('electron');
const path = require('node:path');
app.setPath('appData', process.env.TRY_DATA || path.join(app.getPath('appData'), 'foldbase-try'));
// TRY_CHECK: only shows that it starts and where it keeps things, unseen, asking the keychain for nothing and reaching nothing outside this computer
if (process.env.TRY_CHECK) {
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost');
  safeStorage.isEncryptionAvailable = () => false;
  app.on('browser-window-created', (_e, win) => { win.setOpacity(0); win.webContents.once('did-finish-load', () => { console.log('TRY OK ' + app.getPath('userData')); app.exit(0); }); });
}
require('../../desktop/main.cjs');
