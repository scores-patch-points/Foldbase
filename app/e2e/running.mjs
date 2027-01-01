// running.mjs: the "What is running" screen in a real Chrome, over this computer's own list, with the desktop app's part played by a stand-in. The one program it stops is its own.   node app/e2e/running.mjs [folder for pictures]
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http'; import { spawn } from 'node:child_process';
import { CHROME } from './chrome.mjs';
import { host, gate, browser, ok, done, READY, sleep } from './offline-lib.mjs';
import { makeRunning } from '../running.mjs'; import { makeLoad } from '../hyphae/load.mjs';
if (!CHROME) { console.log('no Chrome here: not run'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'running-e2e-')), web = await host(), app = await gate(web.port), pics = process.argv[2], line = path.join(dir, 'line'), watcher = makeRunning({ dir: path.join(dir, 'log'), lookMs: 0, line }); makeLoad({ dir: line }).jobs([{ id: 'x', mine: true, what: 'node sums.mjs', parts: 16, done: 12, here: 2, away: 1 }]);
const nap = path.join(dir, 'e2e-napper.mjs'); fs.writeFileSync(nap, 'setInterval(()=>{},1000)'); const c = spawn(process.execPath, [nap], { stdio: 'ignore' }); await watcher.pass();
const door = http.createServer((q, r) => { let t = ''; q.on('data', (d) => { t += d; }); q.on('end', async () => { r.setHeader('access-control-allow-origin', '*'); r.end(JSON.stringify(await watcher.ask(JSON.parse(t || '{}')))); }); }).listen(0, '127.0.0.1'); await new Promise((r) => door.once('listening', r));
try {
  for (const shape of ['desktop', 'phone']) {
    console.log(`-- ${shape}`); const b = await browser(path.join(dir, shape), { shape }); await b.go(`${app.url}/`);
    ok('starts', await b.until(READY, 60000), b.errors.join(' / '));
    await b.run('openRunning()'); ok('with no computer to look at it says how', await b.until(`document.body.textContent.includes('desktop app on a computer')`, 20000));
    await b.run(`window.foldbaseHost={running:q=>fetch('http://127.0.0.1:${door.address().port}/',{method:'POST',body:JSON.stringify(q)}).then(r=>r.json())}`);
    await b.run(`goSection('net')`); ok('Devices leads there', await b.until(`[...document.querySelectorAll('button')].some(x=>x.textContent.includes('What is running'))`, 10000));
    await b.run(`[...document.querySelectorAll('button')].find(x=>x.textContent.includes('What is running')).click()`);
    ok('it lists what runs here', await b.until(`document.body.textContent.includes('e2e-napper.mjs')||document.body.textContent.includes('EVERYTHING')`, 30000));
    ok('and the work its devices share', await b.until(`document.body.textContent.includes('12 of 16 done')`, 10000));
    ok('nothing runs off the side', await b.run('document.documentElement.scrollWidth<=innerWidth+1'));
    if (pics) { await sleep(300); const r = await b.cdp.send('Page.captureScreenshot', { format: 'png' }, b.s); fs.writeFileSync(path.join(pics, `running-${shape}.png`), Buffer.from(r.data, 'base64')); }
    if (shape === 'phone') {
      await b.run(`window.confirm=t=>{window.__said=t;return true};[...document.querySelectorAll('[data-do=stop]')].find(x=>x.dataset.name==='node e2e-napper.mjs').click()`);
      for (let i = 0; i < 100 && c.exitCode === null && c.signalCode === null; i++) await sleep(100);
      ok('Stop asks first, then stops it', (await b.run('window.__said')).includes('e2e-napper') && (c.exitCode !== null || c.signalCode !== null));
    }
    ok('no errors', !b.errors.length, b.errors.join(' / ')); await b.close?.();
  }
} finally { c.kill('SIGKILL'); door.close(); await app.close?.(); await web.close?.(); fs.rmSync(dir, { recursive: true, force: true }); }
done();
