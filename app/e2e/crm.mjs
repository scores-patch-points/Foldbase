// Foldbase CRM in a real browser, on a phone and on a computer: opened from Apps with one press, a deal with a company and a person made on the way, what points at a person, the first page, contacts brought in, and a stage changed.
// A Chrome of its own on an empty profile; screenshots in SHOTS.
//   node app/e2e/crm.mjs
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHROME, launch, connect, openTab } from './chrome.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const app = fileURLToPath(new URL('..', import.meta.url));
const SHOTS = process.env.SHOTS || path.join(os.tmpdir(), 'crm-shots');
const PORT = Number(process.env.PORT || 8874);
if (!CHROME) { console.log('no Chrome here: skipped'); process.exit(0); }
await mkdir(SHOTS, { recursive: true });
const profile = await mkdtemp(path.join(os.tmpdir(), 'crm-'));
const home = await mkdtemp(path.join(os.tmpdir(), 'crm-home-'));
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
  const press = async (label) => { const ok = await run(`(()=>{const b=[...document.querySelectorAll('#sheet button,#main button')].find((x)=>x.offsetParent&&x.textContent.trim()===${JSON.stringify(label)});if(!b)return false;b.click();return true})()`); if (!ok) check(false, 'there is no button ' + label); await sleep(350); };
  const put = async (sel, v) => { const ok = await run(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return false;e.value=${JSON.stringify(v)};for(const t of ['input','change'])e.dispatchEvent(new Event(t,{bubbles:true}));return true})()`); if (!ok) check(false, 'there is no ' + sel); await sleep(400); };
  const text = (sel = '#main') => run(`(document.querySelector(${JSON.stringify(sel)})||{}).innerText||''`);
  const fits = `document.documentElement.scrollWidth<=document.documentElement.clientWidth`;
  const ID = (k, n) => run(`CRM.fieldId(crmWs().id,'${k}','${n}')`);
  const openRow = (k, name) => run(`(()=>{const t=TB(CRM.tableId(crmWs().id,'${k}'));recordSheet(t.id,t.r.find((r)=>r.v[t.f[0].id]===${JSON.stringify(name)}).id)})()`);

  await size(390, 844, true);
  await run(`goSection('apps')`); await sleep(300); await shot('1-apps');
  const t0 = Date.now(); await click('[data-app=crm]'); await until(`U.sel==='crm'&&!!document.querySelector('.crmtabs')`, 'the CRM');
  check(true, `one press opens it (${Date.now() - t0} ms)`); await shot('2-first');
  check(JSON.stringify(await run(`wsTables(crmWs().id).map((t)=>t.name)`)) === JSON.stringify(['Deals', 'People', 'Companies', 'To do', 'Talks']), 'its five tables are there');
  await run(`openCrm()`); await sleep(300); check(await run(`D.ws.filter((w)=>w.id.startsWith('crm-')).length`) === 1, 'pressed again, it is the same one');

  /* ---- a deal, with a company and a person made on the way ---- */
  await press('Deal'); check((await run(`[...document.querySelectorAll('.tvcol header b')].map((x)=>x.textContent)`)).join() === 'New,Talking,Offer sent,Won,Lost', 'the five stages stand before there is a deal');
  check(await run(`!!document.querySelector('.tvcol [data-pin]')&&document.activeElement.closest('[data-pin]')!==null`), 'the new deal is open in the first, ready to type');
  await type('New roof'); const offer = async () => { await run(`(async()=>{const was=window.EODB_OTHERS;window.EODB_OTHERS={told:()=>false,tells:async()=>true,state:()=>({gb:1}),tell:async()=>{}};HANDS.at=0;try{await othersTell()}finally{window.EODB_OTHERS=was}})()`); return run(`!!document.getElementById('otherstell')&&document.getElementById('modal').classList.contains('on')`); };
  check(!await offer(), 'a sheet that opens by itself waits while a record is being typed'); await type('');
  await put(`[data-pin] [data-pf="${await ID('deals', 'Value')}"]`, '1200');
  await put(`[data-pin] [data-pf="${await ID('deals', 'Company')}"]`, 'new:'); await shot('3-new-company'); await put('[data-pin] [data-ln]', 'Oak'); await put(`[data-pin] [data-pf="${await ID('deals', 'Person')}"]`, 'new:'); await put('[data-pin] [data-ln]', 'Ana');
  await press('Done'); const board = await text('.tvboard'); check(['New roof', 'Oak', '$1,200'].every((x) => board.includes(x)) && !board.includes('row:'), 'on the board: its name, its company by name, and its money'); await shot('4-board'); check(await offer(), 'and comes once it is done'); await run(`window.KEEP_CLOSE=null;closeM()`); await sleep(300); check(await run(`document.querySelector('#tabbar .on').textContent.includes('Apps')`), 'the bar at the foot says it is an app');
  check(await run(`TB(CRM.tableId(crmWs().id,'companies')).r.length===1&&TB(CRM.tableId(crmWs().id,'people')).r.length===1`), 'the company and the person were made once each');
  await run(`(()=>{const s=document.querySelector('.tvmove');s.selectedIndex=[...s.options].findIndex((o)=>o.textContent==='Talking');s.dispatchEvent(new Event('change',{bubbles:true}))})()`); await sleep(400);
  check(await run(`TB(CRM.tableId(crmWs().id,'deals')).r[0].v['${await ID('deals', 'Stage')}']`) === 'Talking', 'moved to the next stage');

  /* ---- a person: what points at them, and adding to it ---- */
  await openRow('people', 'Ana'); await sleep(300); const ana = await text('#sheet'); check(['Deals', 'New roof', 'To do', 'Talks'].every((x) => ana.includes(x)), 'a person shows their deals, to-dos and talks'); await shot('5-person');
  await click('#sheet [aria-label="Add to To do"]'); await put(`#sheet [data-c$="${await ID('todo', 'What')}"] input`, 'Ring about slates'); await put(`#sheet [data-c$="${await ID('todo', 'Due')}"] input`, await run('tvToday()'));
  check(await run(`document.querySelector('#sheet [data-lf$="${await ID('todo', 'Person')}"]').selectedOptions[0].textContent`) === 'Ana', 'added from there, it is already about them'); await shot('6-todo'); await press('Done');
  await openRow('deals', 'New roof'); await sleep(300); await click('#sheet [aria-label="Add to Talks"]'); await put(`#sheet [data-c$="${await ID('talks', 'What')}"] input`, 'Agreed the price'); await press('Done');
  await openRow('companies', 'Oak'); await sleep(300); await put(`#sheet [data-c$="${await ID('companies', 'Name')}"] input`, 'Oak and Ash'); await press('Done');
  await run(`openCrm()`); await sleep(400); const today = await text('#crmui'); check(today.includes('Ring about slates') && today.includes('Today') && today.includes('$1,200'), 'the first page: what is due, and the money at each stage'); await shot('7-today');
  await run(`goTb(CRM.tableId(crmWs().id,'deals'))`); await sleep(300); check((await text('.tvboard')).includes('Oak and Ash'), 'a company renamed is renamed on its deals');
  await run(`openCrm()`); await sleep(300); await click('.crmtick input'); await sleep(300); check(!(await text('#crmui')).includes('Ring about slates'), 'ticked, it is done');

  /* ---- the address book ---- */
  await run(`contactsTake([{name:'Ben',emails:['ben@oak.example'],phones:['555'],org:'Oak and Ash',notes:''},{name:'Cy',emails:['cy@elm.example'],phones:[],org:'Elm',notes:''}])`); await run(`openCrm()`); await sleep(500);
  await press('Bring in contacts'); await sleep(500); check(await run(`TB(CRM.tableId(crmWs().id,'people')).r.length===3&&TB(CRM.tableId(crmWs().id,'companies')).r.length===2`), 'contacts come in, each company once');
  await press('Bring in contacts'); check(await run(`TB(CRM.tableId(crmWs().id,'people')).r.length`) === 3, 'and a second time nobody twice');

  /* ---- its stages are changed like any table's choices ---- */
  await run(`(()=>{const t=TB(CRM.tableId(crmWs().id,'deals'));goTb(t.id);fieldMenu(t.id,'${await ID('deals', 'Stage')}')})()`); await sleep(300); await shot('8-stages'); await put('#sheet textarea', 'New\nTalking\nVisit\nWon\nLost'); await run('closeM()'); await sleep(300);
  check((await run(`[...document.querySelectorAll('.tvcol header b')].map((x)=>x.textContent)`)).join() === 'New,Talking,Visit,Won,Lost', 'a stage added is a column');

  /* ---- every page, both sizes ---- */
  for (const [device, w, h, mobile] of [['phone', 390, 844, true], ['desktop', 1280, 800, false]]) {
    await size(w, h, mobile);
    for (const k of ['crm', 'deals', 'people', 'companies', 'todo', 'talks']) {
      await run(k === 'crm' ? `openCrm()` : `goTb(CRM.tableId(crmWs().id,'${k}'))`); await sleep(350); await shot(`${device}-${k}`); const t = await text();
      check(await run(fits) && !/row:|undefined|null|NaN|\[object/.test(t) && await run(`[...document.querySelectorAll('.crmtabs button,#crmui button')].every((b)=>b.getBoundingClientRect().height>=43.5)`), `${device}, ${k}: nothing sideways, nothing stray, all 44 high`);
    }
  }
  const before = await run(`JSON.stringify(D.tb.filter((t)=>t.ws===crmWs().id).map((t)=>t.r.length))`); await send('Page.reload'); await sleep(1500); await until(`typeof ENGINE!=='undefined'&&!!ENGINE&&!!D&&!!crmWs()`, 'the app again');
  check(await run(`JSON.stringify(D.tb.filter((t)=>t.ws===crmWs().id).map((t)=>t.r.length))`) === before, 'opened again, it is all there');
  check(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  cdp.close();
} finally {
  chrome.process.kill(); server.kill(); await sleep(500);
  await rm(profile, { recursive: true, force: true }).catch(() => {}); await rm(home, { recursive: true, force: true }).catch(() => {});
}
console.log(failed ? failed + ' failed' : 'all passed', '· screenshots in', SHOTS);
process.exit(failed ? 1 : 0);
