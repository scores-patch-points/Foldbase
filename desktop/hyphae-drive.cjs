// hyphae-drive.cjs: a sealed drive in a window of Foldbase. The drive's own page (app/flux-capacitor.mjs) asks for the passphrase and shows the files and their past; a program beside this one holds the drive (tools/seal-drive.mjs app).
// The window is given nothing of Foldbase's: no preload, a session of its own, and only the drive's own address.
const { pathToFileURL } = require('node:url');
function createHyphaeDrives({ BrowserWindow, shell, spawn, fs, path, dir, node = process.execPath, find = null, title = 'Hyphae' }) {
  const tool = path.join(dir, 'tools', 'seal-drive.mjs'), open = new Map();   // drive -> { url, child, win }
  const drives = find || (async () => { const { sealedIn } = await import(pathToFileURL(tool).href), { drives } = await import(pathToFileURL(path.join(dir, 'tools', 'devices.mjs')).href); return sealedIn(drives()).map((d) => d.dir); });
  const start = (drive) => new Promise((ok, no) => {
    const child = spawn(node, [tool, 'app', drive, '--no-window'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] }); let said = '', wrong = '';
    child.stderr.on('data', (d) => { wrong = (wrong + d).slice(-2000); }); child.on('error', no);
    child.on('exit', () => { const it = open.get(drive); if (it?.child === child) { open.delete(drive); if (it.win && !it.win.isDestroyed()) it.win.close(); } no(new Error(wrong.trim().split('\n').pop() || 'it stopped')); });
    child.stdout.on('data', (d) => { said += d; const m = /open: (.*)\n/.exec(said); if (!m) return; const url = /url=(http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]+\/)/.exec(fs.readFileSync(m[1], 'utf8')); if (url) ok({ url: url[1], child, win: null }); else no(new Error('it gave no address')); });   // regex-ok: our own line and file
  });
  function show(it) {
    if (it.win && !it.win.isDestroyed()) { it.win.show(); it.win.focus(); return; }
    const own = (u) => u.startsWith(it.url), web = { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'hyphae-drive' };
    it.win = new BrowserWindow({ width: 1180, height: 900, minWidth: 380, minHeight: 480, title, backgroundColor: '#0e0e0e', webPreferences: web });
    it.win.webContents.setWindowOpenHandler(({ url }) => (own(url) ? { action: 'allow', overrideBrowserWindowOptions: { webPreferences: web } } : { action: 'deny' }));
    it.win.webContents.on('will-navigate', (e, url) => { if (!own(url)) e.preventDefault(); });
    it.win.loadURL(it.url);
  }
  return {
    /** what is open: [{ url }] */
    opened: () => [...open.values()],
    /** the drive's windows are put away: Foldbase has its files */
    hide() { for (const { win } of open.values()) if (win && !win.isDestroyed()) win.hide(); },
    /** every sealed drive that is plugged in, each in its window */
    async open() { const all = await drives(); if (!all.length) throw new Error('There is no Hyphae drive plugged in.'); for (const d of all) { if (!open.has(d)) open.set(d, await start(d)); show(open.get(d)); } return all; },
    /** each drive is locked and given back -> whether all were, within `ms` */
    stop(ms = 20000) { const all = [...open.values()].map(({ child }) => new Promise((ok) => { if (child.exitCode !== null || child.signalCode) return ok(true); child.once('exit', () => ok(true)); setTimeout(ok, ms, false).unref?.(); child.kill('SIGTERM'); })); return Promise.all(all).then((l) => l.every(Boolean)); },
  };
}
module.exports = { createHyphaeDrives };
