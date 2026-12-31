// gmail-ui.js: the Gmail part of Mail. Sign in, the inbox, one message. Read-only, and nothing it reads is written into the space: a copy is kept sealed on this device,
// so that Mail opens at once, and signing out removes it (gmail-keep.mjs). How it signs in and what it may ask are gmail-read.mjs (window.EODB_GMAIL) and, in the desktop app, desktop/gmail-signin.cjs.
// The desktop app has a second way, with no setup: the newest unread, read with the Google sign-in its own Browser keeps. And an opt-in from the app password, Full
// access: the person's own Google app made in a few presses (gcloud where they have it, the client file taken in by itself) and one sign-in for all of it.
//
// WHATEVER TAKES CLICKS TO GET THROUGH HAPPENS IN ONE DIALOG: signing in, making your own Google app and, in the desktop app, Google's own pages, shown inside
// it. The person presses everything on those pages; Foldbase shows the page, says what to press and keeps the place (setup/own-app.mjs). Google Drive as a
// place to keep a space (gdrive-ui.js) goes through this same dialog, opened `for: 'drive'`: only the words and the sign-in at the end differ.
'use strict';

// id: a number that changes at sign-in and sign-out, so an answer that arrives late for an earlier sign-in is dropped
const GMAIL = { id: 0, token: null, until: 0, desk: null, asked: false, address: '', items: null, next: '', busy: false, waiting: null, error: '', open: new Map() };
const gmailDesk = () => (window.foldbaseHost && window.foldbaseHost.gmail) || null;
const gmailAt = () => window.EODB_GMAIL.endpoints(window.EODB_GOOGLE_STANDIN || '');
const gmailClientId = () => String(window.EODB_GOOGLE_CLIENT_ID || localStorage.getItem('eodb-gmail-client') || '').trim();   // each person's own app: none is built in
/* the everyday way in: a Google app password (gmail-imap.mjs), kept in this account's sealed settings on this device. Google's own sign-in stays under it */
const gmailApp = () => { let a = null; try { a = JSON.parse(localStorage.getItem('eodb-gmail-app')); } catch (e) { /* none */ } if (a) return a; const g = window.ENGINE && ENGINE.google ? ENGINE.google() : null; return g && !g.oauth ? { address: g.address, pass: g.pass } : null; };   // or the sign-in this Foldbase is kept with (google-ui.js)
let GMAIL_LINE = null;
const gmailLine = (a) => window.EODB_GMAIL_IMAP.imapReader({ ...a, dial: (take, over) => window.EODB_SEALED.sealedLine(window.EODB_GMAIL_IMAP.GMAIL_IMAP.host, window.EODB_GMAIL_IMAP.GMAIL_IMAP.port, take, over) });
/** Connect Gmail: by app password, where the pipe carries it */
function gmailConnect() { if (window.EODB_PIPE_WIDE) gmailAppSheet(); else gmailSignIn(); }
function gmailAppSheet() {
  bottomSheet('Connect Gmail', '<div class="gapp"><ol><li><a class="b" href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener noreferrer">Make an app password</a></li><li>Paste it here</li></ol>' +
    '<input id="gaddr" class="txt" type="email" inputmode="email" autocapitalize="off" autocomplete="email" placeholder="you@gmail.com" aria-label="Gmail address">' +
    '<input id="gpass" class="txt u-mt8" type="password" autocomplete="off" autocapitalize="off" placeholder="App password" aria-label="App password" onkeydown="if(event.key===\'Enter\')gmailAppConnect()">' +
    '<div id="gsay" class="note u-mt8" role="status"></div><button class="b p wide u-mt8" id="ggo" onclick="gmailAppConnect()">Connect</button>' +
    '<p class="note">Google asks for <a href="https://myaccount.google.com/signinoptions/two-step-verification" target="_blank" rel="noopener noreferrer">2-Step Verification</a> first.</p>' +
    (window.EODB_SHELL ? '' : gmailOwnCan() ? '<button class="b g" onclick="closeM();gmailOwnStart()">Full access instead</button>' : '<button class="b g" onclick="closeM();gmailSignIn()">Sign in at Google instead</button>') + '</div>');
}
async function gmailAppConnect() {
  const say = (t) => { const e = document.getElementById('gsay'); if (e) e.textContent = t; }, I = window.EODB_GMAIL_IMAP;
  const address = I.mailAddress(document.getElementById('gaddr').value), pass = I.appPassword(document.getElementById('gpass').value);
  if (!address) return say('Type your Gmail address.');
  if (!pass) return say('An app password is 16 letters. Do not use your Google password.');
  const go = document.getElementById('ggo'); go.disabled = true; say('Connecting…');
  try {
    const line = gmailLine({ address, pass }); await line.inbox({ max: 1 });
    if (!await keepNow()) throw new Error('Nothing was saved.');
    const kept = ENGINE.google && ENGINE.google(), same = window.EODB_GOOGLE && kept && window.EODB_GOOGLE.sameAddress(kept.address) === window.EODB_GOOGLE.sameAddress(address);
    if (same && kept.pass !== pass) ENGINE.setGoogle({ ...kept, pass }, DEFAULT_ROUTES).catch(() => {});
    gmailForget(); GMAIL_LINE = line; localStorage.setItem('eodb-gmail-app', JSON.stringify({ address, pass })); closeM();
    const at = typeof googleAccountOf === 'function' ? googleAccountOf(ENGINE) : '';
    if (!kept && window.EODB_GOOGLE && typeof googleSignedIn === 'function' && (!at || googleSame(at, address))) {   // one Foldbase per Google account: signing in here is signing in (google-ui.js). One kept in an account already stays there: another Gmail is only read
      const car = window.EODB_GOOGLE.googleShelf({ address, pass });
      try { await googleSignedIn({ address, pass, car, ways: await window.EODB_GOOGLE.waysIn(car, { sameAs: googleRoot }) }); } catch (e) { alert('Mail is connected, but this Foldbase is not kept in Google: ' + ((e && e.message) || e)); } finally { car.close(); }
    }
    goSection('mail'); googleKeyPickup();
  } catch (e) { say(String((e && e.message) || e)); const b = document.getElementById('ggo'); if (b) b.disabled = false; }
}
const gmailSigned = () => !!gmailApp() || (gmailDesk() ? !!(GMAIL.desk && GMAIL.desk.signedIn) : !!GMAIL.token && GMAIL.until > Date.now());
// unread with no setup (desktop only): the choice to show it is kept on this device, the mail is not
const GMAIL_UNREAD = { asked: false, busy: false, out: false, feed: null, error: '', at: null };
const gmailUnreadCan = () => !!(gmailDesk() && gmailDesk().unread);
const gmailUnreadChosen = () => gmailUnreadCan() && localStorage.getItem('eodb-gmail-unread') === '1';
/** is Mail showing Gmail messages (vMail leaves its empty state out then) */
const gmailOn = () => gmailSigned() || (gmailUnreadChosen() && !!(GMAIL_UNREAD.feed && GMAIL_UNREAD.feed.items.length));
const gmailDraw = () => { const at = U.sel === 'mail' && gmailOpenId(), got = at && GMAIL.open.get(at); if (U.sel === 'mail' && !(got && got.m && GMAIL_FRAME.id === at)) render(); gmailDialogDraw(); };   // a message being read is left as it is: drawing it again would lose the place
/** the Android app's window cannot show Google's sign-in, and a shared view of someone's space is not the place for this device's mail */
const gmailHere = () => !!window.EODB_GMAIL && !ENGINE.mirror;   // the Android app has the app password only

async function gmailAsk(what, arg) {   // the desktop app's main process
  const r = await gmailDesk()[what](arg);
  if (!r) throw new Error('The app did not answer.');
  if (r.error) throw Object.assign(new Error(r.error), { code: r.code });
  return r;
}
const gmailReading = () => gmailApp() ? (GMAIL_LINE ||= gmailLine(gmailApp())) : window.EODB_GMAIL.gmailReader(gmailDesk() ? (path) => gmailAsk('get', path) : window.EODB_GMAIL.webGet(GMAIL.token, gmailAt()));

/* what is kept on this device (gmail-keep.mjs). Only in a Foldbase that is saved: its key belongs in settings that are sealed, and those of an unsaved one are not */
const GMAIL_KEPT = { mail: null, key: '', ahead: false };
const AHEAD = 25, AHEAD_MOST = 1.5e6;   // typed gaps: how many of the newest are fetched before they are asked for, and the largest of them
async function gmailKept() {
  const K = window.EODB_GMAIL_KEEP; if (!K || !window.EODB_VAULT || UNSAVED || typeof indexedDB === 'undefined') return null;
  let key = localStorage.getItem('eodb-gmail-key'); if (!key) { key = K.newMailKey(); localStorage.setItem('eodb-gmail-key', key); }
  if (GMAIL_KEPT.key !== key) { GMAIL_KEPT.key = key; GMAIL_KEPT.mail = K.browserStore().then((store) => K.keptMail({ key, store })).catch(() => null); }
  return GMAIL_KEPT.mail;
}
function gmailKeptClear() {
  const had = GMAIL_KEPT.mail; GMAIL_KEPT.mail = null; GMAIL_KEPT.key = ''; localStorage.removeItem('eodb-gmail-key');   // without its key what was kept is noise, whatever becomes of the rest
  const K = window.EODB_GMAIL_KEEP; if (!K) return;
  (had || Promise.resolve(null)).then((m) => (m ? m.clear() : K.browserStore().then((s) => s.clear()))).catch(() => {});
}
/** the newest messages, fetched one at a time while Mail is open, so that they open at once and with no network */
async function gmailAhead() {
  if (GMAIL_KEPT.ahead || (navigator.connection && navigator.connection.saveData)) return;
  const kept = await gmailKept(); if (!kept || GMAIL_KEPT.ahead) return;
  const mine = GMAIL.id; GMAIL_KEPT.ahead = true;
  try {
    for (const m of (GMAIL.items || []).slice(0, AHEAD)) {
      if (mine !== GMAIL.id || U.sel !== 'mail' || !gmailSigned()) return;
      if (m.size > AHEAD_MOST || GMAIL.open.has(m.id) || await kept.has(m.id)) continue;
      const got = await gmailReading().message(m.id); if (mine !== GMAIL.id) return; if (got) await kept.keep(m.id, got);
    }
  } catch (e) { /* asked again when it is opened */ } finally { GMAIL_KEPT.ahead = false; }
}

function gmailForget(say = '') {
  GMAIL.id++; GMAIL.token = null; GMAIL.until = 0; GMAIL.address = ''; GMAIL.items = null; GMAIL.next = ''; GMAIL.busy = false; GMAIL.error = say; GMAIL.refused = false; GMAIL.open.clear(); GMAIL.shown = ''; GMAIL.born = '';
  if (GMAIL_LINE) { GMAIL_LINE.close(); GMAIL_LINE = null; }
  if (GMAIL.desk) GMAIL.desk.signedIn = false;
}
/** a sign-in Google refused stays until a new one works: the person is asked for it, and nothing is thrown away */
function gmailFailed(e) { if (e && e.code === 'signed-out' && gmailApp()) { gmailForget(e.message); GMAIL.refused = true; } else if (e && e.code === 'signed-out') gmailForget(e.message); else GMAIL.error = String((e && e.message) || e); }

async function gmailLoad(older = false) {
  if (GMAIL.busy || !gmailSigned()) return;
  const mine = GMAIL.id; GMAIL.busy = true; GMAIL.error = ''; gmailDraw();
  try {
    const kept = await gmailKept().catch(() => null);
    if (kept && GMAIL.items === null) {   // as it last stood, at once; what is new follows
      const was = await kept.list(), app = gmailApp(); if (mine !== GMAIL.id) return;
      if (was && (!app || app.address === was.address)) { GMAIL.items = was.items; GMAIL.next = was.next; GMAIL.born = was.born; GMAIL.address = was.address; GMAIL.shown = was.address; gmailDraw(); }
    }
    const G = gmailReading(), address = GMAIL.address && GMAIL.address !== GMAIL.shown ? GMAIL.address : await G.address();
    const got = await G.inbox({ page: older ? GMAIL.next : '', ...(older ? {} : { max: Math.min(100, Math.max(25, (GMAIL.items || []).length)) }) });   // as many as were on the screen, so none of them goes and comes back
    if (mine !== GMAIL.id) return;
    if (kept && ((GMAIL.shown && GMAIL.shown !== address) || (GMAIL.born && got.born && GMAIL.born !== got.born))) { await kept.setList({ address, items: [], next: '', born: '' }); GMAIL.open.clear(); }   // another mailbox, or its numbers start again: nothing kept is this one's
    GMAIL.shown = ''; GMAIL.address = address; GMAIL.born = got.born || ''; GMAIL.items = older ? [...(GMAIL.items || []), ...got.items] : got.items; GMAIL.next = got.next;
    if (kept) kept.setList({ address, items: GMAIL.items, next: GMAIL.next, born: GMAIL.born }).then(gmailAhead).catch(() => {});
  } catch (e) { if (mine !== GMAIL.id) return; gmailFailed(e); if (!GMAIL.items && gmailSigned()) GMAIL.items = []; }
  GMAIL.busy = false; gmailDraw();
}

async function gmailSignIn() {
  GMAIL.error = '';
  const desk = gmailDesk();
  try {
    if (desk) {
      if (!GMAIL.desk || !GMAIL.desk.configured) return gmailDialog('setup');
      GMAIL.waiting = { cancel: () => { desk.cancel(); } }; gmailDialog('wait');
      const state = await gmailAsk('signIn'); GMAIL.waiting = null; gmailForget(); GMAIL.desk = state;
    } else {
      if (window.foldbaseHost) throw new Error('Update the Foldbase app to sign in with Gmail.');   // an older app window: a popup from it would answer nobody
      if (!window.EODB_GMAIL.isClientId(gmailClientId())) return gmailDialog('setup');
      const go = window.EODB_GMAIL.signInWeb({ clientId: gmailClientId(), at: gmailAt() });   // before any await: the popup must open from the tap
      GMAIL.waiting = go; gmailDialog('wait');
      const got = await go.done; if (GMAIL.waiting !== go) return; GMAIL.waiting = null; gmailForget(); GMAIL.token = got.token; GMAIL.until = got.until;
    }
    GMAIL_GUIDE.at = -1; if (GMAIL_DLG.kind) closeM();
  } catch (e) {
    GMAIL.waiting = null;
    if (!(e && e.code === 'cancelled')) { GMAIL.error = String((e && e.message) || e); if (!GMAIL_DLG.kind) return gmailDialog('wait'); }
  }
  gmailDraw();
}
function gmailCancel() { const w = GMAIL.waiting; GMAIL.waiting = null; if (w) w.cancel(); }

async function gmailSignOut() {
  if (ENGINE.google && ENGINE.google()) return googleOut();   // the same sign-in keeps this Foldbase
  const token = GMAIL.token, app = gmailApp(), desk = app ? null : gmailDesk();
  gmailKeptClear(); localStorage.removeItem('eodb-gmail-app'); gmailForget(); U.mid = null; gmailDraw();
  if (desk) { try { GMAIL.desk = await gmailAsk('signOut'); } catch (e) { GMAIL.error = e.message; } gmailDraw(); }
  else if (token) await window.EODB_GMAIL.revoke(token, gmailAt());
}

/* ---- the dialog: kind is null | 'setup' | 'guide' | 'own' | 'wait' | 'page'; for is 'mail' | 'drive' ---- */
const GMAIL_DLG = { kind: null, for: 'mail', drawn: '', url: '', title: '', say: '', view: '', box: '', timer: null };
const gmailForDrive = () => GMAIL_DLG.for === 'drive';
const gmailGo = () => (gmailForDrive() ? gdriveConnect() : gmailSignIn());
function gmailSay(words) { if (gmailForDrive()) GDRIVE.error = words; else GMAIL.error = words; }
function gmailDialog(kind, more = {}) { Object.assign(GMAIL_DLG, { kind, drawn: '' }, more); gmailDialogDraw(); if (U.sel === 'mail') render(); }
/** however the dialog is closed, what it started is put away with it */
function gmailDialogClosed() {
  const was = GMAIL_DLG.kind; if (gmailForDrive()) gdriveCancel();
  Object.assign(GMAIL_DLG, { kind: null, for: 'mail', drawn: '' }); gmailOwnStop(); gmailViewShow(''); gmailCancel();
  if (was === 'page' && gmailUnreadChosen()) gmailUnreadLoad();
  gmailDraw();
}
function gmailDialogDraw() {
  if (!GMAIL_DLG.kind) return;
  const d = { setup: gmailSetupDialog, guide: gmailGuideDialog, own: gmailOwnDialog, wait: gmailWaitDialog, page: gmailPageDialog }[GMAIL_DLG.kind]();
  if (d.html !== GMAIL_DLG.drawn) { GMAIL_DLG.drawn = d.html; openCenter(d.html); window.KEEP_CLOSE = gmailDialogClosed; }
  // what went wrong is written into its place, so that saying it never redraws the dialog and loses what was typed
  const alert = document.getElementById('gmerr'); if (alert) { alert.textContent = (GMAIL_DLG.kind === 'guide' && GMAIL_GUIDE.why) || (GMAIL_DLG.kind === 'own' && GMAIL_OWN.why) || (gmailForDrive() ? GDRIVE.error : GMAIL.error); alert.hidden = !alert.textContent; }
  gmailViewShow(d.url);
}
/** one dialog: a title, what to do, the page of Google's (desktop) and the buttons */
function gmailFrame({ title, sub = '', body, foot, url = '' }) {
  const page = gmailDesk() && gmailDesk().view ? url : '';
  return { url: page, html: '<div class="gmdlg' + (page ? ' wide' : '') + '"><div class="fh"><b>' + esc(title) + '</b>' + (sub ? '<span class="note">' + esc(sub) + '</span>' : '') + '<button class="b g" aria-label="Close" onclick="closeM()">&times;</button></div>' +
    body + '<div class="alert" id="gmerr" role="alert" hidden></div>' + (page ? '<div id="gmview" class="gmview"></div>' : '') + '<div class="gmfoot">' + foot + '</div></div>' };
}
const gmailButton = (label, call, main = false) => '<button class="b' + (main ? ' p' : '') + '" onclick="' + call + '">' + label + '</button>';

/* Google's page inside the dialog (desktop): a view of the app's own laid over the box left for it, in the profile the Browser keeps */
function gmailViewShow(url) {
  const desk = gmailDesk(); if (!desk || !desk.view) return;
  if (url !== GMAIL_DLG.view) { GMAIL_DLG.view = url; GMAIL_DLG.box = ''; if (url) desk.view(url); else desk.hide(); }
  if (url && !GMAIL_DLG.timer) GMAIL_DLG.timer = setInterval(gmailViewPlace, 150);
  if (!url && GMAIL_DLG.timer) { clearInterval(GMAIL_DLG.timer); GMAIL_DLG.timer = null; }
  if (url) gmailViewPlace();
}
function gmailViewPlace() {
  const at = document.getElementById('gmview'); let box = { visible: false };
  if (at) {
    const r = at.getBoundingClientRect(), x = Math.max(r.left, 0), y = Math.max(r.top, 0), width = Math.min(r.right, innerWidth) - x, height = Math.min(r.bottom, innerHeight) - y;
    box = { x, y, width, height, visible: width > 100 && height > 100 && document.elementFromPoint(x + width / 2, y + height / 2) === at };   // never over something else
  }
  const line = JSON.stringify(box); if (line !== GMAIL_DLG.box) { GMAIL_DLG.box = line; gmailDesk().place(box); }
}
const gmailOutside = (url) => window.open(url, '_blank', 'noopener,noreferrer');   // your own browser (the app's window hands it there)

function gmailWaitDialog() {
  const drive = gmailForDrive(), waiting = !!(drive ? GDRIVE.waiting : GMAIL.waiting);
  return gmailFrame({ title: drive ? 'Sign in to Google Drive' : 'Sign in with Gmail',
    body: waiting ? '<p class="note">Finish the sign-in in ' + (gmailDesk() ? 'your own browser' : 'the Google window') + '. Read what Google asks, and press Allow if you agree.</p>' : '',
    foot: waiting ? gmailButton('Cancel', 'closeM()') : gmailButton('Change setup', "gmailDialog('setup')") + gmailButton('Try again', 'gmailGo()', true) });
}
function gmailPageDialog() { return gmailFrame({ title: GMAIL_DLG.title, body: '<p class="note">' + esc(GMAIL_DLG.say) + '</p>', foot: gmailButton('Done', 'closeM()', true), url: GMAIL_DLG.url }); }

/* ---- setting up by hand ---- */
/** fills the two fields from the client file Google's console downloads; the person still presses Save, which keeps the sign-in window tied to their tap */
async function gmailPickFile(input) {
  const file = input.files && input.files[0]; if (!file) return;
  const c = window.EODB_OWNAPP.clientFrom(await file.text());
  if (!c) { gmailSay('That is not the client file for a “Web application” client.'); return gmailDraw(); }
  document.getElementById('gmid').value = c.clientId;
  const secret = document.getElementById('gmsecret'); if (secret) secret.value = c.clientSecret;
}
async function gmailSaveSetup() {
  const id = (document.getElementById('gmid') || {}).value?.trim() || '', secret = (document.getElementById('gmsecret') || {}).value?.trim() || '';
  if (!window.EODB_GMAIL.isClientId(id)) { gmailSay('That is not a Google client ID: it ends in .apps.googleusercontent.com'); return gmailDraw(); }
  if (gmailDesk()) { try { GMAIL.desk = await gmailAsk('setup', { clientId: id, clientSecret: secret }); } catch (e) { gmailSay(e.message); return gmailDraw(); } googleKeyPublish(); }
  else {
    if (window.EODB_SHELL && !secret) { gmailSay('Add the client secret.'); return gmailDraw(); }   // the Android app's sign-in needs it; a browser's does not, and keeps it only to pass to their other devices
    if (secret) gkeyKeep({ clientId: id, clientSecret: secret }).then(googleKeyPublish, (e) => console.warn('Google key:', e));
    else localStorage.setItem('eodb-gmail-client', id);
  }
  return gmailGo();
}
function gmailSetupDialog() {
  const desk = !!gmailDesk(), drive = gmailForDrive(), link = (url, t) => '<a href="' + url + '" target="_blank" rel="noopener">' + t + '</a>';
  return gmailFrame({ title: drive ? 'Set up Google Drive once' : 'Set up Gmail sign-in once',
    body: '<p class="note">Google asks every app for an ID of its own. Each person makes theirs, used only by them.</p>' + gmailButton('Walk me through it', desk ? 'gmailOwnStart()' : 'gmailGuideTo(Math.max(0, GMAIL_GUIDE.at))', true) +
      '<details class="u-mt10"><summary class="note">I have a client file already, or I will do it myself</summary><ol class="note">' +
      '<li>In ' + link('https://console.cloud.google.com/', 'Google Cloud') + ' (it asks for 2-Step Verification), make a project and turn on the ' + (drive ? 'Google Drive' : 'Gmail') + ' API.</li>' +
      '<li>Under Google Auth Platform, set up the app. Choose <b>Personal</b> if offered (an app only you use); otherwise External, with your address as a test user.</li>' +
      '<li>Under Data Access, add the scope <span class="txt mono">' + esc((drive ? window.EODB_GDRIVE : window.EODB_GMAIL).SCOPE) + '</span></li>' +
      '<li>Under Clients, create a client of type <b>Web application</b> with these authorized redirect URIs:<input class="txt" readonly aria-label="Redirect URI" value="' + esc(gmailRedirect()) + '" onclick="this.select()"><input class="txt u-mt8" readonly aria-label="Desktop redirect URI" value="' + esc(window.EODB_OWNAPP.LOCAL_CALLBACK) + '" onclick="this.select()"></li>' +
      '</ol><label class="note">Choose the file Google gave you (client_secret….json) <input type="file" accept=".json,application/json" onchange="gmailPickFile(this)"></label><input id="gmid" class="txt" placeholder="Client ID (ends in .apps.googleusercontent.com)" aria-label="Client ID" autocomplete="off">' +
      '<input id="gmsecret" class="txt u-mt8" type="password" placeholder="Client secret (sealed on this device)" aria-label="Client secret" autocomplete="off"></details>' +
      (gkeyHere() ? '<button class="b g" onclick="closeM();googleKeyTake()">Get it from my other device</button>' : ''),
    foot: gmailButton('Not now', 'closeM()') + gmailButton('Save and sign in', 'gmailSaveSetup()') });
}

/** where this copy's sign-in comes back to */
const gmailRedirect = () => (gmailDesk() ? window.EODB_OWNAPP.LOCAL_CALLBACK : window.EODB_SHELL ? window.EODB_GMAIL.APP_REDIRECT : window.EODB_GMAIL.redirectUri());

/* ---- your own Google app, walked through ---- */
const GMAIL_GUIDE = { at: -1, why: '' };
const gmailProject = () => { let p = localStorage.getItem('eodb-gmail-project'); if (!p || p.startsWith('foldbase-')) { p = window.EODB_OWNAPP.newProjectId(); localStorage.setItem('eodb-gmail-project', p); } return p; };   // a foldbase- id is from before project names were neutral
const gmailSteps = () => window.EODB_OWNAPP.steps({ project: gmailProject(), redirect: gmailRedirect(), at: gmailAt() });
function gmailGuideTo(n) { GMAIL_GUIDE.at = n; GMAIL_GUIDE.why = ''; gmailSay(''); gmailDialog('guide'); }
function gmailGuideCopy() { const step = gmailSteps()[GMAIL_GUIDE.at]; if (step && step.command) navigator.clipboard.writeText(step.command).then(() => snack('Copied'), () => snack('Select the command and copy it')); }
async function gmailGuideFile(input) {
  const file = input.files && input.files[0]; if (!file) return;
  const c = window.EODB_OWNAPP.clientFrom(await file.text());
  if (!c) { GMAIL_GUIDE.why = 'That is not the client file for a “Web application” client.'; return gmailDialogDraw(); }
  if (c.clientSecret) gkeyKeep(c).then(googleKeyPublish, (e) => console.warn('Google key:', e));
  else localStorage.setItem('eodb-gmail-client', c.clientId);
  gmailGuideTo(GMAIL_GUIDE.at + 1);
}

/* the walkthrough on the web (the desktop app has the short way below) */
function gmailGuideDialog() {
  const all = gmailSteps(), n = GMAIL_GUIDE.at, s = all[n], drive = gmailForDrive();
  const body = '<ul class="note">' + s.say.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>' +
    (s.command ? '<textarea class="txt mono" readonly rows="3" aria-label="Command" onclick="this.select()">' + esc(s.command) + '</textarea>' + gmailButton('Copy the command', 'gmailGuideCopy()') : '') +
    (s.done === 'file' ? '<label class="note">Choose the downloaded file <input type="file" accept=".json,application/json" onchange="gmailGuideFile(this)"></label>' : '') +
    (s.open ? '<p class="note">You press everything on Google’s page; Foldbase keeps your place.</p>' : '');
  const outside = s.open ? '<button class="b p" data-url="' + esc(s.open) + '" onclick="gmailOutside(this.dataset.url)">Open the page</button>' : '';
  return gmailFrame({ title: 'Your own Google app', sub: 'step ' + (n + 1) + ' of ' + all.length + ': ' + s.title, body,
    foot: (n ? gmailButton('Back', 'gmailGuideTo(' + (n - 1) + ')') : '') + outside + (s.done === 'person' ? gmailButton('Done, next', 'gmailGuideTo(' + (n + 1) + ')') : '') + (s.done === 'file' && gmailClientId() ? gmailButton('Keep the client I have', 'gmailGuideTo(' + (n + 1) + ')') : '') + (s.done === 'allow' ? gmailButton(drive ? ic('hard-drives') + ' Sign in to Google Drive' : ic('envelope') + ' Sign in with Gmail', 'gmailGo()', true) : '') });
}

/* ---- Full access (desktop): your own app, made here ----
   Google's pages are shown in the dialog; the person presses everything on them and nothing reads them. What can be known without reading them moves on by itself:
   gcloud finishing, the client file arriving, the sign-in answering. */
const GMAIL_OWN = { step: 'start', gcloud: false, account: '', busy: false, why: '', watch: null, page: 0, run: 0 };
// the console's pages after the project, in order: [page, what to press, the words to copy there]. Nothing on them can be seen from here, so Next is the person's.
const GMAIL_PAGES = [
  ['app', 'Get started. Name: paste. Your email. <b>External</b>. Your email. Agree. Create.', [['name', 'Name']]],
  ['branding', 'Home, privacy, terms. Add domain. Save.', [['home', 'Home'], ['privacy', 'Privacy'], ['terms', 'Terms'], ['domain', 'Domain']]],
  ['audience', '<b>Publish app</b>. Confirm.', []],
  ['client', '<b>Web application</b>. One JavaScript origin, two redirect URIs. Create. <b>Download JSON</b>. Foldbase takes the file.', [['origin', 'Origin'], ['redirect-local', 'Redirect 1'], ['redirect-web', 'Redirect 2']]],
];
const gmailOwnCan = () => !!(gmailDesk() && gmailDesk().ownStatus);
const gmailOwnMade = () => localStorage.getItem('eodb-gmail-made') === gmailProject();
const gmailOwnPages = () => window.EODB_OWNAPP.ownPages(gmailProject(), (GMAIL.desk && GMAIL.desk.at) || gmailAt(), GMAIL_OWN.account);
function gmailOwnStop() {
  GMAIL_OWN.run++; if (GMAIL_OWN.watch) clearInterval(GMAIL_OWN.watch); GMAIL_OWN.watch = null;
  if (GMAIL_OWN.busy && gmailDesk()) { GMAIL_OWN.busy = false; gmailDesk().cancel(); }
}
function gmailOwnGo(step, why = '') {
  if (GMAIL_OWN.watch) clearInterval(GMAIL_OWN.watch); GMAIL_OWN.watch = null;
  Object.assign(GMAIL_OWN, { step, why, page: 0 }); gmailSay(''); gmailDialog('own');
  if (step === 'app') { gmailOwnCopy('name'); gmailOwnWatch(); }
  if (step === 'shell') gmailOwnCopy('command');
}
/** the opt-in. Where the client is kept already it goes to the sign-in. */
async function gmailOwnStart() {
  gmailOwnStop(); const run = GMAIL_OWN.run;
  try { GMAIL.desk = await gmailAsk('status'); } catch (e) { GMAIL.error = e.message; return gmailDraw(); }
  if (run !== GMAIL_OWN.run) return;
  if (GMAIL.desk.configured) return gmailOwnSignIn();
  return gmailOwnBegin();
}
async function gmailOwnBegin() {
  gmailOwnStop(); const run = GMAIL_OWN.run;
  let s = { gcloud: false, account: '' }; try { s = await gmailAsk('ownStatus'); } catch (e) { /* Cloud Shell then */ }
  if (run !== GMAIL_OWN.run) return;
  Object.assign(GMAIL_OWN, { gcloud: !!s.gcloud, account: s.account || '' });
  gmailOwnGo(gmailOwnMade() ? 'app' : s.gcloud ? 'start' : 'shell');
}
function gmailOwnOver() { localStorage.removeItem('eodb-gmail-project'); localStorage.removeItem('eodb-gmail-made'); return gmailOwnBegin(); }
async function gmailOwnMake(another = false) {
  gmailOwnStop(); gmailOwnGo('working'); const run = GMAIL_OWN.run, project = gmailProject(); GMAIL_OWN.busy = true;
  let r; try { r = await gmailDesk().ownMake({ project, another }); } catch (e) { r = { error: String((e && e.message) || e) }; }
  if (run !== GMAIL_OWN.run) return;
  GMAIL_OWN.busy = false;
  if (!r || r.error) {
    if (r && r.code === 'taken') localStorage.removeItem('eodb-gmail-project');
    return gmailOwnGo(r && r.code === 'terms' ? 'terms' : 'start', (r && r.error) || 'The app did not answer.');
  }
  GMAIL_OWN.account = r.account; localStorage.setItem('eodb-gmail-made', project); gmailOwnGo('app');
}
function gmailOwnShellDone() { localStorage.setItem('eodb-gmail-made', gmailProject()); gmailOwnGo('app'); }
async function gmailOwnCopy(what) { try { await gmailDesk().copy({ what, project: gmailProject() }); } catch (e) { /* it is written on the screen too */ } }
function gmailOwnWatch() {
  let looking = false; const run = GMAIL_OWN.run;
  GMAIL_OWN.watch = setInterval(async () => {
    if (looking) return; looking = true;
    let r; try { r = await gmailAsk('pickup', { project: gmailProject() }); } catch (e) { r = { why: e.message }; }
    looking = false;
    if (run !== GMAIL_OWN.run || GMAIL_OWN.step !== 'app' || GMAIL_DLG.kind !== 'own') return;
    if (r.found) { GMAIL.desk = r; if (!r.deleted) snack('The downloaded file holds a secret. Delete it.'); googleKeyPublish(); gmailOwnSignIn(); }
    else if (r.why && r.why !== GMAIL_OWN.why) { GMAIL_OWN.why = r.why; gmailDialogDraw(); }
  }, 1500);
}
async function gmailOwnFile(input) {
  const file = input.files && input.files[0]; if (!file) return;
  const c = window.EODB_OWNAPP.clientFrom(await file.text());
  if (!c) { GMAIL_OWN.why = 'That is not a “Web application” client.'; return gmailDialogDraw(); }
  try { GMAIL.desk = await gmailAsk('setup', c); } catch (e) { GMAIL_OWN.why = e.message; return gmailDialogDraw(); }
  googleKeyPublish();
  gmailOwnSignIn();
}
/** `inside`: on Google's page in the dialog. The other way is on the screen all along, since a refusal cannot be seen without reading Google's page. */
async function gmailOwnSignIn(inside = true) {
  gmailOwnStop(); const run = GMAIL_OWN.run, drive = gmailForDrive();
  const asked = gmailDesk().signInFull({ inside });
  GMAIL_OWN.busy = true; gmailOwnGo('signin');
  let state; try { state = await asked; } catch (e) { state = { error: String((e && e.message) || e) }; }
  if (run !== GMAIL_OWN.run) return;
  GMAIL_OWN.busy = false;
  if (!state || state.error) return state && state.code === 'cancelled' ? undefined : gmailOwnGo('failed', (state && state.error) || 'The app did not answer.');
  gmailForget(); GMAIL.desk = state;
  if (drive) return gdriveConnect();
  closeM(); goSection('mail');
  if (state.address && googleCanOAuth()) return googleWithOAuth({ address: state.address, oauth: true });   // the same sign-in opens this Google account's one Foldbase, or keeps this one there
}
function gmailOwnPage(n) { GMAIL_OWN.page = n; gmailDialogDraw(); }
function gmailOwnDialog() {
  const o = GMAIL_OWN, p = gmailOwnPages(), name = window.EODB_OWNAPP.projectName(gmailProject()), note = (...lines) => lines.map((l) => '<p class="note">' + l + '</p>').join('');
  const link = (label, to) => '<button class="b" data-url="' + esc(to) + '" onclick="gmailOutside(this.dataset.url)">' + label + '</button>';
  const refused = (button) => '<p class="note">Google refuses this window? ' + button + '</p>';
  let body = '', foot = '', url = '';
  if (o.step === 'start') {
    body = note('Your own Google app: Gmail, Drive, Calendar, Contacts.');
    foot = gmailButton('Use Cloud Shell', "gmailOwnGo('shell')") + (o.account ? gmailButton('Another account', 'gmailOwnMake(true)') : '') + gmailButton(o.account ? 'Set up as ' + esc(o.account) : 'Set up', 'gmailOwnMake()', true);
  } else if (o.step === 'working') {
    body = note('Making your project…', 'If Google asks you to sign in, do it in your browser.');
    foot = gmailButton('Cancel', 'closeM()');
  } else if (o.step === 'terms') {
    url = p.terms;
    body = note('Accept Google Cloud’s terms.') + refused(link('Open in browser', p.terms));
    foot = gmailButton('Try again', 'gmailOwnMake()', true);
  } else if (o.step === 'shell') {
    url = p.shell;
    body = note('Sign in. Paste, press Enter. When it stops, press Next.', 'Asked for 2-Step Verification? ' + link('Turn it on', p.twoStep)) +
      '<textarea class="txt mono" readonly rows="2" aria-label="Command" onclick="this.select()">' + esc(window.EODB_OWNAPP.shellCommand(gmailProject())) + '</textarea>' + refused(link('Open in browser', p.shell));
    foot = gmailButton('Copy', "gmailOwnCopy('command')") + gmailButton('Next', 'gmailOwnShellDone()', true);
  } else if (o.step === 'app') {
    const [page, say, words] = GMAIL_PAGES[o.page];
    url = p[page];
    body = note((o.account ? esc(o.account) + ' · ' : '') + (o.page + 1) + ' of ' + GMAIL_PAGES.length + (page === 'app' ? ' · name: <b>' + esc(name) + '</b>' : ''), say) +
      (words.length ? '<p class="note">Copy: ' + words.map(([what, label]) => gmailButton(label, "gmailOwnCopy('" + what + "')")).join(' ') + '</p>' : '') +
      (page === 'client' ? '<label class="note">Or choose it <input type="file" accept=".json,application/json" onchange="gmailOwnFile(this)"></label>' : '') + refused(link('Open in browser', url));
    foot = gmailButton('Start over', 'gmailOwnOver()') + (o.page ? gmailButton('Back', 'gmailOwnPage(' + (o.page - 1) + ')') : '') + (o.page < GMAIL_PAGES.length - 1 ? gmailButton('Next', 'gmailOwnPage(' + (o.page + 1) + ')', true) : '');
  } else if (o.step === 'signin') {
    url = 'signin';
    body = note('Choose your account. Warned? Advanced, then Go to. Select all. Continue.') + refused(gmailButton('Open in browser', 'gmailDesk().outside()', true));
    foot = gmailButton('Cancel', 'closeM()');
  } else {
    foot = gmailButton('Start over', 'gmailOwnOver()') + gmailButton('In my browser', 'gmailOwnSignIn(false)') + gmailButton('Try again', 'gmailOwnSignIn()', true);
  }
  if (o.step === 'start' || o.step === 'shell') body += '<label class="note">Have your key file? <input type="file" accept=".json,application/json" onchange="gmailOwnFile(this)"></label>';
  return gmailFrame({ title: 'Full access', body, foot, url });
}

/* ---- unread with no setup ---- */
async function gmailUnreadLoad() {
  if (GMAIL_UNREAD.busy) return;
  Object.assign(GMAIL_UNREAD, { asked: true, busy: true, error: '' }); gmailDraw();
  let got = { out: false, feed: null, error: '' };
  try {
    const r = await gmailAsk('unread'); got.at = r.at;
    if (r.status === 200) got.feed = window.EODB_GMAIL.readFeed(r.xml, r.at);
    else if (r.status === 401) got.out = true;
    else got.error = 'Gmail would not answer (' + r.status + ').';
  } catch (e) { got.error = String((e && e.message) || e); }
  Object.assign(GMAIL_UNREAD, gmailUnreadChosen() ? got : { out: false, feed: null, error: '' }, { busy: false }); gmailDraw();   // turned off while it was asking: nothing is kept
}
function gmailUnreadStart() { localStorage.setItem('eodb-gmail-unread', '1'); GMAIL_UNREAD.asked = false; gmailDraw(); }
function gmailUnreadStop() { localStorage.removeItem('eodb-gmail-unread'); Object.assign(GMAIL_UNREAD, { asked: false, out: false, feed: null, error: '' }); gmailDraw(); }
function gmailUnreadSignIn(url) { gmailDialog('page', { url, title: 'Sign in to Google', say: 'Sign in on Google’s page, then press Done. If Google refuses this window, use Sign in with Gmail instead.' }); }
function gmailUnreadOpen(url, title) { gmailDialog('page', { url, title: title || 'Gmail', say: 'This is Gmail’s own page.' }); }

function gmailUnreadSection() {
  if (!gmailUnreadCan()) return '';
  if (!gmailUnreadChosen()) return '<div class="note" style="padding:0 0 8px"><button class="b" onclick="gmailUnreadStart()">Show unread with no setup</button> The newest unread only, using the Google sign-in this app\'s Browse keeps.</div>';
  if (!GMAIL_UNREAD.asked) gmailUnreadLoad();
  const f = GMAIL_UNREAD.feed, home = (GMAIL_UNREAD.at || gmailAt()).web;
  let h = '<div class="note vis">' + ic('envelope') + ' Unread in Gmail' + (f && f.address ? ' · ' + esc(f.address) : '') + ' <button class="b" onclick="gmailUnreadLoad()">Refresh</button> <button class="b" onclick="gmailUnreadStop()">Turn off</button></div>';
  if (GMAIL_UNREAD.error) return h + '<div class="alert">' + ic('warning') + ' ' + esc(GMAIL_UNREAD.error) + '</div>';
  if (GMAIL_UNREAD.out) return h + '<p class="note">This app is not signed in to Google. <button class="b" data-link="' + esc(home) + '" onclick="gmailUnreadSignIn(this.dataset.link)">Sign in to Google</button></p>';
  if (!f) return h + '<p class="note">Getting your mail…</p>';
  if (!f.items.length) return h + '<p class="note">No unread mail.</p>';
  h += f.items.map((m) => '<div class="lrow"><button class="lmain mrow unread" data-link="' + esc(m.link || home) + '" data-title="' + esc(m.subject) + '" onclick="gmailUnreadOpen(this.dataset.link,this.dataset.title)">' + avatar(m.from) +
    '<span class="mt"><span class="l1"><b>' + esc(nameOf(m.from)) + '</b><time>' + esc(whenText(m.date)) + '</time></span><em>' + esc(m.subject || '(no subject)') + '</em><small>' + esc(m.snippet.slice(0, 110)) + '</small></span></button></div>').join('');
  return h + (f.count > f.items.length ? '<p class="note">The newest ' + f.items.length + ' of ' + f.count + ' unread.</p>' : '');
}

/** what Mail's inbox shows for Gmail: the way in, or the inbox */
function gmailSection() {
  if (!gmailHere()) return '';
  if (gmailDesk() && !GMAIL.asked) { GMAIL.asked = true; gmailAsk('status').then((s) => { GMAIL.desk = s; gmailDraw(); }, (e) => { GMAIL.error = e.message; gmailDraw(); }); }
  const error = GMAIL.error ? '<div class="alert">' + ic('warning') + ' ' + esc(GMAIL.error) + '</div>' : '';
  if (!gmailSigned()) {
    const own = gmailDesk() ? !!(GMAIL.desk && GMAIL.desk.configured) : !!localStorage.getItem('eodb-gmail-client');   // an id typed here can be typed again
    return error + '<div class="empty tight"><button class="b p" onclick="gmailConnect()">' + ic('envelope') + ' Connect Gmail</button> <button class="b" onclick="openLogins()">Other email</button>' + (own ? ' <button class="b g" onclick="gmailDialog(\'setup\')">Change setup</button>' : '') + '</div>' + gmailUnreadSection();
  }
  if (GMAIL.refused) return error + '<div class="empty tight"><button class="b p" onclick="' + (ENGINE.google && ENGINE.google() ? 'googleAgain()' : 'gmailConnect()') + '">Sign in again</button> <button class="b" onclick="gmailSignOut()">Sign out</button></div>';
  if (gmailApp()) googleKeyPickup();
  if (GMAIL.items === null && !GMAIL.busy) gmailLoad();
  let h = error + '<div class="note vis">' + ic('envelope') + ' Gmail' + (GMAIL.address ? ' · ' + esc(GMAIL.address) : '') + ' <button class="b" onclick="gmailLoad()">Refresh</button> <button class="b" onclick="gmailSignOut()">Sign out</button></div>';
  if (GMAIL.items === null) return h + '<p class="note">Getting your mail…</p>';
  if (!GMAIL.items.length && !GMAIL.error) h += '<p class="note">Your Gmail inbox is empty.</p>';
  h += GMAIL.items.map((m) => '<div class="lrow"><button class="lmain mrow' + (m.unread ? ' unread' : '') + '" data-gmail="' + esc(m.id) + '" onclick="openGmail(this.dataset.gmail)">' + avatar(m.from) +
    '<span class="mt"><span class="l1"><b>' + esc(nameOf(m.from)) + '</b><time>' + esc(whenText(m.date)) + '</time></span><em>' + esc(m.subject || '(no subject)') + '</em><small>' + esc(m.snippet.slice(0, 110)) + '</small></span></button></div>').join('');
  if (GMAIL.next) h += '<button class="b u-mt8" onclick="gmailLoad(true)">' + (GMAIL.busy ? 'Getting…' : 'Older mail') + '</button>';
  return h;
}

function openGmail(id) { U.mid = 'gmail:' + id; render(); }
const gmailOpenId = () => (typeof U.mid === 'string' && U.mid.startsWith('gmail:') ? U.mid.slice(6) : '');
/** a message, from this device where it is kept, and else from Gmail */
async function gmailFetch(id) {
  const kept = await gmailKept().catch(() => null), had = kept && await kept.message(id).catch(() => null); if (had) return had;
  const m = await gmailReading().message(id); if (m && kept && (GMAIL.items || []).some((x) => x.id === id)) kept.keep(id, m).catch(() => {}); return m;
}
/* pictures from the web tell the sender that the letter was opened, and where: they are loaded when the person says so, for one letter or always */
const gmailPictures = (id) => GMAIL_FRAME.pictures === id || localStorage.getItem('eodb-gmail-pictures') === '1';
function gmailShowPictures(id, always) { if (always) localStorage.setItem('eodb-gmail-pictures', '1'); GMAIL_FRAME.pictures = id; GMAIL_FRAME.id = ''; render(); }
const GMAIL_FRAME = { id: '', pictures: '' };
/** the page of the open message, in a frame where nothing runs (gmail-page.mjs). render() leaves an empty place for it and calls this */
function gmailMount() {
  const at = document.getElementById('gmhost'); if (!at) { GMAIL_FRAME.id = ''; return; }
  const id = at.dataset.gmail, got = GMAIL.open.get(id); if (at.firstChild || !got || !got.m) return;
  const f = document.createElement('iframe'); f.title = got.m.subject || 'Message'; f.setAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox'); f.referrerPolicy = 'no-referrer';
  f.srcdoc = gmailPageOf(id, got).html; at.appendChild(f); GMAIL_FRAME.id = id;
}
function gmailPageOf(id, got) { const pictures = gmailPictures(id); if (!got.page || got.pictures !== pictures) { got.page = window.EODB_GMAIL_PAGE.mailPage(got.m.html, { pictures }); got.pictures = pictures; } return got.page; }
/** one Gmail message, as its sender laid it out, or as words where it is only words */
function gmailMessage(id) {
  const head = (title) => '<div class="vhead"><button class="b g back" onclick="U.mid=null;render()" aria-label="Back">&#8249;</button><span class="nm">' + esc(title) + '</span></div>';
  if (!gmailSigned()) return '<div class="vfile mail">' + head('Gmail') + gmailSection() + '</div>';
  const had = GMAIL.open.get(id);
  if (!had) {
    const mine = GMAIL.id; GMAIL.open.set(id, { busy: true });
    gmailFetch(id).then((m) => { if (mine !== GMAIL.id) return; GMAIL.open.set(id, m ? { m } : { gone: 'That message is no longer in your Gmail.' }); gmailDraw(); },
      (e) => { if (mine !== GMAIL.id) return; if (e && e.code === 'signed-out') gmailForget(e.message); else GMAIL.open.set(id, { gone: e.message }); gmailDraw(); });
  }
  const got = GMAIL.open.get(id), m = got.m;
  if (!m) return '<div class="vfile mail">' + head('Gmail') + '<p class="note" style="padding:0 16px">' + esc(got.gone || 'Getting the message…') + '</p>' + (got.gone ? '<button class="b" data-gmail="' + esc(id) + '" onclick="GMAIL.open.delete(this.dataset.gmail);render()">Try again</button>' : '') + '</div>';
  return '<div class="vfile mail' + (m.html ? ' paged' : '') + '">' + head(m.subject || '(no subject)') + '<div class="msg"><div class="mhead"><b>' + esc(nameOf(m.from)) + '</b>' + (nameOf(m.from) === bare(m.from) ? '' : ' <small>' + esc(bare(m.from)) + '</small>') +
    '<br><small>To ' + esc(m.to.map(nameOf).join(', ')) + (m.cc.length ? ' · Cc ' + esc(m.cc.map(nameOf).join(', ')) : '') + ' · ' + esc(whenText(m.date)) + '</small></div>' + (m.cut ? '<p class="note" style="padding:0 16px">Very large: the end of it is only in Gmail.</p>' : '') + (m.html ? '' : '<pre class="mbody">' + esc(m.text) + '</pre>') +
    (m.html && gmailPageOf(id, got).remote && !gmailPictures(id) ? '<div class="note gmpics">' + ic('eye') + ' Pictures from the web are off: they tell the sender you opened this. <button class="b" data-gmail="' + esc(id) + '" onclick="gmailShowPictures(this.dataset.gmail)">Show</button> <button class="b g" data-gmail="' + esc(id) + '" onclick="gmailShowPictures(this.dataset.gmail,true)">Always show</button></div>' : '') +
    (m.attachments.length ? '<div class="atts">' + m.attachments.map((a) => '<div class="att">' + ic('paperclip') + '<span>' + esc(a.name) + '<small>open it in Gmail</small></span></div>').join('') + '</div>' : '') + '</div>' + (m.html ? '<div id="gmhost" data-gmail="' + esc(id) + '"></div>' : '') + '</div>';
}
