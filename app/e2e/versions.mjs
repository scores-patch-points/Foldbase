// versions.mjs: a note's and a document's versions in levels, at phone size in headless Chrome. Every pause is a version; each can be opened, compared and
// restored, and a restore only adds to the log. The levels by hour and day are held in test/history.test.mjs; here the clock is moved on to see them on screen.
//   node app/e2e/versions.mjs        (SHOTS=<folder> keeps pictures; skips without Chrome)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CHROME } from './chrome.mjs';
import { host, browser, ok, done, sleep, READY } from './offline-lib.mjs';

if (!CHROME) { console.log('no Chrome here: not run'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'versions-')), shots = process.env.SHOTS, web = await host();
const b = await browser(path.join(dir, 'p'), { shape: 'phone' });
const shot = async (name) => { if (!shots) return; fs.mkdirSync(shots, { recursive: true }); const r = await b.cdp.send('Page.captureScreenshot', { format: 'png' }, b.s); fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from(r.data, 'base64')); };
const key = (t) => b.cdp.send('Input.insertText', { text: t }, b.s);
try {
  await b.go(`http://127.0.0.1:${web.port}/`);
  ok('the app opens', await b.until(READY, 120000), b.errors.join(' / '));
  await b.run('keepNow()');
  b.run('keepNew(false)').catch(() => {}); await b.until('!!document.getElementById("ktxt")', 10000);
  await b.run('document.getElementById("ktxt").focus()');
  for (const w of ['One', ' two', ' three']) { await key(w); await sleep(1200); }   // three pauses
  const id = await b.run('KEEP_SNAP().id'); await b.run('KEEP_CLOSE()'); await sleep(1000);   // as a person: a restore within half a second of the last save would be one version with it
  ok('three pauses and the close (which names it) are four versions', await b.run(`(async()=>{const H=await import('./history.mjs');return H.versions(LOG,${JSON.stringify(id)}).length;})()`) === 4);

  await b.run(`keepOpen(${JSON.stringify(id)})`);
  await b.run(`noteHist(${JSON.stringify(id)})`);
  const shown = await b.run(`({heads:[...document.querySelectorAll('#sheet .gt')].map((x)=>x.textContent),n:document.querySelectorAll('#sheet .hv').length})`);
  ok('the note\'s history shows them under LAST HOUR', JSON.stringify(shown.heads) === '["LAST HOUR"]' && shown.n === 4, JSON.stringify(shown));
  await shot('versions-1-note-list');
  await b.run(`[...document.querySelectorAll('#sheet .hv')].pop().click()`);   // the oldest: "One"
  ok('an old version opens, read only', await b.until(`document.querySelector('#sheet .ned-body').innerText.includes('One')&&!document.querySelector('#sheet .ned-body').innerText.includes('three')`, 3000));
  ok('each row says the words that version wrote, and which is now', await b.run(`noteHist(${JSON.stringify(id)});[...document.querySelectorAll('#sheet .hv')].every((r)=>!!r.querySelector('.hvsaid'))&&document.querySelector('#sheet .hv').innerText.includes('Now')`));
  await b.run(`[...document.querySelectorAll('#sheet .hv')].pop().click()`);
  await b.run('history.back()');   // the phone's Back
  ok('Back from a version goes to the list, not out of the note', await b.until(`!document.querySelector('#sheet [data-seq].ned')&&document.querySelectorAll('#sheet .hv').length===4&&document.getElementById('modal').classList.contains('on')`, 3000));
  await b.run(`[...document.querySelectorAll('#sheet .hv')].pop().click()`);
  await b.until(`!!document.querySelector('#sheet .ned[data-seq]')`, 3000);
  await b.run(`[...document.querySelectorAll('#sheet button')].find((x)=>x.textContent==='Compare').click()`);
  ok('Compare shows what was there and what is now', await b.until(`!!document.querySelector('#sheet .hcmp .gone')&&!!document.querySelector('#sheet .hcmp .put')`, 3000));
  await shot('versions-2-note-compare');
  const before = await b.run('LOG.map((e)=>e.id)');
  await b.run(`[...document.querySelectorAll('#sheet button')].find((x)=>x.textContent==='Restore').click()`);
  ok('Restore brings the words back', await b.until(`DOC(${JSON.stringify(id)}).blocks.map((x)=>x.x).join(' ')==='One'`, 5000));
  const after = await b.run('LOG.map((e)=>e.id)');
  ok('a restore only adds to the log', after.length > before.length && before.every((x, i) => after[i] === x));
  const nv = await b.run(`(async()=>{const H=await import('./history.mjs');return H.versions(LOG,${JSON.stringify(id)}).map((v)=>v.entries.length);})()`);
  ok('and is itself a version', nv.length === 5, JSON.stringify(nv));
  await b.run(`[...document.querySelectorAll('#snack button')].find((x)=>x.textContent==='Undo').click()`);
  ok('Undo puts back what was there before the restore, as one more version', await b.until(`DOC(${JSON.stringify(id)}).blocks.map((x)=>x.x).join(' ')==='One two three'`, 5000) && (await b.run(`(async()=>{const H=await import('./history.mjs');return H.versions(LOG,${JSON.stringify(id)}).length;})()`)) === 6);

  // two days on: the same versions are one for that day
  await b.run('window.__now=Date.now;Date.now=()=>window.__now()+2*864e5');
  await b.run(`noteHist(${JSON.stringify(id)})`);
  const later = await b.run(`({heads:[...document.querySelectorAll('#sheet .gt')].map((x)=>x.textContent),n:document.querySelectorAll('#sheet .hv').length})`);
  ok('two days later they are one, under EARLIER', JSON.stringify(later.heads) === '["EARLIER"]' && later.n === 1, JSON.stringify(later));
  await b.run(`document.querySelector('#sheet .hvmore').click()`);
  ok('and every one of that day can still be opened', await b.until(`document.querySelectorAll('#sheet .hv').length===6`, 3000), await b.run(`document.querySelectorAll('#sheet .hv').length`));
  await shot('versions-3-two-days-on');
  await b.run('Date.now=window.__now;closeM()');

  // a document: the same list in its Version history panel
  await b.run(`(async()=>{await act('doc+',{id:'dv',ws:D.ws[0].id,title:'Plan',kind:'doc'});await act('blk+',{doc:'dv',id:'p1',after:null,t:'p',x:'first'});})()`); await sleep(800);
  await b.run(`act('blk=',{doc:'dv',id:'p1',x:'second'})`); await sleep(300);
  await b.run(`U.sel='doc:dv';U.dpanel='hist';U.hist=null;render()`);
  ok('a document\'s Version history shows the same levels', await b.until(`document.querySelectorAll('.gside .hv').length===2&&[...document.querySelectorAll('.gside .gt')].map((x)=>x.textContent).join()==='VERSION HISTORY,LAST HOUR'`, 5000), await b.run(`document.querySelector('.gside')?.innerText||'no panel'`));
  await b.run(`docVer(+document.querySelectorAll('.gside .hv')[1].dataset.seq)`);
  await b.run(`U.hcmp=true;render()`);
  ok('it opens, compares and restores', await b.until(`!!document.querySelector('.hcmp .gone')`, 3000) && (await b.run(`restoreVer().then(()=>DOC('dv').blocks.map((x)=>x.x).join(' '))`)) === 'first');
  await shot('versions-4-document');
} finally { await b.close(); web.close(); fs.rmSync(dir, { recursive: true, force: true }); }
done();
