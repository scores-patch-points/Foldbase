// offline-work.mjs: a second device reads, writes, searches and reloads with the network gone, and the two come together when it is back, with
// nobody pressing anything.  node app/e2e/offline-work.mjs [desktop|phone]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CHROME } from './chrome.mjs';
import { startRelay } from '../relay.mjs';
import { host, gate, browser, ok, done, READY } from './offline-lib.mjs';

if (!CHROME) { console.log('no Chrome here: not run'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-work-'));
const web = await host(), relay = await startRelay({ work: null });
// two ways to the same app and relay, so that one device's network can go while the other's stays
const webA = await gate(web.port), relA = await gate(Number(new URL(relay.url).port)), webB = await gate(web.port);
const routes = [`relay:${relA.url}`];
const LONG = 400000;
const has = (title) => `D.docs.some((d)=>d.title===${JSON.stringify(title)})`;

try {
  for (const shape of process.argv[2] ? [process.argv[2]] : ['desktop', 'phone']) {
    console.log(`-- ${shape} goes offline`);
    await webB.set('up'); await relA.set('up');
    const a = await browser(path.join(dir, `a-${shape}`), { routes });
    await a.go(`${webA.url}/`);
    ok('the first device starts', await a.until(READY, LONG), a.errors.join(' / '));
    const link = await a.run(`(async()=>{ if(!D.ws.length) await seedStart(); await act('doc+',{id:'n1',ws:'w1',title:'from the first device',kind:'note'}); await act('blk+',{doc:'n1',id:'b1',t:'p',x:'we grow basil'});
      await ENGINE.share({routes:window.EODB_ROUTES}); const l=await ENGINE.deviceLink({routes:window.EODB_ROUTES,name:'the other device'}); await ENGINE.syncOnce(); return l; })()`, LONG);
    const b = await browser(path.join(dir, `b-${shape}`), { shape, routes });
    await b.go(`${webB.url}/#join=${link}`);
    ok('the second device joins and has the note', await b.until(`${READY} && ${has('from the first device')}`, LONG), `${await b.run('document.body.innerText.slice(0,200)').catch(() => '')} / ${b.errors.slice(0, 3).join(' / ')}`);
    ok('as the person’s own device, which may write', await b.run('!ENGINE.mirror'));
    await b.until('window.EODB_KEPT===0', LONG);

    // gone: B's app and relay both refuse. The relay is one address for both, so A's own writes wait too until it is back.
    await webB.set('down'); await relA.set('down');
    await b.reload();
    ok('offline: reload opens, with what was there', await b.until(`${READY} && ${has('from the first device')}`, LONG), b.errors.slice(0, 3).join(' / '));
    await b.run(`act('doc+',{id:'n2',ws:'w1',title:'written on the train',kind:'note'}).then(()=>act('blk+',{doc:'n2',id:'b2',t:'p',x:'no bars here'}))`, LONG);
    await a.run(`act('doc+',{id:'n3',ws:'w1',title:'written at home meanwhile',kind:'note'})`, LONG);
    ok('offline: reading a note shows its words', await b.until(`(U.sel='doc:n1',render(),true) && document.getElementById('main').textContent.includes('we grow basil')`, LONG));
    const found = await b.until(`(openJump(),document.getElementById('jq').value='train',document.getElementById('jq').dispatchEvent(new Event('input')),true) && document.getElementById('jr').textContent.includes('written on the train')`, 30000);
    ok('offline: search finds a note by its name', found, await b.run(`JSON.stringify({docs:D.docs.map((d)=>[d.title,d.ws]),ws:D.ws.map((w)=>w.id),jr:document.getElementById('jr')?.textContent.slice(0,200)})`, 30000).catch((e) => e.message));
    await b.run('closeM()');
    ok('offline: the search page lists what is in the space at once, not after the web gives up', await b.run(`(openSearch('train'), document.getElementById('sp-body').textContent.includes('written on the train'))`));
    await b.run('closeSearch()');
    await b.reload();
    ok('offline: after another reload the writing is still there', await b.until(`${READY} && ${has('written on the train')}`, LONG), b.errors.slice(0, 3).join(' / '));
    ok('offline: it says the changes are not sent yet', await b.until(`(document.getElementById('storebar')||{}).textContent?.includes('not sent')`, LONG), await b.run(`(document.getElementById('storebar')||{}).textContent||''`));

    await webB.set('up'); await relA.set('up');
    ok('back online: the first device gets it, nothing pressed', await a.until(`${has('written on the train')}`, LONG), await b.run('JSON.stringify(ENGINE.report().share)'));
    ok('back online: and the second gets what was written meanwhile', await b.until(has('written at home meanwhile'), LONG));
    ok('back online: the words of the offline note arrived too', await a.until(`D.docs.length && (U.sel='doc:n2',render(),true) && document.getElementById('main').textContent.includes('no bars here')`, LONG));
    await a.close(); await b.close();
  }
} catch (e) { ok(e.message, false); }
finally { for (const g of [webA, webB, relA]) g.close(); web.close(); relay.server.closeAllConnections(); relay.server.close(); }
done();
