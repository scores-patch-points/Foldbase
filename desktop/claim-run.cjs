'use strict';
// claim-run.cjs: the desktop app setting up a person's own Cloudflare server, from one press to "it is yours".
// The account is made and the inbox installed from this process (app/setup/flow.mjs), which may call Cloudflare itself: there is no helper in between,
// and the account's key never reaches a page. The claim (app/setup/claim.mjs) then runs in two views of this module's own, laid over "My cloud": one
// for Cloudflare and one for the person's mail, sharing a session that is only in memory. Neither is a Browser tab, so the claim link is in no history,
// no list of open tabs and no space, and it is forgotten when the claim ends. No debugger is attached to them.
// The page is told where things stand (one object, sent whole each time) and can ask only for what `answer` below lists.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { isWebUrl } = require('./browser-rules.cjs');
const { claimHands, webmailBox } = require('./claim-hands.cjs');
const { plainUserAgent } = require('./page-rules.cjs');

const CHANNEL = 'foldbase:cloud', EVENT = 'foldbase:cloud:event';
const load = (file) => import(pathToFileURL(path.join(__dirname, '..', 'app', file)).href);

/** a view's page as claim-hands.cjs asks for one. What is not listed here cannot be done, pressing included. */
function pageHands(contents) {
  return {
    on() {},
    async sendCommand(method, params = {}) {
      if (method === 'Runtime.evaluate') return { result: { value: await contents.executeJavaScriptInIsolatedWorld(1001, [{ code: params.expression }]) } };
      if (method === 'Page.navigate') {
        // only the code is passed on: the error's text holds the address, and the address is a key. -3 is a load another one took over.
        try { await contents.loadURL(params.url); } catch (e) { if (e.errno !== -3) return { errorText: String(e.code || 'failed') }; }
        return {};
      }
      if (method === 'Input.insertText') { await contents.insertText(String(params.text)); return {}; }
      if (method === 'Page.bringToFront') return {};
      throw new Error(`not offered: ${method}`);
    },
  };
}

/**
 * `standin` is for app/e2e/cloud-claim-desktop.mjs only: { api, inboxUrl, rules, provider } on this computer in place of Cloudflare and a mail site.
 * `providers` are webmail pages described as data (claim-hands.cjs webmailBox). Typed gap: none is written, because none has been checked against a
 * real mailbox, so the person opens Cloudflare's message themselves and no mail is read.
 */
function createCloud({ app, session, shell, WebContentsView, standin = null, providers = [] }) {
  let run = null, made = 0;   // one setup at a time

  const set = (r, patch) => { Object.assign(r.now, patch); if (run === r && !r.window.isDestroyed()) r.window.webContents.send(EVENT, r.now); lay(r); };
  const hostOf = (view) => { try { return new URL(view.webContents.getURL()).host; } catch { return ''; } };
  function lay(r) {
    if (!r.views || r.window.isDestroyed()) return;
    for (const [name, view] of Object.entries(r.views)) view.setVisible(!!r.box?.visible && r.now.view === name && (name === 'claim' || r.now.mail));
  }

  function makeViews(r) {
    const part = session.fromPartition(`foldbase-claim-${++made}`);   // a name without the prefix that would keep it on disk: memory only
    part.setUserAgent(plainUserAgent(part.getUserAgent(), app.getName()));   // the same name for itself as the Browser's tabs give
    part.setPermissionRequestHandler((_c, _p, callback) => callback(false));
    part.setPermissionCheckHandler(() => false);
    part.on('will-download', (event) => event.preventDefault());
    const views = {};
    for (const name of ['claim', 'mail']) {
      const view = views[name] = new WebContentsView({ webPreferences: { session: part, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, webviewTag: false, safeDialogs: true } });
      const contents = view.webContents;
      contents.setWebRTCIPHandlingPolicy('default_public_interface_only');
      // a link that asks for a window of its own: from a message in the mail it opens where the account is being claimed; from Cloudflare's page (its
      // terms, say) it goes to the person's own browser, or it would replace the form they are filling in
      contents.setWindowOpenHandler(({ url }) => {
        if (isWebUrl(url) && name === 'mail') { views.claim.webContents.loadURL(url).catch(() => {}); set(r, { view: 'claim' }); } else if (isWebUrl(url)) shell?.openExternal(url);
        return { action: 'deny' };
      });
      for (const move of ['will-navigate', 'will-redirect']) contents.on(move, (event, url) => { if (!isWebUrl(url)) event.preventDefault(); });
      contents.on('did-navigate', () => { if (r.now.view === name) set(r, { at: hostOf(view) }); });
      view.setBounds({ x: 0, y: 0, width: 1000, height: 700 });   // a page with no size has no boxes to see
      view.setVisible(false);
      r.window.contentView.addChildView(view);
    }
    // the app page reloaded: the box these lay over is gone until it is drawn again
    r.hide = () => { r.box = null; lay(r); };
    r.window.webContents.on('did-navigate', r.hide);
    r.views = views;
    return views;
  }

  function dropViews(r) {
    const views = r.views; r.views = null;
    if (!views) return;
    if (!r.window.isDestroyed()) r.window.webContents.removeListener('did-navigate', r.hide);
    const part = views.claim.webContents.session;
    for (const view of Object.values(views)) { if (!r.window.isDestroyed()) r.window.contentView.removeChildView(view); view.webContents.close(); }
    part.clearStorageData().catch(() => {});
  }

  async function claim(r, claimUrl, claimBy) {
    const { runClaim, fromCloudflare, CLOUDFLARE } = await load('setup/claim.mjs');
    const rules = standin?.rules || CLOUDFLARE;
    const provider = standin?.provider ? { ...standin.provider, search: (s) => standin.provider.search.replace('{sender}', encodeURIComponent(s)) } : providers[0] || null;
    const views = makeViews(r);
    r.claimUrl = claimUrl;
    set(r, { stage: 'claiming', claimBy, view: 'claim' });
    const hands = claimHands(pageHands(views.claim.webContents), { checkHosts: rules.checkHosts, show: async () => set(r, { view: 'claim', at: hostOf(views.claim) }) });
    const mailbox = provider
      ? webmailBox(pageHands(views.mail.webContents), provider, { senders: rules.senderDomains, accept: (a) => fromCloudflare(a, rules), show: async () => set(r, { view: 'mail', mail: true, at: hostOf(views.mail) }) })
      : { signedIn: async () => false, find: async () => [], show: async () => {} };
    const person = {
      turn: async (turn, detail) => set(r, { turn, why: detail?.why || '' }),
      confirm: (message) => new Promise((resolve) => { r.answer = (yes) => { r.answer = null; set(r, { ask: null, ...(yes ? { turn: 'confirming', view: 'claim' } : {}) }); resolve(yes); }; set(r, { ask: message }); }),
      claimed: async () => r.saidClaimed,
      stopped: () => r.stopped,
      ownMail: async () => r.ownMail || !provider,
    };
    const say = (e) => { if (e.who === 'agent') set(r, { note: e.problem ? e.what : '' }); };
    const end = (result) => { dropViews(r); r.claimUrl = null; r.answer = null; set(r, { stage: result.done ? 'done' : 'stopped', why: result.why || '', turn: '', ask: null, note: '' }); };
    runClaim({ claimUrl, claimBy, hands, mailbox, person, rules, say, ...(standin ? { everyMs: 250 } : {}) }).then(end, () => end({ done: false, why: 'the claim could not go on' }));   // the error's own text may hold an address
  }

  async function start(window, { accept, name, own } = {}) {
    if (accept !== true) return { error: 'Cloudflare’s terms were not accepted.' };
    if (run && (run.now.stage === 'setting-up' || run.now.stage === 'claiming')) return { error: 'A setup is already running.' };
    const r = run = { window, now: { stage: 'setting-up', step: 'Starting', turn: '', why: '', claimBy: '', view: 'claim', at: '', mail: false, ask: null, note: '' } };
    window.once('closed', () => { r.stopped = true; r.answer?.(false); });
    try {
      const { setUpInbox } = await load('setup/cloudflare.mjs');
      const { latestApp, connectionCode } = await load('setup/flow.mjs');
      const appCommit = own && !standin ? await latestApp() : null;
      const done = await setUpInbox({ acceptTerms: true, name: String(name || ''), appCommit, onStep: (step) => set(r, { step }), ...(standin ? { api: standin.api, urlFor: () => standin.inboxUrl, waitMs: 20 } : {}) });
      await claim(r, done.claimUrl, done.claimBy);
      return { code: connectionCode(done.url, done.operatorToken), answering: done.answering };
    } catch (e) {
      // an account that was made is still theirs to take, whatever failed after it
      if (e.claimUrl) await claim(r, e.claimUrl, e.claimBy); else set(r, { stage: 'stopped', why: '' });
      return { error: String(e.message || e) };
    }
  }

  async function reopen(r) {
    const contents = r.views.claim.webContents;
    const filling = contents.getURL() && await contents.executeJavaScriptInIsolatedWorld(1001, [{ code: `!!document.querySelector('input[type=password], input[type=email]')` }]).catch(() => false);
    if (!filling && r.claimUrl) contents.loadURL(r.claimUrl).catch(() => {});
  }

  /** what the page may ask. Nothing here takes an address to act on except `go`, which only shows a web page in the mail view. */
  function answer(window, what, arg) {
    if (what === 'start') return start(window, arg);
    const r = run;
    if (!r || r.window !== window) return null;
    if (what === 'state') return r.now;
    if (what === 'place') {
      const zoom = window.webContents.getZoomFactor();
      r.box = { visible: !!arg?.visible };
      if (r.views && arg?.visible && arg.width > 100 && arg.height > 100) for (const view of Object.values(r.views)) view.setBounds({ x: Math.round(arg.x * zoom), y: Math.round(arg.y * zoom), width: Math.round(arg.width * zoom), height: Math.round(arg.height * zoom) });
      return lay(r);
    }
    if (what === 'stop') { r.stopped = true; r.answer?.(false); return null; }
    if (!r.views) return null;
    if (what === 'show') {
      const name = arg === 'mail' ? 'mail' : 'claim';
      // pressed again on the claim side: the claim link is opened afresh, unless there is a form there that would be lost
      if (name === 'claim' && r.now.view === 'claim') reopen(r);
      return set(r, { view: name, at: hostOf(r.views[name]) });
    }
    if (what === 'go') {
      const typed = String(arg || '').trim(), url = typed.includes('://') ? typed : `https://${typed}`;
      if (!typed || !isWebUrl(url)) return null;
      r.views.mail.webContents.loadURL(url).catch(() => {});
      return set(r, { view: 'mail', mail: true });
    }
    if (what === 'answer') return r.answer?.(arg === true);
    if (what === 'claimed') r.saidClaimed = true;
    if (what === 'ownMail') r.ownMail = true;
    return null;
  }

  return {
    /** answer the app's own window, and nothing else that might reach this channel */
    register(ipcMain, { from, own }) {
      ipcMain.handle(CHANNEL, (event, what, arg) => {
        const window = from(event);
        if (!window || window.webContents !== event.sender || !own(event.senderFrame?.url || '')) return null;
        return answer(window, String(what), arg);
      });
    },
    answer,
  };
}

module.exports = { createCloud, pageHands, CHANNEL, EVENT };
