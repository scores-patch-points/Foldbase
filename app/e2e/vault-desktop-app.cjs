// The Electron half of vault-desktop.mjs: the real desktop/main.cjs, with its data folder moved aside, a stand-in OS key (the keychain is never asked), windows that cannot be seen, and a vault that is not the Mac's.
// One run is one STAGE: old (no vault: things are put into the old storage), cut (moving in, killed part way), move, use (kept in the vault: read back, add, remove the old copy), again.
'use strict';
const electron = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { app, safeStorage, shell, dialog, webContents, session, BrowserWindow } = electron, STAGE = process.env.STAGE;

app.setPath('appData', process.env.E2E_DATA); app.setPath('downloads', path.join(process.env.E2E_DATA, 'downloads'));
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost');   // nothing leaves this computer
safeStorage.isEncryptionAvailable = () => true; safeStorage.encryptString = (s) => Buffer.from('sealed:' + Buffer.from(s).reverse().toString('hex')); safeStorage.decryptString = (b) => Buffer.from(String(b).slice(7), 'hex').reverse().toString();
shell.openExternal = async () => {}; dialog.showMessageBoxSync = (o) => { console.log('SAID', o.message); return (o.buttons || ['']).length - 1; }; dialog.showMessageBox = async () => ({ response: 1 }); app.relaunch = () => {};
if (app.dock) app.dock.hide();
const start = require('../../desktop/vault/start.cjs'); start.where = () => [process.env.VAULT_CONFIG, [0, process.getuid()]]; start.testing = true;   // the resolver rule above is one of the ways in it refuses
electron.powerMonitor.getSystemIdleTime = () => 0;

let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' — ' + detail : '')); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, f, ms = 900_000) { const end = Date.now() + ms; let last; for (;;) { try { last = await f(); if (last) return last; } catch (e) { last = e.message; } if (Date.now() > end) throw new Error(`waited for ${what}: ${last}`); await sleep(200); } }
app.on('browser-window-created', (_e, w) => { w.hide(); w.show = () => { w.wanted = true; w.webContents.setBackgroundThrottling(false); }; const { hide } = w; w.hide = () => { w.wanted = false; hide.call(w); }; w.wanted = true; w.focus = () => {}; w.isVisible = () => w.wanted; });
const M = JSON.parse(process.env.MARKS), WORDS = process.env.WORDS, one = (part) => webContents.getAllWebContents().find((c) => !c.isDestroyed() && c.getURL().includes(part));
const page = () => until('Foldbase', () => one('/index.html')), js = async (x) => (await page()).executeJavaScript(x, true), box = () => until('the vault window', () => one('vault/window.html'));
const vault = async (what, value) => (await box()).executeJavaScript(`vault.do(${JSON.stringify(what)}, ${JSON.stringify(value ?? null)})`);
const ready = () => until('it to open', () => js('!!window.ENGINE'), Number(process.env.WAIT) || 900_000).catch(async (e) => { throw new Error(`${e.message} | the page said: ${await js('String(window.__ENGINE_ERROR&&window.__ENGINE_ERROR.message)+" "+(document.getElementById("main")||document.body).innerText.slice(0,300)')}`); });
const menu = (label) => { for (const m of electron.Menu.getApplicationMenu().items) for (const i of m.submenu.items) if (i.label === label) return i.click(); throw new Error('no ' + label); };
const said = (e) => js('window.ENGINE.viewAll().map((e)=>JSON.stringify(e.body)).join(" ")').then((t) => t.includes(e));
const openAs = async (space, pass) => { await until('the page', () => js('!!window.__EODB_BOOT')); await js(`window.ENGINE=null;sessionStorage.setItem('eodb-space',${JSON.stringify(space)});__EODB_BOOT.open({space:${JSON.stringify(space)}${pass ? `,passphrase:${JSON.stringify(pass)}` : ''}}).then(()=>1)`); await ready(); };
const sealedSettings = () => js('window.ENGINE.vaultKey().then((k)=>EODB_VAULT.open(k)).then(()=>1)');   // what boot() does once a space is open (openAs goes round it)
const add = (id, name) => js(`Promise.resolve(window.ENGINE.append('folder+',{id:${JSON.stringify(id)},sec:'notes',name:${JSON.stringify(name)},parent:null})).then(()=>window.ENGINE.settle()).then(()=>1)`);
// connections (connect.mjs): both ends of one, made on this one device through the app's own relay, and the Foldbase password
const CONN = `(()=>{const B=window.__EODB_BOOT,E=window.ENGINE;return EODB_CONNECT.makeConnect({main:E,openLink:B.openLink,dropLink:B.dropLink,routes:['relay:'+location.origin],extra:async()=>null,keep:{get:()=>E.heldNote('connect'),set:(v)=>E.holdNote('connect',v)}})})()`;
const joinTwo = (label, pass) => js(`(async()=>{const C=${CONN};try{${pass ? `await C.setPassword(${JSON.stringify(pass)});` : ''}const s=await C.show({label:${JSON.stringify(label)}}),t=C.take(s.code,{label:${JSON.stringify(label)},shown:(x)=>s.reply(x)});await Promise.all([s.done,t]);return C.list().length}finally{C.close()}})()`);
const connected = (pass) => js(`(async()=>{const C=${CONN};try{await C.load();const out={labels:C.list().map((r)=>r.label),right:await C.checkPassword(${JSON.stringify(pass)}),wrong:await C.checkPassword('not it at all'),opened:0};for(const r of C.list()){const e=await C.engine(r.id);if(e.viewAll().length)out.opened++;}return out}finally{C.close()}})()`);
const lane = (s = session) => s.fromPartition('persist:foldbase-lane-example.org');

const stages = {
  async old() {
    await ready(); await openAs('Kiln'); await add('f1', M.entry); await js('window.ENGINE.close();1');
    await openAs('Heron'); await add('f2', M.locked); await js(`window.ENGINE.addPassword(${JSON.stringify(M.password)}).then(()=>1)`); await js(`EODB_STAY.keep('Heron',${JSON.stringify(M.password)}).then(()=>1)`);
    await js(`localStorage.setItem('eodb-spaces','["Kiln","Heron"]');localStorage.setItem('eodb-space','Kiln');localStorage.setItem('eodb-first','Kiln');localStorage.setItem('eodb-labels',${JSON.stringify(JSON.stringify({ Elsewhere: M.setting }))});1`);
    await openAs('Kiln'); await sealedSettings(); await js(`localStorage.setItem('eodb-tried','sealed and kept');EODB_VAULT.settled().then(()=>1)`); await js(`EODB_MEDIA.keep('clip-1',new Blob([new Uint8Array(9000000),${JSON.stringify(M.media)}],{type:'video/mp4'})).then(()=>1)`);
    ok('a connection and a Foldbase password were made', await joinTwo(M.friend, M.fbpass) === 2);
    await js(`EODB_GKEY.deviceBox({name:'foldbase-drive-html:x',valid:()=>true,pick:(k)=>k}).save({code:${JSON.stringify(M.key)}}).then(()=>1)`);
    await js(`AgentFs.opfsFs().then((f)=>f.write('notes/a.txt',${JSON.stringify(M.text)})).then(()=>1)`);
    await js(`caches.open('foldbase-web-v1').then((c)=>c.put('https://cache.invalid/x',new Response(${JSON.stringify(M.read)}))).then(()=>1)`);
    await js(`foldbaseHost.passwords.save('https://example.org','ana',${JSON.stringify(M.login)})`);
    await lane().cookies.set({ url: 'https://example.org/', name: 'session', value: M.cookie, httpOnly: true, secure: true, expirationDate: Date.now() / 1000 + 1e6 }); await lane().cookies.flushStore();
    fs.writeFileSync(path.join(app.getPath('userData'), 'signins.json'), JSON.stringify({ moved: true, always: [], kept: ['example.org'] })); session.defaultSession.flushStorageData();
    ok('things were put into the old storage', true); await sleep(1500);
  },
  async plain() { await until('the page', () => js('!!window.__EODB_BOOT')); await sleep(3000); console.log('PASS facts ' + await js(`(async()=>JSON.stringify([localStorage.getItem('eodb-space'),localStorage.getItem('eodb-spaces'),window.__SPACE,await __EODB_BOOT.keymodeFor('Kiln'),await __EODB_BOOT.keymodeFor('Heron'),await EODB_STAY.take('Heron'),await EODB_STAY.take('Kiln')]))()`)); await openAs('Kiln'); ok('the old Foldbase opens again', await said(M.entry)); },
  async cut() {
    await ready(); ok('with a vault that is empty, the old Foldbase opens as it did', await js('localStorage.getItem("eodb-labels")').then((t) => t.includes(M.setting)) && !await js('!!window.EODB_KEEP'));
    menu('Vault…'); await box(); await vault('unlock', WORDS); ok('the vault offers to move it in', (await vault('look')).next === 'move');
    vault('move').catch(() => {}); await until('part of it to be copied', async () => fs.readdirSync(process.env.VAULT_PIECES).length > 6); console.log('KILL'); process.kill(process.pid, 'SIGKILL');
  },
  async cutlate() { start.step = async (s) => { if (s === 'copied') { console.log('KILL'); process.kill(process.pid, 'SIGKILL'); await sleep(1e6); } }; await ready(); menu('Vault…'); await box(); await vault('unlock', WORDS); await vault('move'); },
  async cutremove() { start.step = async (s) => { if (s === 'removing') { fs.rmSync(path.join(app.getPath('userData'), 'Local Storage'), { recursive: true }); console.log('KILL'); process.kill(process.pid, 'SIGKILL'); await sleep(1e6); } }; await vault('unlock', WORDS).catch(() => {}); await ready(); menu('Vault…'); await box(); await until('the offer', async () => (await vault('look')).next === 'remove'); await vault('removeOld'); },
  async move() {
    await ready(); await openAs('Kiln'); ok('killed part way, the old copy is still the Foldbase', await said(M.entry));
    menu('Vault…'); await box(); await vault('unlock', WORDS); const r = await vault('move'); ok('moved in, every piece compared', r.screen === 'moved', JSON.stringify(r)); const l = await vault('look'); ok('the old copy cannot be removed before it opened from the vault', !l.next && !!(await vault('removeOld')).error, JSON.stringify(l));
  },
  async use() {
    ok('nothing opens before the vault', !one('/index.html')); ok('a wrong passphrase opens nothing', !!(await vault('unlock', 'not the words at all')).error && !one('/index.html')); await vault('unlock', WORDS);
    await ready(); ok('it opens from the vault', await js('!!window.EODB_KEEP')); await openAs('Kiln'); ok('the space without a password', await said(M.entry));
    ok('settings', (await js('localStorage.getItem("eodb-labels")')).includes(M.setting)); await sealedSettings(); ok('the sealed settings', await js('localStorage.getItem("eodb-tried")') === 'sealed and kept', await js('String(localStorage.getItem("eodb-tried"))')); ok('the password kept for a space', await js(`EODB_STAY.take('Heron')`) === M.password); await openAs('Heron', M.password); ok('the space with a password', await said(M.locked)); await openAs('Kiln');
    ok('a kept video, whole', await js(`EODB_MEDIA.fileFor('clip-1').then((f)=>f.slice(9000000).text().then((t)=>f.size===9000000+t.length?f.type+t:''))`) === 'video/mp4' + M.media);
    ok('a sign-in key', await js(`EODB_GKEY.deviceBox({name:'foldbase-drive-html:x',valid:()=>true,pick:(k)=>k}).load().then((k)=>k.code)`) === M.key); ok('the workspace', await js(`AgentFs.opfsFs().then((f)=>f.read('notes/a.txt'))`) === M.text);
    let c = await connected(M.fbpass); ok('the connections came along, and open', c.labels.filter((l) => l === M.friend).length === 2 && c.opened === 2, JSON.stringify(c)); ok('the Foldbase password is still the Foldbase password', c.right && !c.wrong);
    c = await connected(WORDS); ok('and the vault\u2019s words are not', !c.right); ok('a connection made in the vault', await joinTwo(M.friend2) === 4);
    ok('saved logins', JSON.stringify(await js('foldbaseHost.passwords.list()')).includes('ana')); ok('kept sign-ins', JSON.stringify(await js('foldbaseHost.browser.signins()')).includes('example.org'), JSON.stringify(await js('foldbaseHost.browser.signins()')));
    await add('f3', M.later); await js(`localStorage.setItem('eodb-theme',${JSON.stringify(M.theme)});1`); await js(`EODB_MEDIA.keep('clip-2',new Blob([${JSON.stringify(M.media2)}],{type:'audio/mpeg'})).then(()=>1)`); await js(`foldbaseHost.passwords.save('https://b.example','bo',${JSON.stringify(M.login2)})`);
    await js(`new Promise((y,n)=>{const q=indexedDB.open('made-up',1);q.onupgradeneeded=()=>q.result.createObjectStore('x');q.onsuccess=()=>{const t=q.result.transaction('x','readwrite');t.objectStore('x').put(${JSON.stringify(M.memory)},'a');t.oncomplete=()=>y(1);t.onerror=n;}})`);
    const w = BrowserWindow.fromWebContents(await page()); menu('Vault…'); await box(); await until('the old copy to be offered for removal', async () => (await vault('look')).next === 'remove');
    await vault('lock'); await until('the page to go', () => w.isDestroyed()); ok('locked: the page is gone', true); await until('nothing of it to answer', () => !one('/index.html'), 20_000); ok('and nothing of it answers', true); process.kill(process.pid, 'SIGUSR1'); await sleep(500); ok('a signal from another program does not open the debugger', !require('node:inspector').url()); await vault('unlock', WORDS).catch(() => {}); await until('the page to come back', () => one('/index.html')); await ready(); await openAs('Kiln'); ok('unlocked: it is back, with what was added', await said(M.later) && await js('localStorage.getItem("eodb-theme")') === M.theme);
    await sleep(500);
  },
  async remove() {
    await vault('unlock', WORDS).catch(() => {}); await ready(); menu('Vault…'); await box(); const r = await vault('removeOld'); ok('the old copy is removed, asked for and confirmed on its own, after a try that was killed', r.screen === 'removed', JSON.stringify(r)); await sleep(1000);
  },
  async again() {
    await vault('unlock', WORDS); await ready(); await openAs('Kiln'); ok('opened again after the old copy is gone: all of it', await said(M.entry) && await said(M.later)); ok('what was only cached or browsed is not kept', !(await js('indexedDB.databases().then((d)=>JSON.stringify(d))')).includes('made-up'));
    const c = await connected(M.fbpass); ok('every connection, and the password, after that', c.labels.length === 4 && c.labels.includes(M.friend2) && c.opened === 4 && c.right, JSON.stringify(c));
    ok('the second login', JSON.stringify(await js('foldbaseHost.passwords.list()')).includes('b.example')); ok('a kept sound', await js(`EODB_MEDIA.fileFor('clip-2').then((f)=>f.text())`) === M.media2); const jar = await js('foldbaseHost.browser.signins()'); ok('the kept sign-in', JSON.stringify(jar).includes('example.org')); await sleep(1000);
  },
};
app.whenReady().then(async () => {
  try { await stages[STAGE](); } catch (e) { ok(`the ${STAGE} run finished`, false, e.message); }
  console.log(failed ? `${failed} failed` : 'all passed'); process.exitCode = failed ? 1 : 0; const t = setTimeout(() => app.exit(failed ? 1 : 0), 15_000); t.unref(); app.once('will-quit', () => setTimeout(() => app.exit(failed ? 1 : 0), 500)); app.quit();
});
require('../../desktop/main.cjs');
