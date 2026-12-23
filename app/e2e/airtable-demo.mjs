// Two co-workers and one Airtable base (a stand-in on this computer), in two real browsers with separate profiles: bring it in, go offline, both change
// things, swap over the local network with two codes, come back, preview and send. Screenshots of each step.
//   node app/e2e/airtable-demo.mjs                 the whole walk, headless, then stops
//   node app/e2e/airtable-demo.mjs --show          the same in two visible Chrome windows, which stay open to be used (Ctrl-C ends it)
//   node app/e2e/airtable-demo.mjs --show --ready  two windows with the base already in, nothing else done: try it yourself
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHROME, launch, connect } from './chrome.mjs';
import { fakeAirtable } from '../test/airtable-fake.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const show = process.argv.includes('--show'), ready = process.argv.includes('--ready');
const shots = process.env.SHOTS || path.join(tmpdir(), 'airtable-demo-shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!CHROME) { console.log('skipped: no Chrome found'); process.exit(0); }
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function waitFor(fn, what, ms = 90000) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await sleep(300); }
  throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
}
let failed = 0, step = 0;
const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };
const dirs = [], chromes = [];
let app, at;
const stop = async () => { for (const c of chromes) c.kill(); if (app) app.kill(); if (at) await at.close(); for (const d of dirs) await rm(d, { recursive: true, force: true }).catch(() => {}); };

async function person(name, token, origin) {
  const dir = await mkdtemp(path.join(tmpdir(), `airtable-${name}-`)); dirs.push(dir);
  const started = await launch(dir, { headless: !show, args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--password-store=basic', '--window-size=900,900'] });
  chromes.push(started.process);
  const cdp = await connect(started.version.webSocketDebuggerUrl), { send } = cdp, errors = [];
  cdp.on((m) => { if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });
  const first = (await send('Target.getTargets')).targetInfos.find((t) => t.type === 'page');
  const targetId = first ? first.targetId : (await send('Target.createTarget', { url: 'about:blank' })).targetId;
  const session = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await send('Runtime.enable', {}, session); await send('Page.enable', {}, session);
  const run = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, session);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  };
  const click = async (selector) => { await waitFor(() => run(`!!document.querySelector(${JSON.stringify(selector)})`), `${name}: ${selector}`, 30000); await run(`document.querySelector(${JSON.stringify(selector)}).click()`); };
  const has = (text) => waitFor(() => run(`document.body.innerText.includes(${JSON.stringify(text)})`), `${name} to see “${text}”`, 45000).catch(async (e) => { await shot('stuck'); console.log(await run('(document.getElementById("sheet")||document.body).innerText.slice(0,900)')); throw e; });
  async function shot(label) { const r = await send('Page.captureScreenshot', { format: 'png' }, session); await mkdir(shots, { recursive: true }); await writeFile(path.join(shots, `${String(++step).padStart(2, '0')}-${name}-${label}.png`), Buffer.from(r.data, 'base64')); }

  await send('Page.navigate', { url: `${origin}/` }, session);
  const up = () => waitFor(() => run('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D && !!window.AT'), `${name}: the app`);
  await up().catch(async (e) => { await shot('stuck'); console.log('page errors:', errors.join(' | ').slice(0, 900)); console.log(await run('document.body.innerText.slice(0,600) + " | " + String(window.__ENGINE_ERROR && window.__ENGINE_ERROR.stack)')); throw e; });
  await run(`localStorage.setItem('eodb-airtable-api', ${JSON.stringify(at.url)}); keepNow(true); 1`);
  await click('#bskip');
  await waitFor(() => run('!UNSAVED'), `${name}: saved`);
  await run('closeM(); U.sel="ws"; render(); 1');
  await shot('1-before');
  await click('[data-at="open"]'); await click('[data-at="tologins"]');
  await waitFor(() => run('!!document.getElementById("attoken")'), 'the token box', 20000).catch(async (e) => { await shot('stuck'); console.log(errors.join(' | ').slice(0, 600)); console.log(await run('airtblOpen().then(()=>"ok:"+document.getElementById("sheet").innerText.slice(0,300), (x)=>String(x.stack))')); throw e; });
  await run(`document.getElementById('attoken').value=${JSON.stringify(token)}; 1`);
  await shot('2-logins');
  await click('[data-at="signin"]'); await has('your access: edit'); await shot('2-signed-in');
  await click('[data-at="bring"]'); await has('all read back'); await shot('3-brought-in');
  const table = 'src-airtable-appFake-tblJobs';
  const openTable = () => run(`closeM(); U.ws='src-airtable-appFake'; U.sel='${table}'; U.tab='data'; render(); 1`);
  await openTable(); await sleep(300); await shot('4-the-table');
  const edit = (rid, fid, v) => run(`act('cell=', { tb: '${table}', rid: '${rid}', fid: '${fid}', v: ${JSON.stringify(v)} }).then(() => 1)`);
  const panel = async () => { await run('closeM(); 1'); await run('airtblOpen(); 1'); await waitFor(() => run('!!document.querySelector("[data-at=swap]")'), 'the panel', 20000).catch(async (e) => { console.log(errors.join(" | ").slice(0,500)); console.log(await run("airtblOpen().then(()=>document.getElementById(\"sheet\").innerText.slice(0,500)+JSON.stringify([AT.bases(),Object.keys(AT.accounts)]), x=>String(x.stack))")); throw e; }); };
  return { name, run, click, has, shot, edit, panel, openTable, errors, table };
}

async function main() {
  at = await fakeAirtable({ tokens: { 'pat-ana-demo': { user: 'usrAna', email: 'ana@example.com', level: 'edit' }, 'pat-ben-demo': { user: 'usrBen', email: 'ben@example.com', level: 'edit' } } });
  const port = await freePort(), origin = `http://localhost:${port}`;
  app = spawn(process.execPath, ['app/serve.mjs', String(port)], { cwd: APP, stdio: 'ignore', env: { ...process.env, EODB_NO_BRIDGES: '1' } });
  await waitFor(async () => (await fetch(`${origin}/`)).ok, 'the app server');
  console.log(`app ${origin}   stand-in Airtable ${at.url}`);
  const ana = await person('ana', 'pat-ana-demo', origin), ben = await person('ben', 'pat-ben-demo', origin);
  ok('both brought the base in with their own token', true);
  if (ready) { console.log('two windows are ready. Tokens: pat-ana-demo, pat-ben-demo'); return; }

  // the internet goes out: Airtable is not reachable. (The two browsers can still reach each other, as two phones on one Wi-Fi can.)
  at.down = true;
  await ana.edit('recJob00000000001', 'fldStatus', 'Done'); await ana.edit('recJob00000000002', 'fldHours', 6);
  await ben.edit('recJob00000000001', 'fldNotes', 'gutter too'); await ben.edit('recJob00000000002', 'fldHours', 7);
  await ben.run(`act('row+', { tb: '${ben.table}', id: 'rben1', v: { fldName: 'Sweep yard', fldStatus: 'To do' } }).then(() => 1)`);
  await ana.openTable(); await ana.shot('5-offline-edits'); await ben.openTable(); await ben.shot('5-offline-edits');
  await ana.panel(); await ana.has('2 changes not sent'); await ana.shot('6-not-sent');
  await ana.click('[data-at="preview"]'); await ana.has('Your changes are kept here'); await ana.shot('6-no-internet'); await ana.run('closeM(); 1'); await ana.panel();

  await ben.panel();
  await ana.click('[data-at="swap"]'); await ana.click('[data-at="start"]');
  const val = (p) => waitFor(() => p.run('document.getElementById("atmine") && document.getElementById("atmine").value'), `${p.name}: a code`, 45000);
  const first = await val(ana); await sleep(500); await ana.shot('7-show-code');
  await ben.click('[data-at="swap"]'); await ben.click('[data-at="join"]');
  await ben.run(`document.getElementById('attheirs').value=${JSON.stringify(first)}; 1`); await ben.click('[data-at="next"]');
  await ben.has('Swapping with ana@example.com'); const back = await val(ben); await sleep(500); await ben.shot('8-who-and-reply');
  await ana.run(`document.getElementById('attheirs').value=${JSON.stringify(back)}; 1`); await ana.click('[data-at="next"]');
  await ana.has('Swapping with ben@example.com'); await ana.shot('9-check-who');
  const sas = (p) => p.run('document.querySelector("[data-at=sas]").textContent');
  ok('both screens show the same short code', (await sas(ana)) === (await sas(ben)));
  await ana.click('[data-at="confirm"]'); await ben.click('[data-at="confirm"]');
  await ana.has('received'); await ben.has('received'); await ana.shot('10-swapped'); await ben.shot('10-swapped');
  ok('swapped with no internet, over the local network', true);

  at.down = false;   // the internet is back
  await ana.panel(); await ana.click('[data-at="preview"]'); await ana.has('TO SEND'); await ana.shot('11-preview');
  await ana.run(`(() => { const r = document.querySelector('input[value="mine:0"]'); if (r) r.click(); })()`);
  await ana.click('[data-at="send"]'); await ana.has('sent.'); await ana.shot('12-sent');
  ok('Ana’s changes reached Airtable', at.record('tblJobs', 'recJob00000000001').fldStatus === 'Done' && at.record('tblJobs', 'recJob00000000002').fldHours === 6);
  await ben.panel(); await ben.click('[data-at="preview"]'); await ben.has('YOU CHOOSE'); await ben.shot('11-preview-asks');
  await ben.run(`document.querySelector('input[value="airtable"]').click()`);
  await ben.click('[data-at="send"]'); await ben.has('sent.'); await ben.shot('12-sent');
  ok('Ben’s own changes reached Airtable, and the clash went as Ben chose', at.record('tblJobs', 'recJob00000000001').fldNotes === 'gutter too' && at.record('tblJobs', 'recJob00000000002').fldHours === 6);
  ok('the new record is there once', [...at.data.get('tblJobs').values()].filter((r) => r.fields.fldName === 'Sweep yard').length === 1);
  const writers = at.writes().map((w) => `${w.token.split('-')[1]}:${w.method}`);
  ok('each wrote with their own token', writers.every((w) => /^(ana|ben):/.test(w)), writers.join(' '));
  ok('no page errors', !ana.errors.length && !ben.errors.length, [...ana.errors, ...ben.errors].join(' | ').slice(0, 400));
}

try { await main(); } catch (e) { failed++; console.log(`FAIL ${e.message}`); }
console.log(`screenshots: ${shots}`);
if (show) { console.log('the windows stay open; Ctrl-C ends it'); process.on('SIGINT', () => stop().then(() => process.exit(failed ? 1 : 0))); setInterval(() => {}, 1 << 30); }
else { await stop(); process.exit(failed ? 1 : 0); }
