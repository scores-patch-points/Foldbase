// The Electron half of own-way-desktop.mjs: the real desktop/main.cjs, unseen, with a data folder of its own and a stand-in OS key.
'use strict';
const electron = require('electron'), fs = require('node:fs'), path = require('node:path'), { app, safeStorage } = electron;
app.setPath('appData', process.env.E2E_DATA);
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost');   // this computer can look up nothing: what opens, opens by the other one
safeStorage.isEncryptionAvailable = () => true; safeStorage.encryptString = (s) => Buffer.from('sealed:' + s); safeStorage.decryptString = (b) => String(b).slice(7);
if (app.dock) app.dock.hide();
const cfg = JSON.parse(process.env.E2E_WAY), sleep = (ms) => new Promise((r) => setTimeout(r, ms)); let failed = 0;
const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' — ' + detail : '')); };
async function until(what, fn, ms = 90_000) { for (const end = Date.now() + ms; ;) { let v = null; try { v = await fn(); } catch { /* not yet */ } if (v) return v; if (Date.now() > end) throw new Error(`timed out: ${what}`); await sleep(200); } }
async function drive(win) {
  const js = (x) => win.webContents.executeJavaScript(x, true), note = () => js(`[...document.querySelectorAll('.bz-note')].map((x) => x.innerText).join(' | ')`), press = (t) => js(`(() => { const b = [...document.querySelectorAll('.bz-note button')].find((x) => x.innerText.trim() === ${JSON.stringify(t)}); b?.click(); return !!b; })()`);
  const pages = () => electron.webContents.getAllWebContents().filter((w) => w !== win.webContents && !w.isDestroyed()), shot = async (n) => { if (process.env.SHOTS) { await sleep(500); fs.writeFileSync(path.join(process.env.SHOTS, `${n}.png`), (await win.webContents.capturePage()).toPNG()); } };
  await until('the app', () => js('typeof ENGINE!=="undefined" && !!ENGINE && typeof openBrowser==="function"'));
  const repo = path.join(app.getPath('userData'), 'ipfs'); fs.mkdirSync(repo, { recursive: true }); fs.cpSync(process.env.E2E_KUBO, path.join(repo, path.basename(process.env.E2E_KUBO)), { recursive: true });   // the pinned program, so that it is not fetched again; it is checked like a fetched one
  const r = await js(`(async () => { const I = await import('./vendor/pharos/identity-pure.mjs'); I.usePure(); const c = ${JSON.stringify(cfg)}; return window.foldbaseHost.places.way({ ...c, serve: false, priv: undefined }, async (t) => I.signBytes(c.priv, new TextEncoder().encode(t))); })()`);
  const mine = await js(`window.foldbaseHost.places.people('own', ${JSON.stringify([{ dev: cfg.via, peer: cfg.peer, at: cfg.at }])})`); console.log('PEER ' + mine.peer); if (mine.error) console.log('FAIL ' + mine.error);
  ok('the app has a way through the other computer', r && r.way === true, JSON.stringify(r));
  await js('openBrowser().then(() => 1)'); await until('the browser', () => js('!!(BZ && BZ.command)')); await js(`BZ.command('open', 'https://example.com/'); 1`);
  await until('the offer', async () => (await note()).includes('Through my other computer')); ok('a page this computer cannot reach is offered through the other one, and not taken there unasked', true); await shot('own-way-1-offer');
  const t = Date.now(); await press('Through my other computer');
  const page = await until('the page', async () => { const p = pages().find((x) => x.getTitle() === 'Example Domain' && !x.isLoading()); if (p) return p; if ((await note()).includes('could not be reached')) { console.log(`NOTE not yet, after ${Date.now() - t} ms`); await press('Try again'); await sleep(2000); } }, 40_000);
  console.log(`NOTE opened in ${Date.now() - t} ms`); ok('it opens through the other computer', page.getURL() === 'https://example.com/'); await until('the words', async () => (await note()).includes('Through your other computer')); ok('and the screen says so', true); await shot('own-way-2-through');
  const proxy = await page.session.resolveProxy('https://example.com/'); ok('that tab has no direct way out', proxy.startsWith('PROXY 127.0.0.1:') && !proxy.includes('DIRECT'), proxy);
  await press('Stop'); await until('off', async () => (await note()).includes('Could not load')); ok('stopped, it goes from this computer again', true);
}
app.on('render-process-gone', (_e, _w, d) => console.log(`NOTE a page's process went: ${d.reason}`)); app.on('before-quit', () => console.log('NOTE the app was asked to quit')); process.on('uncaughtException', (e) => { console.log(`FAIL ${e.stack}`); app.exit(1); });
app.on('browser-window-created', (_e, win) => { if (app.__drove) return; app.__drove = true; win.setOpacity(0); win.setIgnoreMouseEvents(true);
  win.webContents.once('did-finish-load', async () => { try { await drive(win); } catch (e) { ok('the run finished', false, `${e.message} | ${await win.webContents.executeJavaScript(`[...document.querySelectorAll('.bz-note')].map((x) => x.innerText).join(' | ')`).catch(() => '?')}`); } console.log('NOTE every step was taken'); await sleep(200); app.exit(failed ? 1 : 0); }); });
require('../../desktop/main.cjs');
