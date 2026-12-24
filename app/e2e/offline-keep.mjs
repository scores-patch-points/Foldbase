// offline-keep.mjs: with no network, the browser is asked to keep the data, what it may still do is said, and one press makes a backup that opens.
//   node app/e2e/offline-keep.mjs [desktop|phone]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CHROME } from './chrome.mjs';
import { host, gate, browser, ok, done, sleep, READY } from './offline-lib.mjs';

if (!CHROME) { console.log('no Chrome here: not run'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-keep-'));
const web = await host(), app = await gate(web.port), LONG = 400000;
try {
  for (const shape of process.argv[2] ? [process.argv[2]] : ['desktop', 'phone']) {
    console.log(`-- ${shape}`); await app.set('up');
    const downloads = path.join(dir, `down-${shape}`); fs.mkdirSync(downloads);
    const b = await browser(path.join(dir, shape), { shape, downloads, routes: [] });
    await b.go(`${app.url}/`);
    ok('starts', await b.until(READY, LONG), b.errors.join(' / '));
    await b.run(`(async()=>{ if(!D.ws.length) await seedStart(); await act('doc+',{id:'n1',ws:'w1',title:'keep me',kind:'note'}); })()`, LONG);
    await b.until('window.EODB_KEPT===0', LONG);
    await app.set('down'); await b.reload();
    ok('offline: starts', await b.until(`${READY} && D.docs.length>0`, LONG), b.errors.join(' / '));
    ok('the browser was asked, and there is an answer', await b.until('typeof KEPT_BY_BROWSER==="boolean"', 60000));
    console.log(`   persisted: ${await b.run('KEPT_BY_BROWSER')}`);
    if (shape === 'phone') ok('an iPhone in Safari is warned where it will be seen, with a backup one press away', await b.until(`document.getElementById('keepbar')?.textContent.includes('7 days')`, 60000), await b.run(`document.getElementById('keepbar')?.textContent||'no bar'`));
    else ok('no warning strip on a browser that does not delete on a clock', await b.run(`!document.getElementById('keepbar')`));
    await b.run('openStorage()');
    const card = () => b.run(`document.getElementById('keeping')?.textContent||''`);
    ok('Storage says what can still erase it', await b.until(`!!document.getElementById('keeping')`, 30000) && /backup/i.test(await card()), await card());
    if (shape === 'phone') ok('and does not call it safe on an iPhone', (await card()).includes('7 days'), await card());
    await b.run(`document.getElementById('backupnow').click()`);
    ok('one press: a backup is made and its key shown', await b.until(`!!document.getElementById('backupkey')`, LONG), await b.run(`document.getElementById('sheet').textContent.slice(0,300)`));
    const key = await b.run(`document.getElementById('backupkey')?.value||''`);
    let name = ''; for (let i = 0; i < 100 && !name; i++) { await sleep(200); name = fs.readdirSync(downloads).find((n) => n.endsWith('.phr')) || ''; }
    ok('the file is there', !!name && !fs.readFileSync(path.join(downloads, name)).includes('keep me'), String(fs.readdirSync(downloads)));
    if (name) ok('and the key opens it', await b.run(`(async()=>{const M=await import('./portable/open.mjs');const u=Uint8Array.from(atob(${JSON.stringify(fs.readFileSync(path.join(downloads, name)).toString('base64'))}),(c)=>c.charCodeAt(0));return !!(await M.readPhr(u,${JSON.stringify(key)})).link;})()`, LONG).catch((e) => e.message) === true);
    await b.close();
  }
} catch (e) { ok(e.message, false); }
finally { app.close(); web.close(); }
done();
