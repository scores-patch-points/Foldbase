// The Electron half of desktop-code.mjs: the real desktop/main.cjs with a data folder of its own, a stand-in OS key (the keychain is never asked) and no window to be seen. It presses "Add a device" and says how long the code took.
'use strict';
const fs = require('node:fs'), path = require('node:path'), { app, safeStorage, shell } = require('electron');
app.setPath('appData', process.env.E2E_DATA); const DOWNLOADS = path.join(process.env.E2E_DATA, 'downloads'); fs.mkdirSync(DOWNLOADS, { recursive: true }); app.setPath('downloads', DOWNLOADS);
if (!process.env.REAL) app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost');
safeStorage.isEncryptionAvailable = () => true; safeStorage.encryptString = (s) => Buffer.from('sealed:' + Buffer.from(s).reverse().toString('hex')); safeStorage.decryptString = (b) => Buffer.from(String(b).slice(7), 'hex').reverse().toString();
shell.openExternal = async () => {}; if (app.dock) app.dock.hide();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); let failed = 0;
const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' \u2014 ' + detail : '')); };
async function waitFor(what, fn, ms = 180000) { const end = Date.now() + ms; let last; for (;;) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } if (Date.now() > end) throw new Error(`timed out waiting for ${what}: ${last}`); await sleep(100); } }
app.on('browser-window-created', (_e, win) => {
  if (app.__drove) return; app.__drove = true; win.setOpacity(0); win.setIgnoreMouseEvents(true);
  win.webContents.once('did-finish-load', async () => {
    const js = (x) => win.webContents.executeJavaScript(x, true);
    try {
      await waitFor('the first screen or the app', () => js('window.__said=[];window.alert=(m)=>{__said.push(String(m))};window.confirm=()=>true;!!document.getElementById("bskip") || (typeof ENGINE!=="undefined" && !!ENGINE && typeof D!=="undefined" && !!D)'));
      await js('document.getElementById("bskip")?.click();1'); await waitFor('the app', () => js('typeof ENGINE!=="undefined" && !!ENGINE && typeof D!=="undefined" && !!D && !!window.EODB_CONNECT'));
      for (const turn of ['at once after a fresh start', 'a second time']) {
        const t0 = Date.now(); await js('addDeviceSheet();1');
        const kind = await waitFor('a code', () => js('(document.getElementById("besideshort")?.src||"").startsWith("data:image")?"short":(document.getElementById("besideqr")?.src||"").startsWith("data:image")?"long":""')), s = (Date.now() - t0) / 1000;
        ok(`${turn}: a ${kind} code in ${s.toFixed(1)} s`, s < 10, s + ' s'); if (process.env.REAL) ok('and it is the short one, for a camera', kind === 'short');
        if (process.env.SHOTS) { await sleep(500); fs.writeFileSync(path.join(process.env.SHOTS, 'desktop-code.png'), (await win.webContents.capturePage()).toPNG()); }
        await js('closeM();1');
      }
    } catch (e) { ok('the run finished', false, e.message + ' | ' + await js('(document.getElementById("sheet")?.innerText||"")+" said: "+JSON.stringify(window.__said||[])').catch(() => '?')); }
    console.log(failed ? `${failed} failed` : 'all passed'); app.exit(failed ? 1 : 0);
  });
});
require('../../desktop/main.cjs');
