// The Electron half of word-panel-desktop.mjs: the real desktop/main.cjs with its data folder moved aside, a stand-in OS key and a window that cannot be seen. It opens a page in the Browser, makes it interactive and clicks words in it.
'use strict';
const electron = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { app, safeStorage, shell } = electron;
app.setPath('appData', process.env.E2E_DATA); app.setPath('downloads', process.env.E2E_DATA);
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost');   // nothing outside this computer resolves
safeStorage.isEncryptionAvailable = () => true;
safeStorage.encryptString = (s) => Buffer.from('sealed:' + Buffer.from(s).reverse().toString('hex'));
safeStorage.decryptString = (b) => Buffer.from(String(b).slice(7), 'hex').reverse().toString();
electron.clipboard.writeText = () => {}; shell.openExternal = async () => {};
if (app.dock) app.dock.hide();
let failed = 0; const ok = (name, pass, more = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (!pass && more ? ' — ' + more : '')); return pass; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function drive(win) {
  const js = (x) => win.webContents.executeJavaScript(x, true), until = async (x, ms = 60000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await js(x).catch(() => false)) return true; return false; };
  const shot = async (n) => { if (process.env.SHOTS) { await sleep(500); fs.writeFileSync(path.join(process.env.SHOTS, `desktop-${n}.png`), (await win.webContents.capturePage()).toPNG()); } };
  const card = () => js(`document.querySelector('.bz-livebody #pr-panel')?.innerText||''`);
  const click = async (word, n = 0) => { const p = await js(`(()=>{let k=${n};const w=document.createTreeWalker(document.querySelector('.bz-livebody #pr-text'),4);for(let t=w.nextNode();t;t=w.nextNode()){const i=t.nodeValue.indexOf(${JSON.stringify(word)});if(i<0||k-->0)continue;const r=document.createRange();r.setStart(t,i);r.setEnd(t,i+${word.length});t.parentElement.scrollIntoView({block:'center'});const b=r.getClientRects()[0];return{x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)};}return null})()`); if (!p) return false; for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x: p.x, y: p.y, button: 'left', clickCount: 1 }); await sleep(300); return true; };
  ok('the app opens', await until('typeof D!=="undefined"&&!!D&&!!window.ENGINE&&!!window.LivePage', 180000));
  await js(`(async()=>{await appendQ('doc+',{id:'mine',ws:'w1',title:'Boats I like',kind:'note'});await appendQ('blk+',{doc:'mine',id:'mb',after:null,t:'p',x:'The Marigold is the boat I like best.'});D=fold();render();return 1})()`);
  await js(`openBrowser().then(()=>webGo(${JSON.stringify(process.env.PAGE)})).then(()=>1)`);
  ok('the page loads in the Browser', await until(`BZ&&!!document.querySelector('.bz-livebtn:not([hidden]):not([disabled])')`)); await sleep(2500); const began = Date.now();
  await js(`BZ.command('live');1`); ok('its words are there at once, before any reading', await until(`!!document.querySelector('.bz-livebody #pr-text')&&document.querySelector('.bz-livebody #pr-text').innerText.includes('ferry pilot')`));
  await click('customs'); ok('a word clicked while Elinor reads has a card', (await card()).startsWith('customs'), await card()); await shot('while-reading');
  const read = await until(`PR&&PR.state==='ready'`, 900000); console.log(`read in ${Date.now() - began} ms`); ok('Elinor read the page', read, await js(`document.querySelector('.bz-live')?.innerText.slice(0,300)||''`));
  await sleep(400); ok('the card stayed on the word', (await card()).startsWith('customs'), (await card()).slice(0, 80));
  await click('Marigold'); await until('WA_MORE&&WA_MORE.done&&WA_MORE.dict', 20000); let c = await card(); console.log('CARD ' + JSON.stringify(c)); ok('a name on the page: where it is said, and your own note that has it', c.startsWith('Marigold') && c.includes('carries passengers') && c.includes('Boats I like'), c); await shot('page-name');
  await click('she '); c = await card(); ok('“she” opens the person', c.includes('as Elinor takes it') && c.includes('ferry pilot'), c.slice(0, 300)); await shot('page-she'); console.log('CARD ' + JSON.stringify(c.slice(0, 500)));
  ok('Wikipedia is offered, and asked only when pressed', /this sends/i.test(c) || /on wikipedia/i.test(c), c.slice(-300));   // regex-ok: the app's own words
  ok('markup in the page stayed text', !(await js('window.__pwned')) );
  await js(`BZ.command('live');1`); await sleep(300); await js(`BZ.command('live');1`); await sleep(500); ok('shown again without a second reading', (await js('PR&&PR.state')) === 'ready');
  ok('the reading is kept sealed in the Foldbase', (await js(`ENGINE.readings.of('web').then(x=>x.length)`)) === 1);
}
app.on('browser-window-created', (_e, win) => {
  if (app.__drove) return; app.__drove = true; win.setOpacity(0); win.setIgnoreMouseEvents(true);
  win.webContents.once('did-finish-load', async () => { try { await drive(win); } catch (e) { ok('the run finished', false, String(e.stack)); } console.log(failed ? `${failed} failed` : 'all passed'); app.exit(failed ? 1 : 0); });
});
require('../../desktop/main.cjs');
