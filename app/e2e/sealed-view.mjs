// See it encrypted, in a real browser: the app still works, all of its text is ciphertext, and nothing it holds is changed.
//   node app/e2e/sealed-view.mjs        (CHROME=<path> to choose the browser; SHOTS=<folder> keeps pictures; skips without a browser)
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHROME, launch, connect, openTab } from './chrome.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!CHROME) { console.log('skipped: no Chrome found. Set CHROME=/path/to/chrome to run this.'); process.exit(0); }
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function waitFor(fn, what, ms = 60000) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await sleep(200); }
  throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
}
let failed = 0;
const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };

const dir = await mkdtemp(path.join(tmpdir(), 'e2e-lock-'));
let app, chrome;
try {
  const port = await freePort(), origin = `http://localhost:${port}`;
  app = spawn(process.execPath, ['app/serve.mjs', String(port)], { cwd: APP, stdio: 'ignore', env: { ...process.env, EODB_NO_BRIDGES: '1' } });
  await waitFor(async () => (await fetch(`${origin}/`)).ok, 'the app server');
  const started = await launch(dir, { args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--password-store=basic'] });
  chrome = started.process;
  const cdp = await connect(started.version.webSocketDebuggerUrl), errors = [], { send } = cdp;
  cdp.on((m) => { if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });
  const session = await openTab(cdp);
  await send('Runtime.enable', {}, session); await send('Page.enable', {}, session);
  const run = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, session);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  };
  const size = (width, height, mobile) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile }, session);
  const shot = async (name) => { if (process.env.SHOTS) await writeFile(path.join(process.env.SHOTS, `${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' }, session)).data, 'base64')); };
  await size(1280, 800, false);
  await send('Page.navigate', { url: `${origin}/` }, session);
  const ready = () => waitFor(() => run('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D && typeof addPasswordSheet === "function"'), 'the app');
  await ready();
  await run('keepNow(true); 1');
  await waitFor(() => run(`!!document.querySelector('#bskip')`), 'the first screen');
  await run(`document.querySelector('#bskip').click()`);
  await waitFor(() => run('!UNSAVED && ENGINE.report().keymode === "device"'), 'the space saved');
  for (let i = 0; i < 12; i++) await run(`appendQ('doc+', { id: 'd${i + 200}', ws: U.ws, title: 'Otter count ${i}', kind: 'note' }).then(() => ENGINE.settle()).then(() => { D = fold(); render(); return 1; })`);
  await sleep(500); await run('closeM(); 1');
  const said = () => run('JSON.stringify(ENGINE.view())'), before = await said();
  await shot('open');
  ok('it is not on the page people work in', await run(`!document.querySelector('[onclick="seeSealed()"]')`));
  await run(`U.setsec = 'security'; goSection('profile'); 1`); await sleep(300); await shot('security');
  await run(`[...document.querySelectorAll('[onclick="seeSealed()"]')].find((b) => b.checkVisibility()).click()`);
  ok('the press is seen at once: the colours are turned over', await run(`document.documentElement.classList.contains('xray') && getComputedStyle(document.documentElement).filter.includes('hue-rotate') && !!document.querySelector('#sealedbar')`));
  ok('and the sealed line to other servers keeps its name', await run('typeof EODB_SEALED.sealedText === "function" && typeof EODB_SEALED.sealedLine === "function"'));
  await waitFor(() => run(`!!document.querySelector('#sealedpaint') && document.querySelector('#sealedbar').innerText.includes('your storage provider included')`), 'the encrypted view');
  await run(`goSection('home'); 1`);
  await sleep(600); await shot('sealed');
  await run(`document.documentElement.setAttribute('data-theme', document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light'); 1`); await sleep(400); await shot('sealed-other');
  await run(`document.documentElement.setAttribute('data-theme', document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light'); 1`);
  // the text a person can read: whatever is not clear
  const legible = `[...document.querySelectorAll('body *')].filter((e) => !e.closest('#sealedbar,svg,script,style') && e.checkVisibility() && getComputedStyle(e).webkitTextFillColor !== 'rgba(0, 0, 0, 0)').flatMap((e) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data.trim())).filter(Boolean).join('|')`;
  const inked = `(() => { const c = document.querySelector('#sealedpaint'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; })()`;
  const seen1 = await run(legible); ok('no data can be read', !/otter/i.test(seen1) && !seen1.includes(await run('ownName()||spaceLabel(currentSpace())')));
  ok('the app\'s own words can', ['Home', 'Notes', 'Files', 'Settings', 'New', 'Everything'].filter((w) => w !== 'Settings').every((w) => seen1.split('|').includes(w)), seen1.slice(0, 300));
  ok('the bytes are painted in its place', (await run(inked)) > 2000, `${await run(inked)} pixels`);
  ok('the tab does not name it', (await run('document.title')) === 'Foldbase');

  // still the app: it goes to another part, and what is typed is saved as typed
  await run(`openSettings(); 1`); await sleep(700); await shot('sealed-settings');
  ok('another page too', (await run(legible)).includes('Appearance') && !/otter/i.test(await run(legible)));
  await run(`appendQ('doc+', { id: 'd299', ws: U.ws, title: 'Heron count', kind: 'note' }).then(() => ENGINE.settle()).then(() => { D = fold(); render(); return 1; })`);
  await run(`U.sel = 'notes'; render(); 1`); await sleep(500); await shot('sealed-notes');
  ok('what is made while it is on is sealed as well', !/otter|heron/i.test(await run(legible)));
  await run(`openJump(); 1`); await sleep(300); await run(`document.activeElement.value = 'otter'; document.activeElement.dispatchEvent(new Event('input', { bubbles: true })); 1`); await sleep(500); await shot('sealed-typing');
  ok('nor what is typed, or found', !/otter/i.test(await run(legible)) && (await run('getComputedStyle(document.activeElement).webkitTextFillColor')) === 'rgba(0, 0, 0, 0)');
  await run('closeM(); 1');
  await size(375, 812, true); await sleep(700); await shot('sealed-phone');
  ok('nothing runs off a phone', await run('document.documentElement.scrollWidth <= innerWidth'));
  await size(1280, 800, false);

  await run(`document.querySelector('#sealedbar button').click()`); await sleep(300);
  ok('its button brings the text back', await run(`!document.querySelector('#sealedpaint,#sealedbar') && !document.documentElement.matches('.sealedview,.xray')`) && /Otter/.test(await run(legible)) && !(await run(`document.querySelectorAll('[data-plain]').length`)));
  const after = await said(); ok('nothing that was there was changed, and what was made is as it was made', JSON.parse(before).every((e) => after.includes(JSON.stringify(e.body))) && after.includes('Heron count'));
  ok('no page threw', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  ok('the run finished', false, e.message);
} finally {
  chrome?.kill(); app?.kill();
  await sleep(300);
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}
process.exit(failed ? 1 : 0);
