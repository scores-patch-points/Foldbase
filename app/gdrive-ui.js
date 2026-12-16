// gdrive-ui.js: Google Drive as a place to keep locked copies of a space, in Settings > Backup. The place and its sign-in are gdrive.mjs (window.EODB_GDRIVE). Waiting for
// Google, and making your own Google app first if you have none, happen in the dialog Mail has for Gmail (gmail-ui.js), opened `for: 'drive'`. A web sign-in lasts about
// an hour: the place then says it is signed out and offers Sign in again.
'use strict';

const GDRIVE = { waiting: null, error: '', drawn: '' };
const gdriveIdOf = (uri) => uri.slice('gdrive:'.length);
const gdriveUri = () => (ENGINE.routeList().find((r) => r.uri.startsWith('gdrive:')) || {}).uri || '';
/** the client id this device signs in with, for the place made with `id` ('' before there is one): its own where that is of the same Google project, else the place's */
const gdriveClient = (id) => { const mine = gmailClientId(); return !id || window.EODB_GDRIVE.sameProject(mine, id) ? mine : id; };
/** not in the Android app (Google refuses a sign-in in its window), not in a desktop app window (a popup from it answers nobody), not with outside services off */
const gdriveHere = () => !!window.EODB_GDRIVE && !window.EODB_SHELL && !window.foldbaseHost && !guard('private');
const gdriveSignedIn = (id) => !!window.EODB_GDRIVE.savedToken(id);

function gdriveCancel() { const w = GDRIVE.waiting; GDRIVE.waiting = null; if (w) w.cancel(); }

/** add Drive, or sign in to the Drive this space already has. Called from the tap itself: the Google window opens from it. */
async function gdriveConnect() {
  const uri = gdriveUri(), as = gdriveClient(uri ? gdriveIdOf(uri) : ''), id = uri ? gdriveIdOf(uri) : as;
  GDRIVE.error = '';
  if (!window.EODB_GMAIL.isClientId(as)) return gmailDialog('setup', { for: 'drive' });
  gdriveCancel();
  try {
    const go = window.EODB_GDRIVE.signIn(id, { as });   // before any await, or the browser blocks the window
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
  window.EODB_GDRIVE.forgetToken(gdriveIdOf(uri)); localStorage.removeItem('eodb-gdrive');
}

// the hour can end, or Google can end the sign-in, while Settings is open: the row says so without a reload. typed gap: how often it looks
setInterval(() => {
  if (!GDRIVE.drawn || typeof ENGINE === 'undefined' || !ENGINE || U.sel !== 'profile') return;
  const uri = gdriveUri(); if (uri && String(gdriveSignedIn(gdriveIdOf(uri))) !== GDRIVE.drawn) render();
}, 5000);
