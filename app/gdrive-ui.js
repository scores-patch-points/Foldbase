// gdrive-ui.js: Google Drive as a place to keep locked copies of a space, in Settings > Backup. The place and its sign-in are gdrive.mjs (window.EODB_GDRIVE). Waiting for
// Google, and making your own Google app first if you have none, happen in the dialog Mail has for Gmail (gmail-ui.js), opened `for: 'drive'`. A web sign-in lasts where the
// person's own key is on this device (it is renewed by itself); without the key it lasts about an hour, and the place then says it is signed out and offers Sign in again. In the desktop app the app holds the sign-in (desktop/gmail-signin.cjs) and keeps it.
'use strict';

// desk: what the desktop app last said of its sign-in, or null until it has
const GDRIVE = { waiting: null, error: '', drawn: '', desk: null, ended: new Set() };   // ended: what Google said is over
const gdriveDesk = () => (window.foldbaseHost && window.foldbaseHost.gmail && window.foldbaseHost.gmail.drive) || null;
async function gdriveAsk(what) {
  const r = await gdriveDesk()[what]();
  if (!r) throw new Error('The app did not answer.');
  if (r.error) throw Object.assign(new Error(r.error), { code: r.code });
  GDRIVE.desk = r; return r;
}
const gdriveIdOf = (uri) => uri.slice('gdrive:'.length);
const gdriveUri = () => (ENGINE.routeList().find((r) => r.uri.startsWith('gdrive:')) || {}).uri || '';
/** the client id this device signs in with, for the place made with `id` ('' before there is one): its own where that is of the same Google project, else the place's */
const gdriveClient = (id) => { const mine = gmailClientId(); return !id || window.EODB_GDRIVE.sameProject(mine, id) ? mine : id; };
/** not in an Android app whose shell cannot bring a sign-in back from the phone's browser, not in a desktop app window from before this (a popup from it answers nobody), not with outside services off */
const gdriveHere = () => !!window.EODB_GDRIVE && (!window.EODB_SHELL || !!window.EODB_GOOGLE_BACK) && (!window.foldbaseHost || !!gdriveDesk()) && !guard('private');
const gdriveSignedIn = (id) => (gdriveDesk() ? !!GDRIVE.desk && GDRIVE.desk.signedIn && window.EODB_GDRIVE.sameProject(GDRIVE.desk.clientId, id) : !!window.EODB_GDRIVE.savedToken(id) || !!gdriveHold(id));
/** what gets this place a new hour's token: its own lasting sign-in, or the whole Google sign-in where that is of the same Google app (it covers Drive). null when neither */
function gdriveHold(id) {
  if (window.foldbaseHost || !window.ENGINE) return null;
  const d = ENGINE.driveHold && ENGINE.driveHold(), g = ENGINE.google && ENGINE.google();
  return [d && d.client === id ? d : null, g && g.hold && window.EODB_GDRIVE.sameProject(g.hold.clientId, id) ? g.hold : null].find((h) => h && !GDRIVE.ended.has(h.refresh)) || null;
}
const gdriveRenewing = new Map();
window.EODB_DRIVE_TOKEN = (id) => {
  const h = gdriveHold(id); if (!h) return null;
  if (!gdriveRenewing.has(id)) gdriveRenewing.set(id, window.EODB_GMAIL.renew(h, { at: gmailAt() }).then((got) => window.EODB_GDRIVE.holdToken(id, got),
    (e) => { if (!e || e.code !== 'signed-out') throw e; GDRIVE.ended.add(h.refresh); return null; }).finally(() => gdriveRenewing.delete(id)));   // a line that failed is not signed out
  return gdriveRenewing.get(id);
};

function gdriveCancel() { const w = GDRIVE.waiting; GDRIVE.waiting = null; if (w) w.cancel(); }

/** add Drive, or sign in to the Drive this space already has. Called from the tap itself: the Google window opens from it. */
async function gdriveConnect() {
  const uri = gdriveUri(), desk = gdriveDesk();
  let id = uri ? gdriveIdOf(uri) : '', go;
  GDRIVE.error = '';
  gdriveCancel();
  try {
    if (desk) {
      GMAIL.desk = await gmailAsk('status');   // the client this computer has, and the pages the walkthrough shows
      if (!GMAIL.desk.configured) return gmailDialog('setup', { for: 'drive' });
      id ||= GMAIL.desk.clientId;
      if (!window.EODB_GDRIVE.sameProject(GMAIL.desk.clientId, id)) throw new Error('This Foldbase’s Google Drive belongs to another Google app. Add a Desktop app client to that same Google project, and give Foldbase its file.');
      const had = await gdriveAsk('status');   // a Full access sign-in covers Drive already
      go = had.full && had.signedIn ? { done: Promise.resolve(), cancel: () => {} } : { done: gdriveAsk('signIn'), cancel: () => { gmailDesk().cancel(); } };
    } else {
      const as = gdriveClient(id); id ||= as;
      const held = window.EODB_GKEY_HELD, clientSecret = held && held.clientId === as ? held.clientSecret || '' : window.EODB_SHELL ? localStorage.getItem('eodb-gmail-secret') || '' : '', place = id;
      if (!window.EODB_GMAIL.isClientId(as) || (window.EODB_SHELL && !clientSecret)) return gmailDialog('setup', { for: 'drive' });
      go = window.EODB_GDRIVE.signIn(id, { as, clientSecret, app: !!window.EODB_SHELL, keep: (refresh) => ENGINE.setDriveHold({ client: place, clientId: as, clientSecret, refresh }).catch((e) => console.warn('Google Drive sign-in:', e)) });   // before any await, or the browser blocks the window
    }
    GDRIVE.waiting = go; gmailDialog('wait', { for: 'drive' });
    await go.done; if (GDRIVE.waiting !== go) return;
    await window.EODB_GDRIVE.driveCarrier(id).list();   // a folder that cannot be read is said now, not left as a place that never works
    if (GDRIVE.waiting !== go) return; GDRIVE.waiting = null;
  } catch (e) {
    if (e && e.code === 'cancelled') return;
    GDRIVE.waiting = null; GDRIVE.error = String((e && e.message) || e);
    if (!uri) window.EODB_GDRIVE.forgetToken(id);
    return gmailDialog('wait', { for: 'drive' });
  }
  localStorage.setItem('eodb-gdrive', id);   // this device has been signed in to it: being signed out is said as that
  GMAIL_GUIDE.at = -1; if (GMAIL_DLG.kind) closeM();
  try {
    const synced = uri ? ENGINE.syncOnce() : ENGINE.addRoute('gdrive:' + id, DEFAULT_ROUTES);
    render(); await synced;
  } catch (e) { if (!uri) alert('Google Drive was not added: ' + ((e && e.message) || e)); }
  refreshLog(); D = fold(); render();
}

/** what Drive's row in the list of places says and offers, on top of what every row does; null for every other place */
function gdriveRow(uri) {
  if (!uri.startsWith('gdrive:')) return null;
  const id = gdriveIdOf(uri), signed = gdriveSignedIn(id);
  GDRIVE.drawn = String(signed);
  if (gdriveDesk() && !GDRIVE.desk) { gdriveLook(); return { note: '', button: '' }; }
  if (signed || !gdriveHere()) return { note: '', button: '' };
  const before = localStorage.getItem('eodb-gdrive') === id;
  return { note: before ? 'Signed out' : 'Sign in on this device to use it', button: '<button class="b p" onclick="gdriveConnect()">' + (before ? 'Sign in again' : 'Sign in') + '</button>' };
}
/** the way to add it, among the other places; nothing once the space has one */
function gdriveAddHtml() {
  if (!gdriveHere() || gdriveUri()) return '';
  // a summary, so that it is one of the rows it sits among; it opens nothing below itself
  return '<details class="u-mt10"><summary class="b" style="display:inline-flex;cursor:pointer" onclick="event.preventDefault();gdriveConnect()">' + ic('hard-drives') + ' Keep encrypted copies in your Google Drive</summary></details>';
}
/** the place was removed from this device: so is its sign-in. Nothing is revoked at Google, where other devices and Mail use the same app. */
function gdriveForget(uri) {
  if (!uri.startsWith('gdrive:')) return;
  window.EODB_GDRIVE.forgetToken(gdriveIdOf(uri)); localStorage.removeItem('eodb-gdrive'); if (ENGINE.setDriveHold) ENGINE.setDriveHold(null).catch(() => {});
  if (gdriveDesk()) gdriveAsk('forget').catch(() => { /* it stays signed in, and uses nothing */ });
}

/** the hour can end, or Google can end the sign-in, while Settings is open: the row says so without a reload */
async function gdriveLook() {
  if (!GDRIVE.drawn || typeof ENGINE === 'undefined' || !ENGINE || U.sel !== 'profile') return;
  const uri = gdriveUri(); if (!uri) return;
  const before = GDRIVE.desk;
  if (gdriveDesk()) { try { await gdriveAsk('status'); } catch { return; } }
  if (String(gdriveSignedIn(gdriveIdOf(uri))) !== GDRIVE.drawn || (gdriveDesk() && !before)) render();
}
setInterval(gdriveLook, 5000);   // typed gap: how often it looks
if (typeof googleHoldTick === 'function') setInterval(googleHoldTick, 60000);   // the Google sign-in's own hour (google-ui.js)
