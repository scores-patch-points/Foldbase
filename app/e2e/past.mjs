// The past of a file and of a folder, in a real Chrome, pressed the way a person would: a file is changed, the old one is seen and put back; a folder is taken back to how it was.
//   node app/e2e/past.mjs        (SHOTS=<folder> keeps pictures; CHROME=<path> to choose the browser; skips without one)
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHROME, launch, connect, openTab } from './chrome.mjs';

const say = (s) => writeSync(1, s + '\n');
if (!CHROME) { say('skipped: no Chrome found. Set CHROME=/path/to/chrome to run this.'); process.exit(0); }
const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function waitFor(fn, what, ms = 60_000) { const end = Date.now() + ms; let last; while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await sleep(300); } throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`); }
let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; say(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };

const dir = await mkdtemp(path.join(tmpdir(), 'e2e-past-')), shots = process.env.SHOTS; let app, chrome, seen;
try {
  const port = await freePort(), origin = `http://localhost:${port}`;
  app = spawn(process.execPath, ['app/serve.mjs', String(port)], { cwd: APP, stdio: 'ignore', env: { ...process.env, EODB_NO_BRIDGES: '1' } });
  await waitFor(async () => (await fetch(`${origin}/`)).ok, 'the app server');
  const c = await launch(dir); chrome = c.process; const cdp = await connect(c.version.webSocketDebuggerUrl), tab = await openTab(cdp), errors = [];
  cdp.on((m) => { if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });
  await cdp.send('Runtime.enable', {}, tab); await cdp.send('Page.enable', {}, tab); await cdp.send('Emulation.setDeviceMetricsOverride', { width: 420, height: 860, deviceScaleFactor: 1, mobile: false }, tab);
  const run = async (expression) => { const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, tab); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; };
  const modal = () => run(`document.getElementById('modal').innerText`), text = () => run('document.body.innerText');
  const shot = async (n) => { if (!shots) return; await mkdir(shots, { recursive: true }); await writeFile(path.join(shots, n), Buffer.from((await cdp.send('Page.captureScreenshot', {}, tab)).data, 'base64')); };
  const press = (label, within = 'document') => run(`(() => { const b = [...${within}.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || x.innerText).trim() === ${JSON.stringify(label)}); if (!b) return false; b.click(); return true; })()`);
  seen = async () => say(await run(`JSON.stringify({ files: D.files.map((f) => [f.name, f.eid, f.hash.slice(0, 6)]), log: LOG.filter((e) => e.op === 'file+').map((e) => [e.id, e.body.hash.slice(0, 6), e.body.prev || '']), modal: document.getElementById('modal').innerText.slice(0, 200), view: U.view })`) + errors.join(' | ').slice(0, 600));
  const ready = () => waitFor(() => run('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D && !!H'), 'the app');
  const words = `new TextDecoder().decode(BLOBS.get(D.files[0].hash).bytes)`;
  await cdp.send('Page.navigate', { url: `${origin}/` }, tab); await ready();
  await run(`(async () => { goSection('files'); await addFiles([new File(['first words'], 'a.txt', { type: 'text/plain' })]); })()`); await waitFor(() => run('D.files.length === 1'), 'the file'); await sleep(700);
  await run(`saveVersion(D.files[0], new TextEncoder().encode('second words'))`); await waitFor(() => run(`D.files.length === 1 && ${words} === 'second words'`), 'the change');
  await run(`closeM(); U.view = D.files[0].hash; U.fpanel = 'hist'; render()`); await waitFor(async () => /Versions/.test(await text()), 'its versions'); await shot('1-versions.png');
  ok('See is there', await press('See')); await waitFor(async () => (await modal()).includes('first words'), 'the old content'); await shot('2-see.png'); ok('the old version is shown', true);
  ok('Restore is there', await press('Restore', `document.getElementById('modal')`));
  await waitFor(() => run(`D.files.length === 1 && ${words} === 'first words'`), 'it to be back'); ok('restored', true);
  ok('restoring added a version and removed none', await run('H.fileVersions(LOG, D.files[0].eid).length === 3'));
  // a folder
  await run(`(async () => { await appendQ('folder+', { id: 'fo1', sec: 'files', name: 'Trip', parent: null }); D = fold(); U.view = null; goSection('files'); goFolder('files', 'fo1'); await addFiles([new File(['in the trip'], 'b.txt', { type: 'text/plain' })]); })()`);
  await waitFor(() => run(`DRV().place.get('files|' + D.files.find((f) => f.name === 'b.txt')?.hash) === 'fo1'`), 'a file in the folder'); await sleep(700);
  await run(`(async () => { closeM(); await act('retract', { of: D.files.find((f) => f.name === 'b.txt').eid }); goFolder('files', ''); })()`); await waitFor(() => run('D.files.length === 1'), 'it deleted'); await sleep(700);
  ok('Earlier is on Files', await press('Earlier')); await waitFor(async () => /last hour/i.test(await modal()), 'the times'); await shot('3-times.png');
  const seqs = await run(`H.folderVersions(LOG, '').map((v) => ({ seq: v.seq, n: H.folderAt(LOG, '', v.seq).files.length }))`), two = seqs.filter((x) => x.n === 2).pop();
  ok('a time with both files is offered', !!two, JSON.stringify(seqs));
  await run(`folderThen('', ${two.seq})`); await waitFor(async () => (await modal()).includes('Trip / b.txt'), 'what was there'); await shot('4-then.png'); ok('it lists what was there', true);
  ok('Restore is there', await press('Restore', `document.getElementById('modal')`));
  await waitFor(() => run(`D.files.length === 2 && DRV().place.get('files|' + D.files.find((f) => f.name === 'b.txt').hash) === 'fo1'`), 'the folder as it was'); ok('the deleted file is back in its folder', true);
  ok('no errors on the page', !errors.length, errors.join(' | ').slice(0, 400));
} catch (e) { failed++; say('FAIL ' + e.message); try { await Promise.race([seen(), sleep(5000)]); } catch (x) { say(x.message); } }
finally { chrome?.kill(); app?.kill(); await sleep(500); await rm(dir, { recursive: true, force: true }).catch(() => {}); process.exit(failed ? 1 : 0); }
