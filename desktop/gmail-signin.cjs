'use strict';
// gmail-signin.cjs: the desktop app signing a person in to their own Google, to read their Gmail and, asked for separately, to keep a space in their Drive. Google
// refuses a sign-in inside an app's own window, so it happens in the person's own browser, which answers an address on this computer (127.0.0.1, a port open only
// while waiting): the authorization-code flow with PKCE, for a client of Google's "Desktop app" type. Two grants, each with one permission of its own: Mail's is
// app/gmail-read.mjs's (read-only), Drive's is app/gdrive.mjs's (the folder Google keeps for the app).
//
// WHAT IS KEPT: each grant's long-lived token (and the client secret, if one is given), each sealed with the operating system's own key (safeStorage, as passwords.cjs),
// in gmail.json that only this user can read. With no OS key nothing secret is written: the sign-in lasts until the app closes. The short-lived tokens are in
// memory only. The page is never handed any of them: it asks for mail, and this process asks Gmail, for the three reads app/gmail-read.mjs allows; it asks for one of
// the four file calls app/gdrive.mjs makes, and this process asks Drive. Nothing here is logged, and no error carries a token or a code.
const nodeHttp = require('node:http');
const nodeCrypto = require('node:crypto');
const nodePath = require('node:path');
const { pathToFileURL } = require('node:url');
const { isWebUrl } = require('./browser-rules.cjs');

const CHANNEL = 'foldbase:gmail';
const WAIT_MS = 30000, SIGN_IN_MS = 5 * 60 * 1000;
const PAGE = (say) => `<!doctype html><meta charset="utf-8"><title>Foldbase</title><p style="font:16px system-ui;margin:24px">${say}</p>`;   // fixed words only: nothing from the address is shown

function createGmail({ safeStorage, fs, path, dir, openExternal, browserSession = null, browserDownload = null, View = null, userAgent = '', fetcher = (...a) => fetch(...a), standin = '', wait = SIGN_IN_MS }) {
  const file = path.join(dir, 'gmail.json');
  let code = null;   // app/gmail-read.mjs: the addresses, the scope and what may be asked of Gmail, in one place for the page and this process
  const ownApp = () => import(pathToFileURL(nodePath.join(__dirname, '..', 'app', 'setup', 'own-app.mjs')).href);
  let taken = '';   // the downloaded client file that was taken in, until the person has it deleted
  const shared = async () => (code ||= await import(pathToFileURL(nodePath.join(__dirname, '..', 'app', 'gmail-read.mjs')).href));
  const shelf = () => import(pathToFileURL(nodePath.join(__dirname, '..', 'app', 'gdrive.mjs')).href);   // the same, for Drive
  const at = async () => (await shared()).endpoints(standin);
  const grants = {   // name: what the long-lived token is kept as. access: the short-lived one, { token, until }
    mail: { name: 'refresh', access: null, scope: async () => (await shared()).SCOPE, denied: 'You did not allow Foldbase to read your Gmail.', missing: 'Google signed you in without access to your mail. Try again and leave the Gmail box ticked.' },
    drive: { name: 'drive', access: null, scope: async () => (await shelf()).SCOPE, denied: 'You did not allow Foldbase to keep its locked data in your Google Drive.', missing: 'Google signed you in without access to the app folder in your Drive. Try again and leave the Drive box ticked.' },
  };

  const sealed = () => { try { return safeStorage.isEncryptionAvailable(); } catch { return false; } };
  const read = () => { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return j && typeof j === 'object' ? j : {}; } catch { return {}; } };
  const write = (j) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(j, null, 2), { mode: 0o600 }); try { fs.chmodSync(file, 0o600); } catch { /* created private already */ } };
  const held = {};   // the secrets of this run, opened or (with no OS key) never written
  const secretOf = (name) => {
    if (held[name] !== undefined) return held[name];
    const blob = read()[name];
    try { return (held[name] = blob && sealed() ? safeStorage.decryptString(Buffer.from(blob, 'base64')) : ''); } catch { return (held[name] = ''); }
  };
  const keep = (name, value) => {
    held[name] = value;
    const j = read();
    if (value && sealed()) j[name] = safeStorage.encryptString(value).toString('base64'); else delete j[name];
    write(j);
  };
  const signedIn = (g) => !!secretOf(g.name) || !!(g.access && g.access.until > Date.now());
  const drop = (g) => { keep(g.name, ''); g.access = null; };
  let pending = null;  // the sign-in being waited for: { cancel }

  const status = async () => { const { twoStep, shell, console: pages } = await at(); return { configured: !!read().clientId, clientId: read().clientId || '', signedIn: signedIn(grants.mail), kept: sealed(), at: { twoStep, shell, console: pages } }; };
  const driveStatus = async () => ({ configured: !!read().clientId, clientId: read().clientId || '', signedIn: signedIn(grants.drive), kept: sealed() });

  async function setup({ clientId, clientSecret } = {}) {
    const { isClientId } = await shared(), id = String(clientId || '').trim(), secret = String(clientSecret || '').trim();
    if (!isClientId(id)) throw new Error('That is not a Google client ID: it ends in .apps.googleusercontent.com');
    if (secret.length > 200 || /\s/.test(secret)) throw new Error('That is not a client secret');   // regex-ok: a secret has no spaces
    if (read().clientId !== id) { drop(grants.mail); drop(grants.drive); keep('secret', ''); }
    write({ ...read(), clientId: id });
    if (secret) keep('secret', secret);
    return status();
  }

  async function token(form) {
    const where = await at();
    const r = await fetcher(where.token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams(form).toString(), signal: AbortSignal.timeout(WAIT_MS) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.error || !data.access_token) throw Object.assign(new Error(`Google would not finish the sign-in (${String(data.error_description || data.error || `HTTP ${r.status}`).slice(0, 200)})`), { oauth: data.error });
    return data;
  }
  const client = () => ({ client_id: read().clientId, ...(secretOf('secret') ? { client_secret: secretOf('secret') } : {}) });
  const holdAccess = (g, data) => { g.access = { token: data.access_token, until: Date.now() + (Number(data.expires_in || 3600) - 60) * 1000 }; return g.access.token; };

  /** wait on 127.0.0.1 for the browser to come back with the code */
  function answerFrom(state, denied, open) {
    return new Promise((resolve, reject) => {
      let done = false, timer = null;
      const server = nodeHttp.createServer((req, res) => {
        const u = new URL(req.url, 'http://127.0.0.1');
        const reply = (status, say) => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', connection: 'close' }); res.end(PAGE(say)); };
        if (req.method !== 'GET' || u.pathname !== '/' || u.searchParams.get('state') !== state) return reply(404, 'Nothing here.');   // not this sign-in's answer: keep waiting
        const error = u.searchParams.get('error'), got = u.searchParams.get('code');
        reply(200, error || !got ? 'Nothing was allowed. You can close this window.' : 'Foldbase has the answer. You can close this window and go back to it.');
        if (error) return end(new Error(error === 'access_denied' ? denied : `Google would not sign in (${String(error).slice(0, 80)}).`));
        if (!got) return end(new Error('Google answered but gave no code.'));
        end(null, { code: got, redirect: `http://127.0.0.1:${server.address().port}` });
      });
      const end = (err, value) => { if (done) return; done = true; clearTimeout(timer); pending = null; server.close(); if (err) reject(err); else resolve(value); };
      pending = { cancel: () => end(Object.assign(new Error('Sign-in cancelled'), { code: 'cancelled' })) };
      timer = setTimeout(() => end(new Error('Google did not answer. Try again.')), wait);
      server.on('error', end);
      server.listen(0, '127.0.0.1', () => { Promise.resolve(open(`http://127.0.0.1:${server.address().port}`)).catch(end); });
    });
  }

  async function grant(g) {
    if (!read().clientId) throw new Error('Give the client ID first.');
    if (pending) pending.cancel();
    const scope = await g.scope(), where = await at();
    const verifier = nodeCrypto.randomBytes(48).toString('base64url'), state = nodeCrypto.randomBytes(16).toString('hex');
    const challenge = nodeCrypto.createHash('sha256').update(verifier).digest('base64url');
    const got = await answerFrom(state, g.denied, (redirect) => openExternal(`${where.auth}?${new URLSearchParams({ client_id: read().clientId, redirect_uri: redirect, response_type: 'code', scope, state, code_challenge: challenge, code_challenge_method: 'S256' })}`));
    let data;
    try { data = await token({ grant_type: 'authorization_code', code: got.code, code_verifier: verifier, redirect_uri: got.redirect, ...client() }); }
    catch (e) { if (!secretOf('secret') && (e.oauth === 'invalid_client' || e.oauth === 'invalid_request')) e.message += '. If Google says the client secret is missing, add it in the Gmail setup.'; throw e; }
    if (data.scope && !String(data.scope).split(' ').includes(scope)) throw new Error(g.missing);
    holdAccess(g, data);
    keep(g.name, data.refresh_token || '');
  }
  const signIn = async () => { await grant(grants.mail); return status(); };
  const cancel = async () => { if (pending) pending.cancel(); return status(); };

  async function accessToken(g) {
    if (g.access && g.access.until > Date.now()) return g.access.token;
    const refresh = secretOf(g.name); if (!refresh) return null;
    try { return holdAccess(g, await token({ grant_type: 'refresh_token', refresh_token: refresh, ...client() })); }
    catch (e) { if (e.oauth === 'invalid_grant') { drop(g); return null; } throw e; }   // revoked, or a test app's week is up
  }

  /** one read from Gmail for the page: { status, body } */
  async function get(asked) {
    const { readPath } = await shared(), safe = readPath(asked);
    if (!safe) throw new Error('not something Foldbase asks Gmail');
    const where = await at();
    for (let again = false; ; again = true) {
      const t = await accessToken(grants.mail);
      if (!t) return { status: 401, body: {} };
      const r = await fetcher(where.api + safe, { headers: { authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(WAIT_MS) });
      if (r.status === 401 && !again) { grants.mail.access = null; continue; }
      return { status: r.status, body: await r.json().catch(() => ({})) };
    }
  }

  async function signOut() {
    if (pending) pending.cancel();
    const g = grants.mail, gone = secretOf(g.name) || (g.access && g.access.token), { revoke } = await shared(), where = await at();
    drop(g);
    if (gone) await revoke(gone, where, fetcher);
    return status();
  }

  // ---- Drive, as a place to keep a space ----
  const driveSignIn = async () => { await grant(grants.drive); return driveStatus(); };
  /** this computer stops using Drive. Nothing is revoked at Google: the person's other devices and Mail use the same app there. */
  const driveForget = async () => { drop(grants.drive); return driveStatus(); };
  /** one file call for the page: { status, body as bytes }. `client` is the client id the space's place was made with: signed in to another Google project there is no answer, only 401, since its folder is another folder. */
  async function drive(asked) {
    const { drivePath, sameProject } = await shelf(), { client: place = '', method = 'GET', path: wanted = '', type = '', body = null } = asked || {};
    const safe = drivePath(String(method), wanted), upload = method === 'POST';
    if (!safe || (upload && (!String(type).startsWith('multipart/related; boundary=') || !(body instanceof Uint8Array)))) throw new Error('not something Foldbase asks Google Drive');
    if (!sameProject(read().clientId, place)) return { status: 401 };
    const where = await at();
    for (let again = false; ; again = true) {
      const t = await accessToken(grants.drive);
      if (!t) return { status: 401 };
      const r = await fetcher(where.drive + safe, { method, headers: { authorization: `Bearer ${t}`, ...(upload ? { 'content-type': String(type) } : {}) }, ...(upload ? { body } : {}), signal: AbortSignal.timeout(WAIT_MS) });
      if (r.status === 401 && !again) { grants.drive.access = null; continue; }
      return { status: r.status, body: new Uint8Array(await r.arrayBuffer()) };
    }
  }

  /** UNREAD WITH NO SETUP. The feed of unread mail, asked for with the sign-in the app's own Browser keeps: no client id, no token. One fixed address, a read. The
   *  cookie stays in that profile; the page is handed the feed's text and nothing else (a sign-in page that answers instead is not passed on). */
  async function unread(window) {
    if (!browserSession) throw new Error('This app has no Browser to read the sign-in from.');
    const { isFeed } = await shared(), where = await at();
    const r = await (await browserSession(window)).fetch(where.feed, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(WAIT_MS) });
    const xml = r.ok ? await r.text() : '';
    const from = { web: where.web, feed: where.feed };   // the page is told where this process reads from: it has no settings of its own for that
    if (r.ok && isFeed(xml)) return { status: 200, xml, at: from };
    return { status: r.ok || r.status === 403 ? 401 : r.status, at: from };
  }

  /** the client file the person downloaded in Browse, taken in and sealed. Only a file named as Google names it; its secret never goes to the page. */
  async function pickup() {
    const file = browserDownload && browserDownload((name) => name.startsWith('client_secret') && name.endsWith('.json'));
    if (!file || file === taken) return { found: false };   // taken in already: going back a step must not jump forward again
    const { clientFrom } = await ownApp(), client = clientFrom(fs.readFileSync(file, 'utf8'), true);
    if (!client) return { found: false, why: 'The downloaded file is not a “Desktop app” client.' };
    const now = await setup(client); taken = file;
    return { found: true, file: path.basename(file), ...now };
  }
  /** delete that one file, when the person asks: it holds their app's secret */
  async function discard() { if (taken) { try { fs.unlinkSync(taken); } catch { /* already gone */ } taken = ''; } return status(); }

  /* THE PAGE IN MAIL'S DIALOG: a view laid over the box the dialog leaves for it, in the profile the app's Browser keeps, so a sign-in made here is the Browser's
   * too. THE PERSON does everything on it: this process loads an address and lays the view out, and neither reads nor drives the page. It says what it is (the
   * app's own user agent); where Google refuses that, the person has their own browser. */
  let shown = null;   // { window, view, url }
  async function view(window, asked) {
    if (!View || !browserSession) throw new Error('This app cannot show a page here.');
    const where = await at(), ours = [where.twoStep, where.shell, where.console, where.web].map((u) => new URL(u).origin);
    let url = null; try { url = new URL(String(asked)); } catch { /* below */ }
    if (!url || !ours.includes(url.origin)) throw new Error('not a page this dialog shows');
    if (shown && shown.window !== window) hide();
    if (!shown) {
      const made = new View({ webPreferences: { session: await browserSession(window), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, webviewTag: false, safeDialogs: true } }), contents = made.webContents;
      if (userAgent) contents.setUserAgent(userAgent);
      contents.setWindowOpenHandler((w) => { if (isWebUrl(w.url)) openExternal(w.url); return { action: 'deny' }; });
      for (const move of ['will-navigate', 'will-redirect']) contents.on(move, (event, to) => { if (!isWebUrl(to)) event.preventDefault(); });
      made.setVisible(false); window.contentView.addChildView(made);
      window.webContents.on('did-navigate', hide);   // the app's page reloaded: the box it lay over is gone
      shown = { window, view: made, url: '' };
    }
    if (shown.url !== url.href) { shown.url = url.href; shown.view.webContents.loadURL(url.href).catch(() => {}); }
    return { shown: true };
  }
  function place(window, box) {
    if (!shown || shown.window !== window) return { shown: false };
    const zoom = window.webContents.getZoomFactor(), ok = !!(box && box.visible && box.width > 100 && box.height > 100);
    if (ok) shown.view.setBounds({ x: Math.round(box.x * zoom), y: Math.round(box.y * zoom), width: Math.round(box.width * zoom), height: Math.round(box.height * zoom) });
    shown.view.setVisible(ok);
    return { shown: ok };
  }
  function hide() {
    if (!shown) return { shown: false };
    const { window, view: gone } = shown; shown = null;
    if (!window.isDestroyed()) { window.webContents.removeListener('did-navigate', hide); window.contentView.removeChildView(gone); }
    gone.webContents.close();
    return { shown: false };
  }

  const VERBS = { status, setup, signIn, cancel, signOut, get, driveStatus, driveSignIn, driveForget, drive, unread, pickup, discard, view, place, hide };
  /** what the page may ask, answered only to the app's own window. A refusal comes back as { error }, in words. */
  async function answer(what, arg, window) {
    try {
      if (what === 'status') return await VERBS.status();
      if (what === 'setup') return await VERBS.setup(arg);
      if (what === 'signin') return await VERBS.signIn();
      if (what === 'cancel') return await VERBS.cancel();
      if (what === 'signout') return await VERBS.signOut();
      if (what === 'get') return await VERBS.get(arg);
      if (what === 'drivestatus') return await VERBS.driveStatus();
      if (what === 'drivesignin') return await VERBS.driveSignIn();
      if (what === 'driveforget') return await VERBS.driveForget();
      if (what === 'drive') return await VERBS.drive(arg);
      if (what === 'unread') return await VERBS.unread(window);
      if (what === 'pickup') return await VERBS.pickup();
      if (what === 'discard') return await VERBS.discard();
      if (what === 'view') return await VERBS.view(window, arg);
      if (what === 'place') return VERBS.place(window, arg);
      if (what === 'hide') return VERBS.hide();
      return null;
    } catch (e) { return { error: String((e && e.message) || e), ...(e && e.code === 'cancelled' ? { code: 'cancelled' } : {}) }; }
  }

  return {
    ...VERBS,
    answer,
    register(ipcMain, { from, own }) {
      ipcMain.handle(CHANNEL, (event, what, arg) => {
        const window = from(event);
        if (!window || window.webContents !== event.sender || !own(event.senderFrame?.url || '')) return null;
        return answer(String(what), arg, window);
      });
    },
  };
}

module.exports = { createGmail, CHANNEL };
