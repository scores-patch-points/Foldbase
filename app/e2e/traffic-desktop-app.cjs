// The Electron half of traffic-desktop.mjs: the real desktop/main.cjs with its data folder moved aside, a stand-in OS key and a window that cannot be seen.
'use strict';
const electron = require('electron'), fs = require('node:fs'), path = require('node:path'), { app, safeStorage, BrowserWindow, session } = electron;
app.setPath('appData', process.env.E2E_DATA); app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost');
safeStorage.isEncryptionAvailable = () => true; safeStorage.encryptString = (s) => Buffer.from('sealed:' + s); safeStorage.decryptString = (b) => String(b).slice(7); electron.shell.openExternal = async () => {}; if (app.dock) app.dock.hide();
let failed = 0; const ok = (name, pass, more = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (!pass ? ' : ' + String(more).slice(0, 900) : '')); }, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function drive(win) {
  const js = (x) => win.webContents.executeJavaScript(x, true), until = async (x, ms = 60000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) if (await js(x).catch(() => false)) return true; return false; };
  ok('the app opens', await until('typeof D!=="undefined"&&!!D&&!!window.ENGINE&&typeof HM!=="undefined"&&!!HM', 90000));
  await js("fetch('https://page.made-up.example/a-path',{mode:'no-cors'}).catch(()=>0);1");
  await js("foldbaseHost.browser.open({id:'t1',url:'https://tab.made-up.example/a-path',private:false}).catch(()=>0);foldbaseHost.browser.open({id:'t2',url:'https://hidden.made-up.example/',private:true}).catch(()=>0);1");
  const part = session.fromPartition('small-window'), small = new BrowserWindow({ show: false, webPreferences: { partition: 'small-window' } }); small.loadURL('https://small.made-up.example/').catch(() => {}); void part;
  await js("goTool('heimdall');1").catch(() => js("U.sel='heimdall';render();1")); await js("heimFilter('Network');1");
  ok('the page, a tab, a private tab and a small window are on it', await until("HEIM.net&&HEIM.net.programs!==null&&['page.made-up.example','tab.made-up.example','small.made-up.example','Private tab'].every(k=>document.body.innerText.includes(k))"), await js("JSON.stringify([HEIM.netSay,HEIM.net&&HEIM.net.rows.filter(r=>!r.local)])"));
  ok('the private tab\'s address is nowhere', !(await js("JSON.stringify(HEIM.net)")).includes('hidden.made-up'));
  ok('the page\'s request is there once', (await js("heimNet().filter(r=>r.who==='page.made-up.example').length")) === 1);
  ok('the system\'s own list finds none of ours unrecorded', (await js('HEIM.net.missed')) === 0, await js("JSON.stringify(HEIM.net.rows.filter(r=>r.who.includes('not recorded')))"));
  const rec = await js("heimAsk('traffic-record',{}).then(r=>r.record)"); ok('the record has no path and no private address', rec.includes('tab.made-up.example') && !rec.includes('a-path') && !rec.includes('hidden.made-up'));
  console.log('NOTE ' + await js('heimNetSay()')); if (process.env.SHOTS) { await sleep(500); fs.writeFileSync(path.join(process.env.SHOTS, 'desktop-network.png'), (await win.webContents.capturePage()).toPNG()); }
}
app.on('browser-window-created', (_e, win) => { if (app.__drove) return; app.__drove = true; win.setOpacity(0); win.setIgnoreMouseEvents(true); win.webContents.once('did-finish-load', async () => { try { await drive(win); } catch (e) { ok('the run finished', false, e.stack); } console.log('DONE'); app.exit(failed ? 1 : 0); }); });
require('../../desktop/main.cjs');
