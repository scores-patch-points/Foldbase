// updates.mjs: the installed web app moves to a newer version by itself, in a real Chrome against a stand-in host: opened with no network, held by something typed, at the password screen,
// and told that newer data is here.   node app/e2e/updates.mjs
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { CHROME } from './chrome.mjs';
import { APP, gate, browser, ok, done, READY } from './offline-lib.mjs';

if (!CHROME) { console.log('no Chrome here: not run'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'updates-')), LONG = 400000;
let build = 'a', half = false; const sha = () => build.repeat(40);
const TYPES = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', webmanifest: 'application/manifest+json', wasm: 'application/wasm' };
const web = http.createServer((q, r) => {
  const u = decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/\/$/, '/index.html');
  if (u === '/version.json') { r.writeHead(200, { 'content-type': TYPES.json }); return r.end(JSON.stringify({ sha: sha(), at: '2026-12-25T00:00:00Z' })); }
  if (half && u === '/cache.mjs') { r.writeHead(404); return r.end(); }
  if (half && u === '/chat.mjs') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end('<h1>Sign in to the Wi-Fi</h1>'); }
  fs.readFile(path.join(APP, u), (e, b) => {
    if (e) { r.writeHead(404); return r.end(); }
    if (u === '/index.html') b = Buffer.from(b.toString().replace('<title>', `<meta name="build" content="${build}"><title>`));
    if (u === '/engine.mjs') b = Buffer.concat([b, Buffer.from(`\nglobalThis.ENGINE_BUILD='${build}';\n`)]);
    const etag = `"${u === '/index.html' || u === '/engine.mjs' ? build : 'same'}${b.length}"`;
    if (q.headers['if-none-match'] === etag) { r.writeHead(304, { etag }); return r.end(); }
    r.writeHead(200, { 'content-type': TYPES[u.split('.').pop()] || 'application/octet-stream', 'cache-control': 'no-cache', etag }); r.end(b);
  });
});
await new Promise((r) => web.listen(0, '127.0.0.1', r));
const app = await gate(web.address().port), at = `${app.url}/`;
const IS = (v) => `document.querySelector('meta[name=build]')?.content==='${v}'&&globalThis.ENGINE_BUILD==='${v}'`;
// a minute without a touch, without waiting one: the page's own clock is moved on
const AWAY = (ms) => `(()=>{const real=window.__real||(window.__real=Date.now.bind(Date));window.__on=(window.__on||0)+${ms};Date.now=()=>real()+window.__on;})()`;
let b;
try {
  b = await browser(path.join(dir, 'p'), { shape: 'phone', routes: [] });
  await b.go(at); ok('first visit starts', await b.until(`${READY}&&${IS('a')}`, LONG), b.errors.join(' / '));
  await b.run(`(async()=>{ if(!D.ws.length) await seedStart(); await act('doc+',{id:'n1',ws:'w1',title:'kept',kind:'note'}); })()`);
  ok('something is written', await b.until(`!!DOC('n1')&&!UNSAVED&&!ENGINE.report().unpersisted`, 60000), JSON.stringify(await b.run(`({n1:!!DOC('n1'),UNSAVED,un:ENGINE.report().unpersisted,docs:D.docs.map(d=>d.id)})`)));
  ok('the app is put away', await b.until('window.EODB_KEPT===0', LONG)); await b.close();

  build = 'b'; await app.set('down');
  b = await browser(path.join(dir, 'p'), { shape: 'phone', routes: [] });
  await b.go(at); ok('with no network the old version opens', await b.until(`${READY}&&${IS('a')}`, LONG));
  ok('with what was written', await b.until(`!!DOC('n1')`, 20000), JSON.stringify(await b.run(`D.docs.map(d=>d.id)`)));
  await b.run(`(()=>{const t=document.createElement('textarea');t.id='draft';t.value='half a sentence';document.body.append(t);})()`);
  await app.set('up'); await b.run(`dispatchEvent(new Event('online'))`);
  ok('back online, it finds that it is old though the host did not change while it was open', await b.until('window.EODB_CHECK().then(x=>x)', 120000));
  await b.run(AWAY(120000)); await new Promise((r) => setTimeout(r, 17000));
  ok('something typed holds it', await b.run(`${IS('a')}&&document.getElementById('draft')?.value==='half a sentence'`));
  await b.run(`document.getElementById('draft').remove()`);
  ok('then it is the new version, all of it, with nobody asked', await b.until(`${READY}&&${IS('b')}`, LONG));
  ok('and what was kept is still here', await b.until(`!!DOC('n1')`, 20000), JSON.stringify(await b.run(`D.docs.map(d=>d.id)`)));
  ok('it does not reload again', await b.run(`window.__stay=1`) && (await b.run(AWAY(120000)), await b.run('window.EODB_CHECK()'), await new Promise((r) => setTimeout(r, 17000)), await b.run('window.__stay===1')));

  // a host that is half published: the open app stays, and what is kept stays one whole version, also when the app is killed there
  build = 'h'; half = true; await b.run(`document.getElementById('sheet').innerHTML='<input id="left">';document.getElementById('left').value='left in a closed sheet'`);
  ok('half published: it is told that a newer one is out', await b.run('window.EODB_CHECK()')); await b.run(AWAY(120000)); await new Promise((r) => setTimeout(r, 17000));
  ok('half published: it stays as it is', await b.run(`${IS('b')}&&window.__stay===1`)); await b.close(); await app.set('down');
  b = await browser(path.join(dir, 'p'), { shape: 'phone', routes: [] }); await b.go(at); ok('half published: with no network the whole old one opens', await b.until(`${READY}&&${IS('b')}`, LONG)); await app.set('up');
  half = false; await b.run(`document.getElementById('sheet').innerHTML='<input id="left">';document.getElementById('left').value='left in a closed sheet'`); await b.run(`dispatchEvent(new Event('online'))`); await b.until('window.EODB_CHECK().then(x=>x)', 120000); await b.run(AWAY(120000));
  ok('published whole: it moves on, also with something left in a sheet that was closed', await b.until(`${READY}&&${IS('h')}`, LONG));
  build = 'b'; await b.run('window.EODB_CHECK()'); await b.run(AWAY(120000)); await b.until(`${READY}&&${IS('b')}`, LONG);

  await b.run(`ENGINE.report=(f=>()=>({...f(),newer:1}))(ENGINE.report.bind(ENGINE));window.EODB_CHECK=async()=>true`);
  ok('newer data is said once, in a few words', await b.until(`document.getElementById('upbar')?.textContent==='Update Foldbase to see everything'`, 20000));
  await b.run(`document.getElementById('upbar').remove()`); await new Promise((r) => setTimeout(r, 6000));
  ok('and not again', await b.run(`!document.getElementById('upbar')`));

  await b.run(`(async()=>{await ENGINE.addPassword('a long enough pass');localStorage.setItem('eodb-askpw:'+openingSpace(),'on');await window.EODB_STAY.forget(openingSpace());})()`);
  await b.close();
  b = await browser(path.join(dir, 'p'), { shape: 'phone', routes: [] });
  await b.go(at); ok('locked with a password', await b.until(`!!document.getElementById('bpw')&&${IS('b')}`, LONG));
  build = 'c'; await b.run('window.EODB_CHECK()');
  await b.run(`document.getElementById('bpw').value='a lo'`); await b.run(AWAY(120000)); await new Promise((r) => setTimeout(r, 17000));
  ok('a password half typed is left alone', await b.run(`${IS('b')}&&document.getElementById('bpw').value==='a lo'`));
  await b.run(`document.getElementById('bpw').value=''`);
  await b.run(AWAY(600000));
  ok('an app waiting at the password screen updates there', await b.until(`!!document.getElementById('bpw')&&${IS('c')}`, LONG));
} catch (e) { ok('ran to the end', false, e.stack); }
finally { await b?.close().catch(() => {}); app.close(); web.closeAllConnections(); web.close(); fs.rmSync(dir, { recursive: true, force: true }); }
done();
