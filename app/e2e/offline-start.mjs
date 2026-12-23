// offline-start.mjs: the app opened once, the browser closed, then a cold start with the network gone, a hole, or slow.  node app/e2e/offline-start.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CHROME } from './chrome.mjs';
import { startRelay } from '../relay.mjs';
import { host, gate, browser, ok, done, sleep, READY } from './offline-lib.mjs';

if (!CHROME) { console.log('no Chrome here: not run'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-start-'));
const web = await host(), relay = await startRelay({ work: null });
const app = await gate(web.port), rel = await gate(Number(new URL(relay.url).port));
const routes = [`relay:${rel.url}`, 'relay:https://hyphae.social/relay', 'nostr:wss://relay.damus.io'];
// typed gap: how much longer than a start on a good network is allowed before it is a hang. A half-dead network costs one wait in the worker
// (STALL_MS) for the page and at most one for a file that was never kept (UNKEPT_MS), not one per file. This machine's own speed is in the baseline
const EXTRA = 12000;

try {
  for (const shape of ['desktop', 'phone']) {
    console.log(`-- ${shape}`);
    await app.set('up'); await rel.set('up');
    const profile = path.join(dir, shape);
    let b = await browser(profile, { shape, routes });
    await b.go(`${app.url}/`);
    ok('first visit starts', await b.until(READY, 400000), b.errors.join(' / '));
    await b.run(`(async()=>{ if(!D.ws.length) await seedStart(); await act('doc+',{id:'n1',ws:'w1',title:'before the network went',kind:'note'}); await act('blk+',{doc:'n1',id:'b1',t:'p',x:'basil'}); })()`);
    // a person who keeps the space, so it is there next time, and who has shared it, so there is something to sync with
    await b.run('ENGINE.share({routes:window.EODB_ROUTES}).then(()=>ENGINE.syncOnce()).catch(()=>{})');
    ok('one visit puts the whole app away, the editors too', await b.until('window.EODB_KEPT===0', 400000), String(await b.run('window.EODB_KEPT')));
    const outside = [...new Set(b.requests.filter((u) => !u.startsWith(app.url) && !/^(data|blob|about|FAILED)/.test(u)))];
    console.log('   asked of anything but the app itself, while starting:', outside.join(' ') || 'nothing');
    await b.close();

    b = await browser(profile, { shape, routes });
    let t = Date.now(); await b.go(`${app.url}/`); await b.until(READY, 400000); const base = Date.now() - t;
    console.log(`   a cold start with a good network takes ${(base / 1000).toFixed(1)} s on this machine now`);
    await b.close();

    for (const [label, mode] of [['network gone', 'down'], ['a hole: connections accepted, never answered', 'hole'], ['slow: every answer 8 s late', 8000]]) {
      await app.set(mode); await rel.set(mode);
      b = await browser(profile, { shape, routes });
      const t0 = Date.now(); await b.go(`${app.url}/`);
      const up = await b.until(`${READY} && D.docs.some((d)=>d.title==='before the network went')`, 400000), ms = Date.now() - t0;
      ok(`${label}: cold start opens with the data in ${(ms / 1000).toFixed(1)} s`, up && ms < base + EXTRA, up ? `took ${ms} ms` : `${await b.run('document.body.innerText.slice(0,200)').catch(() => '')} / ${b.errors.slice(0, 3).join(' / ')}`);
      if (up) {
        ok(`${label}: the documents and sheets editors load`, await b.run("Promise.all([import('./vendor/editors/docs.js'),import('./vendor/editors/sheets.js')]).then(()=>true)", 200000).catch(() => false));
        const t1 = Date.now();
        await b.run(`act('doc+',{id:'n-${typeof mode}-${shape}',ws:'w1',title:'w ${label}',kind:'note'})`);
        ok(`${label}: a write is taken at once`, Date.now() - t1 < 15000, `${Date.now() - t1} ms`);
        const lost = [...new Set(b.requests.filter((u) => u.startsWith(`FAILED ${app.url}`)))];
        if (lost.length) console.log('   app files that could not be had:', lost.slice(0, 8).join(' | '));
      }
      await b.close();
    }
  }
} catch (e) { ok(e.message, false); }
finally { app.close(); rel.close(); web.close(); relay.server.closeAllConnections(); relay.server.close(); }
done();
