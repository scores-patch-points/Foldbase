// The Electron half of live-page.mjs: the real desktop/main.cjs with a data folder of its own and no window to be seen. It opens each page in Browse, makes it interactive, and looks at the page and the panel.
'use strict';
const fs = require('node:fs'), path = require('node:path'), { app, safeStorage, shell, webContents } = require('electron');
app.setPath('appData', process.env.E2E_DATA); app.setPath('downloads', process.env.E2E_DATA);
if (!process.env.PAGES) app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost');
safeStorage.isEncryptionAvailable = () => true; safeStorage.encryptString = (s) => Buffer.from('sealed:' + Buffer.from(s).reverse().toString('hex')); safeStorage.decryptString = (b) => Buffer.from(String(b).slice(7), 'hex').reverse().toString();
shell.openExternal = async () => {}; if (app.dock) app.dock.hide();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); let failed = 0;
const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' \u2014 ' + detail : '')); };
async function waitFor(what, fn, ms = 90000) { const end = Date.now() + ms; let last; for (;;) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } if (Date.now() > end) throw new Error(`timed out waiting for ${what}: ${last}`); await sleep(200); } }
/** a picture of a view that is not on any screen: asked of the page itself, which draws it */
async function shot(c, name) { if (!process.env.SHOTS) return; try { if (!c.debugger.isAttached()) c.debugger.attach('1.3'); const r = await Promise.race([c.debugger.sendCommand('Page.captureScreenshot', { format: 'png' }), sleep(8000)]); if (r) fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from(r.data, 'base64')); else console.log('SEEN no picture of ' + name); } catch (e) { console.log('SEEN no picture of ' + name + ': ' + e.message); } finally { try { c.debugger.detach(); } catch { /* not attached */ } } }
const LOOK = '(()=>{const s=getComputedStyle(document.body);return JSON.stringify([document.documentElement.outerHTML.length,s.backgroundColor,s.fontFamily,document.images.length,document.styleSheets.length])})()';
app.on('browser-window-created', (_e, win) => {
  if (app.__drove) return; app.__drove = true; win.setOpacity(0); win.setIgnoreMouseEvents(true); win.setSize(1400, 900);
  win.webContents.once('did-finish-load', async () => {
    const js = (x) => win.webContents.executeJavaScript(x, true), panel = () => js('document.querySelector(".bz-live:not([hidden]) #pr-panel")?.innerText||""');
    try {
      await waitFor('the first screen or the app', () => js('window.alert=()=>{};window.confirm=()=>true;!!document.getElementById("bskip")||(typeof ENGINE!=="undefined"&&!!ENGINE&&typeof D!=="undefined"&&!!D)'));
      await js('document.getElementById("bskip")?.click();1'); await waitFor('the app', () => js('typeof ENGINE!=="undefined"&&!!ENGINE&&typeof D!=="undefined"&&!!D&&typeof webGo==="function"'));
      for (const p of JSON.parse(process.env.LIST)) {
        await js(`webGo(${JSON.stringify(p.url)});1`); const host = new URL(p.url).host, page = await waitFor('the page', () => webContents.getAllWebContents().find((c) => c !== win.webContents && c.getURL().includes(host) && c.getURL().split('/').pop() === p.url.split('/').pop() && !c.isLoading()), 40000); await sleep(800);
        const run = (x) => page.executeJavaScript(x), before = await run(LOOK);
        await waitFor('the button', () => js('!document.querySelector(".bz-livebtn").hidden&&!document.querySelector(".bz-livebtn").disabled')); await js('document.querySelector(".bz-livebtn").click();1');
        await waitFor('the panel', () => js('!document.querySelector(".bz-live").hidden'));
        const box = await js('(()=>{const h=document.querySelector(".bz-hole").getBoundingClientRect(),l=document.querySelector(".bz-live").getBoundingClientRect();return [h.width,h.right,l.left,l.width]})()'); ok(`${p.name}: the page stays on the screen, with the panel beside it`, box[0] > 300 && box[1] <= box[2] + 1, JSON.stringify(box));
        const wait = await js('document.querySelector(".bz-live .loading .bmark svg, .bz-live .loading .bmark img")?"mark":document.querySelector(".bz-live").innerText'); ok(`${p.name}: the app's own mark is shown while it is read`, wait === 'mark' || /Read by Elinor/.test(wait), wait); await shot(win.webContents, p.name + '-wait');
        const said = await waitFor('the reading', async () => { const t = await panel(); return /Read by Elinor|did not read|too long|not on this computer|not running/.test(t) && t; }, 240000); ok(`${p.name}: read`, /Read by Elinor/.test(said), said.slice(0, 200)); await sleep(600);
        ok(`${p.name}: how long it took is not said`, !/\d+ (second|minute)s?\b/.test(await js('document.querySelector(".bz-live").innerText.split("\\n")[0]')));
        const after = await run(LOOK); if (p.still) ok(`${p.name}: nothing in the page is changed`, before === after, before + ' ' + after);
        const n = await js('[document.querySelectorAll(".lp-need").length,document.querySelectorAll(".lp-step-row").length]'); console.log(`SEEN ${p.name}: ${n[0]} needed, ${n[1]} steps`);
        for (const w of p.has || []) ok(`${p.name}: the panel has "${w}"`, (await js('document.querySelector(".lp-offer")?.innerText||""')).includes(w)); for (const w of p.not || []) ok(`${p.name}: and not "${w}"`, !(await js('document.querySelector(".lp-offer")?.innerText||""')).includes(w)); if (p.none) ok(`${p.name}: no steps are claimed`, n[0] + n[1] === 0);
        await shot(page, p.name + '-page'); await shot(win.webContents, p.name + '-app');
        if (n[1]) { await js('document.querySelector(".lp-step-row").click();1'); await sleep(500); const top = await run('scrollY'); ok(`${p.name}: a step scrolls the page to its place`, !p.far || top > 0, String(top)); await shot(page, p.name + '-jump'); }
        const offer = () => js('document.querySelector(".lp-offer")?.innerText||""');
        if (p.layout) ok(`${p.name}: the layout made before is used by itself`, (await offer()).includes(p.layout), await offer());
        if (p.twice) {
          await js('document.querySelector("[aria-label=More]").click();1'); const t = await offer(); for (const w of p.twice) ok(`${p.name}: twice as much says "${w}"`, t.includes(w), t); await js('document.querySelector("[aria-label=Less]").click();1'); ok(`${p.name}: and once again is the page's own`, (await offer()).includes(p.has[0]));
          await js('lpMaking();1'); await shot(win.webContents, p.name + '-making'); await js('lpChange({order:"steps-first"});1'); await js('document.getElementById("lp-name").value="Kitchen";lpSave();1'); const u = await offer(); ok(`${p.name}: a layout is made and kept`, u.includes('Kitchen') && u.indexOf(p.has[1]) < u.indexOf(p.has[0]), u); await shot(win.webContents, p.name + '-layout');
        }
        if (p.base) {
          const at = await run(`(()=>{const e=[...document.querySelectorAll('p')].find((x)=>x.textContent.startsWith(${JSON.stringify(p.base[0])})),n=e.firstChild,i=${p.base[0].length - 1};e.scrollIntoView({block:'center'});const r=document.createRange();r.setStart(n,i);r.setEnd(n,i+1);const b=r.getBoundingClientRect();return [Math.round(b.left+b.width/2),Math.round(b.top+b.height/2)]})()`); await sleep(300); for (const type of ['mouseDown', 'mouseUp']) page.sendInputEvent({ type, x: at[0], y: at[1], button: 'left', clickCount: 1 });
          await waitFor('the number', () => js('!!document.querySelector(".bz-live input.lp-to")'), 8000); await js(`(()=>{const i=document.querySelector(".bz-live input.lp-to");i.value=${p.base[1]};i.onchange()})();1`); const t = await offer(); for (const w of p.base.slice(2)) ok(`${p.name}: "${p.base[0]}" made ${p.base[1]} gives "${w}"`, t.includes(w), t); ok(`${p.name}: and the number gone by is shown as it is now`, t.includes('Serves 6 people'), t); await shot(win.webContents, p.name + '-base');
          await js('[...document.querySelectorAll(".lp-need .lp-amount")][0].click();1'); await js('(()=>{const i=document.querySelector(".lp-need input.lp-to");i.value=3;i.onkeydown({key:"Enter",stopPropagation(){}})})();1'); ok(`${p.name}: an amount typed over moves the rest with it`, (await offer()).includes('2 potatoes'), await offer());
        }
        if (p.fault) {
          await js('lpWhyOpen();1'); const why = await waitFor('the page of what she goes by', () => js('document.querySelector(".bz-panel:not([hidden])")?.innerText||""'), 8000); ok(`${p.name}: what she goes by is there to read`, /Something to do/.test(why) && /shuffled/.test(why), why.slice(0, 300)); await shot(win.webContents, p.name + '-why');
          await js('document.querySelector("[aria-label=\\"Point at what is wrong on the page\\"]").click();1'); await sleep(400);
          const at = await run(`(()=>{const e=[...document.querySelectorAll('p')].find((x)=>x.textContent.includes(${JSON.stringify(p.fault)}));e.scrollIntoView({block:'center'});const b=e.getBoundingClientRect();return [Math.round(b.left+20),Math.round(b.top+12)]})()`); await sleep(300); for (const type of ['mouseDown', 'mouseUp']) page.sendInputEvent({ type, x: at[0], y: at[1], button: 'left', clickCount: 1 });
          const t = await waitFor('the stages', () => js('document.querySelector(".lp-stage")?document.querySelector(".bz-live").innerText:""'), 8000).catch((e) => e.message); ok(`${p.name}: a part pointed at says where it was lost`, /Where it was lost|It was kept in/.test(t), t); ok(`${p.name}: and is written down`, await js('LivePage.faults().length') === 1); await js('lpBack();1');
        }
        if (p.word) {
          const at = await run(`(()=>{const w=document.createTreeWalker(document.body,4);for(let n=w.nextNode();n;n=w.nextNode()){const i=n.nodeValue.indexOf(${JSON.stringify(p.word)});if(i<0)continue;n.parentElement.scrollIntoView({block:'center'});const r=document.createRange();r.setStart(n,i);r.setEnd(n,i+${p.word.length});const b=r.getBoundingClientRect();return [Math.round(b.left+b.width/2),Math.round(b.top+b.height/2)]}})()`); await sleep(300);
          for (const type of ['mouseDown', 'mouseUp']) page.sendInputEvent({ type, x: at[0], y: at[1], button: 'left', clickCount: 1 }); const head = await waitFor('the card', async () => { const t = await js('document.querySelector(".bz-live [onclick*=lpBack]")?document.querySelector(".bz-live #pr-panel h3").innerText:""'); return t; }, 8000).catch((e) => e.message); ok(`${p.name}: a word clicked on the page opens its card`, head.includes(p.card || p.word), head);
          await js('lpBack();1'); ok(`${p.name}: and back`, !p.has || await js('!!document.querySelector(".lp-offer")'));
        }
        if (p.link) { await run('document.querySelector("a").click()'); await waitFor('the link', () => page.getURL().endsWith(p.link), 8000).catch(() => {}); ok(`${p.name}: a link on the page still goes where it goes`, page.getURL().endsWith(p.link), page.getURL()); await waitFor('the panel gone', () => js('document.querySelector(".bz-live").hidden'), 8000).catch(() => {}); ok(`${p.name}: and the reading of the page before is put away`, await js('document.querySelector(".bz-live").hidden')); }
        else { await js('document.querySelector(".bz-livebtn").click();1'); await sleep(300); ok(`${p.name}: closed, the page has its whole width again`, await js('document.querySelector(".bz-live").hidden&&!document.querySelector(".bz-body").classList.contains("with-live")')); }
      }
    } catch (e) { ok('the run finished', false, e.message + ' | ' + (await panel().catch(() => '?')).slice(0, 300)); }
    console.log(failed ? `${failed} failed` : 'all passed'); app.exit(failed ? 1 : 0);
  });
});
require('../../desktop/main.cjs');
