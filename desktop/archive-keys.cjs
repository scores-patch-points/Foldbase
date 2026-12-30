'use strict';
// The keys for uploading to the person's own archive.org account, without copying anything: a window on archive.org's own sign-in page, and when they are signed in, archive.org's own answer to "which are my keys".
// The password is typed on archive.org's page and is not seen here. The window shows archive.org and nothing else, has a session of its own in memory, and that is wiped when it closes: nobody stays signed in.
const HOME = 'https://archive.org', KEYS = `${HOME}/account/s3.php`, KEY = /^[A-Za-z0-9]{8,64}$/;   // regex-ok: the characters of a key
const theirs = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && !x.port && (x.hostname === 'archive.org' || x.hostname.endsWith('.archive.org')); } catch { return false; } };

/** -> { access, secret } | { stopped: true } (closed by the person) | { error } */
exports.archiveKeys = ({ BrowserWindow, session, parent = null, everyMs = 3000 }) => new Promise((done) => {
  const part = `archive-keys-${Date.now()}`, ses = session.fromPartition(part); let over = false, asking = false, sentThere = false, timer = null;   // no "persist:": in memory only
  ses.setPermissionRequestHandler((_w, _p, ok) => ok(false));
  const win = new BrowserWindow({ width: 520, height: 760, title: 'Sign in to archive.org', ...(parent ? { parent } : {}), webPreferences: { partition: part, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  const end = (r) => { if (over) return; over = true; clearInterval(timer); Promise.resolve(ses.clearStorageData()).catch(() => {}); if (!win.isDestroyed()) win.destroy(); done(r); };
  /** asked only once archive.org has set its sign-in cookie. An account that has no keys yet is taken to the page with the button that makes them */
  async function look() {
    if (over || asking) return; asking = true;
    try {
      if (!(await ses.cookies.get({ url: HOME, name: 'logged-in-sig' })).length) return;
      const r = await ses.fetch(`${KEYS}?output_json=1`, { cache: 'no-store', credentials: 'include' }), k = ((await r.json().catch(() => null)) || {}).key || {}, access = String(k.s3accesskey || ''), secret = String(k.s3secretkey || '');
      if (KEY.test(access) && KEY.test(secret)) return end({ access, secret });
      if (!sentThere && !over) { sentThere = true; await win.loadURL(KEYS); }
    } catch { /* asked again */ } finally { asking = false; }
  }
  const wc = win.webContents; wc.setWindowOpenHandler(({ url }) => { if (theirs(url)) win.loadURL(url).catch(() => {}); return { action: 'deny' }; });
  for (const move of ['will-navigate', 'will-redirect']) wc.on(move, (e, url) => { if (!theirs(url)) e.preventDefault(); });
  wc.on('did-fail-load', (_e, code, _d, _u, main) => { if (main && code !== -3) end({ error: 'archive.org did not answer. If you use a VPN, turn it off for this step.' }); });   // -3: one page left for another
  win.on('closed', () => end({ stopped: true })); timer = setInterval(look, everyMs); win.loadURL(`${HOME}/login`).catch(() => {});
});
exports.theirs = theirs;
