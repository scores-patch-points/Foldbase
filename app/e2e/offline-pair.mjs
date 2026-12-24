// offline-pair.mjs: two devices with no internet and no relay. (1) Already linked: a code each way makes a straight link on the same network and
// writing crosses both ways. (2) Never linked: a backup file and its key, carried across, on the first screen.  node app/e2e/offline-pair.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CHROME } from './chrome.mjs';
import { startRelay } from '../relay.mjs';
import { host, gate, browser, ok, done, sleep, READY } from './offline-lib.mjs';

if (!CHROME) { console.log('no Chrome here: not run'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-pair-')), LONG = 400000;
const web = await host(), relay = await startRelay({ work: null });
const app = await gate(web.port), rel = await gate(Number(new URL(relay.url).port));
const routes = [`relay:${rel.url}`];
const has = (title) => `D.docs.some((d)=>d.title===${JSON.stringify(title)})`;
try {
  const downloads = path.join(dir, 'down'); fs.mkdirSync(downloads);
  const a = await browser(path.join(dir, 'a'), { routes, downloads });
  await a.go(`${app.url}/`);
  ok('the first device (desktop) starts', await a.until(READY, LONG), a.errors.join(' / '));
  const link = await a.run(`(async()=>{ if(!D.ws.length) await seedStart(); await act('doc+',{id:'n1',ws:'w1',title:'from the desk',kind:'note'}); await ENGINE.share({routes:window.EODB_ROUTES}); const l=await ENGINE.deviceLink({routes:window.EODB_ROUTES,name:'the other device'}); await ENGINE.syncOnce(); return l; })()`, LONG);
  const b = await browser(path.join(dir, 'b'), { shape: 'phone', routes });
  await b.go(`${app.url}/#join=${link}`);
  ok('the second (phone) joins while there is a network', await b.until(`${READY} && ${has('from the desk')}`, LONG), b.errors.join(' / '));
  ok('as the person’s own device, which may write', await b.run('!ENGINE.mirror'));
  for (const x of [a, b]) await x.run('ENGINE.setDirect(true).then(()=>ENGINE.syncOnce())', LONG);
  ok('each knows the other', await a.until('ENGINE.syncOnce().then(()=>ENGINE.pairableDevices().length>0||ENGINE.directPeers?.().length>0)', LONG) && await b.until('ENGINE.syncOnce().then(()=>ENGINE.pairableDevices().length>0||ENGINE.directPeers?.().length>0)', LONG));
  await b.until('window.EODB_KEPT===0', LONG);
  // the third has had the app opened once and nothing more
  const c = await browser(path.join(dir, 'c'), { shape: 'phone', routes: [] });
  await c.go(`${app.url}/`); ok('a third device has opened the app once', await c.until(`${READY} && window.EODB_KEPT===0`, LONG), c.errors.join(' / '));

  await app.set('down'); await rel.set('down');
  console.log('-- no app server, no relay, no other name resolves');
  for (const x of [a, b]) { await x.reload(); ok('opens offline', await x.until(READY, LONG), x.errors.join(' / ')); }
  await a.run(`act('doc+',{id:'n2',ws:'w1',title:'desk offline',kind:'note'})`, LONG);
  await b.run(`act('doc+',{id:'n3',ws:'w1',title:'phone offline',kind:'note'})`, LONG);
  const code = await a.run(`(async()=>{window.__h=await ENGINE.pairByHandStart(ENGINE.pairableDevices()[0].id);return __h.code;})()`, LONG);
  const reply = await b.run(`(async()=>{window.__a=await ENGINE.pairByHandAnswer(${JSON.stringify(code)});return __a.code;})()`, LONG);
  console.log(`   the code is ${code.length} characters and the reply ${reply.length}: carried as text (AirDrop, a file), not typed`);
  const linked = await a.run(`__h.reply(${JSON.stringify(reply)}).then(()=>__h.done).then(()=>'ok',(e)=>e.message)`, 120000).catch((e) => e.message);
  ok('a code each way connects them straight, on this network only', linked === 'ok', `${linked} / ${await a.run('JSON.stringify(ENGINE.directLog().slice(-4))')}`);
  ok('the phone’s writing reaches the desk', await a.until(has('phone offline'), 120000));
  ok('and the desk’s reaches the phone', await b.until(has('desk offline'), 120000));

  // never linked: a backup file and its key
  await a.run('backupNow()', LONG);
  const key = await a.run(`document.getElementById('backupkey').value`);
  let name = ''; for (let i = 0; i < 150 && !name; i++) { await sleep(200); name = fs.readdirSync(downloads).find((n) => n.endsWith('.phr')) || ''; }
  await c.reload(); await c.until(READY, LONG);
  await c.run(`(()=>{const f=new File([Uint8Array.from(atob(${JSON.stringify(fs.readFileSync(path.join(downloads, name)).toString('base64'))}),(x)=>x.charCodeAt(0))],${JSON.stringify(name)});bootFromFile(f);})()`);
  ok('a device never linked reads the backup file, offline', await c.until(`!!document.getElementById('npw')`, LONG), await c.run(`document.body.innerText.slice(0,200)`));
  await c.run(`window.__old=1;document.getElementById('npw').value=${JSON.stringify(key.toLowerCase())};addSpaceFromFile()`);
  ok('and with its key has the data', await c.until(`!window.__old && ${READY} && ${has('desk offline')}`, LONG), await c.run(`document.getElementById('fout')?.textContent||document.body.innerText.slice(0,200)`));
  for (const x of [a, b, c]) await x.close();
} catch (e) { ok(e.message, false); }
finally { app.close(); rel.close(); web.close(); relay.server.closeAllConnections(); relay.server.close(); }
done();
