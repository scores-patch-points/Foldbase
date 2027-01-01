// elinor-always.mjs: in a real browser, AI Chat shows what Elinor is doing and saying before she has finished; her reply stands when the chosen model fails; an answer that took too long comes by itself.
// Her own door is stood in for (the page's requests to ./reader/api are answered here, a line at a time). That she is quick herself is not shown by this: e2e/elinor-real.mjs asks a real one.
//   node app/e2e/elinor-always.mjs      SHOTS=<folder> keeps screenshots
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHROME, launch, connect, openTab } from './chrome.mjs';
if (!CHROME) { console.log('skipped: no Chrome found'); process.exit(0); }
const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), T0 = Date.now();
const until = async (f, ms = 60_000) => { const end = Date.now() + ms; for (;;) { try { const v = await f(); if (v) return v; } catch { /* not yet */ } if (Date.now() > end) throw new Error('waited too long for ' + f); await sleep(60); } };
const port = await new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const dir = await mkdtemp(path.join(tmpdir(), 'e2e-always-')), procs = []; let bad = 0, state = null;
const ok = (name, pass, more = '') => { if (!pass) bad++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${more ? ': ' + more : ''}`); };
const STAND_IN = `(()=>{const was=window.fetch;window.GO=()=>{};window.ASKED=[];let late=null;const J=x=>new Response(JSON.stringify(x),{headers:{'content-type':'application/json'}});
 window.fetch=async(u,o)=>{u=String(u&&u.url||u);if(u.includes('/reader/api/state'))return J({ok:true});if(u.includes('/reader/api/offer'))return J({offer:null});if(u.includes('/reader/api/new'))return J({ok:true});
  if(u.includes('/reader/api/later'))return J(late||{waiting:true});
  if(u.includes('/reader/api/chat')){const b=JSON.parse(o.body);if(b.attached)return J({ok:true});window.ASKED.push(b.message);const e=new TextEncoder(),slow=b.message==='slow one';
   return new Response(new ReadableStream({async start(c){const put=x=>c.enqueue(e.encode(JSON.stringify(x)+'\\n'));put({doing:'Reading your question…'});
    if(slow){put({done:{handled:true,later:true,text:'STILL'}});c.close();window.LATE=()=>{late={q:'slow one',out:{handled:true,text:'The late answer.'}};};return;}
    await new Promise(r=>window.SPEAK=r);put({so:'First words'});await new Promise(r=>window.GO=r);put({done:{handled:true,text:'First words and the rest.'}});c.close();}}),{headers:{'content-type':'application/x-ndjson'}});}
  if(u.includes('11434'))throw new TypeError('no model');return was(u,o);};return 1})()`;
try {
  const app = spawn(process.execPath, ['app/serve.mjs', String(port)], { cwd: APP, stdio: 'ignore', env: { ...process.env, EODB_NO_BRIDGES: '1' } }); procs.push(app);
  await until(async () => (await fetch(`http://127.0.0.1:${port}/`)).ok);
  const chrome = await launch(path.join(dir, 'chrome'), { headless: true, args: ['--disable-background-networking'] }); procs.push(chrome.process);
  const ws = await connect(chrome.version.webSocketDebuggerUrl), session = await openTab(ws), faults = [];
  ws.on((m) => { if (m.method === 'Runtime.exceptionThrown') faults.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });
  await ws.send('Runtime.enable', {}, session); await ws.send('Page.enable', {}, session); await ws.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false }, session);
  const js = async (expression) => { const r = await ws.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, session); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  state = () => js(`JSON.stringify({asking,asked:window.ASKED,mode:chatMode(),page:(document.getElementById('cmsgs')||{}).textContent})`).then((x) => x + ' ' + faults.join(' | '));
  const shot = async (n) => { if (process.env.SHOTS) await writeFile(path.join(process.env.SHOTS, n + '.png'), Buffer.from((await ws.send('Page.captureScreenshot', { format: 'png' }, session)).data, 'base64')); };
  const send = (q) => js(`(()=>{const t=document.getElementById('cq');t.value=${JSON.stringify(q)};askSend();return 1})()`), text = () => js(`document.getElementById('cmsgs').textContent`), idle = () => until(() => js('!asking'));
  await ws.send('Page.navigate', { url: `http://127.0.0.1:${port}/` }, session);
  await until(() => js(`typeof ENGINE!=='undefined'&&!!ENGINE&&typeof D!=='undefined'&&!!D&&!!window.READER&&!!window.EODB_OWN&&!!window.EODB_FAR`)); await js(STAND_IN);
  await js(`U.sel='chat';U.chatBackend='model';chatModePick('elinor');render();1`); await until(() => js(`!!document.getElementById('cq')`));

  await send('Hello'); await until(async () => (await text()).includes('Reading your question…')); ok('what she is doing is on the page while she works', await js('asking'));
  await until(() => js('!!window.SPEAK')); await js('SPEAK();1'); await until(async () => (await text()).includes('First words')); ok('her first words are on the page before she has finished', await js('asking') && !(await text()).includes('and the rest')); await shot('1-speaking');
  await js('GO();1'); await idle(); ok('the whole reply is kept', (await text()).includes('First words and the rest.'));

  await js(`window.SPEAK=null;chatModePick('local');1`); await send('With a model that is not there'); await until(() => js('!!window.SPEAK')); await js('SPEAK();1'); await until(async () => (await text()).endsWith('First words') || (await text()).split('First words').length > 2); await js('GO();1'); await idle();
  const last = await js(`D.chats?JSON.stringify(curChat().msgs.at(-1)):''`); ok('with no model to be had, her reply stands, and the account says so', /First words and the rest/.test(last) && /No local model|did not answer/.test(last), last.slice(0, 260)); await shot('2-fallback');

  await js(`chatModePick('elinor');1`); await send('slow one'); await idle(); ok('the person can go on writing while she is still at it', (await text()).includes('STILL'));
  await js('LATE();1'); await until(async () => (await text()).includes('The late answer.'), 15_000); ok('the late answer comes by itself', true); await shot('3-late');
  ok('no faults on the page', !faults.length, faults.slice(0, 2).join(' | ')); ws.close?.();
} catch (e) { ok('ran to the end', false, e.message); if (state) console.log(await Promise.race([state().catch(String), sleep(5000)])); } finally { for (const p of procs) p.kill(); await sleep(300); await rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}); }
console.log(`${bad ? bad + ' failed' : 'ok'} in ${((Date.now() - T0) / 1000).toFixed(0)} s`); process.exit(bad ? 1 : 0);
