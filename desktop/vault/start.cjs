'use strict';
// start.cjs: how the desktop app opens when a vault is on this Mac. main.cjs asks `start` before it opens anything:
//   null            no vault here: everything is as it always was
//   'quit'          it must not open (said why)
//   { on: false }   a vault, and Foldbase is not kept in it yet: it opens as always, and the Vault window can move it in
//   { on: true }    Foldbase is kept in the vault. Its window's storage is memory only (a session with no `persist:`), and what lasts goes to the vault. When the vault locks, the window goes.
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const load = (f) => import(require('node:url').pathToFileURL(path.join(__dirname, f)).href);
const { createVaultWindow } = require('./window.cjs');
const { hasPageData } = require('../server-port.cjs');
const { cookieCopy } = require('../browser-rules.cjs');

const STAYS = ['code', 'server-port.json', 'reach', 'places.bin', 'radio', 'SingletonLock', 'SingletonCookie', 'SingletonSocket'];   // what removing the old copy leaves: the program, and what other programs must read as files (README)
const FILES = ['passwords.json', 'gmail.json', 'signins.json'], AWAY_MS = 15 * 60_000;   // typed gap: hand-set
const WAYS_IN = ['remote-debugging-port', 'remote-debugging-pipe', 'remote-allow-origins', 'inspect', 'inspect-brk', 'inspect-port', 'inspect-wait', 'load-extension', 'renderer-cmd-prefix', 'utility-cmd-prefix', 'no-sandbox', 'disable-web-security', 'user-data-dir', 'js-flags', 'enable-logging', 'log-net-log', 'ssl-key-log-file', 'proxy-server', 'proxy-pac-url', 'host-resolver-rules', 'host-rules', 'ignore-certificate-errors', 'enable-automation'];
exports.where = () => [];   // for tests: client.mjs installed(...)
exports.waysIn = WAYS_IN; exports.step = () => {};   // for tests: where to be killed

const PAGE_CLEAN = '(()=>{const e=window.ENGINE;if(!e)return true;try{if(typeof updateSafe==="function"&&!updateSafe(1e9))return false;return !e.report().unpersisted;}catch(x){return false;}})()';

const DISKS_MS = 20_000;   // an open project disk gives back what changed on it before the vault locks; past this the changes stay sealed on the disk until it is opened again
async function start({ app, BrowserWindow, ipcMain, session, dialog, powerMonitor }) {
  const { installed, asker } = await load('client.mjs'), dir = app.getPath('userData');
  const say = (message, detail, buttons = ['Quit']) => dialog.showMessageBoxSync({ type: 'warning', message, detail, buttons, defaultId: 0, cancelId: buttons.length - 1 });
  let config; try { config = installed(...exports.where()); } catch { say('Something else is in the vault’s place.', 'Foldbase did not open.'); return 'quit'; }
  if (!config) return null;
  if (config.app && process.execPath !== config.app) {   // the vault answers only the copy of the app that nobody but the system can change: open that one
    app.releaseSingleInstanceLock(); spawn('/usr/bin/open', ['-n', config.app.slice(0, config.app.indexOf('.app/') + 4)], { stdio: 'ignore', detached: true, env: {} }).unref(); return 'quit';
  }

  const waysIn = WAYS_IN.some((s) => app.commandLine.hasSwitch(s)) && !exports.testing;
  process.on('SIGUSR1', () => {});   // else any program of the person's could turn Node's debugger on with it

  // ---- the vault's window, and what it may ask of the rest -------------------------------------------------------
  let home = null, main = null, waiting = null, leaving = null, over = false, open = false, moving = null, looked = {};
  const own = () => { const ask = asker(vw.vault); return { ask, async get(name) { const r = await ask('get', name); if (!r.ok) throw new Error(r.message); return r.there ? Buffer.from(r.body).toString('utf8') : null; }, async put(name, text) { const r = await ask('put', name, Buffer.from(text)); if (!r.ok) throw new Error(r.message); } }; };
  /** before it locks, however that was asked: what is typed goes in, an open disk gives back what changed on it, and what is on its way is written */
  const leave = () => (leaving ||= Promise.resolve(main && main.window() ? main.typed(main.window()) : null).then(() => main && main.disks && Promise.race([main.disks(), new Promise((r) => setTimeout(r, DISKS_MS).unref())])).then(() => home && home.settled(2000)).catch(() => {}).finally(() => { leaving = null; }));
  const acts = {
    leave,
    /** what the open screen has to offer: move it in, take the old copy away, or neither */
    async more(h) { looked = h; if (!h.home) return { next: hasPageData(fs, path, dir) ? 'move' : 'restart' }; const old = await own().get('d/old'); return { next: old === 'seen' || old === 'going' ? 'remove' : null }; },
    move: async () => { await (moving ||= moveIn().finally(() => { moving = null; })); return { screen: 'moved' }; },
    restart: async () => { if (!looked.home && !hasPageData(fs, path, dir)) { const v = vw.vault(); if (v) await v.ask('home'); } app.relaunch(); setTimeout(() => app.quit(), 50); return { screen: 'wait' }; },
    removeOld: async () => { if (!home) throw new Error('Open Foldbase from the vault first.'); const o = own(), was = await o.get('d/old'); if (was !== 'seen' && was !== 'going') throw new Error('Open Foldbase from the vault first.'); await o.put('d/old', 'going'); await exports.step('removing'); const left = await removeOld(); if (left.length) throw new Error('Not all of it could be removed. Try again.'); await o.put('d/old', 'gone'); return { screen: 'removed' }; },
  };
  const vw = await createVaultWindow({ BrowserWindow, ipcMain, config, acts,
    changed: (s, why) => { open = s === 'open'; if (s === 'open') opened(); else if (s === 'locked') { if (home && main && main.disksNow && why !== 'idle') main.disksNow(); return locked(); } },
    closed: () => { if (waiting) { const w = waiting; waiting = null; w(false); } } });
  const away = () => { if (vw.vault() && !leaving) vw.do('lock'); };   // the vault sees the screen lock for itself too, a few seconds later
  for (const e of ['suspend', 'lock-screen', 'shutdown', 'user-did-resign-active']) powerMonitor.on(e, away);

  let hello = null; for (let i = 0; !hello; i++) { hello = await vw.hello().catch(() => null); if (!hello && i >= 10) { i = 0; if (say('The vault did not answer.', 'It holds your Foldbase. Nothing was changed.', ['Try again', 'Quit']) === 1) return 'quit'; } if (!hello) await new Promise((r) => setTimeout(r, 500)); }
  const fresh = !hello.home && hello.ready && !hasPageData(fs, path, dir);
  if (waysIn) { if (!hello.home) { vw.end(); return null; } say('Foldbase was opened in a way that lets other programs look in.', 'Open it from the Dock.'); return 'quit'; }   // nothing typed for the vault may be seen that way either
  if (!hello.home && !fresh) return { on: false, show: vw.show, end: vw.end, attach: (m) => { main = m; } };

  // ---- kept in the vault ----------------------------------------------------------------------------------------
  if (!await new Promise((yes) => { waiting = yes; vw.show(); })) return 'quit';
  if (fresh) await vw.vault().ask('home');
  home = createHomeOf(await load('home.mjs')); await home.load();
  const jars = await home.jars(session, { cookieCopy }), page = session.fromPartition('foldbase-vault'), files = home.files(dir), askPage = asker(vw.vault, 'p/');
  const isPage = (e) => { const w = main && main.window(); return !!w && !w.isDestroyed() && e.sender === w.webContents && e.senderFrame === w.webContents.mainFrame && main.own(e.senderFrame.url); };
  ipcMain.on('foldbase:keep:settings', (e) => { e.returnValue = isPage(e) ? [...home.held.settings] : null; });
  ipcMain.on('foldbase:keep:set', (e, k, v) => { if (isPage(e)) home.set('settings', String(k), v === null ? null : String(v)); });
  ipcMain.handle('foldbase:keep', (e, op, name, body, again) => (isPage(e) ? askPage(op, name, body, again) : { ok: false, code: 'NOT_YOURS', message: 'Not for this page.' }));
  const idle = setInterval(() => { const w = main && main.window(); if (vw.vault() && powerMonitor.getSystemIdleTime() * 1000 >= AWAY_MS && !(w && !w.isDestroyed() && w.webContents.isCurrentlyAudible())) away(); }, 30_000); idle.unref();

  function createHomeOf(m) { return m.createHome(vw.vault); }
  function opened() {
    if (waiting) { const w = waiting; waiting = null; w(true); return; }
    if (!home || !main) return; home.go(); const w = main.window(); if (w && !w.isDestroyed()) w.show(); else main.make(); vw.hide();
  }
  async function locked() {
    if (!home || !main || over) return; const w = main.window(); vw.show(); if (!w || w.isDestroyed()) return; w.hide();   // the lock's window first: with none, the app would end
    const clean = await Promise.race([w.webContents.executeJavaScript(PAGE_CLEAN), new Promise((r) => setTimeout(() => r(false), 3000))]).catch(() => false);
    if (clean && !home.pending() && !w.isDestroyed() && !w.isVisible()) { try { main.tabs(w); } catch { /* none open */ } w.destroy(); }   // what is not saved yet keeps the page, out of sight, until the vault opens again
  }

  // ---- moving in ------------------------------------------------------------------------------------------------
  async function moveIn() {
    const v = vw.vault(); if (!v) throw new Error('Locked.'); if ((await v.ask('hello')).home) throw new Error('It is there already.');
    const w = main.window(); if (w && !w.isDestroyed()) { await main.typed(w); w.destroy(); }   // nothing writes to the old copy while it is read. It is only ever read
    const o = own(); for (const under of ['p/', 'd/']) for (const n of (await v.ask('list', { under })).names) await v.ask('remove', { name: n });   // what an earlier try left
    const ask = asker(vw.vault, 'p/'), m = new BrowserWindow({ show: false, webPreferences: { preload: path.join(__dirname, 'move-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
    const mine = (e) => !m.isDestroyed() && e.sender === m.webContents && e.senderFrame === m.webContents.mainFrame && main.own(e.senderFrame.url);
    ipcMain.handle('foldbase:move', (e, ...a) => (mine(e) ? ask(...a) : { ok: false, code: 'NOT_YOURS', message: 'Not for this page.' }));
    try {
      await session.defaultSession.clearStorageData({ storages: ['serviceworkers'] });   // so that this version's own files are read
      await m.loadURL(`${main.origin()}/icon-512.png`);   // the page's address, and nothing of the page running
      const report = await m.webContents.executeJavaScript('import("/vault-move.mjs").then((x) => x.moveIn(foldbaseMove.ask))');
      for (const f of FILES) { let text; try { text = fs.readFileSync(path.join(dir, f), 'utf8'); } catch (e) { if (e.code === 'ENOENT') continue; throw e; } await o.put(`d/f/${f}`, text); if (await o.get(`d/f/${f}`) !== text) throw new Error('It did not check out.'); }
      let lanes = []; try { lanes = fs.readdirSync(path.join(dir, 'Partitions')); } catch { /* none kept */ }
      const plain = (s) => { let x = s; try { for (let i = 0; i < 2; i++) x = decodeURIComponent(x); } catch { /* as it is */ } return x; };
      for (const l of lanes.filter((x) => x.startsWith('foldbase-lane-'))) { const site = plain(l.slice('foldbase-lane-'.length)), c = (await session.fromPartition(`persist:foldbase-lane-${encodeURIComponent(site)}`).cookies.get({})).filter((x) => x.expirationDate); if (!c.length) continue; const text = JSON.stringify(c); await o.put(`d/j/${site}`, text); if (await o.get(`d/j/${site}`) !== text) throw new Error('It did not check out.'); }
      await o.put('d/old', 'here'); await o.put('d/moved', JSON.stringify({ at: new Date().toISOString(), ...report }));
      await exports.step('copied'); await v.ask('home');   // the one step that counts: before it the old copy is the Foldbase, after it the vault's is
      return report;
    } catch (e) { main.make(); throw e; } finally { ipcMain.removeHandler('foldbase:move'); if (!m.isDestroyed()) m.destroy(); }
  }
  async function removeOld() {
    const s = session.defaultSession; await s.clearStorageData().catch(() => {}); await s.clearCache().catch(() => {}); await s.clearCodeCaches({}).catch(() => {});
    const old = () => fs.readdirSync(dir).filter((n) => !STAYS.includes(n)); for (const n of old()) fs.rmSync(path.join(dir, n), { recursive: true, force: true });
    return old().filter((n) => ['IndexedDB', 'File System', 'Partitions', 'Local Storage', ...FILES].includes(n));
  }
  return {
    on: true, session: page, web: { session: page, additionalArguments: ['--foldbase-vault'] }, files, signins: jars, show: vw.show,
    /** the window is there */
    attach(m) {
      main = m; vw.hide();
      const seen = setInterval(async () => { const w = main.window(); if (!w || w.isDestroyed() || !vw.vault()) return; if (!await w.webContents.executeJavaScript('!!window.ENGINE').catch(() => false)) return; clearInterval(seen); const o = own(); try { const was = await o.get('d/old'); if (was === 'here') await o.put('d/old', 'seen'); else if (was === 'going') { if (!(await removeOld()).length) await o.put('d/old', 'gone'); } } catch { /* next time */ } }, 2000); seen.unref();   // it opened from the vault: only now may the old copy be offered for removal
    },
    settled: (ms) => home.settled(ms), isOpen: () => !!vw.vault() && open, end: () => { over = true; vw.end(); },
  };
}
exports.start = start; exports.STAYS = STAYS;
