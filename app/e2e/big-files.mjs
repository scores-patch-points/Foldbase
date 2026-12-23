// A large file, done the way a person would do it, in a real Chrome: it is added, the question is asked once, it goes to a folder in pieces, it says it is the only copy, the page is opened again and the picture is
// shown from the folder, a second is added and not asked about.
//   node app/e2e/big-files.mjs        (SHOTS=<folder> keeps pictures; CHROME=<path> to choose the browser; skips without one)
// The one thing pretended is the folder window, which no script can press: it gives back a folder of the browser's own, which is the same kind of handle. So the leave a real folder asks for again is not covered here.
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHROME, launch, connect, openTab } from './chrome.mjs';

if (!CHROME) { console.log('skipped: no Chrome found. Set CHROME=/path/to/chrome to run this.'); process.exit(0); }
const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function waitFor(fn, what, ms = 120_000) { const end = Date.now() + ms; let last; while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await sleep(400); } throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`); }
let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };

const dir = await mkdtemp(path.join(tmpdir(), 'e2e-big-')), shots = process.env.SHOTS; let app, chrome, seen;
try {
  const port = await freePort(), origin = `http://localhost:${port}`;
  app = spawn(process.execPath, ['app/serve.mjs', String(port)], { cwd: APP, stdio: 'ignore', env: { ...process.env, EODB_NO_BRIDGES: '1' } });
  await waitFor(async () => (await fetch(`${origin}/`)).ok, 'the app server');
  const c = await launch(dir); chrome = c.process; const cdp = await connect(c.version.webSocketDebuggerUrl), tab = await openTab(cdp), errors = [];
  cdp.on((m) => { if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); if (m.method === 'Page.javascriptDialogOpening') cdp.send('Page.handleJavaScriptDialog', { accept: true }, tab); });
  await cdp.send('Runtime.enable', {}, tab); await cdp.send('Page.enable', {}, tab); await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false }, tab);
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('Dropbox', { create: true });` }, tab);
  const run = async (expression) => { const r = await Promise.race([cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, tab), sleep(40_000).then(() => { throw new Error(`no answer to ${expression.slice(0, 80)}`); })]); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; };
  const text = () => run('document.body.innerText'), shot = async (n) => { if (!shots) return; await mkdir(shots, { recursive: true }); await writeFile(path.join(shots, n), Buffer.from((await cdp.send('Page.captureScreenshot', {}, tab)).data, 'base64')); };
  seen = async () => { await shot('failed.png'); console.log((await text()).slice(-600), errors); };
  const ready = () => waitFor(() => run('typeof ENGINE !== "undefined" && !!ENGINE && !!ENGINE.big && typeof D !== "undefined" && !!D && !!window.EODB_BIG'), 'the app');
  await cdp.send('Page.navigate', { url: `${origin}/` }, tab); await ready();
  // a picture of noise: nothing in it can be made smaller, so it is over the size
  await run(`(async () => { const c = document.createElement('canvas'); c.width = c.height = 3600; const x = c.getContext('2d'), d = x.createImageData(3600, 3600); for (let i = 0; i < d.data.length; i += 65536) crypto.getRandomValues(d.data.subarray(i, i + 65536)); for (let i = 3; i < d.data.length; i += 4) d.data[i] = 255; x.putImageData(d, 0, 0); const b = await new Promise((r) => c.toBlob(r, 'image/png')); window.PIC = new File([b], 'noise.png', { type: 'image/png' }); goSection('files'); addFiles([window.PIC]); })()`);
  await waitFor(async () => (await text()).includes('This is big. Where should it live?'), 'the question'); await shot('1-question.png'); ok('the question is asked', true, await run('String(window.PIC.size)') + ' bytes');
  await run(`document.querySelector('.whover [data-kind="folder"]').click()`);
  await waitFor(() => run('ENGINE.big.files().length === 1 && ENGINE.big.files()[0].places.size === 1'), 'the file to be stored');
  ok('it is in the folder, in pieces, and not among the files held in memory', await run(`(async () => { const f = ENGINE.big.files()[0], n = await (async (d) => { let n = 0; for await (const [, h] of d.entries()) { if (h.kind === 'directory') for await (const [, k] of h.entries()) for await (const x of k.keys()) n++; } return n; })(await (await (await navigator.storage.getDirectory()).getDirectoryHandle('Dropbox')).getDirectoryHandle('foldbase-big')); return n === f.pieces && f.pieces > 5 && !ENGINE.blobs.has(f.hash); })()`));
  await sleep(1500); await run('closeM()'); await shot('2-list.png'); const row = await run(`document.querySelector('.drow').innerText`); ok('the list says there is one copy', /one copy/.test(row) && !/Listed only/.test(row), row.replace(/\s+/g, ' ')); ok('and so does the list in columns', await run(`vmFilesRows([{ ...D.files[0], t: 'file', big: undefined }])[0].v.where === 'one copy'`));
  await cdp.send('Page.reload', {}, tab); await sleep(1500); await ready();
  await waitFor(() => run('ENGINE.big.files().length === 1'), 'the space again'); await sleep(2500); await run('closeM(); U.sel = "files"; U.view = ENGINE.big.files()[0].hash; render()');
  await waitFor(() => run(`(() => { const i = document.querySelector('[data-bigimg]'); return i && i.complete && i.naturalWidth === 3600; })()`), 'the picture'); ok('opened again, it is shown from the folder', !(await run('ENGINE.blobs.has(ENGINE.big.files()[0].hash)')));
  ok('it says where it is, that it is the only copy, and offers a second', /One copy, in one place: the folder \u201cDropbox\u201d\. If that is lost, so is the file\./.test(await text()) && /Add a second copy/.test(await text())); await shot('3-file.png');
  await run('void bigSecond(ENGINE.big.files()[0].hash)'); await waitFor(async () => (await text()).includes('Where should the second copy live?'), 'the second question'); await run(`document.querySelector('.whover [data-place]').click()`);
  await waitFor(() => run('ENGINE.big.files()[0].places.size === 2'), 'the second copy'); ok('two places on one computer are not called two copies', /^One copy, on one computer/.test(await run('ENGINE.big.standing(ENGINE.big.files()[0].hash).line')));
  await run(`goSection('files'); addFiles([new File([new Uint8Array(27e6)], 'second.bin')]); 1`); await waitFor(() => run('ENGINE.big.files().length === 2 && ENGINE.big.files()[1].places.size === 1'), 'the second file'); ok('the second file is not asked about', !(await text()).includes('Where should it live?'));
  await run(`openSettings(); setSec('backup')`); await waitFor(async () => /LARGE FILES/i.test(await text()), 'the settings'); ok('Settings says where large files go', /Large files go to the folder \u201cDropbox\u201d/.test(await text())); await run(`[...document.querySelectorAll('.gt')].find((x) => /LARGE FILES/i.test(x.textContent)).scrollIntoView()`); await shot('4-settings.png');
  ok('no script error', !errors.length, errors.slice(0, 3).join(' | '));
} catch (e) { failed++; console.log(`FAIL ${e.message}`); await seen?.().catch(() => {}); } finally {
  chrome?.kill(); app?.kill(); await sleep(1000); await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(() => {});
}
process.exit(failed ? 1 : 0);
