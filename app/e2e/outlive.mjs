// outlive.mjs: the "Will it still sync?" card in a real Chrome, with the desktop app's part played by a stand-in.   node app/e2e/outlive.mjs [folder for pictures]
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { CHROME } from './chrome.mjs';
import { startRelay } from '../relay.mjs';
import { host, gate, browser, ok, done, READY, sleep } from './offline-lib.mjs';
if (!CHROME) { console.log('no Chrome here: not run'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'outlive-')), web = await host(), app = await gate(web.port), relay = await startRelay({ port: 0 }), pics = process.argv[2];
try {
  for (const shape of ['desktop', 'phone']) {
    console.log(`-- ${shape}`); const b = await browser(path.join(dir, shape), { shape, routes: [`relay:${relay.url}`] }); await b.go(`${app.url}/`);
    ok('starts', await b.until(READY, 60000), b.errors.join(' / '));
    await b.run(`(async()=>{ if(!D.ws.length) await seedStart(); await act('doc+',{id:'n1',ws:'w1',title:'a note',kind:'note'}); await ENGINE.share({routes:window.EODB_ROUTES}); })()`, 60000);
    await b.run(`goSection('profile');setSec('backup')`); ok('the card is there', await b.until(`!!document.getElementById('outlive')&&!!document.getElementById('outliveways')`, 20000));
    const card = () => b.run(`document.getElementById('outlive').textContent`); console.log(`   ${await card()}`);
    ok('no server switch where there is no desktop app', !(await b.run(`document.getElementById('outliveways').textContent`)).includes('as a server'));
    ok('nothing runs off the side', await b.run('document.documentElement.scrollWidth<=innerWidth+1'));
    // the desktop app's part, and public relays, played
    await b.run(`(()=>{ window.__asked=[]; const s={on:false,can:true,url:'',by:'',error:''}; const h={status:async()=>({...s}),start:async()=>{s.on=true;s.url='https://home-one.lhr.life';s.by='localhost.run';return {...s}},stop:async()=>{s.on=false;s.url='';return {...s}},allow:async(l,n)=>{__asked.push(l.length+' '+n);return l.length},subscribe(){}};
      window.foldbaseHost={reach:h,places:{add:async()=>null}}; localStorage.setItem('eodb-private','off'); ENGINE.syncOnce=ENGINE.syncOnce; })()`);
    await b.run(`reachKeep().then(()=>render())`, 60000);
    ok('it set itself up, with nothing pressed', await b.until(`document.getElementById('outliveways').textContent.includes('home-one.lhr.life')`, 40000), await b.run('JSON.stringify([REACH.now,REACH.error])'));
    ok('its boxes were named before the address was told', (await b.run('__asked.length')) > 0); ok('the address is in the log, not in a link', await b.run(`(async()=>ENGINE.routeList().some(r=>r.uri==='relay:https://home-one.lhr.life')&&!(await ENGINE.share({})).includes('home-one'))()`, 60000));
    // the code to scan leads here first, with the relay behind it
    const first = (l) => `(async()=>{const {parseJoin}=await import('./engine.mjs');const r=parseJoin(${l}).routes;return r[0]==='relay:https://home-one.lhr.life'&&r.includes(window.EODB_ROUTES[0])})()`;
    ok('a sign-in code leads to this computer first', await b.run(`(linkBase=()=>'https://app.example/',true)`) && await b.run(first(`await makeSignInLink(false,'phone')`), 60000));
    await b.run(`addDeviceSheet();besideOpen().then(()=>{window.__beside=1})`, 5000).catch(() => {}); ok('so does the code beside, and it can be drawn', await b.until(`(()=>{const i=document.getElementById('besideqr');return !!i&&i.src.startsWith('data:image')&&i.naturalWidth>0})()`, 40000), await b.run(`document.body.innerText.slice(-300)`));
    ok('and it names this computer first', await b.run(`(async()=>{const B=await import('./keys/ins-figure/beside.mjs');const {parseJoin}=await import('./engine.mjs');const x=(B.readInvite||B.parseInvite||B.openInvite)(BESIDE.code);const r=parseJoin(x.link).routes;return r[0]==='relay:https://home-one.lhr.life'&&r.length>1&&r.length<4})()`));
    if (pics) { await sleep(300); const r = await b.cdp.send('Page.captureScreenshot', { format: 'png' }, b.s); fs.writeFileSync(path.join(pics, `code-${shape}.png`), Buffer.from(r.data, 'base64')); }
    await b.run(`besideClose()`);
    // public relays: on by themselves only for a space that already goes over the internet, once, and never after they were turned off
    ok('a space kept on this computer is not sent to public relays', await b.run(`(async()=>{await publicKeep();return ENGINE.shelves().ever===false&&!publicOn()})()`));
    ok('a public address of its own does not change that', await b.run(`goesOut()===false`));
    await b.run(`(()=>{ window.__set=[]; const s=ENGINE.setShelves; ENGINE.setShelves=async(l)=>{__set.push(l.length);return []}; const r=ENGINE.routeList; ENGINE.routeList=()=>[...r.call(ENGINE),{uri:'relay:https://foldbase.example',ok:true}]; })()`);
    ok('one that does is, with nothing pressed', await b.run(`(async()=>{await publicKeep();return __set.join()==='4'})()`));
    ok('not with \u201cUse no outside services\u201d', await b.run(`(async()=>{localStorage.setItem('eodb-private','on');__set=[];await publicKeep();const n=__set.length;localStorage.setItem('eodb-private','off');return n===0})()`));
    ok('and not after it was turned off', await b.run(`(async()=>{await publicSet(false);__set=[];await publicKeep();return __set.length===0})()`));
    if (pics) { await b.run(`document.getElementById('outlive').previousElementSibling.scrollIntoView()`); await sleep(300); const r = await b.cdp.send('Page.captureScreenshot', { format: 'png' }, b.s); fs.writeFileSync(path.join(pics, `outlive-${shape}.png`), Buffer.from(r.data, 'base64')); }
    await b.run(`reachSet(false)`, 60000); ok('off is off, and the address is taken back', await b.run(`!ENGINE.routeList().some(r=>r.uri.includes('lhr.life'))&&REACH.now.on===false`));
    ok('no errors on the page', !b.errors.length, b.errors.join(' / ')); await b.close();
  }
} catch (e) { ok('ran to the end', false, e.stack); } finally { await relay.close(); await app.close?.(); await web.close?.(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
done();
