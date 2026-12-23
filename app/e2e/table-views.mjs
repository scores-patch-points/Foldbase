// table-views.mjs: the table views in a real browser, over sample data, on a phone and on a computer: every view, the rule that a new record is never at the
// bottom, a card dragged, a view saved, and a file of records opened as a table. A Chrome of its own on an empty profile; screenshots in SHOTS.
//   node app/e2e/table-views.mjs
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHROME, launch, connect, openTab } from './chrome.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const app = fileURLToPath(new URL('..', import.meta.url));
const SHOTS = process.env.SHOTS || path.join(os.tmpdir(), 'table-views-shots');
const PORT = Number(process.env.PORT || 8871);
if (!CHROME) { console.log('no Chrome here: skipped'); process.exit(0); }
await mkdir(SHOTS, { recursive: true });
const profile = await mkdtemp(path.join(os.tmpdir(), 'tv-'));
const home = await mkdtemp(path.join(os.tmpdir(), 'tv-home-'));
const server = spawn(process.execPath, [path.join(app, 'serve.mjs'), String(PORT)], { stdio: 'ignore', env: { ...process.env, HOME: home, EODB_NO_BRIDGES: '1' } });
const chrome = await launch(profile, { args: ['--hide-scrollbars'] });
let failed = 0;
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failed++; };
try {
  const cdp = await connect(chrome.version.webSocketDebuggerUrl);
  const session = await openTab(cdp);
  const send = (m, p) => cdp.send(m, p, session);
  const errors = [];
  cdp.on((m) => { if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true }); });
  await send('Runtime.enable'); await send('Page.enable');
  const run = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const until = async (expression, what) => { for (let i = 0; i < 100; i++) { if (await run(expression).catch(() => false)) return true; await sleep(100); } check(false, 'waited for ' + what); return false; };
  const size = async (w, h, mobile) => { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile }); await send('Emulation.setTouchEmulationEnabled', { enabled: mobile }); await sleep(200); };
  const shot = async (name) => { await sleep(250); const r = await send('Page.captureScreenshot', { format: 'png' }); await writeFile(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64')); };
  const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const at = (sel) => run(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;e.scrollIntoView({block:'nearest',inline:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+Math.min(r.height/2,20)}})()`);
  const click = async (sel) => { const p = await at(sel); if (!p) { check(false, 'there is no ' + sel); return; } await mouse('mousePressed', p.x, p.y); await mouse('mouseReleased', p.x, p.y); await sleep(350); };
  const type = async (text) => { await send('Input.insertText', { text }); await sleep(100); };

  await size(1280, 800, false);
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
  await until(`typeof ENGINE!=='undefined'&&!!ENGINE&&!!D&&D.ws.length>0`, 'the app');
  // two tables, a date, a status, a picture
  await run(`(async()=>{
    const png=async(color,word)=>{const c=document.createElement('canvas');c.width=320;c.height=200;const g=c.getContext('2d');g.fillStyle=color;g.fillRect(0,0,320,200);g.fillStyle='#fff';g.font='32px sans-serif';g.fillText(word,20,110);const b=await new Promise(r=>c.toBlob(r,'image/png'));const bytes=new Uint8Array(await b.arrayBuffer());const hash=await putBlob(bytes,'image/png');await appendQ('file+',{ws:'w1',hash,name:word+'.png',size:bytes.length,type:'image/png',at:'Today'});return hash;};
    const pics=[await png('#3b6ea5','Roof'),await png('#7a5c3e','Fence'),await png('#3f7d4f','Garden')];
    await appendQ('tb+',{id:'tasks',ws:'w1',name:'Tasks'});
    for(const [id,n,t] of [['fname','Task','text'],['fstat','Status','single'],['fdue','Due','date'],['fpic','Photo','attach'],['fcost','Cost','currency'],['fnotes','Notes','longtext']])await appendQ('fld+',{tb:'tasks',id,n,t});
    const day=(k)=>{const d=new Date();d.setDate(k);return TV.day(d.toISOString());};
    const S=['To do','Doing','Done'];
    await appendQ('rows+',{tb:'tasks',rows:['Mend the roof','Paint the fence','Plant the garden','Order gravel','Call the plumber','Clear the gutters','Fix the gate','Sweep the yard'].map((n,i)=>({id:'r'+i,v:{fname:n,fstat:S[i%3],fdue:day(3+i*3),fpic:pics[i]||'',fcost:40+i*25,fnotes:''}}))});
    await appendQ('tb+',{id:'people',ws:'w1',name:'People'});
    for(const [id,n,t] of [['pn','Name','text'],['pm','Email','email'],['pa','Active','checkbox']])await appendQ('fld+',{tb:'people',id,n,t});
    await appendQ('rows+',{tb:'people',rows:[{id:'p1',v:{pn:'Ana',pm:'ana@example.com',pa:true}},{id:'p2',v:{pn:'Bo',pm:'bo@example.com'}}]});
    D=fold();goTb('tasks');return true;})()`);
  await until(`!!document.querySelector('.tvtabs')`, 'the switcher');

  const first = {
    grid: `document.querySelector('table.grid tbody tr[data-pin]')===document.querySelector('table.grid tbody tr:not(.tvpinnote)')`,
    list: `document.querySelector('.tvbody').firstElementChild.matches('[data-pin]')`,
    gallery: `document.querySelector('.tvbody').firstElementChild.matches('[data-pin]')`,
    board: `document.querySelector('.tvcol [data-pin]').previousElementSibling.tagName==='HEADER'`,
    calendar: `document.querySelector('.tvdaypanel [data-pin]').previousElementSibling.tagName==='HEADER'`,
    form: `!!document.querySelector('.tvbody [data-pin]')&&document.querySelector('.tvbody [data-pin]').compareDocumentPosition(document.querySelector('.tvform'))===4`,
  };
  const visible = `(()=>{const e=document.querySelector('#main [data-pin] input,#main [data-pin] textarea'),r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth})()`;
  const typing = `!!document.activeElement.closest('[data-pin]')`;
  const count = () => run(`TB('tasks').r.length`);
  for (const [device, w, h, mobile] of [['desktop', 1280, 800, false], ['phone', 390, 844, true]]) {
    await size(w, h, mobile);
    for (const view of ['grid', 'board', 'calendar', 'gallery', 'list', 'form']) {
      await run(`(()=>{const s=document.querySelector('.tvtab[data-type="${view}"]');s.click();return 1})()`); await sleep(400);
      await run(`scrollTo(0,0);document.getElementById('main').scrollTop=0`);
      await shot(`${device}-${view}`);
      check(await run(`document.documentElement.scrollWidth<=innerWidth+1`), `${device} ${view}: nothing wider than the screen`);
      const before = await count(), name = `New ${view} ${device}`;
      if (view === 'form') { await run(`(()=>{const i=document.querySelector('.tvform [data-ff="fname"]');i.value=${JSON.stringify(name)};i.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`); await click('.tvform [data-tv="submit"]'); }
      else await click('.tvctl .tvnew');
      await until(`!!document.querySelector('#main [data-pin]')`, `${view}: the new record`);
      await sleep(300);
      check(await count() === before + 1, `${device} ${view}: one record added`);
      check(await run(first[view]), `${device} ${view}: the new record is at the top`);
      check(await run(visible), `${device} ${view}: it is on screen without scrolling`);
      check(await run(typing), `${device} ${view}: ready to type into`);
      if (view !== 'form') await type(name);
      await shot(`${device}-${view}-new`);
      // moving to the next field keeps it pinned and keeps what was typed
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }); await sleep(400);
      check(await run(`!!document.querySelector('#main [data-pin]')&&TB('tasks').r.some(r=>r.v.fname===${JSON.stringify(name)})`), `${device} ${view}: typed and saved, still pinned after Tab`);
      await click('.tbar h1');   // leaving it: a click elsewhere
      await run(`closeM()`); await sleep(300);
      check(await run(`!document.querySelector('#main [data-pin]')`), `${device} ${view}: released once left`);
      if (view === 'list') check(await run(`document.querySelector('.tvbody .tvcard b').textContent===${JSON.stringify(name)}`), `${device} list: still newest first`);
    }
  }
  await size(1280, 800, false);
  for (const [device, w, h, mobile] of [['desktop', 1280, 800, false], ['phone', 390, 844, true]]) {   // for the screenshots: the records with pictures
    await size(w, h, mobile);
    await run(`(()=>{tvSet('tasks',{type:'gallery',filters:[{f:'fpic',op:'filled',v:''}],sort:null});render();return 1})()`); await sleep(500);
    check(await run(`document.querySelectorAll('.tvgal img.tvimg').length===3`), `${device}: the gallery shows the pictures`);
    await shot(`${device}-gallery-pictures`);
  }
  await size(1280, 800, false);

  // a filter that would hide it, and a sort that would move it: it stays until left, and says so
  await run(`(()=>{tvSet('tasks',{type:'list',filters:[{f:'fstat',op:'is',v:'Done'}],sort:{f:'fcost',dir:'asc'}});render();return 1})()`); await sleep(300);
  await click('.tvctl .tvnew'); await type('Hidden soon');
  check(await run(`document.querySelector('.tvpinh').textContent.includes('filter would hide it')&&${first.list}`), 'filtered: the new record is at the top and says it will be hidden');
  await shot('desktop-filtered-new');
  await click('.tvpinh [data-tv="done"]');
  check(await run(`![...document.querySelectorAll('.tvcard b')].some(b=>b.textContent==='Hidden soon')&&TB('tasks').r.some(r=>r.v.fname==='Hidden soon')`), 'filtered: once left, the filter applies and the record is kept');
  await shot('desktop-filter-sort');

  // a record from another device, no sort set: it is first
  await run(`(async()=>{tvSet('tasks',{filters:[],sort:null});ENGINE.append('row+',{tb:'tasks',id:'rfar',v:{fname:'From the other device'}});refreshLog();D=fold();render();return 1})()`); await sleep(300);
  check(await run(`document.querySelector('.tvcard b').textContent==='From the other device'`), 'a record arriving is first');

  // group, and a saved view in the log
  await click('.tvctl [data-tv="groupsheet"]'); await click('#modal [data-tv="group"][data-f="fstat"]');
  await click('.tvsaved [data-tv="savesheet"]'); await type('By status'); await click('#modal [data-tv="save"]');
  check(await run(`LOG.some(e=>e.op==='view+'&&e.body.tb==='tasks')&&document.querySelector('.tvsaved .chipb').textContent==='By status'`), 'the view is saved in the log');
  await shot('desktop-saved-view');
  await run(`(()=>{tvSet('tasks',{group:'',saved:'',type:'grid'});render();return 1})()`); await sleep(300);
  await click('.tvsaved .chipb');
  check(await run(`tvSpec(TB('tasks')).type==='list'&&tvSpec(TB('tasks')).group==='fstat'`), 'a saved view brings back its view and grouping');
  await click('.tvctl [data-tv="filtersheet"]'); await shot('desktop-filter-sheet'); await run(`closeM()`);

  // dragging a card changes that cell, and only it
  await run(`(()=>{tvSet('tasks',{type:'board',group:'fstat',filters:[],sort:null,saved:''});render();return 1})()`); await sleep(400);
  await run(`(async()=>{await appendQ('row+',{tb:'tasks',id:'r_drag',v:{fname:'Drag me',fstat:'To do'}});D=fold();render();return 1})()`); await sleep(300);
  const beforeV = await run(`JSON.stringify(TB('tasks').r.find(r=>r.id==='r_drag').v)`);
  // both on screen at once: read the two places without scrolling between them
  await run(`document.querySelector('.tvcard[data-card="r_drag"]').scrollIntoView({block:'center',inline:'nearest'});1`);
  const [from, to] = await run(`['.tvcard[data-card="r_drag"] b','.tvcol[data-drop="Done"] header'].map(s=>{const r=document.querySelector(s).getBoundingClientRect();return{x:r.x+Math.min(r.width/2,40),y:r.y+r.height/2}})`);
  await mouse('mousePressed', from.x, from.y); await mouse('mouseMoved', from.x + 30, from.y + 10); await mouse('mouseMoved', to.x, to.y + 30); await mouse('mouseReleased', to.x, to.y + 30); await sleep(500);
  const afterV = JSON.parse(await run(`JSON.stringify(TB('tasks').r.find(r=>r.id==='r_drag').v)`));
  check(afterV.fstat === 'Done' && JSON.stringify({ ...afterV, fstat: JSON.parse(beforeV).fstat }) === beforeV, 'dragging a card changes that one cell');
  check(await run(`!document.getElementById('modal').classList.contains('on')`), 'dropping does not open the record');
  await run(`(()=>{const s=document.querySelector('select[data-move="r_drag"]');s.selectedIndex=[...s.options].findIndex(o=>o.dataset.v==='To do');s.dispatchEvent(new Event('change',{bubbles:true}));return 1})()`); await sleep(400);
  check(await run(`TB('tasks').r.find(r=>r.id==='r_drag').v.fstat==='To do'`), '"Move to" moves it too (a phone without dragging)');
  await run(`goTb('people')`); await sleep(400);
  check(await run(`!!document.querySelector('table.grid')&&document.querySelector('table.grid tbody tr td.rn span').textContent==='1'`), 'the second table opens with no setup');
  await run(`(()=>{document.querySelector('.tvtab[data-type="calendar"]').click();return 1})()`); await sleep(300);
  check(await run(`document.querySelector('.tvbody').textContent.includes('no date field')`), 'a view that cannot be drawn says what it needs');

  // a file of records: an import's copy, and a plain CSV
  await run(`(async()=>{
    const put=async(name,text,type,src)=>{const bytes=new TextEncoder().encode(text),hash=await putBlob(bytes,type);await appendQ('file+',{ws:'w1',hash,name,size:bytes.length,type,at:'Today',...(src?{src}:{})});return hash;};
    const rows=TB('people').r;
    window.SRC_HASH=await put('People (sample).source.jsonl',[JSON.stringify({table:{id:'x',name:'People',fields:[{id:'pn',name:'Name'},{id:'pm',name:'Email'}]}}),JSON.stringify({records:[{id:'rec1',fields:{pn:'Ana',pm:'ana@example.com'}},{id:'rec2',fields:{pn:'Bo',pm:'bo@example.com'}}]})].join('\\n'),'application/x-ndjson','people:answers:abc');
    window.CSV_HASH=await put('Stock.csv','Item,Count\\nNails,200\\nScrews,120\\n','text/csv');
    window.TXT_HASH=await put('Read me.md','# Hello\\n\\nSome words.\\n','text/markdown');
    D=fold();return 1;})()`);
  for (const [device, w, h, mobile] of [['desktop', 1280, 800, false], ['phone', 390, 844, true]]) {
    await size(w, h, mobile);
    for (const [k, v] of [['source', 'SRC_HASH'], ['csv', 'CSV_HASH'], ['markdown', 'TXT_HASH']]) {
      await run(`U.sel='files';U.view=window.${v};U.rawfile=null;render()`); await sleep(k === 'markdown' ? 1500 : 600);
      await shot(`${device}-file-${k}`);
      check(await run(`(()=>{const b=[...document.querySelectorAll('.vfile button')].filter(e=>e.offsetParent&&!e.closest('.viewer,.tvfile')).map(e=>[e.textContent.trim(),e.getBoundingClientRect()]);return !b.some(([,a],i)=>b.some(([,c],j)=>j>i&&a.left<c.right-1&&c.left<a.right-1&&a.top<c.bottom-1&&c.top<a.bottom-1))})()`), `${device} ${k}: no button lies over another`);
      check(await run(`document.querySelectorAll('.vfile .vact .b.p').length===1`), `${device} ${k}: one main button`);
    }
  }
  await size(1280, 800, false);
  await run(`U.view=window.SRC_HASH;U.rawfile=null;render()`); await sleep(400);
  check(await run(`document.querySelector('.tvfile th.tvhead').textContent==='Name'&&document.querySelectorAll('.tvfile tbody tr').length===2&&document.querySelector('.vact .b.p').textContent.includes('Open table')`), 'an import\'s copy reads as a table and leads to the live one');
  await click('.vwho .link'); check(await run(`document.querySelector('.vfile .vsrc').textContent.startsWith('{"table"')`), 'the raw text is still there');
  const tables = await run(`D.tb.length`);
  await click('.vact .b.p'); check(await run(`U.sel==='people'&&D.tb.length===${tables}`), 'Open table opens it and makes no second one');
  await run(`U.sel='files';U.view=window.CSV_HASH;U.rawfile=null;render()`); await sleep(400);
  await click('.vact .b.p'); check(await run(`D.tb.length===${tables}+1&&TB(U.sel).r.length===2`), 'Create table makes the table once');
  await run(`U.sel='files';U.view=window.CSV_HASH;render()`); await sleep(400);
  check(await run(`document.querySelector('.vact .b.p').textContent.includes('Open table')`), 'and then says Open table');
  await run(`U.view=null;render()`); await sleep(300); await shot('desktop-files-list');

  check(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  cdp.close();
} finally {
  chrome.process.kill(); server.kill(); await sleep(500);
  await rm(profile, { recursive: true, force: true }).catch(() => {}); await rm(home, { recursive: true, force: true }).catch(() => {});
}
console.log(failed ? failed + ' failed' : 'all passed', '· screenshots in', SHOTS);
process.exit(failed ? 1 : 0);
