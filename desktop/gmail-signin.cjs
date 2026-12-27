'use strict';
// gmail-signin.cjs: the desktop app signing a person in to their own Google, to read their Gmail and, asked for separately, to keep a space in their Drive. Google
// refuses a sign-in inside an app's own window, so it happens in the person's own browser, which comes back to http://localhost:8893/google-callback.html (the app's
// own server where that is its port, else a port open only while waiting): the authorization-code flow with PKCE and the secret of the person's one "Web
// application" client (app/setup/own-app.mjs). Two grants, each with one permission of its own: Mail's is
// app/gmail-read.mjs's (read-only), Drive's is app/gdrive.mjs's (the folder Google keeps for the app).
//
// FULL ACCESS, only when the person picks it: one sign-in for everything in Gmail, Drive, Calendar and Contacts (app/setup/own-app.mjs FULL_SCOPES), with their own
// client, which this file helps them make: gcloud where they have it (gcloud.cjs), Google's pages shown in the app (or their own browser), and the downloaded client
// file taken in by itself. The page may still only ask for the same reads of Gmail and the same calls on the app's own Drive folder; here that is checked, since the
// permission held no longer does it.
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
const { findGcloud, createGcloud } = require('./gcloud.cjs');

const CHANNEL = 'foldbase:gmail';
const WAIT_MS = 30000, SIGN_IN_MS = 5 * 60 * 1000;
const PAGE = (say) => `<!doctype html><meta charset="utf-8"><title>Foldbase</title><p style="font:16px system-ui;margin:24px">${say}</p>`;   // fixed words only: nothing from the address is shown

function createGmail({ safeStorage, fs, path, dir, openExternal, browserSession = null, browserDownload = null, View = null, userAgent = '', fetcher = (...a) => fetch(...a), standin = '', wait = SIGN_IN_MS, downloads = null, clipboard = null, gcloudPath = null, callbackPort = 8893, serverHears = null, keyRelay = '', imapDial = null }) {
  // with a stand-in for Google (tests), the real mailbox is never dialled
  const mailDial = imapDial || (standin ? async () => { throw new Error('No mailbox stand-in.'); } : null);
  const file = path.join(dir, 'gmail.json');
  let code = null;   // app/gmail-read.mjs: the addresses, the scope and what may be asked of Gmail, in one place for the page and this process
  const ownApp = () => import(pathToFileURL(nodePath.join(__dirname, '..', 'app', 'setup', 'own-app.mjs')).href);
  // with a stand-in for Google (tests), only the gcloud named for it is ever run, never the real one
  const bin = gcloudPath !== null ? gcloudPath : standin ? '' : findGcloud();
  const gcloud = bin ? createGcloud({ bin }) : null;
  let asking = '';   // the address of the sign-in being waited for: the app's view loads it, or the person's browser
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
  const isFull = () => read().full === true;
  let pending = null;  // the sign-in being waited for: { cancel }

  const status = async () => { const { twoStep, shell, console: pages } = await at(); return { configured: !!read().clientId, clientId: read().clientId || '', signedIn: signedIn(grants.mail), kept: sealed(), ...(isFull() ? { full: true, ...(signedIn(grants.mail) && read().address ? { address: read().address } : {}) } : {}), at: { twoStep, shell, console: pages } }; };
  const driveStatus = async () => ({ configured: !!read().clientId, clientId: read().clientId || '', signedIn: signedIn(grants.drive), kept: sealed(), ...(isFull() ? { full: true } : {}) });

  async function setup({ clientId, clientSecret } = {}) {
    const { isClientId } = await shared(), id = String(clientId || '').trim(), secret = String(clientSecret || '').trim();
    if (!isClientId(id)) throw new Error('That is not a Google client ID: it ends in .apps.googleusercontent.com');
    if (secret.length > 200 || /\s/.test(secret)) throw new Error('That is not a client secret');   // regex-ok: a secret has no spaces
    const other = read().clientId !== id;
    if (other) { drop(grants.mail); drop(grants.drive); keep('secret', ''); }
    const { full, ...had } = read();
    write({ ...had, clientId: id, ...(full && !other ? { full } : {}) });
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

  /** wait for the browser to come back with the code, at the address the person's client lists: http://localhost:8893/google-callback.html. Where the app's own
   *  server is on that port it hears it; else a server opened only while waiting does. A port held by another program is said, not moved. */
  function answerFrom(state, denied, open) {
    return new Promise((resolve, reject) => {
      let done = false, timer = null, stop = () => {}, port = callbackPort;
      const redirect = () => `http://localhost:${port}/google-callback.html`;
      /** this sign-in's answer, taken -> true; anything else is left alone */
      const take = (req, res) => {
        const u = new URL(req.url, 'http://127.0.0.1');
        if (req.method !== 'GET' || u.pathname !== '/google-callback.html' || u.searchParams.get('state') !== state) return false;
        const error = u.searchParams.get('error'), got = u.searchParams.get('code');
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', connection: 'close' });
        res.end(PAGE(error || !got ? 'Nothing was allowed. You can close this window.' : 'Foldbase has the answer. You can close this window and go back to it.'));
        if (error) end(new Error(error === 'access_denied' ? denied : `Google would not sign in (${String(error).slice(0, 80)}).`));
        else if (!got) end(new Error('Google answered but gave no code.'));
        else end(null, { code: got, redirect: redirect() });
        return true;
      };
      const end = (err, value) => { if (done) return; done = true; clearTimeout(timer); pending = null; stop(); if (err) reject(err); else resolve(value); };
      pending = { cancel: () => end(Object.assign(new Error('Sign-in cancelled'), { code: 'cancelled' })) };
      timer = setTimeout(() => end(new Error('Google did not answer. Try again.')), wait);
      const go = () => { if (!done) Promise.resolve(open(redirect())).catch(end); };
      const hears = serverHears && serverHears(port, take);
      if (hears) { stop = hears; return go(); }
      const server = nodeHttp.createServer((req, res) => { if (!take(req, res)) { res.writeHead(404, { connection: 'close' }); res.end(PAGE('Nothing here.')); } });
      stop = () => server.close();
      server.on('error', (e) => end(e.code === 'EADDRINUSE' ? new Error(`Port ${callbackPort} is busy. Close the other program, then try again.`) : e));
      server.listen(callbackPort, '127.0.0.1', () => { port = server.address().port; go(); });
    });
  }

  /** one sign-in. `full`: everything FULL_SCOPES names, one long-lived token that serves Mail and Drive both. `open(url)` shows Google's page to the person. */
  async function grant(g, { full = isFull(), open = openExternal } = {}) {
    if (!read().clientId) throw new Error('Give the client ID first.');
    if (pending) pending.cancel();
    const needs = full ? (await ownApp()).FULL_SCOPES : [await g.scope()], where = await at();
    const verifier = nodeCrypto.randomBytes(48).toString('base64url'), state = nodeCrypto.randomBytes(16).toString('hex');
    const challenge = nodeCrypto.createHash('sha256').update(verifier).digest('base64url');
    let got;
    try {
      got = await answerFrom(state, full ? 'Nothing was allowed.' : g.denied, (redirect) => {
        asking = `${where.auth}?${new URLSearchParams({ client_id: read().clientId, redirect_uri: redirect, response_type: 'code', scope: needs.join(' '), access_type: 'offline', prompt: 'consent', state, code_challenge: challenge, code_challenge_method: 'S256' })}`;
        return open(asking);
      });
    } finally { if (!pending) asking = ''; }
    let data;
    try { data = await token({ grant_type: 'authorization_code', code: got.code, code_verifier: verifier, redirect_uri: got.redirect, ...client() }); }
    catch (e) { if (!secretOf('secret') && (e.oauth === 'invalid_client' || e.oauth === 'invalid_request')) e.message += '. If Google says the client secret is missing, add it in the Gmail setup.'; throw e; }
    const given = data.scope ? String(data.scope).split(' ') : null;
    if (given && !needs.every((x) => given.includes(x))) throw new Error(full ? 'Google did not give everything. Try again and choose Select all.' : g.missing);
    if (full) {
      write({ ...read(), full: true });
      for (const each of [grants.mail, grants.drive]) { keep(each.name, data.refresh_token || ''); holdAccess(each, data); }
      const me = await fetcher(`${where.api}/gmail/v1/users/me/profile`, { headers: { authorization: `Bearer ${data.access_token}` }, signal: AbortSignal.timeout(WAIT_MS) });   // whose it is: the account the Foldbase is kept in
      const address = me.ok ? String((await me.json().catch(() => ({}))).emailAddress || '') : '';
      if (!address) throw new Error('Google signed you in but did not say which account. Try again.');
      write({ ...read(), address });
    } else { holdAccess(g, data); keep(g.name, data.refresh_token || ''); }
  }
  const signIn = async () => { await grant(grants.mail); return status(); };
  const cancel = async () => { if (pending) pending.cancel(); if (gcloud) gcloud.cancel(); return status(); };

  // ---- making their own app (the desktop app's short way) ----
  const ownStatus = async () => ({ gcloud: !!gcloud, account: gcloud ? await gcloud.account() : '' });
  /** gcloud makes the project and switches the services on. `another`: sign gcloud in afresh first. */
  async function ownMake({ project, another = false } = {}) {
    const { isProjectId, projectName, APIS } = await ownApp();
    if (!isProjectId(project)) throw new Error('not a project id');
    if (!gcloud) throw new Error('gcloud is not on this computer.');
    return { made: true, ...await gcloud.make({ project, name: projectName(project), apis: APIS, another: !!another }) };
  }
  /** the command for Cloud Shell, the app's name, or one of the console's fixed words (own-app.mjs COPY) put on the clipboard: nothing else can be */
  async function copy({ what: which, project } = {}) {
    const { shellCommand, projectName, isProjectId, COPY } = await ownApp();
    const fixed = Object.hasOwn(COPY, String(which)) ? COPY[which] : '';
    if (!clipboard || (!fixed && (!isProjectId(project) || !['name', 'command'].includes(which)))) return { copied: false };
    clipboard.writeText(fixed || (which === 'command' ? shellCommand(project) : projectName(project)));
    return { copied: true };
  }
  /** Full access: the sign-in, on Google's page in the app (`inside`) or in the person's browser. Answers when the loopback does. */
  async function signInFull({ inside = false } = {}, window) {
    const here = inside && View && browserSession && window;
    await grant(grants.mail, { full: true, open: here ? (url) => showing(window, url) : openExternal });
    return status();
  }
  /** the sign-in being waited for, in the person's own browser instead: for when Google refuses the app's view */
  const outside = async () => { if (!pending || !asking) return { opened: false }; await openExternal(asking); return { opened: true }; };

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
    if (isFull() && secretOf(grants.drive.name) === secretOf(g.name)) drop(grants.drive);   // one token served both, and revoking it ends both
    drop(g);
    if (gone) await revoke(gone, where, fetcher);
    return status();
  }

  // ---- Drive, as a place to keep a space ----
  const driveSignIn = async () => { await grant(grants.drive); return driveStatus(); };
  /** this computer stops using Drive. Nothing is revoked at Google: the person's other devices and Mail use the same app there. */
  const driveForget = async () => { drop(grants.drive); return driveStatus(); };
  const inFolder = new Set();   // file ids seen to be in the app's own folder
  /** with full access Google would allow any file of the person's Drive, so what the page names is checked here: a file it reads or deletes is in the app's own
   *  folder, and a file it makes goes there. */
  async function inAppFolder(t, safe, upload, type, body) {
    if (upload) {
      const edge = `--${String(type).slice('multipart/related; boundary='.length)}`, text = Buffer.from(body).toString('utf8');
      const head = text.indexOf('\r\n\r\n'), end = text.indexOf(`\r\n${edge}`, head + 4);
      let meta = null; try { if (text.startsWith(`${edge}\r\n`) && head > 0 && end > head) meta = JSON.parse(text.slice(head + 4, end)); } catch { /* refused below */ }
      if (!meta || Object.keys(meta).join() !== 'name,parents' || JSON.stringify(meta.parents) !== '["appDataFolder"]') throw new Error('not something Foldbase asks Google Drive');
      return true;
    }
    if (!safe.startsWith('/drive/v3/files/')) return true;   // the list, which names the app folder itself
    const id = safe.slice('/drive/v3/files/'.length).split('?')[0];
    if (inFolder.has(id)) return true;
    const where = await at(), r = await fetcher(`${where.drive}/drive/v3/files/${id}?fields=spaces`, { headers: { authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(WAIT_MS) });
    if (!r.ok) return false;
    if (!((await r.json().catch(() => ({}))).spaces || []).includes('appDataFolder')) throw new Error('not something Foldbase asks Google Drive');
    inFolder.add(id);
    return true;
  }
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
      if (isFull() && !(await inAppFolder(t, safe, upload, type, body))) return { status: 404 };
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

  /** the client files there are, newest first: what the app's Browser or its own view downloaded, and what the person's own browser left in Downloads */
  function clientFiles() {
    const named = (name) => name.startsWith('client_secret') && name.endsWith('.json');
    const mine = browserDownload && browserDownload(named), found = [];
    let blind = false;
    if (downloads) {
      try { for (const name of fs.readdirSync(downloads)) if (named(name)) found.push(path.join(downloads, name)); } catch (e) { blind = e.code !== 'ENOENT'; }
    }
    const at = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
    found.sort((a, b) => at(b) - at(a));
    return { files: mine ? [mine, ...found] : found, blind };
  }
  /** the client file for `project`, taken in, sealed, and the download deleted. ONLY that project's: any web page can leave a file of this name in Downloads, and
   *  signing in to a stranger's client would hand them the account. The secret never goes to the page. */
  async function pickup({ project } = {}) {
    const { clientFrom, projectOf, isProjectId, LOCAL_CALLBACK } = await ownApp();
    if (!isProjectId(project)) return { found: false };
    const { files, blind } = clientFiles();
    for (const file of files) {
      let text = ''; try { if (fs.statSync(file).size > 20000) continue; text = fs.readFileSync(file, 'utf8'); } catch { continue; }
      if (projectOf(text) !== project) continue;
      const found = clientFrom(text);
      if (!found) return { found: false, why: 'That is not a “Web application” client.' };
      if (!found.redirects.includes(LOCAL_CALLBACK) || !found.clientSecret) return { found: false, why: `Add ${LOCAL_CALLBACK} to the client’s redirect URIs.` };
      const now = await setup(found);
      let deleted = false;
      if (sealed()) { try { fs.unlinkSync(file); deleted = true; } catch { /* it stays */ } }   // unsealed, the file is the only copy that outlasts this run
      return { found: true, file: path.basename(file), deleted, ...now };
    }
    return { found: false, ...(blind ? { why: 'Foldbase cannot see Downloads. Choose the file.' } : {}) };
  }

  /* THE PAGE IN MAIL'S DIALOG: a view laid over the box the dialog leaves for it, in the profile the app's Browser keeps, so a sign-in made here is the Browser's
   * too. THE PERSON does everything on it: this process loads an address and lays the view out, and neither reads nor drives the page. It says what it is (the
   * app's own user agent); where Google refuses that, the person has their own browser. */
  let shown = null;   // { window, view, url }
  /** lay a view of the app's own over the dialog's box (made once), and load `url` in it */
  async function showing(window, url) {
    if (shown && shown.window !== window) hide();
    if (!shown) {
      const session = await browserSession(window);
      if (!shown) {   // two asked at once: one view
        const made = new View({ webPreferences: { session, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, webviewTag: false, safeDialogs: true } }), contents = made.webContents;
        if (userAgent) contents.setUserAgent(userAgent);
        contents.setWindowOpenHandler((w) => { if (isWebUrl(w.url)) openExternal(w.url); return { action: 'deny' }; });
        for (const move of ['will-navigate', 'will-redirect']) contents.on(move, (event, to) => { if (!isWebUrl(to)) event.preventDefault(); });
        made.setVisible(false); window.contentView.addChildView(made);
        window.webContents.on('did-navigate', hide);   // the app's page reloaded: the box it lay over is gone
        shown = { window, view: made, url: '' };
      }
    }
    if (url && shown.url !== url) { shown.url = url; shown.view.webContents.loadURL(url).catch(() => {}); }
  }
  /** `signin` is the sign-in being waited for, whose address only this process has */
  async function view(window, asked) {
    if (!View || !browserSession) throw new Error('This app cannot show a page here.');
    if (asked === 'signin') { await showing(window, asking); return { shown: true }; }
    const where = await at(), ours = [where.twoStep, where.shell, where.console, where.web].map((u) => new URL(u).origin);
    let url = null; try { url = new URL(String(asked)); } catch { /* below */ }
    if (!url || !ours.includes(url.origin)) throw new Error('not a page this dialog shows');
    await showing(window, url.href);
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

  /* THEIR KEY ON THEIR OTHER DEVICES (app/google-key.mjs): a code made and collected here, and the one object in their own mailbox. The page names what to do and
   * is told which app it is; the secret stays in this process. */
  let handoff = null;
  async function key(asked = {}) {
    const from = (f) => import(pathToFileURL(nodePath.join(__dirname, '..', 'app', f)).href);
    const K = await from('google-key.mjs'), G = await from('google-login.mjs');
    handoff ||= K.keyHandoff({
      held: () => { const { clientId = '', came } = read(); return { clientId, clientSecret: secretOf('secret'), ...(came && came === clientId ? { came: true } : {}) }; },
      keep: async (k, came) => { const s = await setup(k), { came: was, ...had } = read(); write(came ? { ...had, came: k.clientId } : had); return s; },
      drop: () => { if (pending) pending.cancel(); drop(grants.mail); drop(grants.drive); keep('secret', ''); const { clientId, full, ...had } = read(); write(had); },
      ...(keyRelay ? { relay: keyRelay } : {}),
    });
    // signed in with Google: the mailbox is this computer's own account's, with this process's token
    const own = (signIn) => (!signIn.oauth ? signIn : { address: read().address || '', token: isFull() ? () => accessToken(grants.mail) : null });
    return K.runKey(handoff, asked, (signIn) => G.googleShelf(own(signIn), mailDial ? { dial: mailDial } : {}));
  }

  /* THE ACCOUNT'S FOLDBASE (app/gmail-store.mjs), for a page signed in with Google: the four things the mailbox is asked, over IMAP with this process's token
   * (XOAUTH2), in the "Foldbase (locked)" folder and its own folders only. The page is handed locked bytes and never the token. */
  const boxes = new Map();
  async function box(asked = {}) {
    const { op = '', folder = '', address = '' } = asked || {};
    const S = await import(pathToFileURL(nodePath.join(__dirname, '..', 'app', 'gmail-store.mjs')).href);
    if (!(folder === S.FOLDER || (String(folder).startsWith(`${S.FOLDER}/`) && S.gmailRoute(String(folder).slice(S.FOLDER.length + 1))))) throw new Error('not a folder Foldbase keeps things in');
    const mine = read().address;
    if (!isFull() || !signedIn(grants.mail) || !mine || S.sameAddress(mine) !== S.sameAddress(address)) throw Object.assign(new Error('Sign in to Google on this device.'), { code: 'signed-out' });
    let a = boxes.get(folder);
    if (!a) boxes.set(folder, (a = S.gmailAdapter({ auth: () => ({ address: read().address, token: () => accessToken(grants.mail) }), folder, ...(mailDial ? { dial: mailDial } : {}) })));
    if (op === 'insert') return { value: await a.insert(asked.shard) };
    if (op === 'page') return { value: await a.page(asked.token) };
    if (op === 'read') return { value: await a.read(asked.id) };
    if (op === 'trash') { await a.trash(asked.id, { forever: !!asked.forever }); return { value: true }; }
    throw new Error('not something Foldbase does with that folder');
  }

  /** their contacts, for Full access: one page of the list and nothing else (app/contacts-google.mjs peoplePath), read only */
  async function contacts(page) {
    const M = await import(pathToFileURL(nodePath.join(__dirname, '..', 'app', 'contacts-google.mjs')).href), safe = M.peoplePath(page);
    if (!safe) throw new Error('not something Foldbase asks Google');
    if (!isFull() || !signedIn(grants.mail)) throw Object.assign(new Error('Sign in to Google on this device.'), { code: 'signed-out' });
    const where = await at();
    for (let again = false; ; again = true) {
      const t = await accessToken(grants.mail);
      if (!t) return { status: 401, body: {} };
      const r = await fetcher(where.people + safe, { headers: { authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(WAIT_MS) });
      if (r.status === 401 && !again) { grants.mail.access = null; continue; }
      return { status: r.status, body: await r.json().catch(() => ({})) };
    }
  }

  const VERBS = { contacts, box, key, status, setup, signIn, cancel, signOut, get, driveStatus, driveSignIn, driveForget, drive, unread, pickup, view, place, hide, ownStatus, ownMake, copy, signInFull, outside };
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
      if (what === 'pickup') return await VERBS.pickup(arg);
      if (what === 'ownstatus') return await VERBS.ownStatus();
      if (what === 'ownmake') return await VERBS.ownMake(arg);
      if (what === 'copy') return await VERBS.copy(arg);
      if (what === 'signinfull') return await VERBS.signInFull(arg, window);
      if (what === 'outside') return await VERBS.outside();
      if (what === 'key') return await VERBS.key(arg);
      if (what === 'box') return await VERBS.box(arg);
      if (what === 'contacts') return await VERBS.contacts(arg);
      if (what === 'html') return await VERBS.html(arg);
      if (what === 'view') return await VERBS.view(window, arg);
      if (what === 'place') return VERBS.place(window, arg);
      if (what === 'hide') return VERBS.hide();
      return null;
    } catch (e) { return { error: String((e && e.message) || e), ...(e && ['cancelled', 'terms', 'taken', 'login', 'signed-out', 'full'].includes(e.code) ? { code: e.code } : {}) }; }
  }

  /** Foldbase.html in their Drive (app/drive-html.mjs): the page puts the file together, and it is sent from here, where the sign-in is */
  VERBS.html = async ({ bytes } = {}) => {   // which file is written is this process's to say, never the page's
    if (!isFull() || !signedIn(grants.mail)) throw Object.assign(new Error('Sign in to Google on this device.'), { code: 'signed-out' });
    if (!(bytes instanceof Uint8Array) || bytes.length > 64 * 1024 * 1024) throw new Error('That file is too big.');
    const M = await import(pathToFileURL(nodePath.join(__dirname, '..', 'app', 'drive-html.mjs')).href);
    if (!M.isAppFile(bytes)) throw new Error('That is not Foldbase.html.');
    const id = await M.driveFile({ token: () => accessToken(grants.mail), api: (await at()).drive || undefined }).write(bytes, read().html || null);
    write({ ...read(), html: id });
    return { id };
  };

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
