// terminal.mjs: a terminal on another computer, from a page the size of a phone: a real relay line, the computer's end as it ships, a real Chrome. In place of the computer's own login, a plain shell, so that the test needs no password
// (test/remote.test.mjs has the login itself). SHOTS=<folder> keeps pictures.
import fs from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CHROME, launch, connect, openTab } from './chrome.mjs';
import { usePure, generateKey, signBytes } from '../vendor/pharos/identity-pure.mjs';
import { serve } from '../pipe/server.mjs';
import { remoteEnd, turnOn, inNow } from '../remote-end.mjs';

if (!CHROME) { console.log('skipped: no Chrome found. Set CHROME=/path/to/chrome to run this.'); process.exit(0); }
usePure(); const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), dir = await mkdtemp(path.join(tmpdir(), 'e2e-term-')), shots = process.env.SHOTS, closers = [], sleep = (ms) => new Promise((r) => setTimeout(r, ms)); let failed = 0, ran = 0, last = async () => '';
const ok = (what, yes, more = '') => { ran++; if (!yes) failed++; console.log(`${yes ? 'PASS' : 'FAIL'} ${what}${more ? ` (${more})` : ''}`); };
const waitFor = async (f, what, ms = 30_000) => { for (const t = Date.now(); Date.now() - t < ms;) { try { const v = await f(); if (v) return v; } catch { /* again */ } await sleep(120); } throw new Error(`waited for ${what}: ${await last()}`); };
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
try {
  const port = await freePort(), origin = `http://127.0.0.1:${port}`, pipe = await serve({ homes: true, origins: [origin] }); closers.push(() => pipe.close());
  const app = spawn(process.execPath, ['app/serve.mjs', String(port)], { cwd: APP, stdio: 'ignore', env: { ...process.env, EODB_NO_BRIDGES: '1' } }); closers.push(() => app.kill()); await waitFor(async () => (await fetch(origin)).ok, 'the app server');
  await mkdir(path.join(dir, 'chrome')); const c = await launch(path.join(dir, 'chrome')); closers.push(() => c.process.kill()); const cdp = await connect(c.version.webSocketDebuggerUrl), tab = await openTab(cdp), errors = [];
  cdp.on((m) => { if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });
  await cdp.send('Runtime.enable', {}, tab); await cdp.send('Page.enable', {}, tab); await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 2, mobile: true }, tab);
  const run = async (expression) => { const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, tab); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const shot = async (n) => { if (!shots) return; await mkdir(shots, { recursive: true }); await writeFile(path.join(shots, n), Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png' }, tab)).data, 'base64')); };
  const press = (sel) => run(`document.querySelector(${JSON.stringify(sel)}).click()`), screen = () => run(`document.getElementById('termscreen')?.innerText || ''`), stat = () => run(`document.getElementById('termstat')?.textContent || ''`), type = (text) => cdp.send('Input.insertText', { text }, tab);
  last = async () => `${await stat().catch(() => '')} | ${(await screen().catch(() => '')).trim().slice(-300)} | ${errors.join(' ').slice(0, 300)}`;

  const desk = generateKey(), acct = 'a'.repeat(64), box = path.join(dir, 'node'); await mkdir(box); let own = []; turnOn(box, ['term']);
  const ssh = net.createServer((s) => s.end()); await new Promise((r) => ssh.listen(0, '127.0.0.1', r)); closers.push(() => ssh.close());
  const end = remoteEnd({ dir: box, relay: `ws://127.0.0.1:${pipe.port}/`, acct, me: desk.pub, sign: (t) => signBytes(desk.priv, new TextEncoder().encode(t)), own: () => own, nameOf: () => 'phone', ports: { ssh: 1, screen: 1, term: ssh.address().port }, tell: () => {}, lookMs: 200, againMs: 200, asks: () => ({ shell: '/bin/sh', args: ['-i'] }) }); closers.push(() => end.stop());
  const open = async () => {
    await cdp.send('Page.navigate', { url: origin }, tab); await waitFor(() => run('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D && !!window.FarTerminal && typeof openTerminals === "function"'), 'the app');
    own = [desk.pub, await run('ENGINE.devicePub')];   // the list of the person's devices is another test's business: here the page is told of one computer
    await run(`window.termComputers = () => [{ pub: '${desk.pub}', name: 'Desk' }]; window.termLine = async () => ({ relay: 'ws://127.0.0.1:${pipe.port}/', acct: '${acct}', home: '${desk.pub}', me: ENGINE.devicePub, sign: (t) => ENGINE.signStatement(t), own: () => ${JSON.stringify(own)} }); 1`);
  };
  await open(); await run('(async () => { if (UNSAVED) await keepNow(); })()'); await sleep(600); await open();
  await run(`goSection('apps'); 1`); await waitFor(() => run(`!!document.querySelector('[data-app="terminal"]')`), 'the app in Apps'); await press('[data-app="terminal"]'); await waitFor(() => run(`!!document.querySelector('.whover [data-at]')`), 'the computers'); ok('Apps > Terminal lists my computers', /Desk/.test(await run(`document.querySelector('.whover').innerText`))); await shot('term-1-which.png');
  await press('.whover [data-at]'); await waitFor(() => run(`!!document.querySelector('dialog input')`), 'the user name'); await run(`(() => { const i = document.querySelector('dialog input'); i.value = 'me'; i.form.requestSubmit(); })()`);
  await waitFor(async () => (await stat()) === 'Desk' && (await screen()).trim(), 'the shell'); ok('a shell on that computer', inNow(box).length === 1);
  await run(`document.getElementById('tinput').focus()`); await type('echo he$((40+2))llo'); await press('.tkeys [data-k="Enter"]'); await waitFor(async () => /he42llo/.test(await screen()), 'the answer'); ok('typed on the phone, run there', true);
  ok('lines are as close as text, and what was typed last is in sight', await run(`(() => { const box = document.getElementById('termscreen').getBoundingClientRect(), lines = [...document.querySelectorAll('#termscreen .tline')], hit = lines.filter((l) => l.textContent.includes('he42llo')).pop().getBoundingClientRect(); return hit.height < 24 && hit.top >= box.top && hit.bottom <= box.bottom; })()`));
  ok('every key can be pressed with a thumb, and nothing scrolls sideways', await run(`[...document.querySelectorAll('.tkeys button')].every((b) => { const r = b.getBoundingClientRect(); return r.height >= 44 && r.width >= 44 && r.right <= innerWidth; }) && document.documentElement.scrollWidth <= innerWidth`)); await shot('term-2-keys.png');
  await type('sleep 99'); await press('.tkeys [data-k="Enter"]'); await sleep(300); await press('.tkeys [data-k="ctrl"]'); await type('c'); await type('echo st$((1+1))opped'); await press('.tkeys [data-k="Enter"]'); await waitFor(async () => /st2opped/.test(await screen()), 'Ctrl and C'); ok('Ctrl, then a letter', true);
  const made = path.join(dir, 'made'); await run(`TERM_UI.offer = { name: 'Mine', cmd: ${JSON.stringify(`touch ${made}\necho do$((3+3))ne`)} }; 1`); await press('.tkeys .b.p'); await waitFor(() => run(`!!document.querySelector('.whover [data-cmd]')`), 'the commands'); await shot('term-3-commands.png');
  ok('the commands: first what I came with, then getting Foldbase and the rest', /YOURS[\s\S]*Get Node[\s\S]*Get Foldbase[\s\S]*Headless node/.test(await run(`document.querySelector('.whover').innerText`))); await press('.whover [data-cmd="0"]'); await waitFor(async () => /touch/.test(await screen()), 'it to be typed'); await sleep(500);
  ok('pressed: typed, and not run', !fs.existsSync(made)); await press('.tkeys [data-k="Enter"]'); await waitFor(async () => /do6ne/.test(await screen()), 'it to run'); ok('Enter runs it', fs.existsSync(made)); await shot('term-4-ran.png');
  // the phone shuts the page in the middle of something
  await type('(sleep 2; echo fi$((4+4))nished) &'); await press('.tkeys [data-k="Enter"]'); await sleep(300); await cdp.send('Page.navigate', { url: 'about:blank' }, tab); await sleep(2500); ok('the page is gone and the shell goes on', inNow(box).length === 1);
  await open(); await run('void openTerminals()'); await waitFor(() => run(`!!document.querySelector('.whover [data-at]')`), 'the computers again'); ok('it says that one is still open', /Still open/.test(await run(`document.querySelector('.whover').innerText`))); await press('.whover [data-at]');
  await waitFor(async () => /fi8nished/.test(await screen()), 'what was said meanwhile'); ok('back in the same shell without a login, with what it said meanwhile', inNow(box).length === 1); await shot('term-5-back.png');
  await run('closeM(); 1'); await waitFor(() => !inNow(box).length, 'the end there'); ok('Close ends it there', true);
  await run(`void chooseCloud('s3', null)`); await waitFor(() => run(`!!document.querySelector('[data-service="aws"]')`), 'the services'); await press('[data-service="aws"]'); await run(`document.querySelector('form.sheet details').open = true; document.querySelector('[data-term]').click()`); await waitFor(() => run(`!!document.querySelector('.whover [data-at]')`), 'which computer'); ok('a service\u2019s set-up goes to a terminal too', /create-bucket/.test(await run('TERM_UI.offer.cmd'))); await press('.whover [data-no]');
  ok('no errors on the page', !errors.length, errors.join(' | ').slice(0, 300));
} catch (e) { failed++; console.log('FAIL', e.message); }
finally { for (const f of closers.reverse()) try { await f(); } catch { /* gone */ } await sleep(300); await rm(dir, { recursive: true, force: true }).catch(() => {}); }
console.log(failed ? `${failed} failed` : `all ${ran} passed`); process.exit(failed ? 1 : 0);
