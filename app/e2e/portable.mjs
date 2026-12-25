// portable.mjs: the one-file app and a .phr, in a real Chrome. A space is made in the app served here, saved as a .phr, and opened in the single HTML
// file from file:// with every other host refused: offline, wrong key, changed bytes, content written to run script, an edit, a save back, and then
// sync with the first device over a relay on this computer.  node app/e2e/portable.mjs [phone]    (CHROME=<path>; where there is none it says so and exits 0)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CHROME, launch, connect, openTab } from './chrome.mjs';
import { startRelay } from '../relay.mjs';
import { build } from '../portable/build.mjs';

if (!CHROME) { console.log('no Chrome here: not run'); process.exit(0); }
const PHONE = process.argv[2] === 'phone';
const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phr-e2e-')), downloads = path.join(dir, 'down'); fs.mkdirSync(downloads);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ok = (name, yes, more = '') => { console.log(`${yes ? 'ok  ' : 'FAIL'} ${name}${yes || !more ? '' : `: ${more}`}`); if (!yes) failed++; };
const TYPES = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', css: 'text/css', svg: 'image/svg+xml' };
const web = http.createServer((req, res) => { const p = path.join(APP, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html')); fs.readFile(p, (e, b) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': TYPES[p.split('.').pop()] || 'application/octet-stream' }); res.end(b); }); });
await new Promise((r) => web.listen(0, '127.0.0.1', r));
const relay = await startRelay({ work: null });
const appUrl = `http://127.0.0.1:${web.address().port}/`;

const browsers = [];
async function person(name) {
  const b = await launch(path.join(dir, name), { args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--disable-background-networking'] });
  const cdp = await connect(b.version.webSocketDebuggerUrl), s = await openTab(cdp), requests = [], errors = [];
  browsers.push({ b, cdp });
  cdp.on((m) => { if (m.sessionId !== s) return; if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.url); if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); if (m.method === 'Page.javascriptDialogOpening') cdp.send('Page.handleJavaScriptDialog', { accept: true }, s); });
  for (const d of ['Page', 'Runtime', 'Network', 'DOM']) await cdp.send(`${d}.enable`, {}, s);
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  const run = async (expression) => { const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const until = async (expression, ms = 60000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) { if (await run(expression).catch(() => false)) return true; } return false; };
  const go = async (url) => { await cdp.send('Page.navigate', { url }, s); await sleep(500); };
  const file = async (selector, f) => { const { root } = await cdp.send('DOM.getDocument', {}, s); const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector }, s); await cdp.send('DOM.setFileInputFiles', { files: [f], nodeId }, s); };
  return { cdp, s, run, until, go, file, requests, errors };
}
const titles = 'D.docs.map((d)=>d.title).join("|")';
try {
  const appFile = path.join(dir, 'foldbase.html'); fs.writeFileSync(appFile, (await build()).html);
  const appAt = pathToFileURL(appFile).href;

  // the first device: the app as served, with a relay on this computer
  const ana = await person('ana');
  await ana.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.EODB_ROUTES=['relay:${relay.url}'];` }, ana.s);
  await ana.go(appUrl);
  ok('the served app starts', await ana.until('!!(window.ENGINE && D)'), ana.errors.join(' / '));
  await ana.run(`(async()=>{ if(!D.ws.length) await seedStart();
    await act('doc+',{id:'n1',ws:'w1',title:'SENTINEL-title garden',kind:'note'});
    await act('blk+',{doc:'n1',id:'b1',t:'p',x:'SENTINEL-body we grow basil'});
    await act('doc+',{id:'n2',ws:'w1',title:'<img src=x onerror="window.__pwned=1">',kind:'note'});
    await act('blk+',{doc:'n2',id:'b2',t:'p',x:'</scr'+'ipt><script>window.__pwned=2</scr'+'ipt>',h:'<img src=x onerror="window.__pwned=3"><a href="javascript:window.__pwned=4">x</a>'});
    const bytes=new TextEncoder().encode('SENTINEL-file <script>window.__pwned=5</scr'+'ipt>'); const hash=await putBlob(bytes,'text/plain');
    await act('file+',{ws:'w1',hash,name:'<svg onload=window.__pwned=6>.txt',size:bytes.length,type:'text/plain',at:'Today'}); })()`);
  const made = await ana.run(`(async()=>{ const M=await import('./portable/open.mjs'); const R=await import('./keys/ins-figure/recovery.mjs'); const key=R.newRecoveryKey();
    const r=await M.makePhr(ENGINE,{key,by:'test',routes:window.EODB_ROUTES}); let t=''; for(const x of r.bytes) t+=String.fromCharCode(x); return {key, b64:btoa(t), files:r.files, missing:r.missing.length}; })()`);
  const phr = path.join(dir, 'space.phr'), phrBytes = Buffer.from(made.b64, 'base64'); fs.writeFileSync(phr, phrBytes);
  ok('a .phr is made: pharos records, with no plain word of the space in it', phrBytes.subarray(0, 4).toString() === 'PHR1' && !phrBytes.includes('SENTINEL') && made.missing === 0);

  // the second device: only the two files, and no network but this computer
  const bo = await person('bo');
  if (PHONE) { await bo.cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, bo.s); await bo.cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true }, bo.s); }
  await bo.cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 }, bo.s);
  await bo.go(appAt);
  ok('the file starts from file:// with the network off', await bo.until('!!document.getElementById("phr-open") && !!window.__EODB_BOOT'), bo.errors.join(' / '));
  const type = (v) => bo.run(`document.getElementById('phr-key').value=${JSON.stringify(v)}; document.getElementById('phr-say').textContent=''; document.getElementById('phr-open').click()`);
  const said = async () => { await bo.until(`!document.getElementById('phr-say') || (document.getElementById('phr-say').textContent && !document.getElementById('phr-say').textContent.startsWith('Opening'))`); return bo.run(`document.getElementById('phr-say')?.textContent||''`); };
  await bo.file('#phr-file', phr); await type('FBRK-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA');
  ok('a wrong key is refused and says so', (await said()).includes('did not open'));
  const cut = path.join(dir, 'cut.phr'); fs.writeFileSync(cut, phrBytes.subarray(0, phrBytes.length - 200)); await bo.file('#phr-file', cut); await type(made.key);
  ok('a cut-off file is refused', (await said()).includes('damaged'));
  const flip = path.join(dir, 'flip.phr'), f = Buffer.from(phrBytes); f[Math.floor(f.length / 2)] ^= 1; fs.writeFileSync(flip, f); await bo.file('#phr-file', flip); await type(made.key);
  ok('a changed byte is refused', (await said()).includes('damaged'));
  await bo.file('#phr-file', phr); await type(made.key);
  const opened = await bo.until('!document.getElementById("phr-start") && !!(window.ENGINE && D && D.docs.length>=2) && !!document.getElementById("phr-save")', 120000);
  ok('the .phr opens offline', opened, `${await bo.run(`document.getElementById('phr-say')?.textContent||document.body.innerText.slice(0,200)`)} / ${bo.errors.join(' / ')}`);
  if (!opened) throw new Error('not opened: the rest cannot be tried');
  ok('the note reads, and the file’s bytes are there', (await bo.run(titles)).includes('SENTINEL-title') && await bo.run(`BLOBS.has(D.files[0].hash) && new TextDecoder().decode(BLOBS.get(D.files[0].hash).bytes).startsWith('SENTINEL-file')`));
  for (const go of ["U.sel='home'", "U.sel='notes'", "U.sel='doc:n2'", "U.sel='doc:n1'", "U.sel='files'", "U.view=D.files[0].hash;U.sel='files'"]) { await bo.run(`${go};render()`); await sleep(1200); }
  ok('content written to run script does not', await bo.run('window.__pwned===undefined'));
  const stored = await bo.run(`(async()=>{ let all=JSON.stringify({...localStorage})+JSON.stringify({...sessionStorage}); const dec=new TextDecoder('latin1');
    const text=(v)=>v instanceof ArrayBuffer||ArrayBuffer.isView(v)?dec.decode(v):typeof v==='string'?v:v&&typeof v==='object'&&!(v instanceof CryptoKey)?Object.values(v).map(text).join(' '):'';
    for(const {name} of await indexedDB.databases()){ const db=await new Promise((r)=>{const q=indexedDB.open(name);q.onsuccess=()=>r(q.result);});
      for(const s of db.objectStoreNames){ const vals=await new Promise((r)=>{const q=db.transaction(s).objectStore(s).getAll();q.onsuccess=()=>r(q.result);}); all+=vals.map(text).join(' '); } db.close(); }
    return {sentinel:all.includes('SENTINEL'), key:all.includes(${JSON.stringify(made.key)}), size:all.length}; })()`);
  ok('nothing kept by the browser holds the words or the key', !stored.sentinel && !stored.key, JSON.stringify(stored));
  ok('no address outside the file was asked for', bo.requests.every((u) => /^(file:|data:|blob:)/.test(u) || u.startsWith(relay.url)), bo.requests.filter((u) => !/^(file:|data:|blob:)/.test(u)).slice(0, 5).join(' '));

  ok('the file is not called a private window', await bo.run(`!window.EODB_TEMPORARY && !document.getElementById('cantsave')`));
  await bo.run(`act('doc+',{id:'n3',ws:'w1',title:'written offline',kind:'note'})`);
  ok('the file’s device may write, offline', await bo.run(`!ENGINE.mirror && D.docs.some((d)=>d.title==='written offline')`));
  await bo.run(`document.getElementById('phr-save').click()`);
  ok('an edit is saved back as a .phr', await bo.until(`document.getElementById('phr-status').textContent.includes('Saved')`), await bo.run(`document.getElementById('phr-status').textContent`));
  await sleep(4000);
  const saved = fs.readdirSync(downloads).find((n) => n.endsWith('.phr'));
  ok('the saved file is there, sealed', !!saved && !fs.readFileSync(path.join(downloads, saved)).includes('written offline'));
    const history = await bo.run(`(async()=>{const M=await import('app:/portable/open.mjs');return {v:await M.version(), notes:M.adoptions(ENGINE.view()), wrote:M.wroteWith(ENGINE.view()).at(-1)};})()`);
  const { createHash } = await import('node:crypto');
  ok('the history says which version this device wrote with', history.notes.length === 1 && history.notes[0].version === createHash('sha256').update(fs.readFileSync(appFile)).digest('hex') && history.v === history.notes[0].version, JSON.stringify(history));

  await bo.go('about:blank'); await bo.go(appAt);
  await bo.until('!!document.getElementById("phr-continue") && !!window.__EODB_BOOT');
  await bo.run(`document.getElementById('phr-key').value=${JSON.stringify(made.key)};document.getElementById('phr-continue').click()`);
  const kept1=await bo.until(`!!(typeof D!=="undefined"&&D&&D.docs.some((d)=>d.title==='written offline'))`, 45000); ok('after closing, the offline edit is still here (Chrome keeps storage for file://)', kept1, await bo.run(`JSON.stringify({say:document.getElementById('phr-say')?.textContent,t:document.body.innerText.slice(0,300),docs:typeof D!=="undefined"&&D&&D.docs.map(d=>d.title),mirror:window.ENGINE&&ENGINE.mirror,sp:sessionStorage.getItem('eodb-space'),list:localStorage.getItem('eodb-spaces'),kept:localStorage.getItem('eodb-portable-space')})`)+bo.errors.join(' / '));

  await bo.cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, bo.s);
  await bo.run('ENGINE.syncOnce()');
  ok('online again, the edit reaches the first device over the relay', await ana.until(`ENGINE.syncOnce().then(()=>{refreshLog();D=fold();return D.docs.some((d)=>d.title==='written offline')})`, 60000), await bo.run('JSON.stringify(ENGINE.report().share)'));
  await ana.run(`act('doc+',{id:'n4',ws:'w1',title:'written by the first device',kind:'note'}).then(()=>ENGINE.syncOnce())`);
  ok('and what the first device writes reaches the file', await bo.until(`ENGINE.syncOnce().then(()=>{refreshLog();D=fold();return D.docs.some((d)=>d.title==='written by the first device')})`, 60000));

  // the other way: the first device takes the file's save by hand
  await ana.run(`(async()=>{const P=await import('./portable/phr.mjs');const bin=atob(${JSON.stringify(fs.readFileSync(path.join(downloads, saved)).toString('base64'))});const got=await P.fromPhr(Uint8Array.from(bin,(c)=>c.charCodeAt(0)));return ENGINE.importFile(got.sealed);})()`).then((r) => ok('the first device reads the .phr the file saved', r.damaged === 0 && r.refused === 0, JSON.stringify(r)));
  // a newer one-file app is out: said, and handed over (foldbase.org is a stand-in inside the page)
  await bo.run(`(async()=>{const real=window.fetch,html=new TextEncoder().encode('<!doctype html>the next one'),version=[...new Uint8Array(await crypto.subtle.digest('SHA-256',html))].map(b=>b.toString(16).padStart(2,'0')).join('');
    window.fetch=(u,o)=>u==='https://foldbase.org/portable.json'?Promise.resolve(new Response(JSON.stringify({version}))):u==='https://foldbase.org/foldbase.html'?Promise.resolve(new Response(html)):real(u,o); await portableNews();})()`);
  ok('a newer file is offered', await bo.run(`document.getElementById('upbar')?.textContent`) === 'A newer Foldbase is out. Save it.');
  await bo.run(`document.getElementById('upbar').click()`);
  ok('and saved', await bo.until(`document.getElementById('phr-status').textContent.includes('Saved foldbase.html')`, 15000) && fs.readdirSync(downloads).some((n) => n.startsWith('foldbase') && n.endsWith('.html')), await bo.run(`document.getElementById('phr-status').textContent`));
  console.log(`page errors: file app ${bo.errors.length}, served app ${ana.errors.length}`); for (const e of [...new Set([...bo.errors, ...ana.errors])].slice(0, 6)) console.log('  ', e.split('\n')[0]);
} catch (e) { console.log('FAIL', e.message); failed++; }
finally {
  for (const { b, cdp } of browsers) { cdp.close(); b.process.kill(); }
  web.closeAllConnections(); web.close(); relay.server.closeAllConnections(); relay.server.close();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
